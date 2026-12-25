import { useEffect } from 'react'
import { createBlock, deleteSelected, duplicateSelected, viewport } from '../canvas/actions'
import { showsFrames } from '../canvas/frames'
import { run as runJava } from '../run/run'
import { layoutAll, moveBlocks, openPanel, redo, revealClass, setEditing, undo, updateSettings, useStore } from '../store'

const ARROWS: Record<string, [number, number]> = {
  arrowleft: [-20, 0], arrowright: [20, 0], arrowup: [0, -20], arrowdown: [0, 20],
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'
const shift = isMac ? '⇧' : 'Shift+'

export const RUN_KEYS = `${mod}Enter`
export const FIND_KEYS = `${mod}K`
export const KEYS = { undo: `${mod}Z`, redo: `${mod}${shift}Z`, duplicate: `${mod}D`, menu: `${shift}F10` }

export const SHORTCUTS: [string, [string, string][]][] = [
  ['Everywhere', [
    [FIND_KEYS, 'Search classes, members, files and commands'],
    [RUN_KEYS, 'Compile and run'],
    [KEYS.undo, 'Undo, in the code or the diagram'],
    [`${KEYS.redo} or ${mod}Y`, 'Redo'],
    ['F6', 'Go to the next part: toolbar, code, diagram'],
    ['Alt+1, 2, 3', 'Code only, split, diagram only'],
    ['?', 'Keyboard shortcuts'],
  ]],
  ['Diagram', [
    ['Tab', 'Go to the next block'],
    ['N', 'New class'],
    ['Enter', 'Go to the code of the selected block'],
    ['F2', 'Rename the selected block'],
    [KEYS.duplicate, 'Duplicate the selected blocks'],
    ['Delete', 'Delete the selected blocks or line'],
    [KEYS.menu, 'Open the menu of the selected blocks'],
    [`${mod}A`, 'Select all blocks'],
    ['Shift+drag', 'Select blocks with a box'],
    ['Arrow keys', 'Move the selected blocks'],
    ['H', 'Highlight related blocks'],
    ['P', 'Show package frames'],
  ]],
  ['Diagram view', [
    ['L', 'Auto-layout'],
    ['F', 'Fit to screen'],
    ['0', 'Zoom to 100%'],
    ['+ and -', 'Zoom in and out'],
    ['G', 'Snap to grid'],
  ]],
  ['File tree', [
    ['Arrow keys', 'Move through folders and files'],
    ['F2', 'Rename a file or folder'],
    ['Delete', 'Delete a file or folder'],
    [KEYS.menu, 'Open the menu of a file or folder'],
  ]],
]

/** The keys for a command in the search, if it has any. */
export const keysOf = (command: string): string | undefined => ({
  Undo: KEYS.undo, Redo: KEYS.redo, 'Compile and run': RUN_KEYS, 'New class': 'N', 'Auto-layout': 'L', 'Fit to screen': 'F', 'Keyboard shortcuts': '?',
  'Duplicate the selected blocks': KEYS.duplicate, 'Show code only': 'Alt+1', 'Show code and diagram': 'Alt+2', 'Show diagram only': 'Alt+3',
} as Record<string, string>)[command]

export function useShortcuts() {
  useEffect(() => {
    const onPane = (e: KeyboardEvent) => {
      const { dialog, panel } = useStore.getState()
      if (e.key !== 'F6' || e.ctrlKey || e.metaKey || e.altKey || dialog || panel) return
      e.preventDefault()
      e.stopPropagation()
      const parts = ['.toolbar', '.code-pane', '.canvas'].map((p) => document.querySelector<HTMLElement>(p)!).filter((p) => p.checkVisibility({ visibilityProperty: true }))
      const now = parts.findIndex((p) => p.contains(document.activeElement))
      const next = parts.at((now + (e.shiftKey ? -1 : 1)) % parts.length)!
      const goal = ['.react-flow__node.selected, .react-flow__node', '.monaco-editor textarea, .monaco-editor .native-edit-context', 'button']
        .map((g) => next.querySelector<HTMLElement>(g)).find(Boolean)
      goal?.focus()
    }
    /** Before the code editor, which has key pairs that start with Ctrl+K. */
    const onFirst = (e: KeyboardEvent) => {
      const { dialog, panel } = useStore.getState()
      if (dialog || panel || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k' || !(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey)) return
      e.preventDefault()
      e.stopPropagation()
      openPanel({ kind: 'find' })
    }
    const onKey = (e: KeyboardEvent) => {
      const { dialog, panel } = useStore.getState()
      if (dialog || panel) return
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
        // Without a selection the browser may have it, for its bookmark.
        else if (key === 'd' && !e.shiftKey && selected.length) run(duplicateSelected)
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
      else if (key === '?') run(() => openPanel({ kind: 'keys' }))
      else if (key === 'n') run(() => createBlock('class'))
      else if (key === 'l') run(() => void layoutAll())
      else if (key === 'f') run(() => viewport.fit())
      else if (key === '0') run(() => viewport.zoom(1))
      else if (key === '+' || key === '=') run(() => viewport.zoom('in'))
      else if (key === '-') run(() => viewport.zoom('out'))
      else if (key === 'g') run(() => updateSettings({ snap: !settings.snap }))
      else if (key === 'p') run(() => updateSettings({ frames: !showsFrames(settings.frames, project.classes) }))
      else if (key === 'h') run(() => updateSettings({ spotlight: !settings.spotlight }))
    }
    window.addEventListener('keydown', onFirst, true)
    window.addEventListener('keydown', onPane, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onFirst, true)
      window.removeEventListener('keydown', onPane, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
}
