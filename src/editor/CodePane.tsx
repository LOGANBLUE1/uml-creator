import { useEffect, useRef, useState } from 'react'
import { parseFile, syntaxErrors } from '../java/parser'
import type { Problem } from '../run/javac'
import { findFile, isMissingLibrary } from '../run/errors'
import { startLiveCheck, useLive } from '../run/live'
import { run, useRun } from '../run/run'
import {
  addFile, classAt, deleteFile, flushTyping, redo, renameFile, typeText, undo, updateSettings, useStore,
} from '../store'
import { Icon } from '../ui/Icon'
import { FileTree } from './FileTree'
import { Problems } from './Problems'
import { minimalChange, monaco, type Monaco } from './monaco'

const models = new Map<string, Monaco.editor.ITextModel>()
/** True while the app itself writes into Monaco, so that change isn't reported back as typing. */
let writing = false

/** Bring the Monaco models in line with the project's files. */
function syncModels() {
  const { files } = useStore.getState().project
  const shown = files.filter((f) => f.attached)
  for (const file of shown) {
    let model = models.get(file.id)
    if (!model) {
      model = monaco.editor.createModel(file.text, 'java', monaco.Uri.parse(`file:///${file.id}.java`))
      model.updateOptions({ tabSize: 4, insertSpaces: true })
      model.detectIndentation(true, 4)
      models.set(file.id, model)
      const { id } = file
      const created = model
      created.onDidChangeContent(() => {
        // Compile errors belong to the text that was compiled. While typing they stay until the next check, so they don't blink.
        if (!useStore.getState().settings.live) monaco.editor.setModelMarkers(created, 'javac', [])
        if (!writing) typeText(id, created.getValue())
      })
    }
    const change = minimalChange(model.getValue(), file.text)
    if (!change) continue
    writing = true
    try {
      const range = monaco.Range.fromPositions(model.getPositionAt(change.start), model.getPositionAt(change.end))
      model.applyEdits([{ range, text: change.text }])
      // Mixed line endings can't be patched in place.
      if (model.getValue() !== file.text) model.setValue(file.text)
    } finally {
      writing = false
    }
  }
  for (const [id, model] of models) {
    if (shown.some((f) => f.id === id)) continue
    model.dispose()
    models.delete(id)
  }
}

function markErrors(fileId: string) {
  const model = models.get(fileId)
  if (!model || model.isDisposed()) return
  const text = model.getValue()
  if (text !== useStore.getState().project.files.find((f) => f.id === fileId)?.text) return
  const markers = syntaxErrors(parseFile(fileId, text).root).map((e) => {
    const [a, b] = [model.getPositionAt(e.start), model.getPositionAt(e.end)]
    return {
      startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column,
      message: e.message, severity: monaco.MarkerSeverity.Error,
    }
  })
  monaco.editor.setModelMarkers(model, 'java', markers)
}

/** Underline what the last compile complained about. */
function markProblems(problems: Problem[]) {
  const { files } = useStore.getState().project
  const byFile = Map.groupBy(problems, (p) => findFile(files, p)?.id)
  for (const [id, model] of models) {
    const own = byFile.get(id)
    if (!own && !monaco.editor.getModelMarkers({ owner: 'javac', resource: model.uri }).length) continue
    monaco.editor.setModelMarkers(model, 'javac', (own ?? []).map((p) => {
      const missing = isMissingLibrary(p)
      const [a, b] = [model.getPositionAt(p.start), model.getPositionAt(p.end)]
      return {
        startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column,
        message: missing ? `${p.message}\nThis browser's Java library is only part of the JDK, so this may be fine with a real one.` : p.message,
        severity: missing ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
      }
    }))
  }
}

