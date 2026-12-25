import { describe, expect, it } from 'vitest'
import { addLink, changeLinkType, deleteLink, flipLink, setLinkEnd } from '../../src/java/links'
import { ConfirmNeeded } from '../../src/java/workspace'
import type { RelationType } from '../../src/model/types'
import { editProject } from '../../src/sync/edit'
import { cls, edit, lines, projectOf, relation, relationsOf, retype, textOf } from './helpers'

const link = (files: Record<string, string>, from: string, to: string, type: RelationType, options = {}) => {
  const p = projectOf(files)
  return edit(p, (ws) => addLink(ws, cls(p, from), cls(p, to), type, options))
}

describe('drawing lines', () => {
  it('adds extends and leaves the rest of the file alone', () => {
    const dog = `// Dogs.\npackage zoo;\n\n/** A dog. */\npublic class Dog  implements Pet{\n\tint  age ; // odd   spacing\n\n  void bark( ) { /* woof */ }\n}\n`
    const p = link({ 'Dog.java': dog, 'Animal.java': 'package zoo;\nclass Animal {}', 'Pet.java': 'package zoo; interface Pet {}' }, 'Dog', 'Animal', 'inheritance')
    expect(textOf(p, 'Dog.java')).toBe(dog.replace('class Dog', 'class Dog extends Animal'))
    expect(lines(p)).toContain('Dog inheritance Animal')
  })
  it.each([
    ['class A<T extends Foo> { }', 'inheritance', 'class A<T extends Foo> extends B { }'],
    ['class A { }', 'composition', 'class A {\n    private B b = new B();\n}'],
    ['class A { }', 'association', 'class A {\n    private B b;\n}'],
    ['class A { int x; }', 'association', 'class A { int x; private B b; }'],
    ['class A {int x;}', 'association', 'class A {int x; private B b; }'],
    ['class A {}', 'aggregation', 'class A {\n    private B b;\n\n    public A(B b) {\n        this.b = b;\n    }\n}'],
    ['class A {\n  int x; // count\n\n  void f() {}\n}', 'association', 'class A {\n  int x; // count\n  private B b;\n\n  void f() {}\n}'],
    ['class A {\n\tvoid f() {}\n}', 'association', 'class A {\n\tprivate B b;\n\n\tvoid f() {}\n}'],
    [
      'class A {\n  int x;\n\n  A(int x) {\n    this.x = x;\n  }\n}', 'aggregation',
      'class A {\n  int x;\n  private B b;\n\n  A(int x, B b) {\n    this.x = x;\n    this.b = b;\n  }\n}',
    ],
    ['record A(int x) { }', 'aggregation', 'record A(int x, B b) { }'],
    ['enum A { X, Y }', 'association', 'enum A { X, Y; private B b; }'],
    ['enum A {\n    X,\n    Y // last\n}', 'association', 'enum A {\n    X,\n    Y; // last\n\n    private B b;\n}'],
    ['enum A {\n    X;\n}', 'association', 'enum A {\n    X;\n\n    private B b;\n}'],
  ] as [string, RelationType, string][])('edits %j for %s', (before, type, after) => {
    const p = link({ 'A.java': before, 'B.java': 'class B {}' }, 'A', 'B', type)
    expect(textOf(p, 'A.java')).toBe(after)
    expect(relation(p, 'A', 'B').type).toBe(type)
  })
  it('uses a list with imports for many', () => {
    const p = link({ 'Car.java': 'package a;\n\npublic class Car {\n}\n', 'Wheel.java': 'package b;\npublic class Wheel {}' }, 'Car', 'Wheel', 'composition', { targetMultiplicity: '1..*' })
    expect(textOf(p, 'Car.java')).toBe(
      'package a;\n\nimport b.Wheel;\nimport java.util.ArrayList;\nimport java.util.List;\n\npublic class Car {\n    private List<Wheel> wheels = new ArrayList<>();\n}\n',
    )
    expect(relation(p, 'Car', 'Wheel')).toMatchObject({ type: 'composition', targetMultiplicity: '1..*', targetRole: 'wheels' })
  })
  it('adds to existing extends and implements lists', () => {
    const files = { 'A.java': 'interface A extends B {}\nclass C implements B {}', 'B.java': 'interface B {}\ninterface D {}' }
    expect(textOf(link(files, 'A', 'D', 'inheritance'), 'A.java')).toContain('interface A extends B, D {}')
    expect(textOf(link(files, 'C', 'D', 'realization'), 'A.java')).toContain('class C implements B, D {}')
  })
  it('keeps composition when the part cannot be created', () => {
    const p = link({ 'A.java': 'class A { }', 'B.java': 'abstract class B {}' }, 'A', 'B', 'composition')
    expect(textOf(p, 'A.java')).toContain('private B b;')
    expect(relation(p, 'A', 'B').type).toBe('composition')
  })
  it('keeps a dependency on the diagram only', () => {
    const p = link({ 'A.java': 'class A { }', 'B.java': 'class B {}' }, 'A', 'B', 'dependency')
    expect(textOf(p, 'A.java')).toBe('class A { }')
    expect(lines(p)).toEqual(['A dependency B'])
    expect(lines(retype(p, 'A.java', 'class A { int x; }'))).toEqual(['A dependency B'])
  })
  it('keeps Windows line endings', () => {
    const p = link({ 'A.java': 'class A {\r\n    int x;\r\n}\r\n', 'B.java': 'class B {}' }, 'A', 'B', 'association')
    expect(textOf(p, 'A.java')).toBe('class A {\r\n    int x;\r\n    private B b;\r\n}\r\n')
  })
  it('puts imports after a licence header', () => {
    const p = link({ 'A.java': '/* Licence */\n\n/** Doc. */\nclass A {\n}\n', 'B.java': 'class B {}' }, 'A', 'B', 'association', { targetMultiplicity: '0..*' })
    expect(textOf(p, 'A.java')).toBe('/* Licence */\n\nimport java.util.List;\n\n/** Doc. */\nclass A {\n    private List<B> bs;\n}\n')
  })
})

