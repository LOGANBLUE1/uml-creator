import { create } from 'zustand'
import { setBlockView } from './canvas/block'
import { showsFrames } from './canvas/frames'
import { autoLayout } from './canvas/layout'
import { placeNewBlocks } from './canvas/place'
import type { ImageBackground } from './export/svg'
import {
  exportFiles, importFolder, planExport, safeName, writeFiles, type FolderFile, type FolderHandle, type FolderPlan,
} from './export/folder'
import { nameFromJson, projectFromJson, projectToJson } from './export/json'
import { inferRelations } from './java/infer'
import {
  allFolders, checkFolder, isInside, javaFiles, joinFolder, lastPart, packageOf, parentOf, pathOf, renamed,
} from './java/folders'
import { addBlock, freeClassName, freeFileName, sharedPackage } from './java/members'
import { moveFiles, renameFolder } from './java/move'
import { forgetFile, parseFile } from './java/parser'
import { ConfirmNeeded, plural, type Workspace } from './java/workspace'
import { emptyProject, newId, type Position, type Project, type Relation, type SourceFile } from './model/types'
import { checkIdentifier, EditError } from './model/uml'
import {
  freeName, listProjects, migrate, nameProject, readProject, removeProject, writeProject, type SavedProject,
} from './projects'
import { check, startCompiler } from './run/compiler'
import { describe, newProblems } from './run/errors'
import { editProject } from './sync/edit'
import { followNames, linkNames } from './sync/follow'
import { syncFromCode } from './sync/reconcile'
import { sampleProject } from './sync/samples'
import type { ThemeName } from './ui/palette'

/** Who made the last change. Each side ignores the changes it made itself, so they never loop. */
export type Origin = 'code' | 'diagram' | 'history' | 'load'
export type View = 'code' | 'split' | 'diagram'

export interface Settings {
  theme: ThemeName
  view: View
  /** Share of the width used by the editor. */
  split: number
  snap: boolean
  /** New blocks are drawings only, until Java is generated. */
  drawOnly: boolean
  /** Height of the output panel in pixels. */
  output: number
  /** The file tree next to the editor. */
  files: boolean
  /** Folders that are closed in the tree. */
  closed: string[]
  /** Width of the file tree in pixels. 0 lets it follow the window. */
  treeWidth: number
  /** Which parts of a block are drawn. Hiding them never changes the code. */
  fields: boolean
  methods: boolean
  /** Fade everything that has nothing to do with the selected blocks. */
  spotlight: boolean
  /** Compile while typing and show the errors. */
  live: boolean
  /** Package frames. Without a choice they show when there is more than one package. */
  frames: boolean | null
  minimap: boolean
  /** Show how to draw a line, until it has been done or dismissed. */
  hint: boolean
  image: ImageOptions
}

export interface ImageOptions {
  format: 'png' | 'svg'
  background: ImageBackground
  scale: number
}

/** A window over the app that is not a question. */
export type Panel =
  | { kind: 'find' }
  /** Pick the other end of a new line. */
  | { kind: 'connect'; from: string }
  | { kind: 'keys' }
  | { kind: 'image' }

/** A Java file as the tree shows it. */
export interface TreeFile {
  id: string
  name: string
  folder: string
}

export interface Dialog {
  title: string
  detail: string
  action: string
  onConfirm: () => void
  /** Asks for a text. Return false to keep the dialog open. */
  input?: { label: string; value: string; accept: (value: string) => boolean }
  /** What the question is about, such as files. */
  items?: string[]
  /** Compile errors that the change brings. */
  problems?: string[]
  /** What the other button says and does. It closes the dialog by default. */
  cancel?: string
  onCancel?: () => void
}
export interface Toast {
  id: number
  text: string
  tone: 'info' | 'error'
}
export interface Editing {
  classId: string
  part: 'name' | 'constant' | 'field' | 'method'
  /** -1 adds a new member. */
  index: number
}

interface State {
  ready: boolean
  /** The open project, and all projects in this browser. */
  projectId: string
  projects: SavedProject[]
  project: Project
  relations: Relation[]
  /** Files with their folders. Changes only when the tree does, not with every key. */
  tree: TreeFile[]
  /** The folder that new files and blocks go to. '' is the top, and null means nothing was selected. */
  folder: string | null
  origin: Origin
  past: Project[]
  future: Project[]
  settings: Settings
  activeFileId: string | null
  /** The class under the text cursor. */
  cursorClassId: string | null
  /** Ask the editor to show a class. `seq` makes repeated requests distinct. */
  reveal: { classId: string; focus: boolean; seq: number } | null
  /** Ask the editor to show a line. */
  jump: { fileId: string; line: number; offset: number; seq: number } | null
  /** Ask the canvas to fit everything. */
  fitSeq: number
  selected: string[]
  editing: Editing | null
  dialog: Dialog | null
  panel: Panel | null
  /** Slow work that is going on, in words. */
  busy: string | null
  toasts: Toast[]
  saved: 'saved' | 'saving' | 'failed'
  /** A newer version of the app is ready. */
  update: boolean
}

