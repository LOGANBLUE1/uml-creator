import { isFolderName } from '../java/folders'
import { emptyProject, type Project, type RelationOverride, type SourceFile, type UmlClass } from '../model/types'

export const projectToJson = (project: Project, name?: string) => JSON.stringify({ app: 'uml-creator', name, ...project }, null, 2)

/** The name in an exported project, if it has one. */
export function nameFromJson(json: string): string {
  const data: unknown = JSON.parse(json)
  return isObject(data) ? text(data.name).trim() : ''
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v : '')
const isStrings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string')
const RELATION_TYPES = ['composition', 'aggregation', 'association']

function isClass(v: unknown): v is UmlClass {
  return (
    isObject(v) && ['id', 'fileId', 'name', 'path', 'kind', 'packageName'].every((k) => typeof v[k] === 'string') &&
    ['imports', 'typeParams', 'extends', 'implements', 'constants', 'uses', 'aliases'].every((k) => isStrings(v[k])) &&
    Array.isArray(v.fields) && v.fields.every((f) => isObject(f) && typeof f.name === 'string' && typeof f.type === 'string') &&
    Array.isArray(v.methods) && v.methods.every((m) => isObject(m) && typeof m.name === 'string' && Array.isArray(m.params))
  )
}

/** Read a saved project. Throws a readable message when the file is something else. */
export function projectFromJson(json: string): Project {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (!isObject(data) || !Array.isArray(data.files)) throw new Error('This file is not a UML Creator project.')
  if (data.version !== 1) throw new Error('This project was saved by a different version of the app.')

  const project = emptyProject()
  const ids = new Set<string>()
  for (const f of data.files as unknown[]) {
    if (!isObject(f) || !text(f.id) || !text(f.name) || typeof f.text !== 'string' || ids.has(text(f.id))) {
      throw new Error('This project has a damaged file entry.')
    }
    ids.add(text(f.id))
    project.files.push({
      id: text(f.id), name: text(f.name), text: f.text, attached: f.attached !== false,
      ...(typeof f.follows === 'string' ? { follows: f.follows } : {}),
    } satisfies SourceFile)
  }
  // Classes only carry identity and the last valid state. A damaged one is simply read again from the code.
  if (Array.isArray(data.classes)) project.classes = data.classes.filter(isClass).filter((c) => ids.has(c.fileId))
  for (const [id, p] of Object.entries(isObject(data.layout) ? data.layout : {})) {
    if (isObject(p) && Number.isFinite(p.x) && Number.isFinite(p.y)) project.layout[id] = { x: p.x as number, y: p.y as number }
  }
  for (const [id, o] of Object.entries(isObject(data.overrides) ? data.overrides : {})) {
    if (!isObject(o)) continue
    const clean: RelationOverride = {}
    if (RELATION_TYPES.includes(text(o.type))) clean.type = o.type as RelationOverride['type']
    for (const key of ['sourceMultiplicity', 'targetMultiplicity', 'sourceRole'] as const) if (text(o[key])) clean[key] = text(o[key])
    if (typeof o.many === 'boolean') clean.many = o.many
    if (o.hidden === true) clean.hidden = true
    project.overrides[id] = clean
  }
  for (const l of Array.isArray(data.links) ? data.links : []) {
    if (!isObject(l) || !text(l.id) || !text(l.from) || !text(l.to)) continue
    project.links.push({
      id: text(l.id), from: text(l.from), to: text(l.to), sourceMultiplicity: text(l.sourceMultiplicity),
      targetMultiplicity: text(l.targetMultiplicity), sourceRole: text(l.sourceRole), targetRole: text(l.targetRole),
    })
  }
  for (const [path, id] of Object.entries(isObject(data.lastSeen) ? data.lastSeen : {})) if (text(id)) project.lastSeen[path] = text(id)
  // Projects from before there were folders don't have this list.
  if (Array.isArray(data.folders)) project.folders = [...new Set(data.folders.map(text))].filter(isFolderName)
  return project
}

