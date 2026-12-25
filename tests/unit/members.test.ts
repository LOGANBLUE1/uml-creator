import { describe, expect, it } from 'vitest'
import {
  addBlock, addConstant, addField, addMethod, deleteBlocks, editField, editMethod, removeField, removeMethod, renameBlock,
  setAbstract,
} from '../../src/java/members'
import { ConfirmNeeded } from '../../src/java/workspace'
import { editProject } from '../../src/sync/edit'
import { cls, edit, lines, projectOf, textOf } from './helpers'

const plain = { isStatic: false, isAbstract: false }

describe('blocks', () => {
  it.each([
    ['class', 'public class X {\n}\n'], ['abstract', 'public abstract class X {\n}\n'], ['interface', 'public interface X {\n}\n'],
    ['enum', 'public enum X {\n}\n'], ['record', 'public record X() {\n}\n'],
  ] as const)('creates a valid %s', (kind, text) => {
    const p = edit(projectOf({}), (ws) => { addBlock(ws, kind, 'X', true) })
    expect(textOf(p, 'X.java')).toBe(text)
    expect(cls(p, 'X')).toMatchObject({ kind, stale: false })
    expect(p.layout[cls(p, 'X').id]).toBeDefined()
  })
  it('refuses bad and duplicate names', () => {
    const p = projectOf({ 'A.java': 'class A {}' })
    for (const name of ['A', '', '1x', 'a b', 'class']) expect(() => edit(p, (ws) => { addBlock(ws, 'class', name, true) })).toThrow()
  })
  it('renames a class everywhere it is used and nowhere else', () => {
    let p = projectOf({
      'Engine.java': 'package a;\n\n/** Engine docs stay. */\npublic class Engine {\n    static int count;\n    public Engine() { Engine.count++; }\n}\n',
      'Car.java': 'package b;\nimport a.Engine;\nimport java.util.*;\nclass Car {\n    List<Engine> all; // Engine\n    Engine Engine;\n    Object o = (Engine) make(Engine::new);\n    String s = "Engine";\n    int n() { int count = a.Engine.count; return Engine.count(); }\n}\n',
      'Other.java': 'class Box<Engine> { Engine item; <Car> Car f(Car c) { return c; } }',
    })
    const id = cls(p, 'Engine').id
    p.layout[id] = { x: 5, y: 7 }
    p = edit(p, (ws) => renameBlock(ws, cls(p, 'Engine'), 'Motor'))
    expect(textOf(p, 'Motor.java')).toBe('package a;\n\n/** Engine docs stay. */\npublic class Motor {\n    static int count;\n    public Motor() { Motor.count++; }\n}\n')
    // The field that is itself called Engine keeps its name, and so do its uses.
    expect(textOf(p, 'Car.java')).toBe('package b;\nimport a.Motor;\nimport java.util.*;\nclass Car {\n    List<Motor> all; // Engine\n    Motor Engine;\n    Object o = (Motor) make(Motor::new);\n    String s = "Engine";\n    int n() { int count = a.Motor.count; return Engine.count(); }\n}\n')
    expect(textOf(p, 'Other.java')).toBe('class Box<Engine> { Engine item; <Car> Car f(Car c) { return c; } }')
    expect(cls(p, 'Motor').id).toBe(id)
    expect(p.layout[id]).toEqual({ x: 5, y: 7 })
  })
  it('asks before deleting code and removes the file or only the class', () => {
    const p = projectOf({ 'A.java': 'class A {}', 'B.java': '/** B. */\nclass B {}\n\n/** C. */\nclass C {}\n' })
    expect(() => editProject(p, (ws) => deleteBlocks(ws, [cls(p, 'A')]))).toThrow(ConfirmNeeded)
    const q = edit(p, (ws) => deleteBlocks(ws, [cls(p, 'A'), cls(p, 'C')]))
    expect(q.files.map((f) => f.name)).toEqual(['B.java'])
    expect(textOf(q, 'B.java')).toBe('/** B. */\nclass B {}\n')
  })
  it('does not ask for a block that has no Java', () => {
    const p = edit(projectOf({}), (ws) => { addBlock(ws, 'class', 'A', false) })
    expect(editProject(p, (ws) => deleteBlocks(ws, [cls(p, 'A')])).project.files).toEqual([])
  })
  it('toggles abstract', () => {
    let p = projectOf({ 'A.java': 'public class A {}' })
    p = edit(p, (ws) => setAbstract(ws, cls(p, 'A'), true))
    expect(textOf(p, 'A.java')).toBe('public abstract class A {}')
    p = edit(p, (ws) => setAbstract(ws, cls(p, 'A'), false))
    expect(textOf(p, 'A.java')).toBe('public class A {}')
  })
})