const HISTORY_LIMIT = 300
const PARSE_DELAY = 150
/** Shorter than TYPING_PAUSE, so that a file rename belongs to the typing that caused it. */
const RENAME_DELAY = 700
const TYPING_PAUSE = 1000
/** The project to open next time. Each tab also remembers its own, so a reload never swaps them. */
const OPEN_KEY = 'uml-creator.open'
const SETTINGS_KEY = 'uml-creator.settings'

const DEFAULT_SETTINGS: Settings = {
  theme: 'light', view: 'split', split: 0.42, snap: true, drawOnly: false, output: 240, files: true, closed: [],
  treeWidth: 0, fields: true, methods: true, spotlight: false, live: true, frames: null, minimap: true, hint: true, image: { format: 'png', background: 'theme', scale: 2 },
}

export const useStore = create<State>()(() => ({
  ready: false,
  projectId: '',
  projects: [],
  project: emptyProject(),
  relations: [],
  tree: [],
  folder: null,
  origin: 'load',
  past: [],
  future: [],
  settings: DEFAULT_SETTINGS,
  activeFileId: null,
  cursorClassId: null,
  reveal: null,
  jump: null,
  fitSeq: 0,
  selected: [],
  editing: null,
  dialog: null,
  panel: null,
  busy: null,
  toasts: [],
  saved: 'saved', update: false,
}))

const get = useStore.getState
const set = useStore.setState

// ---------------------------------------------------------------- changing the project

let pending = new Set<string>()
let parseTimer: ReturnType<typeof setTimeout> | undefined
let renameTimer: ReturnType<typeof setTimeout> | undefined
/** The run of typing that the next keystroke belongs to, so undo works in sensible steps. */
let typing: { fileId: string; at: number } | null = null

function readTree(files: SourceFile[], old: TreeFile[], typed: boolean): TreeFile[] {
  const next = files.filter((f) => f.attached).map((f): TreeFile => {
    const known = old.find((t) => t.id === f.id)
    // A half-typed package line must not make the file jump.
    const folder = typed && known && parseFile(f.id, f.text).headerBroken ? known.folder : packageOf(f)
    return known?.name === f.name && known.folder === folder ? known : { id: f.id, name: f.name, folder }
  })
  return next.length === old.length && next.every((t, i) => t === old[i]) ? old : next
}

export const foldersOf = (tree: TreeFile[], folders: string[]) => allFolders([...tree.map((t) => t.folder), ...folders])

function show(project: Project, origin: Origin, more: Partial<State> = {}) {
  const { project: before, activeFileId, relations, selected, editing, folder } = get()
  const tree = readTree(project.files, get().tree, origin === 'code')
  const modelChanged = project.classes !== before.classes || project.links !== before.links || project.overrides !== before.overrides
  const isOpen = (id: string | null) => project.files.some((f) => f.id === id && f.attached)
  if (project.files !== before.files) {
    for (const f of before.files) if (!project.files.some((g) => g.id === f.id)) forgetFile(f.id)
  }
  const alive = (id: string) => project.classes.some((c) => c.id === id)
  set({
    project,
    tree,
    folder: folder && !foldersOf(tree, project.folders).includes(folder) ? null : folder,
    origin,
    relations: modelChanged ? inferRelations(project.classes, project.links, project.overrides) : relations,
    activeFileId: isOpen(activeFileId) ? activeFileId : (project.files.find((f) => f.attached)?.id ?? null),
    ...(modelChanged && !selected.every(alive) ? { selected: selected.filter(alive) } : {}),
    ...(editing && !alive(editing.classId) ? { editing: null } : {}),
    ...more,
  })
}

function remember() {
  const { past, project } = get()
  set({ past: [...past, project].slice(-HISTORY_LIMIT), future: [] })
}

/** Make one undoable change. */
function commit(project: Project, origin: Origin): Project {
  if (project === get().project) return project
  typing = null
  remember()
  const next = settleNames(project)
  show(next, origin)
  return next
}

/** Clashes the user has been told about. */
let told = new Set<string>()

