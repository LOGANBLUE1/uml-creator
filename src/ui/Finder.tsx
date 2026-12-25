import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createBlock, deleteSelected, duplicateSelected, viewport } from '../canvas/actions'
import { showsFrames } from '../canvas/frames'
import { RELATION_LABEL } from '../java/links'
import { memberStart } from '../java/members'
import { parseFile } from '../java/parser'
import type { UmlClass } from '../model/types'
import { formatField, formatMethod } from '../model/uml'
import { run } from '../run/run'
import {
  addFile, generateJava, jumpTo, layoutAll, newProject, openPanel, openSample, redo, renameProject, revealClass, switchProject, undo,
  updateSettings, useStore,
} from '../store'
import { exportAs, exportFolder, pickFiles, pickFolder } from './commands'
import { score } from './match'
import { Modal } from './Modal'
import { keysOf } from './shortcuts'

interface Entry {
  id: string
  /** What the search looks at. */
  name: string
  text: string
  kind: string
  keys?: string
  act: () => void
}

const LIMIT = 50

function showClass(cls: UmlClass) {
  const { settings } = useStore.getState()
  useStore.setState({ selected: [cls.id] })
  if (settings.view === 'code') revealClass(cls.id, true)
  else {
    revealClass(cls.id, false)
    viewport.show(cls.id)
  }
}

function showMember(cls: UmlClass, part: 'field' | 'method' | 'constant', index: number) {
  const { project } = useStore.getState()
  const file = project.files.find((f) => f.id === cls.fileId)
  const parsed = file?.attached && parseFile(file.id, file.text).classes.find((c) => c.shape.path === cls.path)
  useStore.setState({ selected: [cls.id] })
  viewport.show(cls.id)
  if (!file || !parsed) return
  const start = memberStart(parsed, part, index)
  jumpTo(file.id, file.text.slice(0, start).split('\n').length, start)
}

function commands(): Entry[] {
  const { settings, selected, past, future, project, projects, projectId } = useStore.getState()
  const framed = showsFrames(settings.frames, project.classes)
  const list: [string, () => void, boolean?][] = [
    ['New class', () => createBlock('class')],
    ['New abstract class', () => createBlock('abstract')],
    ['New interface', () => createBlock('interface')],
    ['New enum', () => createBlock('enum')],
    ['New record', () => createBlock('record')],
    ['New file', () => addFile()],
    ['Compile and run', () => void run()],
    ['Undo', undo, past.length > 0],
    ['Redo', redo, future.length > 0],
    ['Auto-layout', () => void layoutAll()],
    ['Fit to screen', () => viewport.fit()],
    ['Duplicate the selected blocks', duplicateSelected, selected.length > 0],
    ['Delete the selected blocks', deleteSelected, selected.length > 0],
    ['Generate Java', generateJava, project.files.some((f) => !f.attached)],
    [settings.fields ? 'Hide fields' : 'Show fields', () => updateSettings({ fields: !settings.fields })],
    [settings.methods ? 'Hide methods' : 'Show methods', () => updateSettings({ methods: !settings.methods })],
    [framed ? 'Hide package frames' : 'Show package frames', () => updateSettings({ frames: !framed })],
    [settings.spotlight ? 'Stop highlighting related blocks' : 'Highlight related blocks', () => updateSettings({ spotlight: !settings.spotlight })],
    [settings.minimap ? 'Hide the minimap' : 'Show the minimap', () => updateSettings({ minimap: !settings.minimap })],
    [settings.snap ? 'Turn off snap to grid' : 'Snap to grid', () => updateSettings({ snap: !settings.snap })],
    [settings.files ? 'Hide the file tree' : 'Show the file tree', () => updateSettings({ files: !settings.files })],
    [settings.live ? 'Stop checking code while typing' : 'Check code while typing', () => updateSettings({ live: !settings.live })],
    ['Show code only', () => updateSettings({ view: 'code' })],
    ['Show code and diagram', () => updateSettings({ view: 'split' })],
    ['Show diagram only', () => updateSettings({ view: 'diagram' })],
    [settings.theme === 'light' ? 'Use dark theme' : 'Use light theme', () => updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })],
    ['New project', () => void newProject()],
    ['Rename project', renameProject],
    ['Open sample', () => void openSample()],
    ['Import project or .java files', pickFiles],
    ['Import folder', pickFolder],
    ['Export project (JSON)', () => void exportAs('json')],
    ['Export Java (folder)', () => void exportFolder()],
    ['Export Java (ZIP)', () => void exportAs('zip')],
    ['Export diagram image', () => openPanel({ kind: 'image' })],
    ['Keyboard shortcuts', () => openPanel({ kind: 'keys' })],
  ]
  return [
    ...list.filter(([, , on]) => on !== false).map(([text, act]) => ({ id: `command:${text}`, name: text, text, kind: 'Command', keys: keysOf(text), act })),
    ...projects.filter((p) => p.id !== projectId).map((p) => ({ id: p.id, name: p.name, text: p.name, kind: 'Project', act: () => void switchProject(p.id) })),
  ]
}

