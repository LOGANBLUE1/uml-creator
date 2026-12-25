import { inferRelations } from '../../src/java/infer'
import { emptyProject, type Project, type Relation, type UmlClass } from '../../src/model/types'
import type { Workspace } from '../../src/java/workspace'
import { editProject } from '../../src/sync/edit'
import { syncFromCode } from '../../src/sync/reconcile'

/** Build a project from `{ 'Car.java': 'class Car {}' }`. */
export function projectOf(files: Record<string, string>): Project {
  const project = emptyProject()
  project.files = Object.entries(files).map(([name, text]) => ({
    id: `${name}-${Math.random()}`, name, text, attached: true,
  }))
  return syncFromCode(project)
}

/** Type new text into a file, as the editor would. */
export function retype(project: Project, name: string, text: string): Project {
  const files = project.files.map((f) => (f.name === name ? { ...f, text } : f))
  return syncFromCode({ ...project, files }, new Set(files.filter((f) => f.name === name).map((f) => f.id)))
}

export function cls(project: Project, path: string): UmlClass {
  const found = project.classes.find((c) => c.path === path)
  if (!found) throw new Error(`No class ${path}, only ${project.classes.map((c) => c.path).join(', ')}`)
  return found
}

export const textOf = (project: Project, name: string) => {
  const file = project.files.find((f) => f.name === name)
  if (!file) throw new Error(`No file ${name}, only ${project.files.map((f) => f.name).join(', ')}`)
  return file.text
}

export const relationsOf = (p: Project): Relation[] => inferRelations(p.classes, p.links, p.overrides)

/** Lines as readable strings, for example `Car composition Engine 1`. */
export function lines(p: Project): string[] {
  const name = (id: string) => p.classes.find((c) => c.id === id)!.path
  return relationsOf(p)
    .map((r) => `${name(r.from)} ${r.type} ${name(r.to)} ${r.targetMultiplicity}`.trim())
    .sort()
}

/** Run a diagram edit that the user has already agreed to. */
export const edit = (p: Project, change: (ws: Workspace) => void): Project => editProject(p, change, true).project

export function relation(p: Project, from: string, to: string): Relation {
  const found = relationsOf(p).find((r) => r.from === cls(p, from).id && r.to === cls(p, to).id)
  if (!found) throw new Error(`No line from ${from} to ${to}`)
  return found
}
