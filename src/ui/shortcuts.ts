import { useEffect } from 'react'
import { createBlock, deleteSelected, viewport } from '../canvas/actions'
import { run as runJava } from '../run/run'
import { layoutAll, moveBlocks, redo, revealClass, setEditing, undo, updateSettings, useStore } from '../store'

const ARROWS: Record<string, [number, number]> = {
  arrowleft: [-20, 0], arrowright: [20, 0], arrowup: [0, -20], arrowdown: [0, 20],
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

export const RUN_KEYS = `${mod}Enter`

export const SHORTCUTS: [string, string][] = [
  [RUN_KEYS, 'Compile and run'],
  [`${mod}Z`, 'Undo, in the code or the diagram'],
  [`${mod}Shift+Z or ${mod}Y`, 'Redo'],
  ['Alt+1, 2, 3', 'Code only, split, diagram only'],
  ['N', 'New class'],
  ['Enter', 'Go to the code of the selected block'],
  ['F2', 'Rename the selected block'],
  ['Delete', 'Delete the selected blocks or line'],
  [`${mod}A`, 'Select all blocks'],
  ['Shift+drag', 'Select blocks with a box'],
  ['Arrow keys', 'Move the selected blocks'],
  ['F2, Delete, Shift+F10', 'In the file tree: rename, delete, open the menu'],
  ['L', 'Auto-layout'],
  ['F', 'Fit to screen'],
  ['G', 'Snap to grid'],
]

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useStore.getState().dialog) return
      const target = e.target as HTMLElement
      const view = e.altKey && !e.ctrlKey && !e.metaKey && ({ Digit1: 'code', Digit2: 'split', Digit3: 'diagram' } as const)[e.code]
      if (view) {
        e.preventDefault()
        updateSettings({ view })
        return
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        void runJava()
        return
      }
      // Text fields and the code editor keep their own keys.
      if (target.closest('input, textarea, select, [contenteditable="true"], .monaco-editor')) return
      const command = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      const { selected, project, settings } = useStore.getState()
      const run = (action: () => void) => {
        e.preventDefault()
        action()
      }
      if (command) {
        if (key === 'z') run(e.shiftKey ? redo : undo)
        else if (key === 'y') run(redo)
        else if (key === 'a') run(() => useStore.setState({ selected: project.classes.map((c) => c.id) }))
        return
      }
      if (e.altKey) return
      const only = selected.length === 1 ? selected[0] : null
      const arrow = ARROWS[key]
      if (arrow && selected.length && !target.closest('.divider, [popover]')) {
        run(() => moveBlocks(Object.fromEntries(
          selected.map((id) => [id, { x: project.layout[id].x + arrow[0], y: project.layout[id].y + arrow[1] }]),
        )))
      } else if (key === 'delete' || key === 'backspace') run(deleteSelected)
      else if (key === 'f2' && only) run(() => setEditing({ classId: only, part: 'name', index: 0 }))
      else if (key === 'enter' && only && !target.closest('button')) run(() => revealClass(only, true))
      else if (key === 'n') run(() => createBlock('class'))
      else if (key === 'l') run(() => void layoutAll())
      else if (key === 'f') run(viewport.fit)
      else if (key === 'g') run(() => updateSettings({ snap: !settings.snap }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
