import { beforeAll, describe, expect, it } from 'vitest'
import { framesOf, showsFrames } from '../../src/canvas/frames'
import { diagramSvg } from '../../src/export/svg'
import { cls, projectOf, relationsOf } from './helpers'

const files = {
  'A.java': 'package shop;\nclass A { }', 'B.java': 'package shop.model;\nclass B { }', 'C.java': 'package shop.model.deep.er;\nclass C { }',
  'D.java': 'package other;\nclass D { }', 'E.java': 'class E { }',
}
const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 })

describe('package frames', () => {
  let p: ReturnType<typeof projectOf>
  let rects: Map<string, ReturnType<typeof box>>
  const id = (name: string) => cls(p, name).id
  beforeAll(() => {
    p = projectOf(files)
    rects = new Map([[id('A'), box(0, 0)], [id('B'), box(200, 0)], [id('C'), box(200, 200)], [id('D'), box(1000, 0)], [id('E'), box(0, 900)]])
  })

  it('go around their blocks and the frames inside them', () => {
    const frames = framesOf(p.classes, rects)
    expect(frames.map((f) => [f.name, f.label])).toEqual(expect.arrayContaining([['shop', 'shop'], ['shop.model', 'model'], ['shop.model.deep.er', 'deep.er'], ['other', 'other']]))
    expect(frames).toHaveLength(4)
    const [outer, middle, inner] = ['shop', 'shop.model', 'shop.model.deep.er'].map((n) => frames.find((f) => f.name === n)!)
    expect(inner.rect).toEqual({ x: 180, y: 156, width: 140, height: 114 })
    expect(middle.rect).toEqual({ x: 160, y: -44, width: 180, height: 334 })
    expect(outer.rect).toEqual({ x: -20, y: -88, width: 380, height: 398 })
    expect(new Set(outer.ids)).toEqual(new Set([id('A'), id('B'), id('C')]))
    expect(frames.indexOf(outer)).toBeLessThan(frames.indexOf(middle))
    expect(frames.indexOf(middle)).toBeLessThan(frames.indexOf(inner))
  })
  it('do not mistake a longer name for a package inside', () => {
    const q = projectOf({ 'A.java': 'package shop;\nclass A { }', 'B.java': 'package shopping;\nclass B { }' })
    const frames = framesOf(q.classes, new Map(q.classes.map((c, i) => [c.id, box(i * 500, 0)])))
    expect(frames.every((f) => f.ids.length === 1 && f.label === f.name)).toBe(true)
  })
  it('show by themselves only with several packages', () => {
    expect(showsFrames(null, p.classes)).toBe(true)
    expect(showsFrames(null, projectOf({ 'A.java': 'package a;\nclass A { }' }).classes)).toBe(false)
    expect(showsFrames(false, p.classes)).toBe(false)
  })
  it('are in the exported image only when they are on', () => {
    const layout = Object.fromEntries([...rects].map(([k, { x, y }]) => [k, { x, y }]))
    const image = (on: boolean) => diagramSvg(p.classes, relationsOf(p), layout, 'light', 'theme', on)
    expect(image(true).svg).toContain('>deep.er</text>')
    expect(image(false).svg).not.toContain('>deep.er</text>')
    expect(image(true).width).toBeGreaterThan(image(false).width)
  })
})