/** Give files the name of their renamed class, and say so when that isn't possible. */
function settleNames(project: Project): Project {
  const { project: next, clashes } = followNames(project)
  const now = new Set(clashes.map(({ file, wanted }) => `${file.id}|${wanted}`))
  for (const { file, wanted } of clashes) {
    if (!told.has(`${file.id}|${wanted}`)) toast(`There is already a file called ${wanted} in this folder, so ${file.name} keeps its name for now.`, 'error')
  }
  told = now
  return next
}

function parseTyped() {
  clearTimeout(parseTimer)
  if (!pending.size) return
  const changed = pending
  pending = new Set()
  const { project } = get()
  show(placeNewBlocks(linkNames(project, syncFromCode(project, changed), changed)), 'code')
}

/** Catch up with what was typed, without waiting for the pause. */
export function flushTyping() {
  clearTimeout(renameTimer)
  parseTyped()
  const { project } = get()
  // No history entry of its own: undo takes back the typing and the new file name together.
  const next = settleNames(project)
  if (next !== project) show(next, 'code')
}

/** Text typed in the editor. */
export function typeText(fileId: string, text: string) {
  const { project } = get()
  const file = project.files.find((f) => f.id === fileId)
  if (!file || file.text === text) return
  const now = Date.now()
  if (typing?.fileId !== fileId || now - typing.at > TYPING_PAUSE) remember()
  else if (get().future.length) set({ future: [] })
  typing = { fileId, at: now }
  set({ project: { ...project, files: project.files.map((f) => (f === file ? { ...f, text } : f)) }, origin: 'code' })
  pending.add(fileId)
  clearTimeout(parseTimer)
  parseTimer = setTimeout(parseTyped, PARSE_DELAY)
  clearTimeout(renameTimer)
  renameTimer = setTimeout(flushTyping, RENAME_DELAY)
}

interface EditOptions {
  near?: Position
  /** The user agreed to what the edit deletes. */
  confirmed?: boolean
  /** The user has seen the compile errors that the edit brings. */
  warned?: boolean
  done?: () => void
}

/** The compile errors a change brings, in words. Empty when there are none or when the compiler can't tell. */
async function errorsAfter(before: Project, change: () => Project): Promise<string[]> {
  try {
    const [old, now] = [before, change()].map((p) => javaFiles(p.files))
    if (now.length === old.length && now.every((f) => old.some((g) => g.name === f.name && g.text === f.text))) return []
    // A syntax error hides all other errors, so there is nothing to compare with.
    if (before.files.some((f) => f.attached && parseFile(f.id, f.text).hasError)) return []
    const [had, has] = await Promise.all([check(old), check(now)])
    return newProblems(had, has).map(describe)
  } catch {
    return []
  }
}

/** The edit is already on screen, so nobody waits for the compiler. Backing out is an ordinary undo. */
async function askAboutErrors(before: Project, after: Project) {
  const problems = await errorsAfter(before, () => after)
  if (!problems.length) return
  const { project, dialog } = get()
  if (project === after && !dialog) {
    set({
      dialog: {
        title: "This edit leaves code that doesn't compile", detail: '', problems, action: 'Keep the edit', cancel: 'Undo the edit',
        onConfirm: () => {}, onCancel: undo,
      },
    })
  } else if (after.files.every((f) => project.files.some((g) => g.id === f.id && g.text === f.text))) {
    toast(`Your last edit left code that doesn't compile. ${problems[0]}`, 'error')
  }
}

/**
 * Run a diagram edit. Returns true when it was applied. When the user has to confirm first,
 * it returns false, and `done` runs after they agree.
 */
export function edit(change: (ws: Workspace) => void, options: EditOptions = {}): boolean {
  flushTyping()
  const before = get().project
  try {
    const { project, notices } = editProject(before, change, options.confirmed, options.near)
    const after = commit(project, 'diagram')
    notices.forEach((n) => toast(n))
    options.done?.()
    if (!options.warned) void askAboutErrors(before, after)
    return true
  } catch (error) {
    if (error instanceof ConfirmNeeded) {
      const { title, detail, action } = error
      let warned = false
      const dialog: Dialog = { title, detail, action, onConfirm: () => edit(change, { ...options, confirmed: true, warned }) }
      set({ dialog })
      void errorsAfter(before, () => editProject(before, change, true, options.near).project).then((problems) => {
        if (!problems.length || get().dialog !== dialog) return
        warned = true
        set({ dialog: { ...dialog, problems } })
      })
    } else if (error instanceof EditError) toast(error.message, 'error')
    else throw error
    return false
  }
}

export function moveBlocks(positions: Record<string, Position>) {
  const { project } = get()
  const moved = Object.entries(positions).some(([id, p]) => project.layout[id]?.x !== p.x || project.layout[id]?.y !== p.y)
  if (moved) commit({ ...project, layout: { ...project.layout, ...positions } }, 'diagram')
}