function things(): Entry[] {
  const { project, relations } = useStore.getState()
  const byId = new Map(project.classes.map((c) => [c.id, c]))
  const members = project.classes.flatMap((c): Entry[] => [
    ...c.constants.map((name, i) => ({ id: `${c.id}:c${i}`, name, text: name, kind: `Constant in ${c.path}`, act: () => showMember(c, 'constant', i) })),
    ...c.fields.map((f, i) => ({ id: `${c.id}:f${i}`, name: f.name, text: formatField(f), kind: `Field in ${c.path}`, act: () => showMember(c, 'field', i) })),
    ...c.methods.map((m, i) => ({ id: `${c.id}:m${i}`, name: m.name, text: formatMethod(m), kind: `Method in ${c.path}`, act: () => showMember(c, 'method', i) })),
  ])
  return [
    ...project.classes.map((c) => ({ id: c.id, name: c.path, text: c.path, kind: c.packageName ? `Class in ${c.packageName}` : 'Class', act: () => showClass(c) })),
    ...members,
    ...project.files.filter((f) => f.attached).map((f) => ({
      id: f.id, name: f.name, text: f.name, kind: 'File',
      act: () => {
        if (useStore.getState().settings.view === 'diagram') updateSettings({ view: 'split' })
        useStore.setState({ activeFileId: f.id })
      },
    })),
    ...relations.map((r) => {
      const text = `${byId.get(r.from)?.path} → ${byId.get(r.to)?.path}`
      return { id: `line:${r.id}`, name: text, text, kind: `${RELATION_LABEL[r.type]} line`, act: () => viewport.openLine(r.id) }
    }),
  ]
}

/** Search for anything and go there. With `from`, it picks the block at the other end of a new line. */
export function Finder({ from }: { from?: string }) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const all = useMemo((): Entry[] => {
    if (!from) return [...things(), ...commands()]
    return useStore.getState().project.classes.map((c) => ({
      id: c.id, name: c.path, text: c.path, kind: c.packageName || 'Block', act: () => viewport.connect(from, c.id),
    }))
  }, [from])
  const found = useMemo(() => {
    // Without a search the members would bury everything else.
    if (!query.trim()) return all.filter((e) => from || e.kind === 'Command' || e.kind === 'Project').slice(0, LIMIT)
    return all.map((e) => [score(query, e.name), e] as const).filter(([s]) => s > 0).sort(([a], [b]) => b - a).slice(0, LIMIT).map(([, e]) => e)
  }, [all, query, from])
  const current = Math.min(at, found.length - 1)

  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current, found])

  const choose = (entry: Entry | undefined) => {
    if (!entry) return
    openPanel(null)
    // After the focus went back, so the action can take it elsewhere.
    setTimeout(entry.act)
  }
  return (
    <Modal label={from ? 'Connect to' : 'Search'} className="palette" onClose={() => openPanel(null)}>
      <input
        autoFocus role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" spellCheck={false}
        aria-label={from ? 'Block to connect to' : 'Search classes, members, files and commands'}
        aria-activedescendant={found.length ? `palette-${current}` : undefined}
        placeholder={from ? 'Connect to…' : 'Search classes, members, files and commands'} value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          const step = ({ ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 } as Record<string, number>)[e.key]
          if (step) {
            e.preventDefault()
            const next = current + step
            setAt(Math.abs(step) === 1 ? (next + found.length) % Math.max(1, found.length) : Math.max(0, Math.min(found.length - 1, next)))
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            choose(found[current])
          } else if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            openPanel(null)
          }
        }}
      />
      <div className="palette-list" role="listbox" id="palette-list" aria-label="Results" ref={list}>
        {found.map((e, i) => (
          <div
            key={e.id} id={`palette-${i}`} role="option" aria-selected={i === current} className="palette-row"
            onPointerMove={() => i !== current && setAt(i)} onClick={() => choose(e)}
          >
            <span className="palette-name">{e.text}</span>
            <span className="palette-kind">{e.kind === 'Command' ? e.keys : e.kind}</span>
          </div>
        ))}
        {!found.length && <p className="hint">Nothing matches "{query}".</p>}
      </div>
    </Modal>
  )
}
