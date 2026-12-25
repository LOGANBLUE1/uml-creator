import { describe, expect, it } from 'vitest'
import { javaFiles, movedName, packageOf, pathOf } from '../../src/java/folders'
import { addBlock } from '../../src/java/members'
import { moveFiles, renameFolder } from '../../src/java/move'
import { projectFromJson, projectToJson } from '../../src/export/json'
import type { Project } from '../../src/model/types'
import { editProject } from '../../src/sync/edit'
import { syncFromCode } from '../../src/sync/reconcile'
import { sampleProject } from '../../src/sync/samples'
import { cls, edit, lines, projectOf, relation, textOf } from './helpers'
import { javac, run } from './java'

const idOf = (p: Project, name: string) => {
  const found = p.files.find((f) => f.name === name || pathOf(f.name, packageOf(f)) === name)
  if (!found) throw new Error(`No ${name}`)
  return found.id
}
const move = (p: Project, name: string, to: string) => edit(p, (ws) => moveFiles(ws, [idOf(p, name)], to))
const errors = async (p: Project) => (await javac).check(javaFiles(p.files)).map((e) => `${e.file}: ${e.message}`)
const sources = (p: Project) => Object.fromEntries(javaFiles(p.files).map((f) => [f.name, f.text]))

/** Move, and check that the code compiled before and still does. */
async function moveClean(p: Project, name: string, to: string) {
  expect(await errors(p)).toEqual([])
  const after = move(p, name, to)
  expect(await errors(after), JSON.stringify(sources(after), null, 1)).toEqual([])
  return after
}