export async function layoutAll(undoable = true) {
  flushTyping()
  const { project, relations, projectId } = get()
  if (!project.classes.length) return
  const layout = await during('Arranging the blocks…', autoLayout(project.classes, relations, showsFrames(get().settings.frames, project.classes)))
  // The user may have kept working while the worker was busy, or opened another project.
  if (get().projectId !== projectId) return
  const now = get().project
  const next = { ...now, layout: { ...now.layout, ...layout } }
  if (undoable) commit(next, 'diagram')
  else show(next, 'load')
  set({ fitSeq: get().fitSeq + 1 })
}

function step(from: 'past' | 'future') {
  flushTyping()
  typing = null
  const state = get()
  const list = state[from]
  const target = list.at(-1)
  if (!target) return
  const other = from === 'past' ? 'future' : 'past'
  set({ [from]: list.slice(0, -1), [other]: [...state[other], state.project], editing: null })
  // Bring the file that changed into view, so an undo is never invisible.
  const touched = target.files.find((f) => f.attached && state.project.files.find((g) => g.id === f.id)?.text !== f.text)
  // A snapshot taken in the middle of typing may be ahead of its model.
  show(placeNewBlocks(syncFromCode(target)), 'history')
  if (touched && touched.id !== get().activeFileId && !target.files.some((f) => f.id === get().activeFileId && f.text !== state.project.files.find((g) => g.id === f.id)?.text)) {
    set({ activeFileId: touched.id })
  }
}
export const undo = () => step('past')
export const redo = () => step('future')

// ---------------------------------------------------------------- files

/** Check a file name. `packageName` says which folder it has to be free in. */
function checkFileName(name: string, packageName: string, except?: string): string {
  const trimmed = name.trim().replace(/^\/+/, '')
  if (!trimmed) throw new EditError('Enter a file name.')
  const full = /\.java$/i.test(trimmed) ? trimmed : `${trimmed}.java`
  if (!/^[\p{L}\p{N}_$.\- /]+$/u.test(full) || full.split('/').some((part) => !part || part === '..' || part === '.')) {
    throw new EditError(`"${trimmed}" is not a valid file name.`)
  }
  const path = pathOf(full, packageName).toLowerCase()
  if (get().project.files.some((f) => f.id !== except && pathOf(f.name, packageOf(f)).toLowerCase() === path)) {
    throw new EditError(`There is already a file called ${full}.`)
  }
  return full
}

/** Show an EditError as a message. Returns whether the work succeeded. */
function attempt(work: () => void): boolean {
  try {
    work()
    return true
  } catch (error) {
    if (!(error instanceof EditError)) throw error
    toast(error.message, 'error')
    return false
  }
}

/** The package for new files and blocks. */
export const newItemFolder = () => get().folder ?? sharedPackage(get().project)

/** Open folders in the tree, so that what is inside can be seen. */
export function openFolder(folder: string) {
  const { closed } = get().settings
  if (closed.some((f) => isInside(folder, f))) updateSettings({ closed: closed.filter((f) => !isInside(folder, f)) })
}

/** Add a file with an empty class. Without a name it gets a free one. */
export function addFile(folder = newItemFolder(), wanted?: string): string {
  flushTyping()
  const { project } = get()
  const name = wanted === undefined ? freeFileName(project.files, 'NewClass', folder) : checkFileName(wanted, folder)
  const className = name.slice(name.lastIndexOf('/') + 1).replace(/\.java$/i, '')
  let valid = !project.classes.some((c) => c.name === className && c.packageName === folder && !c.parentId)
  try {
    checkIdentifier(className, 'class')
  } catch {
    // Such as package-info.java.
    valid = false
  }
  const header = folder ? `package ${folder};\n` : ''
  const code = valid ? `public class ${className} {\n}\n` : ''
  const file = { id: newId('f'), name, text: header + (header && code ? '\n' : '') + code, attached: true }
  openFolder(folder)
  commit(placeNewBlocks(syncFromCode({ ...project, files: [...project.files, file] }, new Set([file.id]))), 'diagram')
  set({ activeFileId: file.id })
  return file.id
}

/** Add a class with a main method, so there is something to run. */
export function addMainClass() {
  flushTyping()
  let id = ''
  openFolder(newItemFolder())
  const { project } = editProject(get().project, (ws) => { id = addBlock(ws, 'class', freeClassName(get().project, 'Main'), true, newItemFolder()).id })
  const main = '    public static void main(String[] args) {\n        System.out.println("Hello");\n    }\n'
  const files = project.files.map((f) => (f.id === id ? { ...f, text: `${f.text.slice(0, f.text.lastIndexOf('}'))}${main}}\n` } : f))
  commit(placeNewBlocks(syncFromCode({ ...project, files }, new Set([id]))), 'diagram')
  set({ activeFileId: id })
}