describe('fields', () => {
  it('adds, edits and deletes', () => {
    let p = projectOf({ 'A.java': 'class A {\n    int x;\n\n    void f() { x = 1; }\n}\n' })
    p = edit(p, (ws) => addField(ws, cls(p, 'A'), '# names: List<String>', { ...plain, isStatic: true }))
    expect(textOf(p, 'A.java')).toBe('import java.util.List;\n\nclass A {\n    int x;\n    protected static List<String> names;\n\n    void f() { x = 1; }\n}\n')
    p = edit(p, (ws) => editField(ws, cls(p, 'A'), 0, '- total: long', plain))
    expect(textOf(p, 'A.java')).toContain('    private long total;\n    protected static')
    expect(textOf(p, 'A.java')).toContain('void f() { total = 1; }')
    p = edit(p, (ws) => editField(ws, cls(p, 'A'), 1, '~ names: List<String>', plain))
    expect(textOf(p, 'A.java')).toContain('\n    List<String> names;\n')
    p = edit(p, (ws) => removeField(ws, cls(p, 'A'), 'names'))
    expect(textOf(p, 'A.java')).toContain('{\n    private long total;\n\n    void f()')
  })
  it('renames a field across files by type, and uses this. when a local would hide it', () => {
    let p = projectOf({
      'A.java': 'class A { int n; A next; void set(int count) { n = count; this.n = 2; } int n(int n) { return n; } }',
      'B.java': 'class B { int n; A a; List<A> all; int f(A p, B q) { var v = all.get(0); for (A x : all) x.n++; return p.n + q.n + a.next.n + v.n + n + unknown().n; } }',
    })
    const result = editProject(p, (ws) => editField(ws, cls(p, 'A'), 0, '~ count: int', plain), true)
    p = result.project
    expect(textOf(p, 'A.java')).toBe('class A { int count; A next; void set(int count) { this.count = count; this.count = 2; } int n(int n) { return n; } }')
    expect(textOf(p, 'B.java')).toBe('class B { int n; A a; List<A> all; int f(A p, B q) { var v = all.get(0); for (A x : all) x.count++; return p.count + q.n + a.next.count + v.count + n + unknown().n; } }')
    expect(result.notices[0]).toMatch(/1 other use/)
  })
  it('splits a shared declaration when only one name changes type', () => {
    let p = projectOf({ 'A.java': 'class A {\n    private int a = 1, b = 2;\n}' })
    p = edit(p, (ws) => editField(ws, cls(p, 'A'), 0, '- a: long', plain))
    expect(textOf(p, 'A.java')).toBe('class A {\n    private int b = 2;\n    private long a = 1;\n}')
  })
  it('works on records, interfaces and enums', () => {
    let p = projectOf({ 'A.java': 'record R(@Id final int a) {\n}\ninterface I {\n}\nenum E {\n    P(1) { },\n    Q;\n}\n' })
    p = edit(p, (ws) => addField(ws, cls(p, 'R'), '- b: String', plain))
    p = edit(p, (ws) => editField(ws, cls(p, 'R'), 0, '- id: long', plain))
    p = edit(p, (ws) => addField(ws, cls(p, 'I'), '+ MAX: int', plain))
    p = edit(p, (ws) => addConstant(ws, cls(p, 'E'), 'Z'))
    expect(textOf(p, 'A.java')).toBe('record R(@Id final long id, String b) {\n}\ninterface I {\n    int MAX = 0;\n}\nenum E {\n    P(1) { },\n    Q,\n    Z;\n}\n')
  })
  it('refuses nonsense', () => {
    const p = projectOf({ 'A.java': 'class A { int x; }' })
    for (const text of ['x', 'x: int', 'y: int; int z', 'y: List<', '1: int', 'y: int = 3', 'y:']) {
      expect(() => edit(p, (ws) => addField(ws, cls(p, 'A'), text, plain)), text).toThrow()
    }
  })
})

