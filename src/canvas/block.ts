/** Text and size of a block. The canvas, the auto-layout and the image export all use this, so they always agree. */
import type { UmlClass } from '../model/types'
import { formatField, formatMethod, STEREOTYPE } from '../model/uml'

export const FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
export const NAME_SIZE = 14
export const TEXT_SIZE = 12
export const STEREO_SIZE = 11
export const ROW = 20
export const PAD_X = 12
export const PAD_Y = 6
const EMPTY = 12
const CHAR = 0.605
const MIN_WIDTH = 140
const MAX_CHARS = 58

export interface Row {
  kind: 'constant' | 'field' | 'method'
  index: number
  text: string
  full: string
  isStatic: boolean
  isAbstract: boolean
}

export interface Block {
  width: number
  height: number
  headerHeight: number
  /** Height of the fields compartment, including its padding. */
  fieldsHeight: number
  methodsHeight: number
  stereotype: string | null
  title: string
  italicTitle: boolean
  /** Which compartments are drawn. */
  shows: BlockView
  fields: Row[]
  methods: Row[]
}

export interface BlockView {
  fields: boolean
  methods: boolean
}

let view: BlockView = { fields: true, methods: true }
let cache = new WeakMap<UmlClass, Block>()

/** Choose which compartments blocks have. It is one choice for all, so sizes always agree. */
export function setBlockView({ fields, methods }: BlockView) {
  if (fields === view.fields && methods === view.methods) return
  view = { fields, methods }
  cache = new WeakMap()
}

const shorten = (text: string) => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text)
const compartment = (rows: number) => (rows ? rows * ROW + PAD_Y * 2 : EMPTY)

export function blockOf(c: UmlClass): Block {
  const hit = cache.get(c)
  if (hit) return hit
  const row = (kind: Row['kind'], index: number, full: string, isStatic = false, isAbstract = false): Row => ({
    kind, index, full, text: shorten(full), isStatic, isAbstract,
  })
  const fields = !view.fields ? [] : [
    ...c.constants.map((name, i) => row('constant', i, name)),
    ...c.fields.map((f, i) => row('field', i, formatField(f), f.isStatic)),
  ]
  const methods = !view.methods ? [] : c.methods.map((m, i) => row('method', i, formatMethod(m), m.isStatic, m.isAbstract))
  const own = c.typeParams.length && !c.parentId ? `<${c.typeParams.join(', ')}>` : ''
  const title = shorten(c.path + own)
  const stereotype = STEREOTYPE[c.kind]
  const textWidth = Math.max(
    title.length * NAME_SIZE * CHAR,
    (stereotype?.length ?? 0) * STEREO_SIZE * CHAR,
    ...[...fields, ...methods].map((r) => r.text.length * TEXT_SIZE * CHAR),
  )
  const headerHeight = PAD_Y * 2 + ROW + (stereotype ? 16 : 0)
  const fieldsHeight = view.fields ? compartment(fields.length) : 0
  const methodsHeight = view.methods ? compartment(methods.length) : 0
  const block: Block = {
    width: Math.max(MIN_WIDTH, Math.ceil((textWidth + PAD_X * 2 + 4) / 20) * 20),
    height: headerHeight + fieldsHeight + methodsHeight,
    headerHeight, fieldsHeight, methodsHeight, stereotype, title,
    italicTitle: c.kind === 'abstract', shows: view, fields, methods,
  }
  cache.set(c, block)
  return block
}
