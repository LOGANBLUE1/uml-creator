import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { inferRelations } from '../java/infer'
import { addLink, changeLinkType, flipLink, linkProblem, RELATION_LABEL, setLinkEnd, type LinkOptions } from '../java/links'
import { Resolver } from '../java/resolve'
import { isStructural, MULTIPLICITIES, type Relation, type RelationType, type UmlClass } from '../model/types'
import { edit, toast, useStore } from '../store'
import { Icon } from '../ui/Icon'
import { deleteRelation } from './actions'
import { draw } from './notation'

const TYPES: RelationType[] = ['inheritance', 'realization', 'composition', 'aggregation', 'association', 'dependency']

function TypeIcon({ type }: { type: RelationType }) {
  const none = { sourceRole: '', targetRole: '', sourceMultiplicity: '', targetMultiplicity: '' }
  const d = draw({ type, ...none }, { points: [{ x: 3, y: 10 }, { x: 53, y: 10 }], startDir: { x: 1, y: 0 }, endDir: { x: -1, y: 0 } })
  return (
    <svg className="relation" width="56" height="20" aria-hidden="true">
      <path className="line" d={d.line} strokeDasharray={d.dashed ? '5 4' : undefined} />
      <path className={`symbol is-${d.symbol.fill}`} d={d.symbol.d} />
    </svg>
  )
}

/** A small panel next to the pointer that stays inside the canvas. */
function Popover({ x, y, label, focus, onClose, children }: { x: number; y: number; label: string; focus?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ left: x + 12, top: y + 12 })
  useLayoutEffect(() => {
    const panel = ref.current!
    const area = panel.offsetParent as HTMLElement
    setPlace({
      left: Math.max(8, Math.min(x + 12, area.clientWidth - panel.offsetWidth - 8)),
      top: Math.max(8, Math.min(y + 12, area.clientHeight - panel.offsetHeight - 8)),
    })
  }, [x, y])
  useLayoutEffect(() => {
    const panel = ref.current!
    const from = document.activeElement as HTMLElement | null
    if (focus) (panel.querySelector<HTMLElement>('select') ?? panel.querySelector<HTMLElement>('button:not([aria-disabled="true"])'))?.focus()
    return () => {
      const inside = panel.contains(document.activeElement) || document.activeElement === document.body
      if (inside && from?.isConnected) from.focus({ preventScroll: true })
    }
  }, [focus])
  return (
    <div
      ref={ref} className="popover" role="dialog" aria-label={label} style={place} tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        e.stopPropagation()
      }}
    >
      {children}
    </div>
  )
}

export interface Pending {
  from: string
  to: string
  x: number
  y: number
}

/** Shown after dragging from one block to another. */
export function ConnectMenu({ pending, onClose }: { pending: Pending; onClose: () => void }) {
  const project = useStore((s) => s.project)
  const [flipped, setFlipped] = useState(false)
  const [multiplicity, setMultiplicity] = useState('1')
  const [role, setRole] = useState('')
  const byId = (id: string) => project.classes.find((c) => c.id === id)
  const from = byId(flipped ? pending.to : pending.from)
  const to = byId(flipped ? pending.from : pending.to)
  if (!from || !to) return null
  const resolver = new Resolver(project.classes)
  const relations = inferRelations(project.classes, project.links, project.overrides)
  const why = (type: RelationType) => linkProblem(project, { from, to }, type, (c) => resolver.lineage(c), relations)
  const pick = (type: RelationType) => {
    const problem = why(type)
    if (problem) {
      toast(problem, 'error')
      return
    }
    edit((ws) => addLink(ws, from, to, type, { targetMultiplicity: isStructural(type) ? multiplicity : '', targetRole: isStructural(type) ? role : '' }), { done: onClose })
  }
  return (
    <Popover x={pending.x} y={pending.y} label="Choose a relationship" focus onClose={onClose}>
      <Heading from={from} to={to} onFlip={() => setFlipped(!flipped)} />
      <div className="type-list">
        {TYPES.map((type) => {
          const problem = why(type)
          return (
            <button key={type} aria-disabled={problem !== null} title={problem ?? undefined} onClick={() => pick(type)}>
              <TypeIcon type={type} />
              {RELATION_LABEL[type]}
            </button>
          )
        })}
      </div>
      <div className="ends">
        <label>Multiplicity<MultiplicitySelect value={multiplicity} onChange={setMultiplicity} /></label>
        <label>Role<input value={role} placeholder="optional" spellCheck={false} onChange={(e) => setRole(e.target.value)} /></label>
      </div>
    </Popover>
  )
}

