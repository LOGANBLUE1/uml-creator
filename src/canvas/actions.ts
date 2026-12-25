import { deleteLink } from '../java/links'
import { addBlock, deleteBlocks, duplicateBlock, freeClassName } from '../java/members'
import type { ClassKind, Position } from '../model/types'
import { edit, flushTyping, moveBlocks, newItemFolder, openFolder, setEditing, toast, updateSettings, useStore } from '../store'
import { align, distribute, type Alignment, type Rects } from './arrange'
import { blockOf } from './block'

/** Filled in by the canvas, which is the only part that knows the viewport. */
export const viewport = {
  center: (): Position => ({ x: 0, y: 0 }),
  fit: (_duration?: number) => {},
  /** Bring a block to the middle and give it the keyboard. */
  show: (_id: string) => {},
  zoom: (_to: number | 'in' | 'out') => {},
  /** Open the choice of relationships, as after dragging a line. */
  connect: (_from: string, _to: string) => {},
  openLine: (_id: string) => {},
}

const STEM: Record<ClassKind, string> = {
  class: 'NewClass', abstract: 'NewAbstractClass', interface: 'NewInterface', enum: 'NewEnum', record: 'NewRecord',
}

export function createBlock(kind: ClassKind, near?: Position) {
  flushTyping()
  if (useStore.getState().settings.view === 'code') updateSettings({ view: 'split' })
  const { project, settings } = useStore.getState()
  const name = freeClassName(project, STEM[kind])
  if (!edit((ws) => { addBlock(ws, kind, name, !settings.drawOnly, newItemFolder()) }, { near: near ?? viewport.center() })) return
  const added = useStore.getState().project.classes.find((c) => c.name === name && !c.parentId)
  if (!added) return
  if (!settings.drawOnly) openFolder(newItemFolder())
  useStore.setState({ selected: [added.id], ...(settings.drawOnly ? {} : { activeFileId: added.fileId }) })
  setEditing({ classId: added.id, part: 'name', index: 0 })
}

const selectedBlocks = () => {
  const { selected, project } = useStore.getState()
  return project.classes.filter((c) => selected.includes(c.id))
}

export function deleteSelected() {
  const blocks = selectedBlocks()
  if (blocks.length) edit((ws) => deleteBlocks(ws, blocks))
}

export function duplicateSelected() {
  flushTyping()
  const { project } = useStore.getState()
  const blocks = selectedBlocks()
  const own = blocks.filter((c) => !c.parentId)
  if (!own.length) {
    if (blocks.length) toast(`${blocks[0].path} is inside another class, so it can't be copied on its own.`, 'error')
    return
  }
  const first = project.layout[own[0].id]
  const files: string[] = []
  const done = edit((ws) => {
    files.length = 0
    for (const c of own) files.push(duplicateBlock(ws, c, freeClassName(project, `${c.name}Copy`)).id)
  }, { near: first && { x: first.x + 40, y: first.y + 40 } })
  if (!done) return
  const copies = useStore.getState().project.classes.filter((c) => files.includes(c.fileId) && !c.parentId)
  useStore.setState({ selected: copies.map((c) => c.id) })
  if (copies.length === 1) setEditing({ classId: copies[0].id, part: 'name', index: 0 })
}

export function deleteRelation(id: string) {
  const relation = useStore.getState().relations.find((r) => r.id === id)
  if (relation) edit((ws) => deleteLink(ws, relation))
}

function selectedRects(): Rects {
  const { layout } = useStore.getState().project
  return Object.fromEntries(selectedBlocks().flatMap((c) => {
    const { width, height } = blockOf(c)
    return layout[c.id] ? [[c.id, { ...layout[c.id], width, height }]] : []
  }))
}
export const alignSelected = (to: Alignment) => moveBlocks(align(selectedRects(), to))
export const distributeSelected = (axis: 'x' | 'y') => moveBlocks(distribute(selectedRects(), axis))
