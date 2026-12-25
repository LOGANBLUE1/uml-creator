/**
 * Where projects are kept in the browser. Every project has keys of its own and there is no shared list,
 * so two tabs with different projects never write to the same place.
 */
import { projectFromJson } from './export/json'

export interface SavedProject {
  id: string
  name: string
}

/** The one project of versions before there were several. It is copied and never removed, so it stays as a fallback. */
export const OLD_KEY = 'uml-creator.project'
const MIGRATED_KEY = 'uml-creator.migrated'
const PREFIX = 'uml-creator.projects/'
const FIRST = 'first'
export const dataKey = (id: string) => `${PREFIX}${id}/data`
const nameKey = (id: string) => `${PREFIX}${id}/name`

/** Lives in the old place, because there was no room for a copy. */
const isInOldPlace = (storage: Storage, id: string) => id === FIRST && storage.getItem(dataKey(id)) === null

export const readProject = (storage: Storage, id: string): string | null => storage.getItem(isInOldPlace(storage, id) ? OLD_KEY : dataKey(id))

export function listProjects(storage: Storage): SavedProject[] {
  const found: SavedProject[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)!
    if (!key.startsWith(PREFIX) || !key.endsWith('/name')) continue
    const id = key.slice(PREFIX.length, -'/name'.length)
    if (readProject(storage, id) !== null) found.push({ id, name: storage.getItem(key)! })
  }
  return found.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.id < b.id ? -1 : 1))
}

/** Throws when the storage is full. What was saved before is still there then. */
export function writeProject(storage: Storage, { id, name }: SavedProject, json: string) {
  if (isInOldPlace(storage, id) && storage.getItem(OLD_KEY) !== null) {
    storage.setItem(OLD_KEY, json)
    storage.setItem(MIGRATED_KEY, fingerprint(json))
  } else storage.setItem(dataKey(id), json)
  if (storage.getItem(nameKey(id)) === null) storage.setItem(nameKey(id), name)
}

export const nameProject = (storage: Storage, { id, name }: SavedProject) => storage.setItem(nameKey(id), name)

export function removeProject(storage: Storage, id: string) {
  if (isInOldPlace(storage, id)) storage.removeItem(OLD_KEY)
  storage.removeItem(nameKey(id))
  storage.removeItem(dataKey(id))
}

/** `Untitled`, `Untitled 2` and so on. */
export function freeName(projects: readonly SavedProject[], wanted: string): string {
  const taken = new Set(projects.map((p) => p.name.toLowerCase()))
  const stem = wanted.trim() || 'Untitled'
  let name = stem
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${stem} ${i}`
  return name
}

function fingerprint(text: string): string {
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0
  return `${text.length}:${hash}`
}

/**
 * Turn the project of an older version into the first of several. Safe to run at every start: it only acts when the
 * old key holds something it hasn't seen, and it never writes over a project that is already there.
 */
export function migrate(storage: Storage): 'nothing' | 'done' | 'damaged' {
  const old = storage.getItem(OLD_KEY)
  if (old === null || storage.getItem(MIGRATED_KEY) === fingerprint(old)) return 'nothing'
  const done = <T>(result: T): T => {
    storage.setItem(MIGRATED_KEY, fingerprint(old))
    return result
  }
  try {
    projectFromJson(old)
  } catch {
    try {
      storage.setItem(`${OLD_KEY}.damaged`, old)
    } catch {
      // No room for a second copy. The old key still has it.
    }
    return done('damaged')
  }
  // An interrupted migration left the same text behind. Anything else there is newer work.
  const known = storage.getItem(dataKey(FIRST))
  const isFirst = storage.getItem(MIGRATED_KEY) === null
  if (isFirst && known !== null && known !== old) {
    if (storage.getItem(nameKey(FIRST)) === null) storage.setItem(nameKey(FIRST), 'My project')
    return done('nothing')
  }
  // Later on, a tab with an older version may have saved again. That becomes a project of its own.
  const id = isFirst ? FIRST : `old-${fingerprint(old).replace(/\W/g, '')}`
  const name = isFirst ? 'My project' : freeName(listProjects(storage), 'My project')
  try {
    storage.setItem(dataKey(id), old)
    if (storage.getItem(dataKey(id)) !== old) throw new Error('The copy differs.')
  } catch (error) {
    storage.removeItem(dataKey(id))
    // The first project can stay where it is. For a later one, try again at the next start.
    if (!isFirst) throw error
  }
  storage.setItem(nameKey(id), name)
  return done('done')
}
