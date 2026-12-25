import { changeLinkType, flipLink, RELATION_LABEL } from '../java/links'
import { setAbstract } from '../java/members'
import type { Position, RelationType } from '../model/types'
import { edit, layoutAll, openPanel, revealClass, setEditing, updateSettings, useStore } from '../store'
import { ContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { KEYS } from '../ui/shortcuts'
import { alignSelected, createBlock, deleteRelation, deleteSelected, distributeSelected, duplicateSelected, viewport } from './actions'
import { showsFrames } from './frames'

/** Where a menu was opened, in the window. `at` is the same point on the diagram. */
export type OpenMenu = { x: number; y: number } & (
  | { kind: 'blocks' }
  | { kind: 'line'; id: string }
  | { kind: 'canvas'; at: Position }
)

function blockEntries(): MenuEntry[] {
  const { selected, project } = useStore.getState()
  const blocks = project.classes.filter((c) => selected.includes(c.id))
  if (blocks.length > 1) {
    const few = blocks.length < 3 && 'Select three or more blocks'
    return [
      { label: 'Align left', act: () => alignSelected('left') },
      { label: 'Align center', act: () => alignSelected('center') },
      { label: 'Align right', act: () => alignSelected('right') },
      { label: 'Align top', act: () => alignSelected('top') },
      { label: 'Align middle', act: () => alignSelected('middle') },
      { label: 'Align bottom', act: () => alignSelected('bottom') },
      '-',
      { label: 'Same space across', act: () => distributeSelected('x'), disabled: few },
      { label: 'Same space down', act: () => distributeSelected('y'), disabled: few },
      '-',
      { label: `Duplicate ${blocks.length} blocks`, keys: KEYS.duplicate, act: duplicateSelected },
      { label: `Delete ${blocks.length} blocks`, keys: 'Delete', act: deleteSelected, danger: true },
    ]
  }
  const [cls] = blocks
  if (!cls) return []
  const attached = project.files.find((f) => f.id === cls.fileId)?.attached
  const add = (part: 'constant' | 'field' | 'method') => () => setEditing({ classId: cls.id, part, index: -1 })
  return [
    { label: 'Rename', keys: 'F2', act: () => setEditing({ classId: cls.id, part: 'name', index: 0 }) },
    ...(cls.kind === 'enum' ? [{ label: 'Add constant', act: add('constant') }] : []),
    { label: 'Add field', act: add('field') },
    { label: 'Add method', act: add('method') },
    { label: 'Connect to…', act: () => openPanel({ kind: 'connect', from: cls.id }) },
    ...(cls.kind === 'class' || cls.kind === 'abstract'
      ? [{ label: 'Abstract', checked: cls.kind === 'abstract', act: () => void edit((ws) => setAbstract(ws, cls, cls.kind !== 'abstract')) }]
      : []),
    '-',
    { label: 'Go to code', keys: 'Enter', act: () => revealClass(cls.id, true), disabled: !attached && 'This block has no Java code yet' },
    { label: 'Duplicate', keys: KEYS.duplicate, act: duplicateSelected, disabled: cls.parentId !== null && 'A class inside another class can’t be copied on its own' },
    '-',
    { label: 'Delete', keys: 'Delete', act: deleteSelected, danger: true },
  ]
}

function lineEntries(id: string): MenuEntry[] {
  const { relations, project } = useStore.getState()
  const relation = relations.find((r) => r.id === id)
  if (!relation) return []
  const name = (end: string) => project.classes.find((c) => c.id === end)?.path ?? ''
  const go = (end: string): MenuEntry => ({
    label: `Go to ${name(end)}`,
    act: () => {
      useStore.setState({ selected: [end] })
      viewport.show(end)
    },
  })
  return [
    { label: 'Edit…', act: () => viewport.openLine(id) },
    { label: 'Swap direction', act: () => void edit((ws) => flipLink(ws, relation)), disabled: relation.from === relation.to && 'Both ends are the same block' },
    '-',
    ...(Object.keys(RELATION_LABEL) as RelationType[]).map((type): MenuEntry => ({
      label: RELATION_LABEL[type], checked: relation.type === type,
      act: () => {
        if (type !== relation.type) edit((ws) => changeLinkType(ws, relation, type))
      },
    })),
    '-',
    go(relation.from),
    ...(relation.to === relation.from ? [] : [go(relation.to)]),
    '-',
    { label: 'Delete line', keys: 'Delete', act: () => deleteRelation(id), danger: true },
  ]
}

function canvasEntries(at: Position): MenuEntry[] {
  const { settings, project } = useStore.getState()
  const framed = showsFrames(settings.frames, project.classes)
  const none = !project.classes.length && 'The diagram is empty'
  return [
    { label: 'New class', keys: 'N', act: () => createBlock('class', at) },
    { label: 'New abstract class', act: () => createBlock('abstract', at) },
    { label: 'New interface', act: () => createBlock('interface', at) },
    { label: 'New enum', act: () => createBlock('enum', at) },
    { label: 'New record', act: () => createBlock('record', at) },
    '-',
    { label: 'Select all', act: () => useStore.setState({ selected: project.classes.map((c) => c.id) }), disabled: none },
    { label: 'Auto-layout', keys: 'L', act: () => void layoutAll(), disabled: none },
    { label: 'Fit to screen', keys: 'F', act: () => viewport.fit(), disabled: none },
    '-',
    { label: 'Show fields', checked: settings.fields, act: () => updateSettings({ fields: !settings.fields }) },
    { label: 'Show methods', checked: settings.methods, act: () => updateSettings({ methods: !settings.methods }) },
    { label: 'Show package frames', keys: 'P', checked: framed, act: () => updateSettings({ frames: !framed }) },
    { label: 'Highlight related blocks', keys: 'H', checked: settings.spotlight, act: () => updateSettings({ spotlight: !settings.spotlight }) },
    '-',
    { label: 'Export diagram image…', act: () => openPanel({ kind: 'image' }), disabled: none },
  ]
}

export function CanvasMenu({ menu, onClose }: { menu: OpenMenu; onClose: () => void }) {
  const entries = menu.kind === 'blocks' ? blockEntries() : menu.kind === 'line' ? lineEntries(menu.id) : canvasEntries(menu.at)
  const label = { blocks: 'Block actions', line: 'Line actions', canvas: 'Diagram actions' }[menu.kind]
  return <ContextMenu x={menu.x} y={menu.y} label={label} entries={entries} onClose={onClose} />
}
