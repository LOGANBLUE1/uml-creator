import { useMemo } from 'react'
import { describe, findFile, isMissingLibrary } from '../run/errors'
import { useLive } from '../run/live'
import { jumpTo, useStore } from '../store'
import { Icon } from '../ui/Icon'

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

/** The line under the editor with the number of compile errors, and the list that it opens. */
export function Problems() {
  const { phase, problems, open } = useLive()
  const files = useStore((s) => s.project.files)
  // The ones to act on come first.
  const sorted = useMemo(() => [...problems].sort((a, b) => Number(isMissingLibrary(a)) - Number(isMissingLibrary(b))), [problems])
  if (phase === 'off') return null
  const warnings = problems.filter(isMissingLibrary).length
  const errors = problems.length - warnings
  const summary = phase === 'failed'
    ? 'Can’t check the code'
    : errors + warnings
      ? [errors && count(errors, 'error'), warnings && count(warnings, 'warning')].filter(Boolean).join(', ')
      : phase === 'done' ? 'No problems' : 'Checking…'
  return (
    <section className="live" aria-label="Problems">
      {open && (
        <div className="live-list" id="live-list" tabIndex={0} role="region" aria-label="Compile problems">
          {phase === 'failed' && (
            <p className="hint">The Java compiler didn't start. Check your connection, or use a recent browser: Chrome 119, Firefox 120, Safari 18.2, or newer.</p>
          )}
          {sorted.map((p, i) => {
            const file = findFile(files, p)
            const text = describe(p)
            const kind = isMissingLibrary(p) ? ' is-warning' : ''
            return file
              ? <button key={i} className={`problem${kind}`} onClick={() => jumpTo(file.id, p.line, p.start)}>{text}</button>
              : <p key={i} className={`problem${kind}`}>{text}</p>
          })}
          {warnings > 0 && <p className="hint">Warnings are about parts of Java that this browser's smaller library doesn't have. They may be fine with a real JDK.</p>}
          {phase !== 'failed' && !problems.length && <p className="hint">{phase === 'done' ? 'The code compiles.' : 'Checking the code…'}</p>}
        </div>
      )}
      <button className="live-bar" aria-expanded={open} aria-controls="live-list" onClick={() => useLive.setState({ open: !open })}>
        <span className={errors ? 'is-bad' : warnings ? 'is-warning' : ''}>
          <Icon name={errors || warnings || phase === 'failed' ? 'warning' : phase === 'done' ? 'check' : 'more'} />
          <span role="status">{summary}</span>
        </span>
        <Icon name={open ? 'chevron' : 'up'} />
      </button>
    </section>
  )
}
