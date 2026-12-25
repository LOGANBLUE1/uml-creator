import { Handle, NodeToolbar, Position as Side, type Node, type NodeProps } from '@xyflow/react'
import { memo, useEffect, useRef, useState } from 'react'
import {
  addConstant, addField, addMethod, editField, editMethod, removeConstant, removeField, removeMethod, renameBlock,
  renameField, setAbstract,
} from '../java/members'
import type { UmlClass } from '../model/types'
import { formatField, formatMethod } from '../model/uml'
import { edit, revealClass, setEditing, useStore, type Editing } from '../store'
import { Icon } from '../ui/Icon'
import { deleteSelected } from './actions'
import { blockOf, type Row } from './block'

export type ClassNodeType = Node<{ cls: UmlClass }, 'class'>

const SIDES = [
  ['top', Side.Top], ['right', Side.Right], ['bottom', Side.Bottom], ['left', Side.Left],
] as const

const PLACEHOLDER = { constant: 'NAME', field: '- name: String', method: '+ getName(id: int): String', name: 'Name' }

/** A text row being edited. Enter saves, Escape cancels. Leaving the row saves too. */
function EditRow({ cls, editing }: { cls: UmlClass; editing: Editing }) {
  const { part, index } = editing
  const field = part === 'field' ? cls.fields[index] : undefined
  const method = part === 'method' ? cls.methods[index] : undefined
  const initial =
    part === 'name' ? cls.name
    : part === 'constant' ? (cls.constants[index] ?? '')
    : field ? formatField(field) : method ? formatMethod(method) : ''
  const [text, setText] = useState(initial)
  const [isStatic, setStatic] = useState(field?.isStatic ?? method?.isStatic ?? false)
  const [isAbstract, setAbstractFlag] = useState(method?.isAbstract ?? false)
  const done = useRef(false)
  const row = useRef<HTMLDivElement>(null)
  const changed = text.trim() !== initial || isStatic !== (field?.isStatic ?? method?.isStatic ?? false) || isAbstract !== (method?.isAbstract ?? false)

  // A new block stays hidden until React Flow has measured it, and hidden inputs can't take the focus.
  useEffect(() => {
    let tries = 0
    let frame = 0
    const focus = () => {
      const input = row.current?.querySelector('input')
      if (!input || input === document.activeElement || tries++ > 30) return
      input.focus()
      if (part === 'name') input.select()
      frame = requestAnimationFrame(focus)
    }
    focus()
    return () => cancelAnimationFrame(frame)
  }, [part])

  const close = (next: Editing | null = null) => {
    done.current = true
    setEditing(next)
  }
  const save = (again: boolean) => {
    if (done.current) return
    if (!text.trim() || !changed) {
      close()
      return
    }
    const flags = { isStatic, isAbstract }
    // Adding several members in a row is common, so Enter opens the next empty one.
    const after = () => {
      setEditing(null)
      if (again && index < 0) setTimeout(() => setEditing({ ...editing }))
    }
    edit(
      (ws) => {
        if (part === 'name') renameBlock(ws, cls, text)
        else if (part === 'constant') {
          if (index < 0) addConstant(ws, cls, text)
          else renameField(ws, cls, cls.constants[index], text, 'constant')
        } else if (part === 'field') {
          if (index < 0) addField(ws, cls, text, flags)
          else editField(ws, cls, index, text, flags)
        } else if (index < 0) addMethod(ws, cls, text, flags)
        else editMethod(ws, cls, index, text, flags)
      },
      { done: after },
    )
  }
  const remove = () => {
    done.current = true
    edit((ws) => {
      if (part === 'field') removeField(ws, cls, cls.fields[index].name)
      else if (part === 'method') removeMethod(ws, cls, index)
      else removeConstant(ws, cls, cls.constants[index])
    })
    setEditing(null)
  }

  return (
    <div
      ref={row} className={`edit-row nodrag nopan${part === 'name' ? ' is-name' : ''}`}
      onBlur={(e) => {
        // The confirm dialog takes the focus while the question is open.
        if (!row.current?.contains(e.relatedTarget) && !useStore.getState().dialog) save(false)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) {
          // Otherwise the same key press also answers a question that this opens.
          e.preventDefault()
          save(true)
        }
        if (e.key === 'Escape') close()
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <input
        value={text} placeholder={PLACEHOLDER[part]} spellCheck={false}
        aria-label={part === 'name' ? 'Class name' : index < 0 ? `New ${part}` : `Edit ${part}`}
        onChange={(e) => setText(e.target.value)}
        style={{ width: `${Math.max(text.length, PLACEHOLDER[part].length) + 2}ch` }}
      />
      {(part === 'field' || part === 'method') && (
        <button className="flag" aria-pressed={isStatic} title="Static" onClick={() => setStatic(!isStatic)}><u>S</u></button>
      )}
      {part === 'method' && (
        <button className="flag" aria-pressed={isAbstract} title="Abstract" onClick={() => setAbstractFlag(!isAbstract)}><i>A</i></button>
      )}
      {part !== 'name' && index >= 0 && (
        <button className="flag" aria-label={`Delete ${part}`} title={`Delete ${part}`} onClick={remove}><Icon name="trash" /></button>
      )}
    </div>
  )
}

function Rows({ cls, rows, editing, parts, height }: {
  cls: UmlClass; rows: Row[]; editing: Editing | null; parts: Editing['part'][]; height: number
}) {
  const adding = editing && editing.index < 0 && parts.includes(editing.part)
  return (
    <div className="compartment" style={{ minHeight: height }} data-part={parts[0]}>
      {rows.map((r) =>
        editing?.part === r.kind && editing.index === r.index ? (
          <EditRow key={`${r.kind}${r.index}`} cls={cls} editing={editing} />
        ) : (
          <div
            key={`${r.kind}${r.index}`} title={r.text === r.full ? undefined : r.full}
            className={`row${r.isStatic ? ' is-static' : ''}${r.isAbstract ? ' is-abstract' : ''}`}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setEditing({ classId: cls.id, part: r.kind, index: r.index })
            }}
          >
            {r.text}
          </div>
        ),
      )}
      {adding && <EditRow key="new" cls={cls} editing={editing} />}
    </div>
  )
}

