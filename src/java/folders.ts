/** Packages seen as folders. The package line in the code decides where a file is, and folders only follow it. */
import type { SourceFile } from '../model/types'
import { checkIdentifier, EditError } from '../model/uml'
import { parseFile } from './parser'

const packages = new WeakMap<SourceFile, string>()

/** The package a file declares, or '' for none. */
export function packageOf(file: SourceFile): string {
  let name = packages.get(file)
  if (name === undefined) packages.set(file, (name = parseFile(file.id, file.text).packageName))
  return name
}

const split = (name: string) => {
  const at = name.lastIndexOf('/')
  return at < 0 ? { dir: '', base: name } : { dir: name.slice(0, at), base: name.slice(at + 1) }
}
const endsWithDir = (dir: string, end: string) => dir === end || dir.endsWith(`/${end}`)
const joinPath = (...parts: string[]) => parts.filter(Boolean).join('/')
const asPath = (packageName: string) => packageName.replaceAll('.', '/')

/** Where a file belongs on disk. A stored name may already contain its folders, or a source root such as `src`. */
export function pathOf(name: string, packageName: string): string {
  const { dir, base } = split(name)
  if (!packageName || endsWithDir(dir, asPath(packageName))) return name
  return joinPath(asPath(packageName), base)
}

/** The stored name of a file after a move. Plain names stay as they are, and a source root is kept. */
export function movedName(name: string, from: string, to: string): string {
  const { dir, base } = split(name)
  if (!dir || (to && endsWithDir(dir, asPath(to)))) return name
  if (from && !endsWithDir(dir, asPath(from))) return base
  const root = from ? dir.slice(0, -asPath(from).length).replace(/\/$/, '') : dir
  return joinPath(root, asPath(to), base)
}

/** Every file that has code, named by its path. */
export const javaFiles = (files: readonly SourceFile[]) =>
  files.filter((f) => f.attached).map((f) => ({ name: pathOf(f.name, packageOf(f)), text: f.text }))

export const parentOf = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('.')))
export const lastPart = (folder: string) => folder.slice(folder.lastIndexOf('.') + 1)
export const joinFolder = (parent: string, name: string) => (parent ? `${parent}.${name}` : name)
export const isInside = (folder: string, outer: string) => folder === outer || folder.startsWith(`${outer}.`)
/** A folder's name after `from`, or a folder around it, was renamed to `to`. */
export const renamed = (folder: string, from: string, to: string) => (isInside(folder, from) ? to + folder.slice(from.length) : folder)

/** Check a folder name. `com.shop` and `com/shop` both mean a folder in a folder. */
export const checkFolder = (name: string) =>
  name.trim().split(/[./]/).map((part) => checkIdentifier(part, 'folder')).join('.')

export function isFolderName(name: string): boolean {
  try {
    return checkFolder(name) === name
  } catch (error) {
    if (error instanceof EditError) return false
    throw error
  }
}

/** All folders to show, including the ones around them, in order. */
export function allFolders(used: Iterable<string>): string[] {
  const found = new Set<string>()
  for (const name of used) for (let f = name; f && !found.has(f); f = parentOf(f)) found.add(f)
  return [...found].sort()
}