describe('moving a file', () => {
  it('imports the moved class where it was in the same package, and what it leaves behind', async () => {
    const p = projectOf({
      'Car.java': 'package shop;\n\npublic class Car {\n    private Engine engine = new Engine();\n}\n',
      'Engine.java': 'package shop;\n\n/** Goes. */\npublic class Engine {\n    public Car car; // back\n}\n',
    })
    const out = await moveClean(p, 'Engine.java', 'shop.parts')
    expect(textOf(out, 'Engine.java')).toBe('package shop.parts;\n\nimport shop.Car;\n\n/** Goes. */\npublic class Engine {\n    public Car car; // back\n}\n')
    expect(textOf(out, 'Car.java')).toBe('package shop;\n\nimport shop.parts.Engine;\n\npublic class Car {\n    private Engine engine = new Engine();\n}\n')
    // And back again, which leaves no trace.
    const back = await moveClean(out, 'Engine.java', 'shop')
    expect(sources(back)).toEqual(sources(p))
  })

  it('gives a file its first package, below the licence and above the Javadoc, and takes it away again', async () => {
    const p = projectOf({
      'A.java': '/* Licence */\n\n/** Doc. */\npublic class A {\n}\n', 'B.java': 'import java.util.List;\n\npublic class B {\n    List<A> all;\n}\n',
    })
    const out = await moveClean(p, 'A.java', 'x.y')
    expect(textOf(out, 'A.java')).toBe('/* Licence */\n\npackage x.y;\n\n/** Doc. */\npublic class A {\n}\n')
    expect(textOf(out, 'B.java')).toBe('import java.util.List;\nimport x.y.A;\n\npublic class B {\n    List<A> all;\n}\n')
    expect(sources(await moveClean(out, 'A.java', ''))).toEqual(sources(p))
  })

  it('removes the package and adds an import in its place', async () => {
    const p = projectOf({ 'M.java': 'package a;\n\npublic class M {\n    X x;\n}\n', 'X.java': 'package a;\n\npublic class X {\n}\n' })
    const out = await moveClean(p, 'M.java', '')
    expect(textOf(out, 'M.java')).toBe('import a.X;\n\npublic class M {\n    X x;\n}\n')
    expect(sources(await moveClean(out, 'M.java', 'a'))).toEqual(sources(p))
  })

  it('changes imports, static imports, nested classes and full names', async () => {
    const p = projectOf({
      'Outer.java': 'package a;\npublic class Outer {\n  public static final int MAX = 1;\n  public static class Inner { public static int two() { return 2; } }\n  public enum Mode { ON }\n}\n',
      'Use.java': 'package b;\nimport a.Outer;\nimport a.Outer.Inner;\nimport static a.Outer.MAX;\nimport static a.Outer.Inner.*;\nimport static a.Outer.Mode.ON;\npublic class Use {\n  Inner i; Outer.Mode m = ON; a.Outer full = new a.Outer(); a.Outer.Inner deep;\n  int n = MAX + two() + a.Outer.MAX + a.Outer.Inner.two();\n  Class<?> c = a.Outer.class;\n}\n',
    })
    const out = await moveClean(p, 'Outer.java', 'far.d')
    expect(textOf(out, 'Use.java')).toBe(textOf(p, 'Use.java').replaceAll('a.Outer', 'far.d.Outer'))
    const same = await moveClean(out, 'Outer.java', 'b')
    expect(textOf(same, 'Use.java')).not.toContain('import b.Outer;')
    expect(textOf(same, 'Use.java')).toContain('import b.Outer.Inner;')
  })

  it('adds an import when a wildcard no longer covers the class, and drops the wildcard of an empty package', async () => {
    const p = projectOf({
      'X.java': 'package a;\npublic class X {}\n', 'Y.java': 'package a;\npublic class Y {}\n',
      'Use.java': 'package b;\nimport a.*;\nimport java.util.*;\npublic class Use { X x; Y y; List<X> all; }\n',
    })
    const one = await moveClean(p, 'X.java', 'c')
    expect(textOf(one, 'Use.java')).toContain('import a.*;\nimport java.util.*;\nimport c.X;\n')
    const two = await moveClean(one, 'Y.java', 'c')
    expect(textOf(two, 'Use.java')).toBe('package b;\nimport c.Y;\nimport java.util.*;\nimport c.X;\npublic class Use { X x; Y y; List<X> all; }\n')
  })

  it('imports from the old package with a name that also exists in the new one', async () => {
    const p = projectOf({
      'a/X.java': 'package a;\npublic class X { public int a; }\n', 'b/X.java': 'package b;\npublic class X { public int b; }\n',
      'Use.java': 'package a;\npublic class Use { int n = new X().a; }\n',
    })
    const out = await moveClean(p, 'Use.java', 'b')
    expect(textOf(out, 'Use.java')).toBe('package b;\n\nimport a.X;\npublic class Use { int n = new X().a; }\n')
  })

  it('follows annotation types, which have no block', async () => {
    const p = projectOf({
      'Mark.java': 'package a;\npublic @interface Mark { Kind value() default Kind.ONE; }\n', 'Kind.java': 'package a;\npublic enum Kind { ONE }\n',
      'Use.java': 'package a;\n@Mark(Kind.ONE)\npublic class Use { @a.Mark int n; void f(@Mark int p) {} }\n',
    })
    const out = await moveClean(p, 'Mark.java', 'marks')
    expect(textOf(out, 'Mark.java')).toContain('import a.Kind;')
    expect(textOf(out, 'Use.java')).toBe('package a;\n\nimport marks.Mark;\n@Mark(Kind.ONE)\npublic class Use { @marks.Mark int n; void f(@Mark int p) {} }\n')
  })

  it('refuses names that clash, and changes nothing', () => {
    const p = projectOf({ 'a/X.java': 'package a;\nclass X {}\n', 'b/X.java': 'package b;\nclass X {}\n' })
    expect(() => move(p, 'a/X.java', 'b')).toThrow('b already has a type called X')
    const files = projectOf({ 'a/X.java': 'package a;\nclass One {}\n', 'b/X.java': 'package b;\nclass Two {}\n' })
    expect(() => move(files, 'a/X.java', 'b')).toThrow('b already has a file called X.java')
    const list = projectOf({ 'List.java': 'package b;\npublic class List {}\n', 'Use.java': 'package a;\nimport java.util.*;\nclass Use { List<String> l; }\n' })
    expect(() => move(list, 'Use.java', 'b')).toThrow('Use.java uses java.util.List')
    expect(() => move(list, 'List.java', 'a')).toThrow('Use.java uses java.util.List')
    expect(() => move(projectOf({ 'A.java': 'package a;\nclass A { int }' }), 'A.java', 'b')).toThrow('syntax error')
  })

  it("explains what Java can't import, and repairs it once the class has a package", async () => {
    const p = projectOf({ 'Dog.java': 'public class Dog extends Animal {\n}\n', 'Animal.java': 'public class Animal {\n}\n' })
    const { project, notices } = editProject(p, (ws) => moveFiles(ws, [idOf(p, 'Dog.java')], 'pets'))
    expect(notices).toEqual(["Animal has no package, and Java can't import it. Move it into a folder too, so that Dog.java can use it."])
    expect(lines(project)).toEqual(lines(p))
    expect(await errors(project)).not.toEqual([])
    const apart = move(project, 'Animal.java', 'base')
    expect(await errors(apart)).toEqual([])
    expect(textOf(apart, 'Dog.java')).toBe('package pets;\n\nimport base.Animal;\n\npublic class Dog extends Animal {\n}\n')
    expect(await errors(move(project, 'Animal.java', 'pets'))).toEqual([])
    const inner = projectOf({ 'A.java': 'package a;\npublic class A { public static int n; }\n', 'B.java': 'package b;\nimport static a.A.n;\nclass B { int m = n; }\n' })
    expect(() => move(inner, 'A.java', '')).toThrow("can't import from a class without a package")
  })

  it('moves several files together, and reports a member that is out of reach', async () => {
    const p = projectOf({ 'A.java': 'package a;\npublic class A { int n; }\n', 'B.java': 'package a;\nclass B { int m = new A().n; }\n' })
    const both = edit(p, (ws) => moveFiles(ws, p.files.map((f) => f.id), 'z'))
    expect(await errors(both)).toEqual([])
    expect(textOf(both, 'B.java')).toBe(textOf(p, 'B.java').replace('a;', 'z;'))
    expect((await errors(move(p, 'B.java', 'z'))).join()).toContain('n is not public in a.A')
  })

  it('keeps ids, positions, overrides and links, and the old folder', () => {
    let p = projectOf({ 'Car.java': 'package s;\nclass Car { Engine e; void f(Fuel x) {} }\n', 'Engine.java': 'package s;\npublic class Engine {}\n', 'Fuel.java': 'package s;\npublic class Fuel {}\n' })
    p = { ...p, layout: Object.fromEntries(p.classes.map((c, i) => [c.id, { x: i * 300, y: 7 }])), overrides: { [relation(p, 'Car', 'Engine').id]: { type: 'composition' } } }
    const out = move(move(p, 'Engine.java', 't'), 'Car.java', 'u')
    expect(out.layout).toEqual(p.layout)
    expect(out.overrides).toEqual(p.overrides)
    expect(lines(out)).toEqual(lines(p))
    expect(cls(out, 'Car').id).toBe(cls(p, 'Car').id)
    expect(move(out, 'Fuel.java', 'u').folders).toContain('s')
  })

  it('keeps Windows line endings, and a source root in the name', () => {
    const p = projectOf({ 'src/a/A.java': 'package a;\r\n\r\npublic class A {\r\n}\r\n', 'src/a/B.java': 'package a;\r\n\r\nclass B {\r\n    A a;\r\n}\r\n' })
    const out = move(p, 'src/a/A.java', 'b.c')
    expect(textOf(out, 'src/b/c/A.java')).toBe('package b.c;\r\n\r\npublic class A {\r\n}\r\n')
    expect(textOf(out, 'src/a/B.java')).toBe('package a;\r\n\r\nimport b.c.A;\r\n\r\nclass B {\r\n    A a;\r\n}\r\n')
    expect(movedName('A.java', 'a', 'b')).toBe('A.java')
    expect(movedName('src/A.java', '', 'b')).toBe('src/b/A.java')
    expect(pathOf('odd/A.java', 'a.b')).toBe('a/b/A.java')
  })
})

