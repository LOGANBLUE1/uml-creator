import { describe, expect, it } from 'vitest'
import { projectFromJson, projectToJson } from '../../src/export/json'
import { renameBlock } from '../../src/java/members'
import type { Project } from '../../src/model/types'
import { followNames, linkNames } from '../../src/sync/follow'
import { syncFromCode } from '../../src/sync/reconcile'
import { cls, edit, projectOf } from './helpers'

/** Type each text in turn into the first file, without a pause long enough to rename it. */
function type(p: Project, ...texts: string[]): Project {
  const { id } = p.files[0]
  for (const text of texts) {
    const typed = { ...p, files: p.files.map((f) => (f.id === id ? { ...f, text } : f)) }
    p = linkNames(p, syncFromCode(typed, new Set([id])), new Set([id]))
  }
  return p
}
const names = (p: Project) => followNames(p).project.files.map((f) => f.name)

describe('a file named after its class', () => {
  it('follows a new class name', () => {
    const p = projectOf({ 'a.java': 'class a { int n; }' })
    const out = followNames(type(p, 'class b { int n; }')).project
    expect(out.files[0]).toEqual({ ...p.files[0], text: 'class b { int n; }', name: 'b.java' })
    expect(cls(out, 'b').id).toBe(cls(p, 'a').id)
  })

  it('follows through an empty name, a syntax error and an empty file', () => {
    const p = projectOf({ 'a.java': 'class a { }' })
    const gone = type(p, 'class  { }')
    expect(names(gone)).toEqual(['a.java'])
    expect(names(type(gone, 'class E { }', 'class En { }', 'class Engine {', 'class Engine { }'))).toEqual(['Engine.java'])
    expect(names(type(p, '', 'cla', 'class New { }'))).toEqual(['New.java'])
    expect(type(p, 'class b { }', 'class a { }').files[0]).not.toHaveProperty('follows')
  })

  it('handles a change of case, a folder and a package', () => {
    expect(names(type(projectOf({ 'Car.java': 'class Car { }' }), 'class CAR { }'))).toEqual(['CAR.java'])
    expect(names(type(projectOf({ 'src/p/Car.java': 'package p; class Car { }' }), 'package p; class Bus { }'))).toEqual(['src/p/Bus.java'])
  })

  it('follows only the type that had the name', () => {
    const p = projectOf({ 'A.java': 'class A { int a; class In { int i; } }\nclass Helper { int h; }' })
    expect(names(type(p, 'class A { int a; class In { int i; } }\nclass Other { int h; }'))).toEqual(['A.java'])
    expect(names(type(p, 'class A { int a; class New { int i; } }\nclass Helper { int h; }'))).toEqual(['A.java'])
    expect(names(type(p, 'class B { int a; class In { int i; } }\nclass Helper { int h; }'))).toEqual(['B.java'])
  })

  it('leaves a file alone that never matched', () => {
    expect(names(type(projectOf({ 'stuff.java': 'class A { }' }), 'class B { }'))).toEqual(['stuff.java'])
    expect(names(type(projectOf({ 'a.java': 'class A { }' }), 'class B { }'))).toEqual(['a.java'])
  })

  it('waits while the name is taken in its folder, also after a reload', () => {
    const p = projectOf({ 'a.java': 'class a { }', 'b.java': 'class x { }', 'c.java': 'package q; class c { }' })
    const taken = type(p, 'class b { }')
    expect(followNames(taken).clashes.map((c) => c.wanted)).toEqual(['b.java'])
    expect(names(taken)).toEqual(['a.java', 'b.java', 'c.java'])
    const again = projectFromJson(projectToJson(taken))
    expect(names({ ...again, files: again.files.filter((f) => f.name !== 'b.java') })).toEqual(['b.java', 'c.java'])
    expect(names(type(taken, 'class c { }'))).toEqual(['c.java', 'b.java', 'c.java'])
  })

  it('has the same rules on the diagram', () => {
    const p = projectOf({ 'a.java': 'class a { }', 'b.java': 'class x { }' })
    expect(edit(p, (ws) => renameBlock(ws, cls(p, 'a'), 'd')).files[0].name).toBe('d.java')
    expect(edit(p, (ws) => renameBlock(ws, cls(p, 'a'), 'b')).files[0].name).toBe('a.java')
  })
})
