import { describe, expect, it } from 'vitest'
import { projectFromJson, projectToJson } from '../../src/export/json'
import { dataKey, freeName, listProjects, migrate, nameProject, OLD_KEY, readProject, removeProject, writeProject } from '../../src/projects'
import { sampleProject } from '../../src/sync/samples'

/** Storage with a limit, like the browser's. */
function memory(limit = Infinity) {
  const map = new Map<string, string>()
  const size = () => [...map].reduce((n, [k, v]) => n + k.length + v.length, 0)
  const storage: Storage = {
    get length() { return map.size },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      const old = map.get(k)
      map.set(k, v)
      if (size() <= limit) return
      if (old === undefined) map.delete(k)
      else map.set(k, old)
      throw new DOMException('full', 'QuotaExceededError')
    },
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  }
  return { storage, all: () => Object.fromEntries(map), limit: (n: number) => { limit = n } }
}

const OLD = projectToJson({
  ...sampleProject(), layout: { a: { x: 12, y: 34 } }, overrides: { 'field:a:driver': { type: 'composition' } },
  links: [{ id: 'l', from: 'a', to: 'b', sourceMultiplicity: '', targetMultiplicity: '1', sourceRole: '', targetRole: 'x' }],
})

describe('the project from before there were several', () => {
  it('becomes the first project with everything in it, and stays as a fallback', () => {
    const { storage } = memory()
    storage.setItem(OLD_KEY, OLD)
    expect(migrate(storage)).toBe('done')
    expect(listProjects(storage)).toEqual([{ id: 'first', name: 'My project' }])
    expect(readProject(storage, 'first')).toBe(OLD)
    expect(storage.getItem(OLD_KEY)).toBe(OLD)
    const p = projectFromJson(readProject(storage, 'first')!)
    expect([p.layout, p.overrides, p.links]).toEqual([JSON.parse(OLD).layout, JSON.parse(OLD).overrides, JSON.parse(OLD).links])
  })

  it('is not migrated twice, also after edits, a rename or a delete', () => {
    const { storage, all } = memory()
    storage.setItem(OLD_KEY, OLD)
    migrate(storage)
    const once = all()
    expect(migrate(storage)).toBe('nothing')
    expect(all()).toEqual(once)
    writeProject(storage, { id: 'first', name: 'x' }, '{"newer":1}')
    nameProject(storage, { id: 'first', name: 'Cars' })
    expect(migrate(storage)).toBe('nothing')
    expect(readProject(storage, 'first')).toBe('{"newer":1}')
    expect(listProjects(storage)).toEqual([{ id: 'first', name: 'Cars' }])
    removeProject(storage, 'first')
    migrate(storage)
    expect(listProjects(storage)).toEqual([])
    expect(storage.getItem(OLD_KEY)).toBe(OLD)
  })

  it('survives an interruption at every step', () => {
    const { storage: full, all } = memory()
    full.setItem(OLD_KEY, OLD)
    migrate(full)
    const keys = Object.keys(all())
    for (let n = 1; n < keys.length; n++) {
      const { storage } = memory()
      for (const k of keys.slice(0, n)) storage.setItem(k, all()[k])
      migrate(storage)
      expect(listProjects(storage)).toEqual([{ id: 'first', name: 'My project' }])
      expect(readProject(storage, 'first')).toBe(OLD)
    }
    // Newer work under the new key is never replaced by the old text.
    const { storage } = memory()
    storage.setItem(OLD_KEY, OLD)
    storage.setItem(dataKey('first'), '{"newer":1}')
    migrate(storage)
    expect(readProject(storage, 'first')).toBe('{"newer":1}')
  })

  it('stays in its place when there is no room for a copy, and can still be saved', () => {
    const { storage } = memory(OLD.length + 300)
    storage.setItem(OLD_KEY, OLD)
    expect(migrate(storage)).toBe('done')
    expect(readProject(storage, 'first')).toBe(OLD)
    writeProject(storage, { id: 'first', name: 'My project' }, `${OLD} `)
    expect(migrate(storage)).toBe('nothing')
    expect(readProject(storage, 'first')).toBe(`${OLD} `)
    expect(listProjects(storage)).toHaveLength(1)
    removeProject(storage, 'first')
    expect(storage.getItem(OLD_KEY)).toBe(null)
  })

  it('is kept when it is damaged, and reported once', () => {
    const { storage } = memory()
    storage.setItem(OLD_KEY, '{"files": 3')
    expect(migrate(storage)).toBe('damaged')
    expect(migrate(storage)).toBe('nothing')
    expect(listProjects(storage)).toEqual([])
    expect([storage.getItem(OLD_KEY), storage.getItem(`${OLD_KEY}.damaged`)]).toEqual(['{"files": 3', '{"files": 3'])
  })

  it('does not lose what an older tab saves later', () => {
    const { storage } = memory()
    storage.setItem(OLD_KEY, OLD)
    migrate(storage)
    storage.setItem(OLD_KEY, `${OLD}\n`)
    migrate(storage)
    expect(listProjects(storage).map((p) => p.name)).toEqual(['My project', 'My project 2'])
    expect(readProject(storage, 'first')).toBe(OLD)
  })
})

describe('several projects', () => {
  it('writes only its own keys, and keeps the last good copy when the storage is full', () => {
    const { storage, limit } = memory()
    writeProject(storage, { id: 'x', name: 'X' }, 'one')
    writeProject(storage, { id: 'y', name: 'Y' }, 'two')
    limit(150)
    expect(() => writeProject(storage, { id: 'x', name: 'X' }, 'z'.repeat(200))).toThrow()
    expect([readProject(storage, 'x'), readProject(storage, 'y')]).toEqual(['one', 'two'])
    removeProject(storage, 'x')
    expect(listProjects(storage)).toEqual([{ id: 'y', name: 'Y' }])
  })

  it('finds free names', () => {
    const p = (...names: string[]) => names.map((name) => ({ id: name, name }))
    expect(freeName([], 'Untitled')).toBe('Untitled')
    expect(freeName(p('untitled', 'Untitled 2'), 'Untitled')).toBe('Untitled 3')
    expect(freeName([], '  ')).toBe('Untitled')
  })
})