export const renameFile = (id: string, name: string) =>
  attempt(() => {
    flushTyping()
    const { project } = get()
    const file = project.files.find((f) => f.id === id)
    if (!file) return
    const full = checkFileName(name, packageOf(file), id)
    if (file.name === full) return
    // A name that was chosen by hand stays.
    const { follows: _, ...rest } = file
    commit({ ...project, files: project.files.map((f) => (f === file ? { ...rest, name: full } : f)) }, 'diagram')
  })

/** Delete files, and a folder with everything in it. The folders around them stay. */
function remove(ids: string[], folder: string | null) {
  flushTyping()
  const { project } = get()
  const gone = project.files.filter((f) => ids.includes(f.id))
  const folders = [...project.folders, ...(folder ? [parentOf(folder)] : gone.map(packageOf))]
    .filter((f) => f && !(folder && isInside(f, folder)))
  commit(syncFromCode({ ...project, files: project.files.filter((f) => !gone.includes(f)), folders: [...new Set(folders)] }, new Set()), 'diagram')
}

export function deleteFiles(ids: string[]) {
  const files = get().project.files.filter((f) => ids.includes(f.id))
  if (!files.length) return
  if (files.every((f) => !f.text.trim())) return remove(ids, null)
  const one = files.length === 1
  set({
    dialog: {
      title: one ? `Delete ${files[0].name}?` : `Delete ${files.length} files?`,
      detail: `This deletes the ${one ? 'file and removes its' : 'files and removes their'} blocks from the diagram. You can undo it.`,
      action: one ? 'Delete file' : 'Delete files', onConfirm: () => remove(ids, null),
    },
  })
}
export const deleteFile = (id: string) => deleteFiles([id])

// ---------------------------------------------------------------- folders

export const selectFolder = (folder: string | null) => set({ folder })

export const addFolder = (parent: string, name: string) =>
  attempt(() => {
    flushTyping()
    const { project, tree } = get()
    const full = joinFolder(parent, checkFolder(name))
    if (foldersOf(tree, project.folders).includes(full)) throw new EditError(`There is already a folder called ${full}.`)
    openFolder(parent)
    commit({ ...project, folders: [...project.folders, full] }, 'diagram')
    set({ folder: full })
  })

export function deleteFolder(folder: string) {
  const inside = get().project.files.filter((f) => isInside(packageOf(f), folder))
  const ids = inside.map((f) => f.id)
  if (!inside.length) return remove([], folder)
  set({
    dialog: {
      title: `Delete the folder ${folder}?`, action: 'Delete folder', onConfirm: () => remove(ids, folder),
      detail: `This deletes ${inside.length === 1 ? '1 file' : `${inside.length} files`} and the blocks on the diagram. You can undo it.`,
    },
  })
}

export function moveToFolder(ids: string[], folder: string): boolean {
  if (!edit((ws) => moveFiles(ws, ids, folder))) return false
  openFolder(folder)
  set({ folder })
  return true
}

/** Rename a folder, or move it by giving it another parent. Returns the new name, or null when it was refused. */
export function changeFolder(from: string, wanted: string): string | null {
  const { folder } = get()
  let to = ''
  if (!attempt(() => { to = checkFolder(wanted) })) return null
  if (!edit((ws) => renameFolder(ws, from, to))) return null
  const { closed } = get().settings
  updateSettings({ closed: closed.map((f) => renamed(f, from, to)) })
  openFolder(parentOf(to))
  set({ folder: folder === null ? to : renamed(folder, from, to) })
  return to
}

export function moveFolder(from: string, parent: string): string | null {
  if (parentOf(from) === parent) return from
  if (isInside(parent, from)) {
    toast("A folder can't go inside itself.", 'error')
    return null
  }
  return changeFolder(from, joinFolder(parent, lastPart(from)))
}

/** Turn drawn blocks into real files. */
export function generateJava() {
  flushTyping()
  const { project } = get()
  const drawn = project.files.filter((f) => !f.attached)
  if (!drawn.length) return
  commit({ ...project, files: project.files.map((f) => (f.attached ? f : { ...f, attached: true })) }, 'diagram')
  set({ activeFileId: drawn[0].id })
  updateSettings({ drawOnly: false, ...(get().settings.view === 'diagram' ? { view: 'split' } : {}) })
  toast(`Created ${drawn.length} Java ${drawn.length === 1 ? 'file' : 'files'}.`)
}

// ---------------------------------------------------------------- whole projects

