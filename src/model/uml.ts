/** Members written the UML way: `- name: String`, `+ getName(id: int): String`. */
import type { ClassKind, UmlField, UmlMethod, UmlParam, Visibility } from './types'

export const VISIBILITY_SYMBOL: Record<Visibility, string> = { public: '+', private: '-', protected: '#', package: '~' }
const SYMBOL_VISIBILITY: Record<string, Visibility> = { '+': 'public', '-': 'private', '#': 'protected', '~': 'package' }

export const STEREOTYPE: Record<ClassKind, string | null> = {
  class: null, abstract: null, interface: '«interface»', enum: '«enumeration»', record: '«record»',
}

export const formatField = (f: Pick<UmlField, 'visibility' | 'name' | 'type'>) =>
  `${VISIBILITY_SYMBOL[f.visibility]} ${f.name}: ${f.type}`

export const formatMethod = (m: Pick<UmlMethod, 'visibility' | 'name' | 'params' | 'returnType'>) =>
  `${VISIBILITY_SYMBOL[m.visibility]} ${m.name}(${m.params.map((p) => `${p.name}: ${p.type}`).join(', ')})` +
  (m.returnType === null ? '' : `: ${m.returnType}`)

export interface FieldText {
  visibility: Visibility | null
  name: string
  type: string
}
export interface MethodText {
  visibility: Visibility | null
  name: string
  params: UmlParam[]
  /** null when no return type was written. */
  returnType: string | null
}

/** A mistake in something the user typed or drew. The message is shown as is. */
export class EditError extends Error {}

const RESERVED = new Set(
  ('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally ' +
    'float for goto if implements import instanceof int interface long native new package private protected public return short ' +
    'static strictfp super switch synchronized this throw throws transient try void volatile while true false null _').split(' '),
)

export function checkIdentifier(name: string, what: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new EditError(`Enter a ${what} name.`)
  if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(trimmed)) {
    throw new EditError(`"${trimmed}" is not a valid Java name. Use letters, digits and _, and don't start with a digit.`)
  }
  if (RESERVED.has(trimmed)) throw new EditError(`"${trimmed}" is a reserved word in Java.`)
  return trimmed
}

/** Split on commas that are not inside <>, () or []. */
export function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if ('<([{'.includes(ch)) depth++
    else if ('>)]}'.includes(ch)) depth--
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((p) => p.trim()).filter(Boolean)
}

function takeVisibility(text: string): [Visibility | null, string] {
  const trimmed = text.trim()
  const visibility = SYMBOL_VISIBILITY[trimmed[0]]
  return visibility ? [visibility, trimmed.slice(1).trim()] : [null, trimmed]
}

function readPair(text: string, what: string, example: string): UmlParam {
  const colon = text.indexOf(':')
  const type = colon < 0 ? '' : text.slice(colon + 1).trim()
  if (!type) throw new EditError(`Write a ${what} as ${example}.`)
  return { name: checkIdentifier(text.slice(0, colon), what), type }
}

export function parseFieldText(text: string): FieldText {
  const [visibility, rest] = takeVisibility(text)
  return { visibility, ...readPair(rest, 'field', '"- name: String"') }
}

export function parseMethodText(text: string): MethodText {
  const [visibility, rest] = takeVisibility(text)
  const open = rest.indexOf('(')
  const close = rest.lastIndexOf(')')
  const tail = rest.slice(close + 1).trim()
  if (open < 0 || close < open || (tail && !/^:\s*\S/.test(tail))) {
    throw new EditError('Write a method as "+ getName(id: int): String".')
  }
  const params = splitTopLevel(rest.slice(open + 1, close)).map((p) => readPair(p, 'parameter', '"id: int"'))
  const repeated = params.find((p, i) => params.findIndex((q) => q.name === p.name) !== i)
  if (repeated) throw new EditError(`Two parameters are called "${repeated.name}".`)
  return {
    visibility, name: checkIdentifier(rest.slice(0, open), 'method'), params,
    returnType: tail ? tail.slice(1).trim() : null,
  }
}
