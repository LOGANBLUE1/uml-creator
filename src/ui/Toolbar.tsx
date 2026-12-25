import { useRef, useState, type ReactNode } from 'react'
import { createBlock, viewport } from '../canvas/actions'
import { run, stop, useRun } from '../run/run'
import type { ClassKind } from '../model/types'
import {
  deleteProject, generateJava, importFiles, layoutAll, newProject, openFolderFiles, openPanel, openSample, projectName, redo,
  renameProject, switchProject, undo, updateSettings, useStore, type Settings, type View,
} from '../store'
import { showsFrames } from '../canvas/frames'
import { exportAs, exportFolder, pickFiles, pickFolder } from './commands'
import { stepThrough } from './ContextMenu'
import { Icon } from './Icon'
import { FIND_KEYS, KEYS, RUN_KEYS } from './shortcuts'

const KINDS: [ClassKind, string][] = [
  ['class', 'Class'], ['abstract', 'Abstract class'], ['interface', 'Interface'], ['enum', 'Enum'], ['record', 'Record'],
]
const VIEWS: [View, string][] = [['code', 'Code'], ['split', 'Split'], ['diagram', 'Diagram']]

/** A button with a menu, built on the browser's own popover so it closes by itself. */
function Menu({ id, label, children }: { id: string; label: ReactNode; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <div className="menu">
      <button popoverTarget={id} aria-haspopup="menu" aria-expanded={open}>{label}<Icon name="chevron" /></button>
      <div
        id={id} ref={panel} popover="auto" role="menu" className="menu-panel"
        onToggle={(e) => {
          const isOpen = e.newState === 'open'
          setOpen(isOpen)
          if (!isOpen) return
          const box = panel.current!.parentElement!.getBoundingClientRect()
          panel.current!.style.top = `${box.bottom + 4}px`
          panel.current!.style.left = `${Math.min(box.left, innerWidth - panel.current!.offsetWidth - 8)}px`
          panel.current!.querySelector('button')?.focus()
        }}
        onClick={() => panel.current!.hidePopover()}
        onKeyDown={(e) => {
          e.stopPropagation()
          stepThrough(e, panel.current!)
        }}
      >
        {children}
      </div>
    </div>
  )
}

const Item = ({ onClick, keys, children }: { onClick: () => void; keys?: string; children: ReactNode }) => (
  <button role="menuitem" onClick={onClick}><span className="menu-label">{children}</span>{keys && <kbd aria-hidden="true">{keys}</kbd>}</button>
)

type Switch = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

function Check({ name, keys, children }: { name: Switch | 'frames'; keys?: string; children: ReactNode }) {
  const on = useStore((s) => (name === 'frames' ? showsFrames(s.settings.frames, s.project.classes) : s.settings[name]))
  return (
    <button role="menuitemcheckbox" aria-checked={on} onClick={() => updateSettings({ [name]: !on })}>
      <span className="check">{on && <Icon name="check" />}</span>
      <span className="menu-label">{children}</span>
      {keys && <kbd aria-hidden="true">{keys}</kbd>}
    </button>
  )
}

