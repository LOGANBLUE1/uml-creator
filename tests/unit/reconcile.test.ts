import { describe, expect, it } from 'vitest'
import { fieldRelationId } from '../../src/java/infer'
import { syntaxErrors, withTree } from '../../src/java/parser'
import { syncFromCode } from '../../src/sync/reconcile'
import { cls, lines, projectOf, retype } from './helpers'

const FULL = `import java.util.List;

public class Car extends Vehicle {
    private final List<Wheel> wheels = new ArrayList<>();
    private Engine engine;

    public Car(Engine engine) {
        this.engine = engine;
    }

    public String name() { return "car"; }
}

class Wheel { int size; }
`

describe('half-typed code', () => {
  it('keeps every known class at every prefix of a file being retyped', () => {
    let p = projectOf({ 'Car.java': FULL, 'Engine.java': 'class Engine {}', 'Vehicle.java': 'class Vehicle {}' })
    const ids = p.classes.map((c) => c.id).sort()
    const from = FULL.indexOf('private final')
    const to = FULL.indexOf('class Wheel')
    for (let i = from; i < to; i++) {
      const text = FULL.slice(0, i) + FULL.slice(to)
      p = retype(p, 'Car.java', text)
      const missing = ids.filter((id) => !p.classes.some((c) => c.id === id))
      expect(missing, `after ${JSON.stringify(text.slice(Math.max(0, i - 30), i))}`).toEqual([])
      expect(p.classes).toHaveLength(ids.length)
    }
    p = retype(p, 'Car.java', FULL)
    expect(p.classes.map((c) => c.id).sort()).toEqual(ids)
    expect(p.classes.some((c) => c.stale)).toBe(false)
  })

  it('marks the broken class, keeps its last state and still updates its neighbour', () => {
    let p = projectOf({ 'A.java': 'class A { int x; }\nclass B { int y; }' })
    p = retype(p, 'A.java', 'class A { int x; int }\nclass B { int y; int z; }')
    expect(cls(p, 'A')).toMatchObject({ stale: true, fields: [{ name: 'x' }] })
    expect(cls(p, 'B')).toMatchObject({ stale: false, fields: [{ name: 'y' }, { name: 'z' }] })
    p = retype(p, 'A.java', 'class A { int x; int w; }\nclass B { int y; }')
    expect(cls(p, 'A')).toMatchObject({ stale: false, fields: [{ name: 'x' }, { name: 'w' }] })
  })

  it('keeps lines when a brace is missing', () => {
    let p = projectOf({ 'A.java': 'class A { B b; void f() { } }\nclass B { }' })
    p = retype(p, 'A.java', 'class A { B b; void f() {  }\nclass B { }')
    expect(p.classes.map((c) => c.path)).toEqual(['A', 'B'])
    expect(lines(p)).toEqual(['A association B 1'])
  })

  it('shows a best effort block for a file that was never valid', () => {
    const p = projectOf({ 'A.java': 'class A { int x; int }' })
    expect(cls(p, 'A')).toMatchObject({ stale: true, partial: true, fields: [{ name: 'x' }] })
  })

  it('reports where the error is', () => {
    expect(withTree('class A { int x }', syntaxErrors)).toEqual([{ start: 15, end: 16, message: "Expected ';'" }])
  })

  it('survives an empty file and garbage', () => {
    let p = projectOf({ 'A.java': 'class A {}' })
    for (const text of ['}}}}', 'class', '"', '/*', '\u0000', 'class A', '@', 'class A {}']) p = retype(p, 'A.java', text)
    expect(p.classes.map((c) => c.name)).toEqual(['A'])
  })
})

describe('identity', () => {
  it('keeps the id and links when a class is renamed letter by letter', () => {
    let p = projectOf({ 'Car.java': 'class Car { Engine engine; }', 'Engine.java': 'class Engine { int power; }' })
    const id = cls(p, 'Engine').id
    for (const name of ['Engin', 'Engi', 'Eng', 'En', 'E', 'M', 'Mo', 'Mot', 'Moto', 'Motor']) {
      p = retype(p, 'Engine.java', `class ${name} { int power; }`)
      expect(cls(p, name).id).toBe(id)
      expect(lines(p)).toEqual([`Car association ${name} 1`])
    }
    p = retype(p, 'Car.java', 'class Car { Motor engine; }')
    expect(cls(p, 'Motor').aliases).toEqual([])
  })

  it('matches renames by members when several classes change', () => {
    let p = projectOf({ 'A.java': 'class A { int a; } class B { int b; }' })
    const [a, b] = [cls(p, 'A').id, cls(p, 'B').id]
    p = retype(p, 'A.java', 'class B2 { int b; } class A2 { int a; }')
    expect([cls(p, 'A2').id, cls(p, 'B2').id]).toEqual([a, b])
  })

  it('gives a class its old id when it is commented out and back in', () => {
    let p = projectOf({ 'A.java': 'class A {}\nclass B {}' })
    const id = cls(p, 'B').id
    p = retype(p, 'A.java', 'class A {}\n// class B {}')
    expect(p.classes).toHaveLength(1)
    p = retype(p, 'A.java', 'class A {}\nclass B {}')
    expect(cls(p, 'B').id).toBe(id)
  })

  it('does not touch classes whose meaning did not change', () => {
    const p = projectOf({ 'A.java': 'class A { int x; }\nclass B { }' })
    const q = retype(p, 'A.java', '// note\nclass A { int x; }\nclass B { }')
    expect(q.classes[0]).toBe(p.classes[0])
  })

  it('keeps a type override through re-parsing and a field rename', () => {
    let p = projectOf({ 'A.java': 'class A { B b; } class B {}' })
    p.overrides = { [fieldRelationId(cls(p, 'A').id, 'b')]: { type: 'composition' } }
    p = retype(p, 'A.java', 'class A { B b; int n; } class B {}')
    expect(lines(p)).toEqual(['A composition B 1'])
    p = retype(p, 'A.java', 'class A { B part; int n; } class B {}')
    expect(lines(p)).toEqual(['A composition B 1'])
  })

  it('returns the same project when nothing changed', () => {
    const p = projectOf({ 'A.java': 'class A {}' })
    expect(syncFromCode(p)).toBe(p)
  })
})
