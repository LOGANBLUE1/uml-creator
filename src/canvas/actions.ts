import { deleteBlocks, addBlock, freeClassName } from '../java/members'
import { deleteLink } from '../java/links'
import type { ClassKind, Position } from '../model/types'
import { edit, flushTyping, newItemFolder, openFolder, setEditing, updateSettings, useStore } from '../store'

/** Filled in by the canvas, which is the only part that knows the viewport. */
export const viewport: { center: () => Position; fit: () => void } = { center: () => ({ x: 0, y: 0 }), fit: () => {} }

const STEM: Record<ClassKind, string> = {
  class: 'NewClass', abstract: 'NewAbstractClass', interface: 'NewInterface', enum: 'NewEnum', record: 'NewRecord',
}

export function createBlock(kind: ClassKind) {
  flushTyping()
  if (useStore.getState().settings.view === 'code') updateSettings({ view: 'split' })
  const { project, settings } = useStore.getState()
  const name = freeClassName(project, STEM[kind])
  if (!edit((ws) => { addBlock(ws, kind, name, !settings.drawOnly, newItemFolder()) }, { near: viewport.center() })) return
  const added = useStore.getState().project.classes.find((c) => c.name === name && !c.parentId)
  if (!added) return
  if (!settings.drawOnly) openFolder(newItemFolder())
  useStore.setState({ selected: [added.id], ...(settings.drawOnly ? {} : { activeFileId: added.fileId }) })
  setEditing({ classId: added.id, part: 'name', index: 0 })
}

export function deleteSelected() {
  const { selected, project } = useStore.getState()
  const blocks = project.classes.filter((c) => selected.includes(c.id))
  if (blocks.length) edit((ws) => deleteBlocks(ws, blocks))
}

export function deleteRelation(id: string) {
  const relation = useStore.getState().relations.find((r) => r.id === id)
  if (relation) edit((ws) => deleteLink(ws, relation))
}