export function Toolbar() {
  const { theme, view, drawOnly } = useStore((s) => s.settings)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const drawn = useStore((s) => s.project.files.filter((f) => !f.attached).length)
  const saved = useStore((s) => s.saved)
  const running = useRun((s) => s.phase === 'compiling' || s.phase === 'running')
  const projects = useStore((s) => s.projects)
  const projectId = useStore((s) => s.projectId)
  const name = useStore(projectName)

  return (
    <header className="toolbar">
      <Menu id="menu-file" label="File">
        <p className="menu-heading">{name}</p>
        <Item onClick={renameProject}>Rename project…</Item>
        <hr />
        <div className="project-list" role="group" aria-label="Projects in this browser">
          {projects.map((p) => (
            <div key={p.id}>
              <button role="menuitemradio" aria-checked={p.id === projectId} title={p.name} onClick={() => void switchProject(p.id)}><span>{p.name}</span></button>
              <button className="icon-button" role="menuitem" aria-label={`Delete project ${p.name}`} title="Delete project" onClick={() => deleteProject(p)}><Icon name="trash" /></button>
            </div>
          ))}
        </div>
        <hr />
        <Item onClick={() => void newProject()}>New project</Item>
        <Item onClick={() => void openSample()}>Open sample</Item>
        <Item onClick={pickFiles}>Import project or .java files…</Item>
        <Item onClick={pickFolder}>Import folder…</Item>
        <hr />
        <Item onClick={() => void exportAs('json')}>Export project (JSON)</Item>
        <Item onClick={() => void exportFolder()}>Export Java (folder)…</Item>
        <Item onClick={() => void exportAs('zip')}>Export Java (ZIP)</Item>
        <p className="hint">Java files don't contain the diagram. Use JSON to keep it.</p>
        <Item onClick={() => openPanel({ kind: 'image' })}>Export diagram image…</Item>
      </Menu>
      <input
        id="pick-files" type="file" hidden multiple accept=".json,.java" aria-label="Import files"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void importFiles(files)
        }}
      />
      <input
        id="pick-folder" type="file" hidden multiple aria-label="Import folder" {...{ webkitdirectory: '' }}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])].map((f) => ({ path: f.webkitRelativePath, text: () => f.text() }))
          e.target.value = ''
          void openFolderFiles(files)
        }}
      />
      <button className="project-name" title={`${name}. Click to rename the project.`} aria-label={`Rename project ${name}`} onClick={renameProject}>{name}</button>
      <Menu id="menu-add" label="Add block">
        {KINDS.map(([kind, label]) => <Item key={kind} keys={kind === 'class' ? 'N' : undefined} onClick={() => createBlock(kind)}>{label}</Item>)}
      </Menu>

      <span className="group">
        <button className="icon-button" aria-label="Undo" title={`Undo (${KEYS.undo})`} disabled={!canUndo} onClick={undo}><Icon name="undo" /></button>
        <button className="icon-button" aria-label="Redo" title={`Redo (${KEYS.redo})`} disabled={!canRedo} onClick={redo}><Icon name="redo" /></button>
      </span>
      <span className="group">
        <button aria-label="Auto-layout" title="Arrange all blocks (L)" onClick={() => void layoutAll()}><Icon name="layout" /><span className="wide">Auto-layout</span></button>
        <button className="icon-button" aria-label="Fit to screen" title="Fit to screen (F)" onClick={() => viewport.fit()}><Icon name="fit" /></button>
        <Menu id="menu-view" label="View">
          <Check name="fields">Show fields</Check>
          <Check name="methods">Show methods</Check>
          <Check name="frames" keys="P">Show package frames</Check>
          <hr />
          <Check name="spotlight" keys="H">Highlight related blocks</Check>
          <Check name="snap" keys="G">Snap to grid</Check>
          <Check name="minimap">Show minimap</Check>
          <Check name="files">Show file tree</Check>
          <Check name="live">Check code while typing</Check>
        </Menu>
      </span>
      <label className="switch" title="New blocks are drawings only. Generate Java from them when you are ready.">
        <input type="checkbox" aria-label="Draw without code" checked={drawOnly} onChange={(e) => updateSettings({ drawOnly: e.target.checked })} />
        <span className="long">Draw without code</span><span className="short">Draw only</span>
      </label>
      {drawn > 0 && <button className="primary" onClick={generateJava}>Generate Java ({drawn})</button>}

      <span className="group">
        {running
          ? <button className="run" onClick={stop}><Icon name="stop" />Stop</button>
          : <button className="run" title={`Compile the Java code and run it (${RUN_KEYS})`} onClick={() => void run()}><Icon name="play" />Run</button>}
      </span>

      <span className="spacer" />
      <span className={`saved is-${saved}`} role="status">
        {saved === 'failed' ? 'Not saved' : saved === 'saving' ? 'Saving…' : 'Saved in this browser'}
      </span>
      <button className="search" title={`Search classes, members, files and commands (${FIND_KEYS})`} onClick={() => openPanel({ kind: 'find' })}>
        <Icon name="search" /><span className="wide">Search</span><kbd className="wide" aria-hidden="true">{FIND_KEYS}</kbd>
      </button>
      <span className="segmented" role="group" aria-label="View">
        {VIEWS.map(([id, label]) => (
          <button key={id} aria-pressed={view === id} onClick={() => updateSettings({ view: id })}>{label}</button>
        ))}
      </span>
      <button
        className="icon-button" aria-label={theme === 'light' ? 'Use dark theme' : 'Use light theme'}
        title={theme === 'light' ? 'Dark theme' : 'Light theme'} onClick={() => updateSettings({ theme: theme === 'light' ? 'dark' : 'light' })}
      >
        <Icon name={theme === 'light' ? 'moon' : 'sun'} />
      </button>
      <button className="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => openPanel({ kind: 'keys' })}><Icon name="help" /></button>
    </header>
  )
}
