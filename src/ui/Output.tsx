import { useEffect, useRef } from 'react'
import { jumpTo, updateSettings, useStore } from '../store'
import { describe, findFile, isMissingLibrary } from '../run/errors'
import { addMainAndRun, run, stop, useRun } from '../run/run'
import { Icon } from './Icon'

/** Result of the last run: program output or compile errors, with the input next to it. */
export function Output() {
  const { open, phase, status, output, problems, mains, main, needsMain, input } = useRun()
  const height = useStore((s) => s.settings.output)
  const files = useStore((s) => s.project.files)
  const log = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  useEffect(() => {
    if (atEnd.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [output])
  if (!open) return null

  const busy = phase === 'compiling' || phase === 'running'
  const resize = (to: number) => updateSettings({ output: Math.round(Math.min(innerHeight * 0.7, Math.max(90, to))) })

  return (
    <section className="output" aria-label="Output" style={{ height: `min(${height}px, 70vh)` }}>
      <div
        className="output-divider" role="separator" aria-orientation="horizontal" aria-label="Resize output" tabIndex={0}
        aria-valuenow={height} aria-valuemin={90}
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(innerHeight - e.clientY)
        }}
        onKeyDown={(e) => {
          const move = e.key === 'ArrowUp' ? 20 : e.key === 'ArrowDown' ? -20 : 0
          if (!move) return
          e.stopPropagation()
          resize(height + move)
        }}
      />
      <header>
        {busy
          ? <button onClick={stop}><Icon name="stop" />Stop</button>
          : <button onClick={() => void run()}><Icon name="play" />Run again</button>}
        {mains.length > 1 && (
          <select aria-label="Class to start" value={main ?? mains[0]} disabled={busy} onChange={(e) => useRun.setState({ main: e.target.value })}>
            {mains.map((m) => <option key={m}>{m}</option>)}
          </select>
        )}
        <span className="run-status" role="status">{status}</span>
        <span className="spacer" />
        <button
          className="icon-button" aria-label="Close output" title="Close output"
          onClick={() => {
            stop()
            useRun.setState({ open: false })
          }}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="output-body">
        <div
          className="log" ref={log} tabIndex={0} aria-label="Program output"
          onScroll={(e) => {
            const el = e.currentTarget
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
          }}
        >
          {problems.map((p, i) => {
            const file = findFile(files, p)
            const text = describe(p)
            return file
              ? <button key={i} className="problem" onClick={() => jumpTo(file.id, p.line, p.start)}>{text}</button>
              : <p key={i} className="problem">{text}</p>
          })}
          {problems.some(isMissingLibrary) && (
            <p className="note">The Java library in the browser is only part of the JDK, so some of these may compile fine with a real JDK.</p>
          )}
          {needsMain && (
            <div className="note">
              <p>No class has a <code>public static void main(String[] args)</code> method.</p>
              <button onClick={() => void addMainAndRun()}>Add a main class and run it</button>
            </div>
          )}
          {output.map((o, i) => <span key={i} className={`is-${o.stream}`}>{o.text}</span>)}
        </div>
        <label className="stdin">
          Input for System.in
          <textarea value={input} spellCheck={false} placeholder="Type it before you run" onChange={(e) => useRun.setState({ input: e.target.value })} />
        </label>
      </div>
    </section>
  )
}