const refreshProjects = () => set({ projects: listProjects(localStorage) })
export const projectName = (s: Pick<State, 'projects' | 'projectId'>) => s.projects.find((p) => p.id === s.projectId)?.name ?? 'Untitled'

/** Store something the app can do without, such as when the storage is full. */
function keep(storage: Storage, key: string, value: string) {
  try {
    storage.setItem(key, value)
  } catch {
    // Next time starts with the last value that did fit.
  }
}

/** Show a project that is saved already. Nothing of the one before it stays, least of all its history. */
async function enter(id: string, project: Project) {
  clearTimeout(parseTimer)
  clearTimeout(renameTimer)
  pending = new Set()
  typing = null
  told = new Set()
  const hadLayout = Object.keys(project.layout).length > 0
  const next = placeNewBlocks(settleNames(syncFromCode(project)))
  show(next, 'load', {
    projectId: id, projects: listProjects(localStorage), past: [], future: [], activeFileId: next.files.find((f) => f.attached)?.id ?? null,
    folder: null, selected: [], editing: null, dialog: null, panel: null, cursorClassId: null, reveal: null, jump: null, saved: 'saved',
  })
  keep(sessionStorage, OPEN_KEY, id)
  keep(localStorage, OPEN_KEY, id)
  if (!hadLayout) await layoutAll(false)
  else set({ fitSeq: get().fitSeq + 1 })
}

/** Save the open project before another takes its place. When that fails, stay, because leaving would lose it. */
function canLeave(): boolean {
  flushTyping()
  if (save(true)) return true
  toast(`"${projectName(get())}" couldn't be saved, so it stays open. The browser is out of storage. Export it as JSON or delete a project you don't need.`, 'error')
  return false
}

/** Add a project and open it. The open one is never replaced. */
async function createProject(project: Project, wanted: string): Promise<boolean> {
  const saved = { id: newId('p'), name: freeName(listProjects(localStorage), wanted) }
  try {
    writeProject(localStorage, saved, projectToJson(project))
  } catch {
    removeProject(localStorage, saved.id)
    toast(`The browser is out of storage, so "${saved.name}" was not created. Delete a project you don't need and try again.`, 'error')
    return false
  }
  await enter(saved.id, project)
  return true
}

export const newProject = async () => canLeave() && createProject(emptyProject(), 'Untitled')
export const openSample = async () => canLeave() && createProject(sampleProject(), 'Sample')

/** Read a saved project. Says so when that isn't possible, and leaves its data alone. */
function load({ id, name }: SavedProject): Project | null {
  try {
    return projectFromJson(readProject(localStorage, id) ?? '')
  } catch {
    toast(`"${name}" could not be read. Its data is still in this browser.`, 'error')
    return null
  }
}

export async function switchProject(id: string) {
  const target = listProjects(localStorage).find((p) => p.id === id)
  if (!target) {
    refreshProjects()
    toast('That project was deleted in another tab.', 'error')
  } else if (id !== get().projectId && canLeave()) {
    const project = load(target)
    if (project) await enter(id, project)
  }
}

export function renameProject() {
  const { projectId: id } = get()
  const accept = (value: string): boolean => attempt(() => {
    const name = value.trim()
    if (!name) throw new EditError('Enter a project name.')
    if (listProjects(localStorage).some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) {
      throw new EditError(`There is already a project called ${name}.`)
    }
    try {
      nameProject(localStorage, { id, name })
    } catch {
      throw new EditError('The browser is out of storage, so the name was not saved.')
    }
    refreshProjects()
  })
  set({ dialog: { title: 'Rename project', detail: '', action: 'Rename', onConfirm: () => {}, input: { label: 'Project name', value: projectName(get()), accept } } })
}

export function deleteProject({ id, name }: SavedProject) {
  const confirmed = async () => {
    removeProject(localStorage, id)
    if (id !== get().projectId) {
      refreshProjects()
      // There may be room again for what couldn't be saved.
      if (get().saved === 'failed') save()
      return
    }
    for (const other of listProjects(localStorage)) {
      const project = load(other)
      if (project) return enter(other.id, project)
    }
    await createProject(emptyProject(), 'Untitled')
  }
  set({
    dialog: {
      title: `Delete the project "${name}"?`, action: 'Delete project', onConfirm: () => void confirmed(),
      detail: "This deletes its code and its diagram from this browser. You can't undo it. Export it as JSON first if you may need it again.",
    },
  })
}