export function CodePane() {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor>(null)
  const views = useRef(new Map<string, Monaco.editor.ICodeEditorViewState | null>())
  const highlight = useRef<Monaco.editor.IEditorDecorationsCollection>(null)
  const activeFileId = useStore((s) => s.activeFileId)
  const theme = useStore((s) => s.settings.theme)
  const reveal = useStore((s) => s.reveal)
  const jump = useStore((s) => s.jump)
  const showFiles = useStore((s) => s.settings.files)

  useEffect(() => {
    syncModels()
    const instance = monaco.editor.create(host.current!, {
      model: null, automaticLayout: true, minimap: { enabled: false }, fontSize: 13, lineHeight: 20,
      scrollBeyondLastLine: false, padding: { top: 10, bottom: 10 }, renderLineHighlight: 'line',
      ariaLabel: 'Java code', fixedOverflowWidgets: true, wordBasedSuggestions: 'allDocuments',
    })
    editor.current = instance
    highlight.current = instance.createDecorationsCollection()
    // One history for both sides, so Monaco's own undo is replaced.
    const { CtrlCmd, Shift } = monaco.KeyMod
    instance.addCommand(CtrlCmd | monaco.KeyCode.KeyZ, undo)
    instance.addCommand(CtrlCmd | Shift | monaco.KeyCode.KeyZ, redo)
    instance.addCommand(CtrlCmd | monaco.KeyCode.KeyY, redo)
    instance.addCommand(CtrlCmd | monaco.KeyCode.Enter, () => void run())

    const follow = () => {
      const model = instance.getModel()
      const position = instance.getPosition()
      const fileId = useStore.getState().activeFileId
      if (!model || !position || !fileId || model !== models.get(fileId)) return
      const id = classAt(fileId, model.getOffsetAt(position))
      if (id !== useStore.getState().cursorClassId) useStore.setState({ cursorClassId: id })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const moved = instance.onDidChangeCursorPosition(() => {
      highlight.current?.clear()
      clearTimeout(timer)
      timer = setTimeout(follow, 60)
    })
    const unsubscribe = useStore.subscribe((state, before) => {
      if (state.project.files !== before.project.files && state.origin !== 'code') syncModels()
      if (state.project.classes !== before.project.classes || state.project.files !== before.project.files) {
        clearTimeout(timer)
        timer = setTimeout(() => {
          follow()
          const { activeFileId: id } = useStore.getState()
          if (id) markErrors(id)
        }, 200)
      }
    })
    const unsubscribeRun = useRun.subscribe((state, before) => {
      if (state.problems !== before.problems) markProblems(state.problems)
    })
    const unsubscribeLive = useLive.subscribe((state, before) => {
      // Marks can also come from a run, so every finished check draws them again.
      if (state.problems !== before.problems || (state.phase === 'done' && before.phase !== 'done')) markProblems(state.problems)
    })
    startLiveCheck()
    return () => {
      clearTimeout(timer)
      unsubscribe()
      unsubscribeRun()
      unsubscribeLive()
      moved.dispose()
      instance.dispose()
      editor.current = null
    }
  }, [])

  useEffect(() => monaco.editor.setTheme(`uml-${theme}`), [theme])

  useEffect(() => {
    const instance = editor.current
    if (!instance) return
    const model = activeFileId ? (models.get(activeFileId) ?? null) : null
    if (instance.getModel() !== model) {
      instance.setModel(model)
      const saved = activeFileId && views.current.get(activeFileId)
      if (saved) instance.restoreViewState(saved)
      if (activeFileId) markErrors(activeFileId)
    }
    const remembered = views.current
    return () => {
      if (activeFileId && models.has(activeFileId)) remembered.set(activeFileId, instance.saveViewState())
    }
  }, [activeFileId])

  useEffect(() => {
    const instance = editor.current
    const model = instance?.getModel()
    if (!reveal || !instance || !model) return
    flushTyping()
    const { project } = useStore.getState()
    const cls = project.classes.find((c) => c.id === reveal.classId)
    const file = project.files.find((f) => f.id === cls?.fileId)
    if (!cls || !file || model !== models.get(file.id)) return
    const name = parseFile(file.id, file.text).classes.find((c) => c.shape.path === cls.path)?.node.childForFieldName('name')
    if (name) {
      const position = model.getPositionAt(name.startIndex)
      const range = monaco.Range.fromPositions(position, model.getPositionAt(name.endIndex))
      instance.setPosition(position)
      instance.revealRangeInCenterIfOutsideViewport(range)
      highlight.current?.set([{ range, options: { className: 'code-target', isWholeLine: true } }])
    }
    if (reveal.focus) instance.focus()
  }, [reveal])

  useEffect(() => {
    const instance = editor.current
    const model = instance?.getModel()
    if (!jump || !instance || !model || model !== models.get(jump.fileId)) return
    const position = model.getPositionAt(jump.offset)
    instance.setPosition(position.lineNumber === jump.line ? position : { lineNumber: Math.min(jump.line, model.getLineCount()), column: 1 })
    instance.revealPositionInCenterIfOutsideViewport(instance.getPosition()!)
    instance.focus()
  }, [jump])

  return (
    <section className="code-pane" aria-label="Java code">
      <Tabs />
      <div className="code-body">
        {showFiles && <FileTree />}
        <div className="editor-host" ref={host} hidden={!activeFileId} />
        {!activeFileId && (
          <div className="empty">
            <p>No Java files yet.</p>
            <button onClick={() => addFile()}>Add a file</button>
          </div>
        )}
      </div>
      <Problems />
    </section>
  )
}

function Tabs() {
  const files = useStore((s) => s.project.files)
  const classes = useStore((s) => s.project.classes)
  const active = useStore((s) => s.activeFileId)
  const tree = useStore((s) => s.tree)
  const showFiles = useStore((s) => s.settings.files)
  const [renaming, setRenaming] = useState<string | null>(null)
  const strip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, files.length])

  return (
    <div className="tabs">
      <button
        className="tab-add" aria-label="File tree" title={showFiles ? 'Hide the file tree' : 'Show the file tree'} aria-pressed={showFiles}
        onClick={() => updateSettings({ files: !showFiles })}
      >
        <Icon name="sidebar" />
      </button>
      <div
        className="tab-strip" role="tablist" aria-label="Java files" ref={strip}
        onWheel={(e) => {
          if (!e.deltaX) strip.current!.scrollLeft += e.deltaY
        }}
      >
        {files.filter((f) => f.attached).map((f) => {
          // The folder tells files with the same name apart.
          const folder = tree.some((t) => t.id !== f.id && t.name === f.name) && tree.find((t) => t.id === f.id)?.folder
          const broken = classes.some((c) => c.fileId === f.id && c.stale)
          if (renaming === f.id) {
            return (
              <input
                key={f.id} className="tab-rename" defaultValue={f.name} aria-label="File name" autoFocus
                onFocus={(e) => e.target.setSelectionRange(0, f.name.replace(/\.java$/, '').length)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (renameFile(f.id, e.currentTarget.value)) setRenaming(null)
                  }
                  if (e.key === 'Escape') setRenaming(null)
                }}
                onBlur={() => setRenaming(null)}
              />
            )
          }
          return (
            <div key={f.id} className={`tab${f.id === active ? ' is-active' : ''}`}>
              <button
                role="tab" aria-selected={f.id === active} title={`${f.name}. Double-click to rename.`}
                onClick={() => useStore.setState({ activeFileId: f.id })} onDoubleClick={() => setRenaming(f.id)}
                onKeyDown={(e) => {
                  if (e.key === 'F2') setRenaming(f.id)
                }}
              >
                {broken && <span className="tab-broken" title="Syntax error" />}
                <span className="tab-name">{f.name}</span>
                {folder && <span className="tab-folder">{folder}</span>}
              </button>
              <button className="tab-close" aria-label={`Delete ${f.name}`} title="Delete file" onClick={() => deleteFile(f.id)}>
                <Icon name="trash" />
              </button>
            </div>
          )
        })}
      </div>
      <button
        className="tab-add" aria-label="Add file" title="Add file"
        onClick={() => setRenaming(addFile())}
      >
        <Icon name="plus" />
      </button>
    </div>
  )
}