describe('invalid lines', () => {
  const files = {
    'A.java': `class Animal {} class Dog extends Animal {} class Puppy extends Dog {} interface Pet {} interface Toy extends Pet {}
      enum Color { RED } record Point(int x) {} final class Leaf {} class Broken { int }`,
  }
  it.each([
    ['Dog', 'Leaf', 'inheritance', /already extends Animal/], ['Animal', 'Puppy', 'inheritance', /cycle/],
    ['Pet', 'Toy', 'inheritance', /cycle/], ['Animal', 'Animal', 'inheritance', /itself/], ['Animal', 'Leaf', 'inheritance', /final/],
    ['Animal', 'Color', 'inheritance', /an enum/], ['Color', 'Animal', 'inheritance', /can't extend a class/],
    ['Animal', 'Pet', 'inheritance', /Use realization/], ['Pet', 'Animal', 'inheritance', /only extend another interface/],
    ['Animal', 'Dog', 'realization', /not an interface/], ['Toy', 'Pet', 'realization', /use inheritance/],
    ['Pet', 'Animal', 'association', /instance fields/], ['Dog', 'Animal', 'dependency', /stronger link/],
    ['Color', 'Animal', 'aggregation', /enum/], ['Broken', 'Animal', 'association', /syntax error/],
  ] as [string, string, RelationType, RegExp][])('refuses %s to %s as %s', (from, to, type, why) => {
    const p = projectOf(files)
    expect(() => edit(p, (ws) => addLink(ws, cls(p, from), cls(p, to), type))).toThrow(why)
  })
})

describe('changing lines', () => {
  const car = 'class Car {\n    private Engine engine;\n\n    Car(Engine engine) {\n        this.engine = engine;\n    }\n\n    Engine getEngine() { return engine; }\n}\n'
  const files = { 'Car.java': car, 'Engine.java': 'class Engine {}' }

  it('overrides the type without touching the code', () => {
    let p = projectOf(files)
    p = edit(p, (ws) => changeLinkType(ws, relation(p, 'Car', 'Engine'), 'composition'))
    expect(textOf(p, 'Car.java')).toBe(car)
    p = retype(p, 'Car.java', `${car}// more`)
    expect(relation(p, 'Car', 'Engine')).toMatchObject({ type: 'composition', overridden: true })
    p = edit(p, (ws) => changeLinkType(ws, relation(p, 'Car', 'Engine'), 'aggregation'))
    expect(p.overrides).toEqual({})
  })
  it('turns a field into a list and back', () => {
    let p = projectOf(files)
    p = edit(p, (ws) => setLinkEnd(ws, relation(p, 'Car', 'Engine'), 'targetMultiplicity', '0..*'))
    expect(textOf(p, 'Car.java')).toBe(`import java.util.List;\n\n${car.replace('private Engine', 'private List<Engine>').replace('Car(Engine', 'Car(List<Engine>').replace('Engine getEngine', 'List<Engine> getEngine')}`)
    p = edit(p, (ws) => setLinkEnd(ws, relation(p, 'Car', 'Engine'), 'targetMultiplicity', '1'))
    expect(textOf(p, 'Car.java')).toBe(`import java.util.List;\n\n${car}`)
  })
  it('drops a multiplicity override when the code switches between one and many', () => {
    let p = projectOf(files)
    p = edit(p, (ws) => setLinkEnd(ws, relation(p, 'Car', 'Engine'), 'targetMultiplicity', '0..1'))
    expect(relation(p, 'Car', 'Engine').targetMultiplicity).toBe('0..1')
    p = retype(p, 'Car.java', 'class Car { List<Engine> engine; }')
    expect(relation(p, 'Car', 'Engine').targetMultiplicity).toBe('0..*')
  })
  it('renames the field when the role changes', () => {
    let p = projectOf(files)
    p = edit(p, (ws) => setLinkEnd(ws, relation(p, 'Car', 'Engine'), 'targetRole', 'motor'))
    expect(textOf(p, 'Car.java')).toBe('class Car {\n    private Engine motor;\n\n    Car(Engine engine) {\n        this.motor = engine;\n    }\n\n    Engine getEngine() { return motor; }\n}\n')
  })
  it('deletes the field, its assignment and its parameter after asking', () => {
    const p = projectOf(files)
    const act = (confirmed: boolean) => editProject(p, (ws) => deleteLink(ws, relation(p, 'Car', 'Engine')), confirmed)
    expect(() => act(false)).toThrow(ConfirmNeeded)
    expect(textOf(act(true).project, 'Car.java')).toBe('class Car {\n    Car() {\n    }\n\n    Engine getEngine() { return engine; }\n}\n')
  })
  it('undoes its own aggregation exactly, apart from the constructor', () => {
    let p = projectOf({ 'A.java': 'class A {\n    int x;\n\n    A(int x) {\n        this.x = x;\n    }\n}\n', 'B.java': 'class B {}' })
    const before = textOf(p, 'A.java')
    p = edit(p, (ws) => addLink(ws, cls(p, 'A'), cls(p, 'B'), 'aggregation'))
    p = edit(p, (ws) => deleteLink(ws, relation(p, 'A', 'B')))
    expect(textOf(p, 'A.java')).toBe(before)
  })
  it('flips inheritance', () => {
    let p = projectOf({ 'A.java': 'class A extends B {}', 'B.java': 'class B {}' })
    p = edit(p, (ws) => flipLink(ws, relation(p, 'A', 'B')))
    expect([textOf(p, 'A.java'), textOf(p, 'B.java')]).toEqual(['class A {}', 'class B extends A {}'])
  })
  it('converts inheritance to composition', () => {
    let p = projectOf({ 'A.java': 'class A extends B {\n}', 'B.java': 'class B {}' })
    p = edit(p, (ws) => changeLinkType(ws, relation(p, 'A', 'B'), 'composition'))
    expect(textOf(p, 'A.java')).toBe('class A {\n    private B b = new B();\n}')
  })
  it('hides a dependency that comes from code', () => {
    let p = projectOf({ 'A.java': 'class A { void f(B b) {} } class B {}' })
    p = edit(p, (ws) => deleteLink(ws, relation(p, 'A', 'B')))
    expect(lines(p)).toEqual([])
    p = edit(p, (ws) => addLink(ws, cls(p, 'A'), cls(p, 'B'), 'dependency'))
    expect(lines(p)).toEqual(['A dependency B'])
  })
  it('removes one entry from an implements list', () => {
    let p = projectOf({ 'A.java': 'class A implements B, C<X>, D {} interface B {} interface C<T> {} interface D {}' })
    p = edit(p, (ws) => deleteLink(ws, relation(p, 'A', 'C')))
    expect(textOf(p, 'A.java')).toContain('class A implements B, D {}')
  })
  it('refuses to turn a field into a second extends', () => {
    const p = projectOf({ 'A.java': 'class A extends B { B b; } class B {}' })
    const field = relationsOf(p).find((r) => r.field)!
    expect(() => edit(p, (ws) => changeLinkType(ws, field, 'inheritance'))).toThrow(/already extends/)
  })
  it('does not let a class create itself', () => {
    const p = link({ 'A.java': 'class A { }' }, 'A', 'A', 'composition')
    expect(textOf(p, 'A.java')).not.toContain('new A()')
    expect(relation(p, 'A', 'A').type).toBe('composition')
  })
})
