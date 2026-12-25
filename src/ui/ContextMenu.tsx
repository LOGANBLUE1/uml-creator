import { useLayoutEffect, useRef } from 'react'
import { Icon } from './Icon'

export type MenuEntry =
  | '-'
  | { label: string; act: () => void; keys?: string; danger?: boolean; checked?: boolean; disabled?: string | false }

/** Move the focus with the arrow keys, Home and End. */
export function stepThrough(e: React.KeyboardEvent, panel: HTMLElement) {
  const items = [...panel.querySelectorAll<HTMLElement>('button, input')]
  const now = items.indexOf(document.activeElement as HTMLElement)
  const next = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: -1 }[e.key]
  if (next === undefined) return
  e.preventDefault()
  items.at(next % items.length)?.focus()
}

/** A menu at a point in the window. */
export function ContextMenu({ x, y, label, entries, onClose }: {
  x: number; y: number; label: string; entries: MenuEntry[]; onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = panel.current!
    if (!el.matches(':popover-open')) el.showPopover()
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`
    el.querySelector('button')?.focus()
  }, [x, y])
  return (
    <div
      ref={panel} popover="auto" role="menu" aria-label={label} className="menu-panel is-tall"
      onToggle={(e) => {
        if (e.newState === 'closed') onClose()
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation()
        stepThrough(e, panel.current!)
      }}
    >
      {entries.map((entry, i) => entry === '-' ? <hr key={i} /> : (
        <button
          key={entry.label} role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={entry.checked}
          aria-disabled={!!entry.disabled || undefined} title={entry.disabled || undefined} className={entry.danger ? 'danger' : ''}
          onClick={() => {
            if (entry.disabled) return
            // Closing gives the focus back first, so the action can take it elsewhere.
            panel.current!.hidePopover()
            entry.act()
          }}
        >
          {entry.checked !== undefined && <span className="check">{entry.checked && <Icon name="check" />}</span>}
          <span className="menu-label">{entry.label}</span>
          {entry.keys && <kbd aria-hidden="true">{entry.keys}</kbd>}
        </button>
      ))}
    </div>
  )
}