export async function importFiles(files: File[]) {
  flushTyping()
  try {
    const json = files.find((f) => /\.json$/i.test(f.name))
    if (json) {
      const text = await json.text()
      const project = projectFromJson(text)
      if (canLeave() && await createProject(project, nameFromJson(text) || json.name.replace(/\.json$/i, ''))) toast(`Opened ${json.name} as a new project.`)
      return
    }
    const java = files.filter((f) => /\.java$/i.test(f.name))
    if (!java.length) throw new Error('Choose a project .json file or .java files.')
    const texts = await Promise.all(java.map((f) => f.text()))
    const { project } = get()
    const added = [...project.files]
    java.forEach((f, i) => {
      const file = { id: newId('f'), name: f.name, text: texts[i], attached: true }
      added.push({ ...file, name: freeFileName(added, f.name, packageOf(file)) })
    })
    const hadLayout = Object.keys(project.layout).length > 0
    commit(placeNewBlocks(syncFromCode({ ...project, files: added })), 'load')
    if (!hadLayout) await layoutAll(false)
    else set({ fitSeq: get().fitSeq + 1 })
    toast(`Added ${java.length} Java ${java.length === 1 ? 'file' : 'files'}.`)
  } catch (error) {
    toast(error instanceof Error ? error.message : 'That file could not be read.', 'error')
  }
}

// ---------------------------------------------------------------- folders on disk

const some = (names: string[], limit = 4) => names.slice(0, limit).join(', ') + (names.length > limit ? ` and ${names.length - limit} more` : '')

export async function openFolderFiles(files: FolderFile[]) {
  if (!files.length) return
  try {
    const found = await during('Reading the folder…', importFolder(files))
    const others = found.skipped ? ` Skipped ${plural(found.skipped, 'other file')}.` : ''
    if (!found.read) throw new Error(`There are no Java files in ${found.name}.${others}`)
    if (!canLeave() || !(await createProject(found.project, found.name))) return
    toast(`Read ${plural(found.read, 'Java file')} from ${found.name} into a new project.${others}`)
    if (found.misplaced.length) toast(`The package line decides the folder here, and it differs from the folder on disk for ${some(found.misplaced)}.`)
    if (found.renamed.length) toast(`Two files had the same name in one package, so I added ${some(found.renamed)}.`)
  } catch (error) {
    toast(error instanceof Error ? error.message : 'That folder could not be read.', 'error')
  }
}

/** Write the Java files below `root`, in a folder with the project's name. Asks before it replaces anything. */
export async function exportToFolder(root: FolderHandle) {
  const { project } = get()
  const folder = safeName(projectName(get()))
  const finish = async (plan: FolderPlan) => {
    const { written, failed } = await during('Writing the files…', writeFiles(root, folder, [...plan.fresh, ...plan.changed]))
    const missing = [...plan.failed, ...failed]
    const same = plan.same.length ? ` ${plural(plan.same.length, 'file')} already had the same text.` : ''
    const extra = plan.extra.length ? ` Files that are not in the project stay there: ${some(plan.extra)}.` : ''
    if (missing.length) {
      const all = missing.map((f) => `${f.name} (${f.reason})`)
      toast(`Not written to ${root.name}/${folder}: ${some(all, 10)}. ${written.length ? `Written: ${some(written, 10)}.` : 'No file was written.'}${same}`, 'error')
    } else toast(`Wrote ${plural(written.length, 'Java file')} to ${root.name}/${folder}.${same}${extra} The diagram is only in the JSON export.`)
  }
  try {
    const plan = await during('Comparing with the folder…', planExport(root, folder, exportFiles(project)))
    if (!plan.changed.length) return await finish(plan)
    set({
      dialog: {
        title: `Replace ${plural(plan.changed.length, 'file')} in ${folder}?`, action: 'Replace', items: plan.changed.map((f) => f.name),
        detail: `These files in ${root.name}/${folder} differ from the project. Cancel writes nothing.${plan.extra.length ? ` ${plural(plan.extra.length, 'Java file')} that ${plan.extra.length === 1 ? 'is' : 'are'} not in the project will stay there.` : ''}`,
        onConfirm: () => void finish(plan),
      },
    })
  } catch (error) {
    toast(`The folder could not be used: ${error instanceof Error ? error.message : String(error)}`, 'error')
  }
}

// ---------------------------------------------------------------- interface state

let toastId = 0
export function toast(text: string, tone: Toast['tone'] = 'info') {
  const id = ++toastId
  set({ toasts: [...get().toasts.filter((t) => t.text !== text), { id, text, tone }].slice(-4) })
}
export const dismissToast = (id: number) => set({ toasts: get().toasts.filter((t) => t.id !== id) })

/** Say what is going on while slow work lasts. */
export async function during<T>(busy: string, work: Promise<T>): Promise<T> {
  set({ busy })
  try {
    return await work
  } finally {
    if (get().busy === busy) set({ busy: null })
  }
}

