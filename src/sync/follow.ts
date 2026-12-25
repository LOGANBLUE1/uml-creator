/** Keeps a file named after its class while the class is renamed by typing. */
import { packageOf, pathOf } from '../java/folders'
import type { Project, SourceFile, UmlClass } from '../model/types'

const folderOf = (name: string) => name.slice(0, name.lastIndexOf('/') + 1)
export const isNamedAfter = (file: SourceFile, c: UmlClass) => file.name === `${folderOf(file.name)}${c.name}.java`
const topLevel = (project: Project, fileId: string) => project.classes.filter((c) => c.fileId === fileId && !c.parentId)

/** Remember which class a file was named after, as soon as typing makes the two names differ. */
export function linkNames(before: Project, after: Project, changed: ReadonlySet<string>): Project {
  let linked = false
  const files = after.files.map((file) => {
    if (!changed.has(file.id)) return file
    const now = topLevel(after, file.id)
    if (now.some((c) => isNamedAfter(file, c))) {
      if (file.follows === undefined) return file
      linked = true
      const { follows: _, ...rest } = file
      return rest
    }
    if (file.follows !== undefined) return file
    const old = topLevel(before, file.id).find((c) => isNamedAfter(file, c))
    if (!old) return file
    linked = true
    return { ...file, follows: old.id }
  })
  return linked ? { ...after, files } : after
}

/** The class a file waits for. When that class is gone, the only type left in the file takes its place. */
function followed(project: Project, file: SourceFile): UmlClass | null {
  const types = topLevel(project, file.id)
  const c = types.find((t) => t.id === file.follows) ?? (types.length === 1 ? types[0] : null)
  return c && !c.stale ? c : null
}

export function isTaken(project: Project, file: SourceFile, name: string): boolean {
  const path = pathOf(name, packageOf(file)).toLowerCase()
  return project.files.some((f) => f.id !== file.id && pathOf(f.name, packageOf(f)).toLowerCase() === path)
}

export interface Clash {
  file: SourceFile
  wanted: string
}

/** Rename the files whose class got a new name. A file whose new name is taken keeps waiting for it. */
export function followNames(project: Project): { project: Project; clashes: Clash[] } {
  const clashes: Clash[] = []
  for (const file of project.files) {
    if (file.follows === undefined) continue
    const c = followed(project, file)
    if (!c) continue
    const wanted = `${folderOf(file.name)}${c.name}.java`
    if (isTaken(project, file, wanted)) {
      clashes.push({ file, wanted: `${c.name}.java` })
      continue
    }
    const { follows: _, ...rest } = file
    project = { ...project, files: project.files.map((f) => (f.id === file.id ? { ...rest, name: wanted } : f)) }
  }
  return { project, clashes }
}
