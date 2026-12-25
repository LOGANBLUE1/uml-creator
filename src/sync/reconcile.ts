import type { ParsedClass, ParsedFile } from '../java/parser'
import { Resolver } from '../java/resolve'
import { fieldRelationId } from '../java/infer'
import { newId, type Project, type SourceFile, type UmlClass } from '../model/types'
import { parseFile } from '../java/parser'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function memberNames(c: { fields: { name: string }[]; methods: { name: string }[]; constants: string[] }): Set<string> {
  return new Set([...c.fields.map((f) => f.name), ...c.methods.map((m) => m.name), ...c.constants])
}

/** Pair classes that disappeared with classes that appeared: most shared members first, then by order. */
function matchRenames(gone: UmlClass[], added: number[], parsed: ParsedClass[]): Map<number, UmlClass> {
  const pairs = new Map<number, UmlClass>()
  const scored = gone.flatMap((old, i) => {
    const before = memberNames(old)
    return added.map((index, j) => {
      const now = memberNames(parsed[index].shape)
      const shared = [...now].filter((n) => before.has(n)).length
      return { old, index, score: shared * 100 - Math.abs(i - j) }
    })
  })
  const similar = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
  const leftoverByOrder = gone.length === added.length ? scored.sort((a, b) => b.score - a.score) : []
  const used = new Set<UmlClass>()
  for (const { old, index } of [...similar, ...leftoverByOrder]) {
    if (used.has(old) || pairs.has(index)) continue
    used.add(old)
    pairs.set(index, old)
  }
  return pairs
}

/** Match freshly parsed types with the ones we knew, keeping the last valid state wherever the code is broken. */
export function reconcileFile(
  previous: UmlClass[],
  parsed: ParsedFile,
  fileId: string,
  lastSeen: Record<string, string>,
  usedIds: Set<string>,
): UmlClass[] {
  const ids = new Map<number, UmlClass | null>()
  const newIds = new Map<number, string>()
  const kept = new Set<string>()
  const allNames = new Set(parsed.classes.map((c) => c.shape.name))

  const level = (parentIndex: number, parentId: string | null) => {
    const items = parsed.classes.flatMap((c, i) => (c.parent === parentIndex ? [i] : []))
    const olds = previous.filter((c) => c.parentId === parentId)
    const fresh: number[] = []
    for (const i of items) {
      const old = olds.find((c) => c.name === parsed.classes[i].shape.name && !kept.has(c.id))
      if (old) {
        ids.set(i, old)
        kept.add(old.id)
      } else fresh.push(i)
    }
    const gone = olds.filter((c) => !kept.has(c.id) && !(parsed.hasError && allNames.has(c.name)))
    if (!parsed.hasError || (gone.length === 1 && fresh.length === 1 && !parsed.classes[fresh[0]].hasError)) {
      for (const [i, old] of matchRenames(gone, fresh, parsed.classes)) {
        ids.set(i, old)
        kept.add(old.id)
      }
    }
    for (const i of fresh) {
      if (ids.has(i)) continue
      const { shape, hasError } = parsed.classes[i]
      if (parsed.hasError) {
        // A missing brace makes the next class look nested. Trust what we knew instead.
        const displaced = previous.some((c) => c.name === shape.name && c.parentId !== parentId)
        if (displaced || (hasError && previous.length > 0)) continue
      }
      const remembered = lastSeen[shape.path]
      const id = remembered && !usedIds.has(remembered) ? remembered : newId('c')
      usedIds.add(id)
      newIds.set(i, id)
      ids.set(i, null)
    }
    for (const i of items) if (ids.has(i)) level(i, ids.get(i)?.id ?? newIds.get(i)!)
  }
  level(-1, null)

  const result: UmlClass[] = []
  parsed.classes.forEach(({ shape, hasError, parent }, i) => {
    if (!ids.has(i)) return
    const old = ids.get(i) ?? null
    if (old && hasError && !old.partial) {
      result.push(old.stale ? old : { ...old, stale: true })
      return
    }
    const next: UmlClass = {
      ...shape,
      id: old?.id ?? newIds.get(i)!,
      fileId,
      parentId: parent === -1 ? null : (ids.get(parent)?.id ?? newIds.get(parent) ?? null),
      stale: hasError,
      partial: hasError,
      aliases: old ? (old.name === shape.name ? old.aliases : [...old.aliases, old.name]) : [],
    }
    result.push(old && same(old, next) ? old : next)
  })
  if (parsed.hasError) {
    for (const old of previous) {
      if (!result.some((c) => c.id === old.id)) result.push(old.stale ? old : { ...old, stale: true })
    }
  }
  return result
}

/** Keep an old name only while some type reference still depends on it. */
function pruneAliases(classes: UmlClass[]): UmlClass[] {
  if (!classes.some((c) => c.aliases.length)) return classes
  const names = new Set(classes.map((c) => c.name))
  const referenced = new Set(
    classes.flatMap((c) => [...c.extends, ...c.implements, ...c.uses, ...c.fields.flatMap((f) => (f.ref ? [f.ref.name] : []))]),
  )
  return classes.map((c) => {
    const aliases = [...new Set(c.aliases)].filter((a) => !names.has(a) && referenced.has(a))
    return aliases.length === c.aliases.length ? c : { ...c, aliases }
  })
}

/** When a field is renamed in the code, move its override to the new name. */
function moveOverrides(project: Project, before: UmlClass[], after: UmlClass[]): Project['overrides'] {
  let overrides = project.overrides
  if (!Object.keys(overrides).length) return overrides
  for (const now of after) {
    const old = before.find((c) => c.id === now.id)
    if (!old || old === now) continue
    const gone = old.fields.filter((f) => !now.fields.some((g) => g.name === f.name))
    const added = now.fields.filter((f) => !old.fields.some((g) => g.name === f.name))
    if (gone.length !== 1 || added.length !== 1 || gone[0].type !== added[0].type) continue
    const from = fieldRelationId(now.id, gone[0].name)
    if (!overrides[from]) continue
    const { [from]: moved, ...rest } = overrides
    overrides = { ...rest, [fieldRelationId(now.id, added[0].name)]: moved }
  }
  return overrides
}

/** Bring the model up to date with the files. Only files listed in `changed` are parsed again. */
export function syncFromCode(project: Project, changed?: ReadonlySet<string>): Project {
  const byFile = new Map<string, UmlClass[]>()
  for (const c of project.classes) byFile.set(c.fileId, [...(byFile.get(c.fileId) ?? []), c])
  const usedIds = new Set(project.classes.map((c) => c.id))

  let classes: UmlClass[] = []
  for (const file of project.files) {
    const previous = byFile.get(file.id) ?? []
    classes.push(
      ...(changed && !changed.has(file.id)
        ? previous
        : reconcileFile(previous, parseFile(file.id, file.text), file.id, project.lastSeen, usedIds)),
    )
  }
  classes = pruneAliases(classes)
  if (classes.length === project.classes.length && classes.every((c, i) => c === project.classes[i])) return project

  const alive = new Set(classes.map((c) => c.id))
  const removed = project.classes.filter((c) => !alive.has(c.id))
  let lastSeen = project.lastSeen
  if (removed.length) {
    const entries = [...Object.entries(lastSeen), ...removed.map((c) => [c.path, c.id] as const)]
    lastSeen = Object.fromEntries(entries.slice(-200))
  }
  return { ...project, classes, lastSeen, overrides: moveOverrides(project, project.classes, classes) }
}

export const resolverFor = (project: Project) => new Resolver(project.classes)

export const fileOf = (project: Project, c: UmlClass): SourceFile => project.files.find((f) => f.id === c.fileId)!
