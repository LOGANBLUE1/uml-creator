import { useRef, useState, type ReactNode } from 'react'
import { createBlock, viewport } from '../canvas/actions'
import { download, javaZip, svgToPng } from '../export/files'
import { safeName, type FolderHandle } from '../export/folder'
import { projectToJson } from '../export/json'
import { diagramSvg } from '../export/svg'
import { run, stop, useRun } from '../run/run'
import type { ClassKind } from '../model/types'
import {
  deleteProject, exportToFolder, flushTyping, generateJava, importFiles, layoutAll, newProject, openFolderFiles, openSample, projectName, redo,
  renameProject, switchProject, toast, undo, updateSettings, useStore, type View,
} from '../store'
import { Icon } from './Icon'
import { RUN_KEYS, SHORTCUTS } from './shortcuts'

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
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
          if (!step) return
          e.preventDefault()
          const items = [...panel.current!.querySelectorAll('button')]
          items.at((items.indexOf(document.activeElement as HTMLButtonElement) + step) % items.length)?.focus()
        }}
      >
        {children}
      </div>
    </div>
  )
}

const Item = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button role="menuitem" onClick={onClick}>{children}</button>
)

type FolderPicker = (options: { mode: 'readwrite'; id: string }) => Promise<FolderHandle>

async function exportFolder() {
  flushTyping()
  if (!useStore.getState().project.files.some((f) => f.attached)) {
    toast('There are no Java files to export yet.', 'error')
    return
  }
  const pick = (window as unknown as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker
  if (!pick) {
    await exportAs('zip')
    toast("This browser can't write to folders, so I made a ZIP with the same folders in it.")
    return
  }
  let root: FolderHandle
  try {
    root = await pick.call(window, { mode: 'readwrite', id: 'java-export' })
  } catch (error) {
    // Closing the picker is not a mistake.
    if (error instanceof Error && error.name === 'AbortError') return
    toast(`Nothing was written, because the browser didn't give access to a folder. ${error instanceof Error ? error.message : ''}`, 'error')
    return
  }
  await exportToFolder(root)
}

async function exportAs(kind: 'json' | 'zip' | 'png' | 'svg') {
  flushTyping()
  const { project, relations, settings } = useStore.getState()
  const name = projectName(useStore.getState())
  try {
    if (kind === 'json') return download(projectToJson(project, name), `${safeName(name)}.json`, 'application/json')
    if (kind === 'zip') {
      if (!project.files.some((f) => f.attached)) throw new Error('There are no Java files to export yet.')
      return download(await javaZip(project), 'java-source.zip')
    }
    if (!project.classes.length) throw new Error('The diagram is empty.')
    const image = diagramSvg(project.classes, relations, project.layout, settings.theme)
    if (kind === 'svg') download(image.svg, 'diagram.svg', 'image/svg+xml')
    else download(await svgToPng(image), 'diagram.png')
  } catch (error) {
    toast(error instanceof Error ? error.message : 'The export failed.', 'error')
  }
}

export function Toolbar() {
  const { theme, view, snap, drawOnly } = useStore((s) => s.settings)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const drawn = useStore((s) => s.project.files.filter((f) => !f.attached).length)
  const saved = useStore((s) => s.saved)
  const running = useRun((s) => s.phase === 'compiling' || s.phase === 'running')
  const picker = useRef<HTMLInputElement>(null)
  const folderPicker = useRef<HTMLInputElement>(null)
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
        <Item onClick={() => picker.current!.click()}>Import project or .java files…</Item>
        <Item onClick={() => folderPicker.current!.click()}>Import folder…</Item>
        <hr />
        <Item onClick={() => void exportAs('json')}>Export project (JSON)</Item>
        <Item onClick={() => void exportFolder()}>Export Java (folder)…</Item>
        <Item onClick={() => void exportAs('zip')}>Export Java (ZIP)</Item>
        <p className="hint">Java files don't contain the diagram. Use JSON to keep it.</p>
        <Item onClick={() => void exportAs('png')}>Export diagram (PNG)</Item>
        <Item onClick={() => void exportAs('svg')}>Export diagram (SVG)</Item>
      </Menu>
      <input
        ref={picker} type="file" hidden multiple accept=".json,.java" aria-label="Import files"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void importFiles(files)
        }}
      />
      <input
        ref={folderPicker} type="file" hidden multiple aria-label="Import folder" {...{ webkitdirectory: '' }}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])].map((f) => ({ path: f.webkitRelativePath, text: () => f.text() }))
          e.target.value = ''
          void openFolderFiles(files)
        }}
      />
      <Menu id="menu-add" label="Add block">
        {KINDS.map(([kind, label]) => <Item key={kind} onClick={() => createBlock(kind)}>{label}</Item>)}
      </Menu>

      <span className="group">
        <button className="icon-button" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={undo}><Icon name="undo" /></button>
        <button className="icon-button" aria-label="Redo" title="Redo" disabled={!canRedo} onClick={redo}><Icon name="redo" /></button>
      </span>
      <span className="group">
        <button title="Arrange all blocks (L)" onClick={() => void layoutAll()}><Icon name="layout" /><span className="wide">Auto-layout</span></button>
        <button className="icon-button" aria-label="Fit to screen" title="Fit to screen (F)" onClick={() => viewport.fit()}><Icon name="fit" /></button>
        <button className="icon-button" aria-label="Snap to grid" title="Snap to grid (G)" aria-pressed={snap} onClick={() => updateSettings({ snap: !snap })}><Icon name="grid" /></button>
      </span>
      <label className="switch" title="New blocks are drawings only. Generate Java from them when you are ready.">
        <input type="checkbox" checked={drawOnly} onChange={(e) => updateSettings({ drawOnly: e.target.checked })} />
        Draw without code
      </label>
      {drawn > 0 && <button className="primary" onClick={generateJava}>Generate Java ({drawn})</button>}

      <span className="group">
        {running
          ? <button onClick={stop}><Icon name="stop" />Stop</button>
          : <button title={`Compile the Java code and run it (${RUN_KEYS})`} onClick={() => void run()}><Icon name="play" />Run</button>}
      </span>

      <span className="spacer" />
      <span className={`saved is-${saved}`} role="status">
        {saved === 'failed' ? 'Not saved' : saved === 'saving' ? 'Saving…' : 'Saved in this browser'}
      </span>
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
      <Menu id="menu-help" label="Keys">
        <dl className="shortcuts">
          {SHORTCUTS.map(([keys, what]) => <div key={keys}><dt>{keys}</dt><dd>{what}</dd></div>)}
        </dl>
      </Menu>
    </header>
  )
}