describe('renaming a folder', () => {
  const shop = () => projectOf({
    'Car.java': 'package com.shop;\nimport com.shop.model.*;\npublic class Car { Engine e; com.shop.model.Engine f; }\n',
    'Engine.java': 'package com.shop.model;\npublic class Engine {}\n',
    'Main.java': 'package app;\nimport com.shop.Car;\nimport com.shop.model.*;\nclass Main { Car c; Engine e; }\n',
  })

  it('takes everything inside along', async () => {
    const p = { ...shop(), folders: ['com.shop.empty', 'com.shopping'] }
    const out = edit(p, (ws) => renameFolder(ws, 'com.shop', 'org.store'))
    expect(await errors(out)).toEqual([])
    expect(textOf(out, 'Car.java')).toBe(textOf(p, 'Car.java').replaceAll('com.shop', 'org.store'))
    expect(textOf(out, 'Main.java')).toBe(textOf(p, 'Main.java').replaceAll('com.shop', 'org.store'))
    expect(out.folders.sort()).toEqual(['com', 'com.shopping', 'org.store', 'org.store.empty'])
    expect(sources(edit(out, (ws) => renameFolder(ws, 'org.store', 'com.shop')))).toEqual(sources(p))
  })

  it('refuses a name that exists', () => {
    expect(() => edit(shop(), (ws) => renameFolder(ws, 'com.shop.model', 'com.shop'))).toThrow('already a folder')
  })
})