export function updateSettings(change: Partial<Settings>) {
  const settings = { ...get().settings, ...change }
  setBlockView(settings)
  set({ settings })
}
export function setEditing(editing: Editing | null) {
  // What is being edited has to be visible.
  if (editing && editing.part !== 'name') {
    const part = editing.part === 'method' ? 'methods' : 'fields'
    if (!get().settings[part]) updateSettings({ [part]: true })
  }
  set({ editing })
}
export const openPanel = (panel: Panel | null) => set({ panel })

/** Show a class in the editor. With `focus` the keyboard moves there too. */
export function revealClass(classId: string, focus: boolean) {
  const { project, settings, reveal } = get()
  const cls = project.classes.find((c) => c.id === classId)
  const file = project.files.find((f) => f.id === cls?.fileId)
  if (!file) return
  if (!file.attached) {
    if (focus) toast('This block has no Java code yet. Use Generate Java to create it.')
    return
  }
  if (settings.view === 'diagram') {
    if (!focus) return
    updateSettings({ view: 'split' })
  }
  set({ activeFileId: file.id, reveal: { classId, focus, seq: (reveal?.seq ?? 0) + 1 } })
}

/** Show a place in a file, such as a compile error. */
export function jumpTo(fileId: string, line: number, offset: number) {
  if (get().settings.view === 'diagram') updateSettings({ view: 'split' })
  set({ activeFileId: fileId, jump: { fileId, line, offset, seq: (get().jump?.seq ?? 0) + 1 } })
}

/** The innermost class around a text position, or null. */
export function classAt(fileId: string, offset: number): string | null {
  const { project } = get()
  const file = project.files.find((f) => f.id === fileId)
  if (!file) return null
  const hit = parseFile(fileId, file.text).classes.findLast((c) => c.node.startIndex <= offset && offset <= c.node.endIndex)
  return (hit && project.classes.find((c) => c.fileId === fileId && c.path === hit.shape.path)?.id) ?? null
}

// ---------------------------------------------------------------- saving

/** Returns whether it worked. */
export const saveNow = () => save(true)

function save(quiet = false): boolean {
  parseTyped()
  const { project, projectId: id } = get()
  const name = projectName(get())
  try {
    writeProject(localStorage, { id, name }, projectToJson(project))
    set({ saved: 'saved' })
    return true
  } catch {
    if (get().saved !== 'failed' && !quiet) toast(`The browser is out of storage, so "${name}" is no longer saved. Export it as JSON, or delete a project you don't need.`, 'error')
    set({ saved: 'failed' })
    return false
  }
}

export async function start() {
  const stored = localStorage.getItem(SETTINGS_KEY)
  const theme: ThemeName = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  let settings: Settings = { ...DEFAULT_SETTINGS, theme }
  try {
    settings = { ...settings, ...(stored ? (JSON.parse(stored) as Partial<Settings>) : {}) }
  } catch {
    // Damaged settings are not worth stopping for.
  }
  updateSettings(settings)

  try {
    if (migrate(localStorage) === 'damaged') {
      toast('The saved project could not be read, so the sample was opened. A copy of the old data was kept in this browser.', 'error')
    }
  } catch {
    toast('A project from an older version could not be copied, because the browser is out of storage. It is still there.', 'error')
  }
  const saved = listProjects(localStorage)
  const wanted = [sessionStorage.getItem(OPEN_KEY), localStorage.getItem(OPEN_KEY)]
  const rank = (p: SavedProject) => (wanted.includes(p.id) ? wanted.indexOf(p.id) : wanted.length)
  let opened = false
  for (const p of saved.sort((a, b) => rank(a) - rank(b))) {
    const project = load(p)
    if (!project) continue
    await enter(p.id, project)
    opened = true
    break
  }
  if (!opened && !(await createProject(sampleProject(), 'Sample'))) await enter(newId('p'), sampleProject())
  set({ ready: true })
  // The compiler is 8 MB, so it loads after everything else.
  setTimeout(startCompiler, 1000)

  let timer: ReturnType<typeof setTimeout> | undefined
  useStore.subscribe((state, before) => {
    if (state.settings !== before.settings) keep(localStorage, SETTINGS_KEY, JSON.stringify(state.settings))
    if (state.project === before.project || state.projectId !== before.projectId) return
    if (state.saved === 'saved') set({ saved: 'saving' })
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  })
  window.addEventListener('pagehide', () => save())
  // Everything is saved as you go, so there is only a reason to ask when that failed.
  window.addEventListener('beforeunload', (e) => {
    if (get().saved === 'failed' && !save(true)) e.preventDefault()
  })
  // Another tab added, renamed or deleted a project.
  window.addEventListener('storage', refreshProjects)
}
