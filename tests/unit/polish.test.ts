import { afterEach, describe, expect, it } from 'vitest'
import { align, distribute } from '../../src/canvas/arrange'
import { blockOf, setBlockView } from '../../src/canvas/block'
import { duplicateBlock, memberStart } from '../../src/java/members'
import { parseFile } from '../../src/java/parser'
import { score } from '../../src/ui/match'
import { cls, projectOf as project } from './helpers'
import { editProject } from '../../src/sync/edit'

const rect = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height })

describe('lining up', () => {
  it('aligns edges and middles', () => {
    const rects = { a: rect(0, 0), b: rect(30, 100, 200) }
    expect(align(rects, 'left')).toEqual({ a: { x: 0, y: 0 }, b: { x: 0, y: 100 } })
    expect(align(rects, 'right')).toEqual({ a: { x: 130, y: 0 }, b: { x: 30, y: 100 } })
    expect(align(rects, 'center')).toEqual({ a: { x: 65, y: 0 }, b: { x: 15, y: 100 } })
    expect(align(rects, 'bottom').a.y).toBe(100)
  })
  it('spreads blocks evenly, and apart when they overlap', () => {
    expect(distribute({ a: rect(0, 0), c: rect(500, 9), b: rect(110, 5) }, 'x')).toEqual({ a: { x: 0, y: 0 }, b: { x: 250, y: 5 }, c: { x: 500, y: 9 } })
    expect(distribute({ a: rect(0, 0), b: rect(10, 0), c: rect(20, 0) }, 'x').c.x).toBe(240)
  })
})

describe('search', () => {
  it('puts the best match first', () => {
    const names = ['Reorder', 'OrderService', 'Order', 'PreOrder', 'Loader']
    const sorted = names.filter((n) => score('order', n) > 0).sort((a, b) => score('order', b) - score('order', a))
    expect(sorted).toEqual(['Order', 'OrderService', 'PreOrder', 'Reorder'])
  })
  it('knows capitals, loose letters and several words', () => {
    expect(score('os', 'OrderService')).toBeGreaterThan(3)
    expect(score('ordsrv', 'OrderService')).toBeGreaterThan(0)
    expect(score('export zip', 'Export Java (ZIP)')).toBeGreaterThan(0)
    expect(score('xyz', 'OrderService')).toBe(0)
  })
})

describe('duplicate', () => {
  const copy = (files: Record<string, string>, path: string, name: string) => {
    const before = project(files)
    const { project: after } = editProject(before, (ws) => { duplicateBlock(ws, cls(before, path), name) })
    return { before, after, text: after.files.at(-1)!.text, name: after.files.at(-1)!.name }
  }
  it('copies the class with its comments, imports and own references', () => {
    const { before, after, text, name } = copy({
      'Car.java': 'package shop;\n\nimport java.util.List;\n\nclass Other { Car c; }\n\n/** A car. Not Car. */\n@Deprecated\npublic class Car implements Comparable<Car> {\n    private List<Car> parts; // Car\n    static Car last;\n    Car() { last = this; }\n    static class Part { Car owner; }\n    public int compareTo(Car o) { return new Car().compareTo(o); }\n}\n',
    }, 'Car', 'CarCopy')
    expect(name).toBe('CarCopy.java')
    expect(text).toBe('package shop;\n\nimport java.util.List;\n\n/** A car. Not Car. */\n@Deprecated\npublic class CarCopy implements Comparable<CarCopy> {\n    private List<CarCopy> parts; // Car\n    static CarCopy last;\n    CarCopy() { last = this; }\n    static class Part { CarCopy owner; }\n    public int compareTo(CarCopy o) { return new CarCopy().compareTo(o); }\n}\n')
    expect(after.files[0]).toEqual(before.files[0])
    expect(after.classes.map((c) => c.path)).toEqual(expect.arrayContaining(['Car', 'CarCopy', 'CarCopy.Part']))
  })
  it('refuses a nested class and a taken name', () => {
    expect(() => copy({ 'A.java': 'class A { class B { } }' }, 'A.B', 'C')).toThrow('inside another class')
    expect(() => copy({ 'A.java': 'class A { }', 'B.java': 'class B { }' }, 'A', 'B')).toThrow('already a type')
  })
})

describe('hidden compartments', () => {
  afterEach(() => setBlockView({ fields: true, methods: true }))
  it('makes blocks smaller and leaves the model alone', () => {
    const c = cls(project({ 'A.java': 'class A { int n; void run() { } }' }), 'A')
    const full = blockOf(c)
    setBlockView({ fields: false, methods: true })
    expect(blockOf(c).height).toBe(full.height - full.fieldsHeight)
    expect(blockOf(c).fields).toEqual([])
    setBlockView({ fields: false, methods: false })
    expect(blockOf(c).height).toBe(full.headerHeight)
    expect(c.fields).toHaveLength(1)
  })
})

it('finds members in the source', () => {
  const text = 'class A { int a, b; A() { } void run() { } }\nenum E { X, Y }'
  const { classes } = parseFile('polish', text)
  const at = (part: 'field' | 'method' | 'constant', index: number, c = 0) => text.slice(memberStart(classes[c], part, index)).split(/\W/)[0]
  expect([at('field', 1), at('method', 1), at('constant', 1, 1)]).toEqual(['b', 'run', 'Y'])
})