describe('folders in a project', () => {
  it('opens a project from before folders, and keeps empty folders after that', () => {
    const { folders: _, ...old } = JSON.parse(projectToJson(syncFromCode(sampleProject())))
    const p = projectFromJson(JSON.stringify(old))
    expect(p.folders).toEqual([])
    expect(p.files.map((f) => f.name)).toEqual(sampleProject().files.map((f) => f.name))
    expect(projectFromJson(projectToJson({ ...p, folders: ['a.b'] })).folders).toEqual(['a.b'])
    expect(projectFromJson(JSON.stringify({ ...old, folders: ['a.b', 'a.b', '..', 'x/y', 3, 'class'] })).folders).toEqual(['a.b'])
  })

  it('puts a new block in the package it is given, also next to one with the same name', () => {
    const p = projectOf({ 'A.java': 'package a;\nclass A {}\n', 'C.java': 'package c;\nclass C {}\n' })
    const out = edit(p, (ws) => { addBlock(ws, 'class', 'A', true, 'b') })
    expect(out.files.at(-1)).toMatchObject({ name: 'A.java', text: 'package b;\n\npublic class A {\n}\n' })
  })

  it('finds errors in two files with one name, but does not build them', async () => {
    const two = { 'a/A.java': 'package a; public class A { int x = "s"; }', 'b/A.java': 'package b; public class A { a.A y; int z = true; }' }
    const found = (await javac).check(Object.entries(two).map(([name, text]) => ({ name, text })))
    expect(found.map((e) => e.file)).toEqual(['a/A.java', 'b/A.java'])
    expect((await run({ 'a/A.java': 'package a; public class A {}', 'b/A.java': 'package b; public class A {}' })).problems[0].message).toContain('a/A.java and b/A.java')
  })
})

it('keeps code compiling and blocks in place through random moves', async () => {
  let seed = 11
  const pick = <T>(list: readonly T[]): T => list[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % list.length]
  let p = syncFromCode(sampleProject())
  // Everything that packages keep apart has to be public.
  const open = (s: string) => s.replaceAll('protected ', 'public ').replaceAll('    void', '    public void')
  p = syncFromCode({ ...p, files: p.files.map((f) => ({ ...f, text: open(f.text) })) })
  p = edit(p, (ws) => moveFiles(ws, p.files.map((f) => f.id), 'a'))
  const [ids, links] = [p.classes.map((c) => c.id), lines(p)]
  for (let i = 0; i < 60; i++) {
    const file = pick(p.files)
    p = edit(p, (ws) => moveFiles(ws, [file.id], pick(['a', 'b', 'a.c', 'd.e'])))
    expect(p.classes.map((c) => c.id)).toEqual(ids)
    expect(lines(p)).toEqual(links)
    if (i % 6 === 0) expect(await errors(p), JSON.stringify(sources(p), null, 1)).toEqual([])
  }
})
