import { useEffect, useRef } from 'react'
import { Canvas } from '../canvas/Canvas'
import { CodePane } from '../editor/CodePane'
import { dismissToast, updateSettings, useStore } from '../store'
import { Output } from './Output'
import { useShortcuts } from './shortcuts'
import { Toolbar } from './Toolbar'

export function App() {
  const { theme, view, split } = useStore((s) => s.settings)
  const main = useRef<HTMLElement>(null)
  useShortcuts()
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const resize = (clientX: number) => {
    const box = main.current!.getBoundingClientRect()
    updateSettings({ split: Math.min(0.8, Math.max(0.15, (clientX - box.left) / box.width)) })
  }

  return (
    <div className="app">
      <Toolbar />
      <main ref={main} data-view={view} style={{ '--split': `${split * 100}%` } as React.CSSProperties}>
        <CodePane />
        <div
          className="divider" role="separator" aria-orientation="vertical" aria-label="Resize panes" tabIndex={0}
          aria-valuenow={Math.round(split * 100)} aria-valuemin={15} aria-valuemax={80}
          onPointerDown={(e) => {
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX)
          }}
          onDoubleClick={() => updateSettings({ split: 0.42 })}
          onKeyDown={(e) => {
            const move = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0
            if (move) updateSettings({ split: Math.min(0.8, Math.max(0.15, split + move)) })
          }}
        />
        <Canvas />
      </main>
      <Output />
      <Toasts />
      <ConfirmDialog />
    </div>
  )
}

function Toasts() {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => (
        <button key={t.id} className={`toast is-${t.tone}`} title="Dismiss" onClick={() => dismissToast(t.id)}>{t.text}</button>
      ))}
    </div>
  )
}

function ConfirmDialog() {
  const dialog = useStore((s) => s.dialog)
  const ref = useRef<HTMLDialogElement>(null)
  const action = useRef<HTMLButtonElement>(null)
  const from = useRef<Element>(null)
  useEffect(() => {
    if (dialog && !ref.current!.open) {
      from.current = document.activeElement
      ref.current!.showModal()
      // The dialog focuses its first button, Cancel. That is right before deleting something, but not for a warning.
      if (dialog.cancel) action.current!.focus()
    } else if (!dialog && from.current?.isConnected) {
      // Someone typing in a block should be able to go on.
      (from.current as HTMLElement).focus()
      from.current = null
    }
  }, [dialog])
  if (!dialog) return null
  const close = () => useStore.setState({ dialog: null })
  const cancel = () => {
    close()
    dialog.onCancel?.()
  }
  const { problems = [] } = dialog
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); cancel() }} onKeyDown={(e) => e.stopPropagation()}>
      <h2>{dialog.title}</h2>
      {dialog.detail && <p>{dialog.detail}</p>}
      {problems.length > 0 && (
        <>
          {dialog.detail && <p>It also leaves code that doesn't compile:</p>}
          <ul className="problems">
            {problems.slice(0, 5).map((p, i) => <li key={i}>{p}</li>)}
            {problems.length > 5 && <li>and {problems.length - 5} more</li>}
          </ul>
        </>
      )}
      <div className="dialog-actions">
        <button onClick={cancel}>{dialog.cancel ?? 'Cancel'}</button>
        <button
          className={dialog.cancel ? 'primary' : 'danger'} ref={action}
          onClick={() => {
            close()
            dialog.onConfirm()
          }}
        >
          {dialog.action}
        </button>
      </div>
    </dialog>
  )
}