function Heading({ from, to, onFlip }: { from: UmlClass; to: UmlClass; onFlip: () => void }) {
  return (
    <div className="popover-heading">
      <span>{from.path} <span aria-label="to">→</span> {to.path}</span>
      {from !== to && (
        <button className="icon-button" aria-label="Swap direction" title="Swap direction" onClick={onFlip}><Icon name="swap" /></button>
      )}
    </div>
  )
}

function MultiplicitySelect({ value, onChange, blank }: { value: string; onChange: (value: string) => void; blank?: boolean }) {
  const known = (MULTIPLICITIES as readonly string[]).includes(value) || (blank && !value)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {blank && <option value="">none</option>}
      {!known && <option>{value}</option>}
      {MULTIPLICITIES.map((m) => <option key={m}>{m}</option>)}
    </select>
  )
}

/** Shown after clicking a line. */
export function RelationMenu({ relation, x, y, focus, onClose }: { relation: Relation; x: number; y: number; focus?: boolean; onClose: () => void }) {
  const classes = useStore((s) => s.project.classes)
  const from = classes.find((c) => c.id === relation.from)
  const to = classes.find((c) => c.id === relation.to)
  if (!from || !to) return null
  const hasEnds = relation.type !== 'inheritance' && relation.type !== 'realization'
  const setEnd = (key: keyof LinkOptions, value: string) => edit((ws) => setLinkEnd(ws, relation, key, value))
  const roleFixed = relation.origin === 'code' && !relation.field
  return (
    <Popover x={x} y={y} label="Edit relationship" focus={focus} onClose={onClose}>
      <Heading from={from} to={to} onFlip={() => edit((ws) => flipLink(ws, relation), { done: onClose })} />
      <label className="type-select">
        Type
        <select value={relation.type} onChange={(e) => edit((ws) => changeLinkType(ws, relation, e.target.value as RelationType))}>
          {TYPES.map((t) => <option key={t} value={t}>{RELATION_LABEL[t]}</option>)}
        </select>
      </label>
      {relation.overridden && (
        <p className="hint">
          The code suggests {RELATION_LABEL[relation.inferredType].toLowerCase()}. Your choice is kept.{' '}
          <button className="link" onClick={() => edit((ws) => changeLinkType(ws, relation, relation.inferredType))}>Use the code's</button>
        </p>
      )}
      {hasEnds && (
        <>
          <div className="ends">
            <label>
              {to.name} multiplicity
              <MultiplicitySelect blank={!relation.field} value={relation.targetMultiplicity} onChange={(v) => setEnd('targetMultiplicity', v)} />
            </label>
            <label>
              {to.name} role
              <RoleInput key={relation.targetRole} value={relation.targetRole} disabled={roleFixed} onSave={(v) => setEnd('targetRole', v)} />
            </label>
            <label>
              {from.name} multiplicity
              <MultiplicitySelect blank value={relation.sourceMultiplicity} onChange={(v) => setEnd('sourceMultiplicity', v)} />
            </label>
            <label>
              {from.name} role
              <RoleInput key={relation.sourceRole} value={relation.sourceRole} onSave={(v) => setEnd('sourceRole', v)} />
            </label>
          </div>
          {relation.field && <p className="hint">The {to.name} role is the field name in {from.name}.</p>}
        </>
      )}
      <button className="danger" onClick={() => deleteRelation(relation.id)}>Delete line</button>
    </Popover>
  )
}

function RoleInput({ value, disabled, onSave }: { value: string; disabled?: boolean; onSave: (value: string) => boolean }) {
  const [text, setText] = useState(value)
  const save = () => {
    if (text.trim() !== value && !onSave(text)) setText(value)
  }
  return (
    <input
      value={text} disabled={disabled} placeholder="none" spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={save}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        // Otherwise the same key press also answers a question that this opens.
        e.preventDefault()
        save()
      }}
    />
  )
}