describe('methods', () => {
  it('adds with a body that compiles', () => {
    let p = projectOf({ 'A.java': 'abstract class A {\n}\ninterface I {\n}\n' })
    p = edit(p, (ws) => addMethod(ws, cls(p, 'A'), '+ get(id: int, rest: String...): String', plain))
    p = edit(p, (ws) => addMethod(ws, cls(p, 'A'), '# go(): void', { isStatic: false, isAbstract: true }))
    p = edit(p, (ws) => addMethod(ws, cls(p, 'A'), 'A(id: int)', plain))
    p = edit(p, (ws) => addMethod(ws, cls(p, 'I'), 'run()', plain))
    expect(textOf(p, 'A.java')).toBe(
      'abstract class A {\n    public A(int id) {\n    }\n\n    public String get(int id, String... rest) {\n        return null;\n    }\n\n    protected abstract void go();\n}\ninterface I {\n    void run();\n}\n',
    )
  })
  it('edits the signature and never the body', () => {
    let p = projectOf({ 'A.java': 'class A {\n    /** Doc. */\n    @Deprecated public int f(final int a, String b) {\n        // keep  me\n        return a+b.length( );\n    }\n}\n' })
    p = edit(p, (ws) => editMethod(ws, cls(p, 'A'), 0, '# f(count: long, b: String): long', { ...plain, isStatic: true }))
    expect(textOf(p, 'A.java')).toBe('class A {\n    /** Doc. */\n    @Deprecated protected static long f(final long count, String b) {\n        // keep  me\n        return count+b.length( );\n    }\n}\n')
    p = edit(p, (ws) => editMethod(ws, cls(p, 'A'), 0, '# f(b: String, count: long, c: int): long', { ...plain, isStatic: true }))
    expect(textOf(p, 'A.java')).toContain('f(String b, final long count, int c) {')
  })
  it('renames a method with its overrides and calls, but not overloads', () => {
    let p = projectOf({
      'A.java': 'interface S { void speak(); }\nclass A implements S { public void speak() {} void speak(int n) { speak(); this.speak(1); } }\nclass B extends A { public void speak() { super.speak(); } }\nclass C { void speak() {} }',
      'U.java': 'class U { void f(S s, B b, C c) { s.speak(); b.speak(); b.speak(2); c.speak(); run(s::speak); } }',
    })
    p = edit(p, (ws) => editMethod(ws, cls(p, 'B'), 0, '+ talk(): void', plain))
    expect(textOf(p, 'A.java')).toBe('interface S { void talk(); }\nclass A implements S { public void talk() {} void speak(int n) { talk(); this.speak(1); } }\nclass B extends A { public void talk() { super.talk(); } }\nclass C { void speak() {} }')
    expect(textOf(p, 'U.java')).toBe('class U { void f(S s, B b, C c) { s.talk(); b.talk(); b.speak(2); c.speak(); run(s::talk); } }')
  })
  it('switches abstract on and off, asking before a body goes', () => {
    let p = projectOf({ 'A.java': 'abstract class A {\n    int f() {\n        return 1;\n    }\n}\n' })
    const on = (confirmed: boolean) => editProject(p, (ws) => editMethod(ws, cls(p, 'A'), 0, '~ f(): int', { isStatic: false, isAbstract: true }), confirmed)
    expect(() => on(false)).toThrow(ConfirmNeeded)
    p = on(true).project
    expect(textOf(p, 'A.java')).toBe('abstract class A {\n    abstract int f();\n}\n')
    p = edit(p, (ws) => editMethod(ws, cls(p, 'A'), 0, '~ f(): int', plain))
    expect(textOf(p, 'A.java')).toBe('abstract class A {\n    int f() {\n        return 0;\n    }\n}\n')
  })
  it('deletes only the chosen method', () => {
    let p = projectOf({ 'A.java': 'class A {\n    void a() {}\n\n    /** B. */\n    void b() {} // tail\n\n    void c() {}\n}\n' })
    p = edit(p, (ws) => removeMethod(ws, cls(p, 'A'), 1))
    expect(textOf(p, 'A.java')).toBe('class A {\n    void a() {}\n\n    void c() {}\n}\n')
  })
})

it('leaves everything unchanged when an edit fails halfway', () => {
  const p = projectOf({ 'A.java': 'class A { }' })
  const before = JSON.stringify(p)
  expect(() => edit(p, (ws) => { addField(ws, cls(p, 'A'), 'a: int', plain); addField(ws, cls(p, 'A'), 'b: <', plain) })).toThrow()
  expect(JSON.stringify(p)).toBe(before)
  expect(lines(p)).toEqual([])
})
