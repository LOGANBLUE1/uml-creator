/** Java files as real folders on disk, in both directions. */
import { readHeader } from '../java/extract'
import { javaFiles } from '../java/folders'
import { freeFileName } from '../java/members'
import { withTree } from '../java/parser'
import { emptyProject, newId, type Project, type SourceFile } from '../model/types'

export interface PathFile {
  name: string
  text: string
}

/** A name that is safe as one step of a path. */
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '')
  return clean || 'project'
}

/** The Java files with their places. No path leaves the folder, and no two are the same, whatever the case. */
export function exportFiles(project: Project): PathFile[] {
  const taken = new Set<string>()
  return javaFiles(project.files).map(({ name, text }) => {
    const path = name.split(/[/\\]/).filter((part) => part && !/^\.+$/.test(part)).map(safeName).join('/') || 'File.java'
    let free = path
    for (let i = 2; taken.has(free.toLowerCase()); i++) free = path.replace(/(\.java)?$/i, (end) => `${i}${end}`)
    taken.add(free.toLowerCase())
    return { name: free, text }
  })
}

// ---------------------------------------------------------------- writing

/** The parts of the browser's file system handles that are used here. */
export interface FileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<{ text(): Promise<string> }>
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>
}
export interface FolderHandle {
  kind: 'directory'
  name: string
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderHandle>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>
  values(): AsyncIterable<FileHandle | FolderHandle>
}

const isError = (error: unknown, name: string) => error instanceof Error && error.name === name
/** A missing file or folder is null. Everything else that goes wrong is still an error. */
const orNull = <T>(work: Promise<T>): Promise<T | null> => work.catch((error: unknown) => {
  if (isError(error, 'NotFoundError')) return null
  throw error
})

async function folderAt(root: FolderHandle, parts: string[], create: boolean): Promise<FolderHandle | null> {
  let folder: FolderHandle | null = root
  for (const part of parts) {
    folder = create ? await folder.getDirectoryHandle(part, { create }) : await orNull(folder.getDirectoryHandle(part))
    if (!folder) return null
  }
  return folder
}

async function javaIn(folder: FolderHandle, path = ''): Promise<string[]> {
  const found: string[] = []
  for await (const entry of folder.values()) {
    if (entry.kind === 'directory') found.push(...(await javaIn(entry, `${path}${entry.name}/`)))
    else if (/\.java$/i.test(entry.name)) found.push(path + entry.name)
  }
  return found
}

export interface FolderPlan {
  /** Not on disk yet. */
  fresh: PathFile[]
  /** On disk with other text. */
  changed: PathFile[]
  same: string[]
  /** On disk but not in the project. They are never touched. */
  extra: string[]
  failed: { name: string; reason: string }[]
}

const reasonOf = (error: unknown) =>
  isError(error, 'NotAllowedError') ? 'no permission'
  : isError(error, 'TypeMismatchError') ? 'a folder and a file have the same name'
  : isError(error, 'QuotaExceededError') ? 'the disk is full'
  : error instanceof Error ? error.message : String(error)

/** Compare the project with what is in `folder` inside `root`. Changes nothing. */
export async function planExport(root: FolderHandle, folder: string, files: PathFile[]): Promise<FolderPlan> {
  const plan: FolderPlan = { fresh: [], changed: [], same: [], extra: [], failed: [] }
  const target = await folderAt(root, [folder], false)
  if (!target) return { ...plan, fresh: files }
  for (const file of files) {
    const parts = file.name.split('/')
    try {
      const place = await folderAt(target, parts.slice(0, -1), false)
      const handle = place && (await orNull(place.getFileHandle(parts.at(-1)!)))
      if (!handle) plan.fresh.push(file)
      else if ((await (await handle.getFile()).text()) === file.text) plan.same.push(file.name)
      else plan.changed.push(file)
    } catch (error) {
      plan.failed.push({ name: file.name, reason: reasonOf(error) })
    }
  }
  const own = new Set(files.map((f) => f.name.toLowerCase()))
  plan.extra = (await javaIn(target)).filter((path) => !own.has(path.toLowerCase())).sort()
  return plan
}

/** Write files one by one. A file that fails doesn't stop the others. */
export async function writeFiles(root: FolderHandle, folder: string, files: PathFile[]) {
  const written: string[] = []
  const failed: FolderPlan['failed'] = []
  for (const { name, text } of files) {
    const parts = name.split('/')
    try {
      const place = (await folderAt(root, [folder, ...parts.slice(0, -1)], true))!
      const stream = await (await place.getFileHandle(parts.at(-1)!, { create: true })).createWritable()
      try {
        await stream.write(text)
        await stream.close()
      } catch (error) {
        await stream.abort?.().catch(() => {})
        throw error
      }
      written.push(name)
    } catch (error) {
      failed.push({ name, reason: reasonOf(error) })
    }
  }
  return { written, failed }
}

// ---------------------------------------------------------------- reading

/** Folders that tools fill. A package can have one of these names too, so the package line is checked before skipping. */
const OUTPUT_FOLDERS = new Set(['node_modules', 'build', 'target', 'out', 'bin', 'dist', 'classes', 'generated'])
const SOURCE_ROOTS = new Set(['', 'src', 'src/main/java', 'src/test/java'])

export interface FolderFile {
  /** With the chosen folder in front, as the browser gives it. */
  path: string
  text(): Promise<string>
}
export interface FolderImport {
  /** Name of the chosen folder. */
  name: string
  project: Project
  read: number
  skipped: number
  /** Files whose folder and package line disagree. */
  misplaced: string[]
  /** Files that needed another name, because theirs was taken in the package. */
  renamed: string[]
}

export async function importFolder(files: FolderFile[]): Promise<FolderImport> {
  const result: FolderImport = {
    name: files[0]?.path.split('/')[0] ?? '', project: emptyProject(), read: 0, skipped: 0, misplaced: [], renamed: [],
  }
  const found: { path: string; dir: string; file: SourceFile; packagePath: string }[] = []
  for (const { path, text } of [...files].sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => ({ path: f.path, text: () => f.text() }))) {
    const parts = path.split('/').slice(1)
    const base = parts.pop() ?? ''
    if (!/\.java$/i.test(base) || parts.some((p) => p.startsWith('.') || p === 'node_modules')) {
      result.skipped++
      continue
    }
    const code = await text()
    const packagePath = withTree(code, readHeader).packageName.replaceAll('.', '/')
    const dir = parts.join('/')
    const fits = dir === packagePath || dir.endsWith(`/${packagePath}`)
    const outside = packagePath && fits ? parts.slice(0, parts.length - packagePath.split('/').length) : parts
    if (outside.some((p) => OUTPUT_FOLDERS.has(p))) {
      result.skipped++
      continue
    }
    found.push({ path: [...parts, base].join('/'), dir, packagePath, file: { id: newId('f'), name: base, text: code, attached: true } })
  }

  const roots = new Set(SOURCE_ROOTS)
  for (const { dir, packagePath } of found) {
    if (packagePath && dir.endsWith(`/${packagePath}`)) roots.add(dir.slice(0, -packagePath.length - 1))
  }
  for (const { path, dir, packagePath, file } of found) {
    if (packagePath ? dir !== packagePath && !dir.endsWith(`/${packagePath}`) : !roots.has(dir)) result.misplaced.push(path)
    const name = freeFileName(result.project.files, file.name, packagePath.replaceAll('/', '.'))
    if (name !== file.name && name.toLowerCase() !== file.name.toLowerCase()) result.renamed.push(`${path} as ${name}`)
    result.project.files.push({ ...file, name })
  }
  result.read = found.length
  return result
}