export const ClassNode = memo(function ClassNode({ data: { cls }, selected }: NodeProps<ClassNodeType>) {
  // Read here so that every block is drawn again when they change.
  const shown = useStore((s) => `${s.settings.fields} ${s.settings.methods}`)
  const block = blockOf(cls)
  const editing = useStore((s) => (s.editing?.classId === cls.id ? s.editing : null))
  const isCurrent = useStore((s) => s.cursorClassId === cls.id)
  const hidden = [!block.shows.fields && cls.fields.length + cls.constants.length > 0 && 'fields', !block.shows.methods && cls.methods.length > 0 && 'methods'].filter(Boolean)
  const isOnly = useStore((s) => s.selected.length === 1 && s.selected[0] === cls.id)
  const attached = useStore((s) => s.project.files.find((f) => f.id === cls.fileId)?.attached ?? true)
  const add = (part: Editing['part']) => setEditing({ classId: cls.id, part, index: -1 })

  return (
    <>
      <NodeToolbar isVisible={isOnly && selected} offset={12} className="block-tools">
        {cls.kind === 'enum' && <button onClick={() => add('constant')}>+ Constant</button>}
        <button onClick={() => add('field')}>+ Field</button>
        <button onClick={() => add('method')}>+ Method</button>
        {(cls.kind === 'class' || cls.kind === 'abstract') && (
          <button aria-pressed={cls.kind === 'abstract'} onClick={() => edit((ws) => setAbstract(ws, cls, cls.kind !== 'abstract'))}>
            Abstract
          </button>
        )}
        {attached && (
          <button className="icon-button" aria-label="Go to code" title="Go to code (Enter)" onClick={() => revealClass(cls.id, true)}>
            <Icon name="code" />
          </button>
        )}
        <button className="icon-button" aria-label="Delete block" title="Delete block (Delete)" onClick={deleteSelected}>
          <Icon name="trash" />
        </button>
      </NodeToolbar>
      <div
        className={`block kind-${cls.kind}${isCurrent ? ' is-current' : ''}${cls.stale ? ' is-stale' : ''}`}
        style={{ width: block.width, minHeight: block.height }} data-class={cls.path} data-shown={shown}
        title={hidden.length ? `The ${hidden.join(' and ')} are hidden. Use View to show them.` : undefined}
      >
        {cls.stale && (
          <span className="stale-badge" title="The code has a syntax error. This is the last valid version.">
            <Icon name="warning" /> Syntax error
          </span>
        )}
        {!attached && !cls.stale && <span className="drawn-badge">No code</span>}
        <header style={{ height: block.headerHeight }} onDoubleClick={() => setEditing({ classId: cls.id, part: 'name', index: 0 })}>
          {block.stereotype && <span className="stereotype">{block.stereotype}</span>}
          {editing?.part === 'name' ? (
            <EditRow cls={cls} editing={editing} />
          ) : (
            <span className={`name${block.italicTitle ? ' is-abstract' : ''}`}>{block.title}</span>
          )}
        </header>
        {block.shows.fields && <Rows cls={cls} rows={block.fields} editing={editing} parts={['field', 'constant']} height={block.fieldsHeight} />}
        {block.shows.methods && <Rows cls={cls} rows={block.methods} editing={editing} parts={['method']} height={block.methodsHeight} />}
      </div>
      {SIDES.map(([id, side]) => (
        <Handle key={id} id={id} type="source" position={side} title="Drag to another block to connect" />
      ))}
    </>
  )
})
