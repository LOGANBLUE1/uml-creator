/** Diagram edits to blocks and their members. Each one makes the smallest text change that does the job. */
import type { Node } from 'web-tree-sitter'
import {
  newId, type ClassKind, type Project, type SourceFile, type UmlClass, type UmlField, type UmlMethod, type Visibility,
} from '../model/types'
import { checkIdentifier, EditError, formatMethod, parseFieldText, parseMethodText, type MethodText } from '../model/uml'
import { isNamedAfter } from '../sync/follow'
import { fieldRelationId } from './infer'
import {
  assignedField, bodyMembers, declaratorsOf, enumConstants, isComment, isFieldNode, isMethodNode, readParams, walk,
  type ParamNode,
} from './extract'
import { packageOf, pathOf } from './folders'
import { withTree, type ParsedClass } from './parser'
import { applyEdits, ConfirmNeeded, plural, type TextEdit, type Workspace } from './workspace'

export interface MemberFlags {
  isStatic: boolean
  isAbstract: boolean
}

// ---------------------------------------------------------------- finding things in the source

export type FieldHandle =
  | { kind: 'component'; param: ParamNode }
  | { kind: 'declared'; declaration: Node; declarator: Node; shared: boolean }

/** Source locations of a class's fields, in the same order as the model lists them. */
export function fieldHandles({ node }: ParsedClass): FieldHandle[] {
  const components = node.type === 'record_declaration' ? readParams(node.childForFieldName('parameters')) : []
  return [
    ...components.map((param): FieldHandle => ({ kind: 'component', param })),
    ...bodyMembers(node).filter(isFieldNode).flatMap((declaration) => {
      const declarators = declaratorsOf(declaration)
      return declarators.map((declarator): FieldHandle => ({
        kind: 'declared', declaration, declarator, shared: declarators.length > 1,
      }))
    }),
  ]
}

const nameOf = (h: FieldHandle) => (h.kind === 'component' ? h.param.nameNode : h.declarator.childForFieldName('name')!)
export const typeNodeOf = (h: FieldHandle) => (h.kind === 'component' ? h.param.typeNode : h.declaration.childForFieldName('type')!)

export const methodNodes = ({ node }: ParsedClass) => bodyMembers(node).filter(isMethodNode)

// ---------------------------------------------------------------- shared checks

const JAVA_UTIL = new Set([
  'List', 'ArrayList', 'LinkedList', 'Set', 'HashSet', 'LinkedHashSet', 'TreeSet', 'Map', 'HashMap', 'LinkedHashMap', 'TreeMap',
  'Collection', 'Queue', 'Deque', 'ArrayDeque', 'Optional', 'Iterator', 'Date', 'UUID', 'Objects', 'Arrays', 'Collections',
])

/** Check that the text is one Java type, and add the imports it needs. */
export function useType(ws: Workspace, c: UmlClass, type: string, allow: 'field' | 'param' | 'return' = 'field'): string {
  const text = type.trim()
  const varargs = allow === 'param' && text.endsWith('...')
  const bare = varargs ? text.slice(0, -3).trim() : text
  const snippet = allow === 'return' ? `class A { ${bare} x() { } }` : `class A { ${bare} x; }`
  const names = withTree(snippet, (root): string[] | null => {
    const members = root.namedChildren[0]?.childForFieldName('body')?.namedChildren ?? []
    const node = members.length === 1 ? members[0].childForFieldName('type') : null
    if (root.hasError || node?.text !== bare) return null
    const found: string[] = []
    walk(node, (n) => {
      if (n.type === 'type_identifier' && n.parent?.type !== 'scoped_type_identifier') found.push(n.text)
    })
    return found
  })
  if (!names || bare === 'var') throw new EditError(`"${text}" is not a valid Java type.`)
  for (const name of names) {
    if (c.typeParams.includes(name)) continue
    const target = ws.resolver.resolve(name, c)
    if (target) {
      if (target.packageName && target.packageName !== c.packageName && target.parentId === null) {
        ws.addImport(c.fileId, `${target.packageName}.${target.path}`)
      }
    } else if (JAVA_UTIL.has(name) && !c.imports.some((i) => i.endsWith(`.${name}`))) {
      ws.addImport(c.fileId, `java.util.${name}`)
    }
  }
  return text
}

const WORD: Record<Visibility, string> = { public: 'public', private: 'private', protected: 'protected', package: '' }

function setKeyword(ws: Workspace, c: UmlClass, node: Node, remove: string[], add: string, afterVisibility = false) {
  const { text } = ws.parsed(c.fileId)
  const mods = node.namedChildren.find((m) => m.type === 'modifiers')
  const old = mods?.children.find((m) => remove.includes(m.type))
  const skipSpace = (at: number) => {
    while (/\s/.test(text[at] ?? '')) at++
    return at
  }
  if (old && add) ws.edit(c.fileId, old.startIndex, old.endIndex, add)
  else if (old) ws.edit(c.fileId, old.startIndex, skipSpace(old.endIndex), '')
  else if (add) {
    const keywords = mods?.children.filter((m) => !m.isNamed) ?? []
    const visibility = keywords.find((m) => ['public', 'private', 'protected'].includes(m.type))
    const at = afterVisibility && visibility
      ? skipSpace(visibility.endIndex)
      : (keywords[0]?.startIndex ?? (mods ? skipSpace(mods.endIndex) : node.startIndex))
    ws.edit(c.fileId, at, at, `${add} `)
  }
}

const setVisibility = (ws: Workspace, c: UmlClass, node: Node, to: Visibility) =>
  setKeyword(ws, c, node, ['public', 'private', 'protected'], WORD[to])

function defaultBody(returnType: string | null): string {
  if (returnType === null || returnType === 'void') return '{\n}'
  const value =
    returnType === 'boolean' ? 'false' : returnType === 'char' ? "'\\0'"
    : ['int', 'long', 'short', 'byte', 'float', 'double'].includes(returnType) ? '0' : 'null'
  return `{\n\treturn ${value};\n}`
}

// ---------------------------------------------------------------- blocks

const SKELETON: Record<ClassKind, (name: string) => string> = {
  class: (n) => `public class ${n} {\n}\n`,
  abstract: (n) => `public abstract class ${n} {\n}\n`,
  interface: (n) => `public interface ${n} {\n}\n`,
  enum: (n) => `public enum ${n} {\n}\n`,
  record: (n) => `public record ${n}() {\n}\n`,
}

/** A file name that is still free in the folder of this package. */
export function freeFileName(files: readonly SourceFile[], wanted: string, packageName: string): string {
  const taken = new Set(files.map((f) => pathOf(f.name, packageOf(f)).toLowerCase()))
  const stem = wanted.replace(/\.java$/i, '')
  let name = `${stem}.java`
  for (let i = 2; taken.has(pathOf(name, packageName).toLowerCase()); i++) name = `${stem}${i}.java`
  return name
}

/** Where something new goes when no folder is selected: the package that everything shares, or none. */
export function sharedPackage(project: Project): string {
  const packages = new Set(project.classes.map((c) => c.packageName))
  return packages.size === 1 ? [...packages][0] : ''
}

export function freeClassName(project: Project, stem: string): string {
  const taken = new Set(project.classes.map((c) => c.name))
  let name = stem
  for (let i = 2; taken.has(name); i++) name = `${stem}${i}`
  return name
}

function checkClassName(project: Project, name: string, packageName: string, parentId: string | null, except?: string): string {
  const valid = checkIdentifier(name, 'class')
  const clash = project.classes.some(
    (c) => c.id !== except && c.name === valid && c.packageName === packageName && c.parentId === parentId,
  )
  if (clash) throw new EditError(`There is already a type called ${valid}.`)
  return valid
}

export function addBlock(
  ws: Workspace, kind: ClassKind, name: string, attached: boolean, packageName = sharedPackage(ws.project),
): SourceFile {
  const valid = checkClassName(ws.project, name, packageName, null)
  const header = packageName ? `package ${packageName};\n\n` : ''
  const file = {
    id: newId('f'), name: freeFileName(ws.project.files, valid, packageName), text: header + SKELETON[kind](valid), attached,
  }
  ws.project = { ...ws.project, files: [...ws.project.files, file] }
  ws.edit(file.id, 0, 0, '')
  return file
}

export function renameBlock(ws: Workspace, c: UmlClass, wanted: string) {
  const { node } = ws.node(c)
  const name = checkClassName(ws.project, wanted, c.packageName, c.parentId, c.id)
  if (name === c.name) return
  const label = node.childForFieldName('name')!
  ws.edit(c.fileId, label.startIndex, label.endIndex, name)
  for (const m of bodyMembers(node)) {
    if (m.type !== 'constructor_declaration' && m.type !== 'compact_constructor_declaration') continue
    const own = m.childForFieldName('name')!
    ws.edit(c.fileId, own.startIndex, own.endIndex, name)
  }
  ws.references((fileId) => ({
    type: (n, target) => {
      if (target.id === c.id) ws.edit(fileId, n.startIndex, n.endIndex, name)
    },
  }))
  // The file gets its new name together with everything else, by the same rules as after typing.
  const file = ws.file(c.fileId)
  if (!c.parentId && isNamedAfter(file, c)) {
    ws.project = { ...ws.project, files: ws.project.files.map((f) => (f.id === file.id ? { ...f, follows: c.id } : f)) }
  }
}

/** Copy a top-level class into a file of its own. References to itself inside the copy mean the copy. */
export function duplicateBlock(ws: Workspace, c: UmlClass, wanted: string): SourceFile {
  if (c.parentId) throw new EditError(`${c.path} is inside another class, so it can't be copied on its own.`)
  const { node } = ws.node(c)
  const { text, root } = ws.parsed(c.fileId)
  const name = checkClassName(ws.project, wanted, c.packageName, null)
  let first = node
  while (first.previousNamedSibling && isComment(first.previousNamedSibling)) {
    const before = first.previousNamedSibling.previousNamedSibling
    // A comment behind other code belongs to that code.
    if (before && before.endPosition.row === first.previousNamedSibling.startPosition.row) break
    first = first.previousNamedSibling
  }
  const edits: TextEdit[] = []
  const rename = (n: Node) => {
    if (n.startIndex < node.startIndex || n.endIndex > node.endIndex) return
    edits.push({ start: n.startIndex - first.startIndex, end: n.endIndex - first.startIndex, text: name })
  }
  rename(node.childForFieldName('name')!)
  for (const m of bodyMembers(node)) {
    if (m.type === 'constructor_declaration' || m.type === 'compact_constructor_declaration') rename(m.childForFieldName('name')!)
  }
  ws.references(() => ({ type: (n, target) => { if (target.id === c.id) rename(n) } }), c.fileId)
  const header = root.namedChildren.filter((n) => n?.type === 'package_declaration' || n?.type === 'import_declaration')
  const eol = ws.eol(c.fileId)
  const top = header.length ? text.slice(header[0]!.startIndex, header.at(-1)!.endIndex) + eol + eol : ''
  const file = {
    id: newId('f'), name: freeFileName(ws.project.files, name, c.packageName), attached: ws.file(c.fileId).attached,
    text: top + applyEdits(text.slice(first.startIndex, node.endIndex), edits) + eol,
  }
  ws.project = { ...ws.project, files: [...ws.project.files, file] }
  ws.edit(file.id, 0, 0, '')
  return file
}

/** Where a member is written, counted from the start of its file. */
export function memberStart(parsed: ParsedClass, part: 'field' | 'method' | 'constant', index: number): number {
  const field = part === 'field' ? fieldHandles(parsed)[index] : undefined
  const node = field ? nameOf(field) : part === 'method' ? methodNodes(parsed)[index]?.childForFieldName('name') : enumConstants(parsed.node)[index]
  return (node ?? parsed.node).startIndex
}

export function deleteBlocks(ws: Workspace, blocks: UmlClass[]) {
  const ids = new Set(blocks.map((c) => c.id))
  const roots = blocks.filter((c) => !c.parentId || !ids.has(c.parentId))
  const written = roots.filter((c) => ws.file(c.fileId).attached)
  if (written.length && !ws.confirmed) {
    const names = written.map((c) => c.path)
    const files = [...new Set(written.map((c) => ws.file(c.fileId).name))]
    throw new ConfirmNeeded(
      written.length === 1 ? `Delete ${names[0]}?` : `Delete ${written.length} blocks?`,
      `This deletes the code of ${names.join(', ')} in ${files.join(', ')}. Other code that mentions ${written.length === 1 ? 'it' : 'them'} stays as it is and may need fixing.`,
      'Delete code',
    )
  }
  const byFile = Map.groupBy(roots, (c) => c.fileId)
  for (const [fileId, list] of byFile) {
    const topLevel = ws.project.classes.filter((c) => c.fileId === fileId && !c.parentId)
    if (topLevel.every((c) => ids.has(c.id))) {
      ws.project = { ...ws.project, files: ws.project.files.filter((f) => f.id !== fileId) }
    } else for (const c of list) ws.deleteNode(fileId, ws.node(c).node)
  }
}

export function setAbstract(ws: Workspace, c: UmlClass, on: boolean) {
  const { node } = ws.node(c)
  if (c.kind !== 'class' && c.kind !== 'abstract') throw new EditError('Only a class can be abstract.')
  if (on && c.isFinal) throw new EditError(`${c.path} is final, so it can't be abstract.`)
  const left = c.methods.filter((m) => m.isAbstract)
  if (!on && left.length) throw new EditError(`${c.path} still has abstract methods: ${left.map((m) => m.name).join(', ')}.`)
  if (on !== (c.kind === 'abstract')) setKeyword(ws, c, node, on ? [] : ['abstract'], on ? 'abstract' : '', true)
}

// ---------------------------------------------------------------- fields

export function renameField(ws: Workspace, c: UmlClass, from: string, wanted: string, what = 'field') {
  const to = checkIdentifier(wanted, what)
  if (from === to) return
  if (c.fields.some((f) => f.name === to) || c.constants.includes(to)) throw new EditError(`${c.path} already has "${to}".`)
  const parsed = ws.node(c)
  const handle = fieldHandles(parsed).find((h) => nameOf(h).text === from)
  const label = handle ? nameOf(handle) : enumConstants(parsed.node).find((n) => n.childForFieldName('name')?.text === from)?.childForFieldName('name')
  if (!label) throw new EditError(`Can't find "${from}" in the code.`)
  ws.edit(c.fileId, label.startIndex, label.endIndex, to)
  let unsure = 0
  ws.references((fileId) => ({
    member: (r) => {
      if (r.kind !== 'field' || r.node.text !== from) return
      if (r.owner?.id === c.id) ws.edit(fileId, r.node.startIndex, r.node.endIndex, r.bare && r.isShadowed(to) ? `this.${to}` : to)
      else if (!r.owner) unsure++
    },
  }))
  if (unsure) ws.notices.push(`${plural(unsure, 'other use')} of "${from}" may refer to this field. I couldn't tell, so check ${unsure === 1 ? 'it' : 'them'}.`)
  const oldId = fieldRelationId(c.id, from)
  const { [oldId]: override, ...rest } = ws.project.overrides
  if (override) ws.project = { ...ws.project, overrides: { ...rest, [fieldRelationId(c.id, to)]: override } }
}

export function fieldCode(c: UmlClass, f: { visibility: Visibility; name: string; type: string; isStatic?: boolean }, value = ''): string {
  const words = c.kind === 'interface' ? [] : [WORD[f.visibility], f.isStatic ? 'static' : '']
  return `${[...words, f.type, f.name].filter(Boolean).join(' ')}${value ? ` = ${value}` : ''};`
}

/** Add a component to a record header, or a parameter to a constructor. */
export function appendParam(ws: Workspace, c: UmlClass, holder: Node, code: string) {
  const list = holder.childForFieldName('parameters')!
  const last = list.namedChildren.filter((n) => !isComment(n)).at(-1)
  if (last?.type === 'spread_parameter') ws.edit(c.fileId, last.startIndex, last.startIndex, `${code}, `)
  else if (last) ws.edit(c.fileId, last.endIndex, last.endIndex, `, ${code}`)
  else ws.edit(c.fileId, list.startIndex + 1, list.startIndex + 1, code)
}

export function addField(ws: Workspace, c: UmlClass, text: string, flags: MemberFlags) {
  const { node } = ws.node(c)
  const field = parseFieldText(text)
  if (c.fields.some((f) => f.name === field.name) || c.constants.includes(field.name)) {
    throw new EditError(`${c.path} already has "${field.name}".`)
  }
  const type = useType(ws, c, field.type)
  if (c.kind === 'record' && !flags.isStatic) {
    if (field.visibility && field.visibility !== 'private') throw new EditError('Record components are always private.')
    appendParam(ws, c, node, `${type} ${field.name}`)
    return
  }
  if (c.kind === 'interface' && field.visibility && field.visibility !== 'public') {
    throw new EditError('Interface fields are always public.')
  }
  // Interface fields are constants, and Java requires a value for them.
  const value = c.kind === 'interface' ? /return (.*);/.exec(defaultBody(type))![1] : ''
  ws.insert(c, 'fields', fieldCode(c, { ...field, type, visibility: field.visibility ?? 'private', isStatic: flags.isStatic }, value))
}

export function editField(ws: Workspace, c: UmlClass, index: number, text: string, flags: MemberFlags) {
  const handle = fieldHandles(ws.node(c))[index]
  const old = c.fields[index]
  if (!handle || !old) throw new EditError('That field is no longer in the code.')
  const next = parseFieldText(text)
  const visibility = next.visibility ?? old.visibility
  const typeChanged = next.type !== old.type
  const modifiersChanged = visibility !== old.visibility || flags.isStatic !== old.isStatic
  if (typeChanged) useType(ws, c, next.type)
  if (handle.kind === 'component') {
    if (modifiersChanged) throw new EditError('Record components are always private and never static.')
    if (typeChanged) replaceType(ws, c, handle.param.typeNode, handle.param.node, next.type)
  } else {
    if (modifiersChanged && c.kind === 'interface') throw new EditError('Interface fields are always public and static.')
    if (modifiersChanged && c.kind === 'record' && !flags.isStatic) throw new EditError('A record can only have static fields besides its components.')
    if (handle.shared && (typeChanged || modifiersChanged)) {
      splitDeclaration(ws, c, handle, old, { ...next, visibility, isStatic: flags.isStatic })
      return
    }
    if (visibility !== old.visibility) setVisibility(ws, c, handle.declaration, visibility)
    if (flags.isStatic !== old.isStatic) {
      setKeyword(ws, c, handle.declaration, flags.isStatic ? [] : ['static'], flags.isStatic ? 'static' : '', true)
    }
    if (typeChanged) replaceType(ws, c, typeNodeOf(handle), handle.declarator, next.type)
  }
  renameField(ws, c, old.name, next.name)
}

/** Replace a type, dropping `[]` that was written after the name because the new type already includes it. */
export function replaceType(ws: Workspace, c: UmlClass, typeNode: Node, holder: Node, type: string) {
  const dimensions = holder.childForFieldName('dimensions')
  const varargs = holder.type === 'spread_parameter'
  if (varargs || type.endsWith('...')) {
    const name = (varargs ? holder.namedChildren.find((n) => n.type === 'variable_declarator') : holder.childForFieldName('name'))!
    ws.edit(c.fileId, typeNode.startIndex, name.startIndex, `${type} `)
    return
  }
  ws.edit(c.fileId, typeNode.startIndex, typeNode.endIndex, type)
  if (dimensions) ws.edit(c.fileId, dimensions.startIndex, dimensions.endIndex, '')
}

/** `int a, b;` shares one type. Changing only `b` means giving it its own declaration. */
function splitDeclaration(
  ws: Workspace, c: UmlClass, handle: Extract<FieldHandle, { kind: 'declared' }>, old: UmlField,
  next: { name: string; type: string; visibility: Visibility; isStatic: boolean },
) {
  if (next.name !== old.name) throw new EditError('This field shares its declaration with others. Change the name and the type one at a time.')
  const { text } = ws.parsed(c.fileId)
  ws.deleteFromList(c.fileId, handle.declarator)
  const value = handle.declarator.childForFieldName('value')?.text
  const code = `${old.isFinal && c.kind !== 'interface' ? fieldCode(c, next, value).replace(next.type, `final ${next.type}`) : fieldCode(c, next, value)}`
  const line = text.lastIndexOf('\n', handle.declaration.startIndex - 1) + 1
  const indent = /^[ \t]*/.exec(text.slice(line))![0]
  const separate = line + indent.length === handle.declaration.startIndex ? ws.eol(c.fileId) + indent : ' '
  ws.edit(c.fileId, handle.declaration.endIndex, handle.declaration.endIndex, separate + code)
}

/** Drop what the user set on a field's line, so a new field with the same name starts clean. */
export function forgetOverride(ws: Workspace, classId: string, field: string) {
  const { [fieldRelationId(classId, field)]: _, ...overrides } = ws.project.overrides
  ws.project = { ...ws.project, overrides }
}

/** Delete a field with the constructor code that only existed to fill it. */
export function removeField(ws: Workspace, c: UmlClass, name: string) {
  const parsed = ws.node(c)
  const handle = fieldHandles(parsed).find((h) => nameOf(h).text === name)
  if (!handle) throw new EditError(`Can't find "${name}" in the code.`)
  const file = ws.file(c.fileId)

  const removed: Node[] = []
  const params: Node[] = []
  for (const constructor of bodyMembers(parsed.node).filter((m) => m.type === 'constructor_declaration')) {
    const list = readParams(constructor.childForFieldName('parameters'))
    const body = constructor.childForFieldName('body')
    if (!body) continue
    const locals = new Set(list.map((p) => p.name))
    for (const statement of body.namedChildren) {
      const assignment = statement.type === 'expression_statement' ? statement.namedChildren[0] : null
      if (assignment?.type !== 'assignment_expression' || assignedField(assignment, locals) !== name) continue
      const value = assignment.childForFieldName('right')
      const param = value?.type === 'identifier' ? list.find((p) => p.name === value.text) : undefined
      if (!param && value?.type !== 'object_creation_expression') continue
      removed.push(statement)
      if (!param) continue
      let uses = 0
      walk(body, (n) => {
        if (n.type === 'identifier' && n.text === param.name && n.parent?.childForFieldName('field')?.id !== n.id) uses++
      })
      if (uses === 1) params.push(param.node)
    }
  }
  const inside = (n: Node) => removed.some((r) => n.startIndex >= r.startIndex && n.endIndex <= r.endIndex)
  let left = 0
  ws.references((fileId) => ({
    member: (r) => {
      if (r.kind === 'field' && r.owner?.id === c.id && r.node.text === name && !(fileId === c.fileId && inside(r.node))) left++
    },
  }))
  const extra = removed.length ? ' and the constructor code that sets it' : ''
  const warning = left ? ` It is still used in ${plural(left, 'other place')}, which you will need to fix.` : ''
  ws.confirm(c, `Delete the field "${name}"?`, `This removes "${name}"${extra} from ${file.name}.${warning}`, 'Delete field')

  for (const statement of removed) ws.deleteNode(c.fileId, statement)
  for (const param of params) ws.deleteFromList(c.fileId, param)
  if (handle.kind === 'component') ws.deleteFromList(c.fileId, handle.param.node)
  else if (handle.shared) ws.deleteFromList(c.fileId, handle.declarator)
  else ws.deleteNode(c.fileId, handle.declaration)
  forgetOverride(ws, c.id, name)
}

// ---------------------------------------------------------------- enum constants

export function addConstant(ws: Workspace, c: UmlClass, text: string) {
  const { node } = ws.node(c)
  const name = checkIdentifier(text, 'constant')
  if (c.constants.includes(name) || c.fields.some((f) => f.name === name)) throw new EditError(`${c.path} already has "${name}".`)
  const last = enumConstants(node).at(-1)
  if (last) {
    const source = ws.parsed(c.fileId).text
    const line = source.lastIndexOf('\n', last.startIndex - 1) + 1
    const indent = source.slice(line, last.startIndex)
    ws.edit(c.fileId, last.endIndex, last.endIndex, `,${/^\s*$/.test(indent) ? ws.eol(c.fileId) + indent : ' '}${name}`)
    return
  }
  const body = node.childForFieldName('body')!
  const source = ws.parsed(c.fileId).text
  const eol = ws.eol(c.fileId)
  const empty = !source.slice(body.startIndex + 1, body.endIndex - 1).trim()
  const { member } = ws.indentOf(c)
  if (empty) ws.edit(c.fileId, body.startIndex + 1, body.endIndex - 1, `${eol}${member}${name}${eol}`)
  else ws.edit(c.fileId, body.startIndex + 1, body.startIndex + 1, `${eol}${member}${name}`)
}

export function removeConstant(ws: Workspace, c: UmlClass, name: string) {
  const constant = enumConstants(ws.node(c).node).find((n) => n.childForFieldName('name')?.text === name)
  if (!constant) throw new EditError(`Can't find "${name}" in the code.`)
  ws.confirm(c, `Delete the constant "${name}"?`, `This removes "${name}" from ${ws.file(c.fileId).name}. Code that uses it will need fixing.`, 'Delete constant')
  ws.deleteFromList(c.fileId, constant)
}

// ---------------------------------------------------------------- methods

function checkMethod(c: UmlClass, m: MethodText, flags: MemberFlags, isConstructor: boolean, except = -1) {
  if (flags.isStatic && flags.isAbstract) throw new EditError("A method can't be both static and abstract.")
  if (isConstructor) {
    if (c.kind === 'interface') throw new EditError("An interface can't have a constructor.")
    if (flags.isStatic || flags.isAbstract) throw new EditError("A constructor can't be static or abstract.")
    if (c.kind === 'enum' && m.visibility && m.visibility !== 'private') throw new EditError('Enum constructors are always private.')
  } else {
    if (flags.isAbstract && c.kind !== 'abstract' && c.kind !== 'interface') {
      throw new EditError(`${c.path} is not abstract. Make the class abstract first.`)
    }
    if (flags.isAbstract && m.visibility === 'private') throw new EditError("An abstract method can't be private.")
    if (c.kind === 'interface' && m.visibility && m.visibility !== 'public' && m.visibility !== 'private') {
      throw new EditError('Interface methods are public or private.')
    }
  }
  const signature = m.params.map((p) => p.type).join()
  const clash = c.methods.some(
    (o, i) => i !== except && (o.returnType === null) === isConstructor && (isConstructor || o.name === m.name) &&
      o.params.map((p) => p.type).join() === signature,
  )
  if (clash) throw new EditError(`${c.path} already has ${m.name}(${m.params.map((p) => p.type).join(', ')}).`)
  const spread = m.params.findIndex((p) => p.type.endsWith('...'))
  if (spread >= 0 && spread !== m.params.length - 1) throw new EditError('Only the last parameter can use "...".')
}

export function addMethod(ws: Workspace, c: UmlClass, text: string, flags: MemberFlags) {
  ws.node(c)
  const m = parseMethodText(text)
  const isConstructor = m.name === c.name && m.returnType === null
  const inInterface = c.kind === 'interface'
  const visibility = m.visibility ?? (isConstructor && c.kind === 'enum' ? 'private' : 'public')
  const isAbstract = flags.isAbstract || (inInterface && !flags.isStatic && visibility !== 'private')
  checkMethod(c, { ...m, visibility }, { ...flags, isAbstract }, isConstructor)
  const returnType = isConstructor ? null : useType(ws, c, m.returnType ?? 'void', 'return')
  for (const p of m.params) useType(ws, c, p.type, 'param')
  const words = [
    inInterface && visibility === 'public' ? '' : WORD[visibility],
    isAbstract && !inInterface ? 'abstract' : '', flags.isStatic ? 'static' : '', returnType ?? '',
  ]
  const head = `${[...words, m.name].filter(Boolean).join(' ')}(${m.params.map((p) => `${p.type} ${p.name}`).join(', ')})`
  ws.insert(c, isConstructor ? 'constructors' : 'methods', head + (isAbstract ? ';' : ` ${defaultBody(returnType)}`))
}

export function editMethod(ws: Workspace, c: UmlClass, index: number, text: string, flags: MemberFlags) {
  const node = methodNodes(ws.node(c))[index]
  const old = c.methods[index]
  if (!node || !old) throw new EditError('That method is no longer in the code.')
  const next = parseMethodText(text)
  const isConstructor = old.returnType === null
  const visibility = next.visibility ?? old.visibility
  checkMethod(c, { ...next, visibility }, flags, isConstructor, index)
  if (isConstructor && next.name !== c.name) throw new EditError('A constructor always has the name of its class. Rename the class instead.')
  if (isConstructor && next.returnType !== null) throw new EditError("A constructor doesn't have a return type.")

  if (visibility !== old.visibility) setVisibility(ws, c, node, visibility)
  if (flags.isStatic !== old.isStatic) {
    setKeyword(ws, c, node, flags.isStatic ? [] : ['static'], flags.isStatic ? 'static' : '', true)
  }
  if (!isConstructor) {
    const returnType = next.returnType ?? 'void'
    if (returnType !== old.returnType) {
      useType(ws, c, returnType, 'return')
      replaceType(ws, c, node.childForFieldName('type')!, node, returnType)
    }
    setBody(ws, c, node, old, returnType, flags)
  }
  editParams(ws, c, node, next)
  if (next.name !== old.name) renameMethod(ws, c, index, next.name)
}

function setBody(ws: Workspace, c: UmlClass, node: Node, old: UmlMethod, returnType: string, flags: MemberFlags) {
  const inInterface = c.kind === 'interface'
  const body = node.childForFieldName('body')
  const { text } = ws.parsed(c.fileId)
  if (flags.isAbstract && !old.isAbstract) {
    if (body?.namedChildCount) {
      ws.confirm(c, `Delete the body of "${old.name}"?`, `An abstract method has no body, so the code inside ${old.name}() will be removed.`, 'Delete body')
    }
    if (inInterface) setKeyword(ws, c, node, ['default'], '')
    else setKeyword(ws, c, node, [], 'abstract', true)
    if (body) {
      let start = body.startIndex
      while (/\s/.test(text[start - 1])) start--
      ws.edit(c.fileId, start, body.endIndex, ';')
    }
  } else if (!flags.isAbstract && old.isAbstract) {
    if (!inInterface) setKeyword(ws, c, node, ['abstract'], '')
    else if (!flags.isStatic) setKeyword(ws, c, node, [], 'default', true)
    const { member, unit } = ws.indentOf(c)
    const eol = ws.eol(c.fileId)
    const code = defaultBody(returnType).split('\n').join(eol + member).replace('\t', unit)
    ws.edit(c.fileId, node.endIndex - 1, node.endIndex, ` ${code}`)
  }
}

function editParams(ws: Workspace, c: UmlClass, node: Node, next: MethodText) {
  const list = node.childForFieldName('parameters')!
  const old = readParams(list)
  const wanted = next.params
  if (old.length === wanted.length && old.every((p, i) => p.name === wanted[i].name && p.type === wanted[i].type)) return
  for (const p of wanted) if (!old.some((o) => o.type === p.type)) useType(ws, c, p.type, 'param')

  const kept = wanted.map((p) => old.find((o) => o.name === p.name))
  const samePlaces = old.length === wanted.length && kept.every((o, i) => !o || o === old[i])
  if (samePlaces) {
    const renames = new Map<number, string>()
    old.forEach((o, i) => {
      if (o.type !== wanted[i].type) replaceType(ws, c, o.typeNode, o.node, wanted[i].type)
      if (o.name !== wanted[i].name) {
        renames.set(o.nameNode.startIndex, wanted[i].name)
        ws.edit(c.fileId, o.nameNode.startIndex, o.nameNode.endIndex, wanted[i].name)
      }
    })
    if (renames.size) {
      ws.references((fileId) => ({
        variable: (n, declaration) => {
          const name = renames.get(declaration)
          if (name) ws.edit(fileId, n.startIndex, n.endIndex, name)
        },
      }), c.fileId)
    }
    return
  }
  if (list.namedChildren.some(isComment)) throw new EditError('This parameter list has comments in it. Edit it in the code so they are not lost.')
  const code = wanted.map((p, i) => {
    const o = kept[i]
    if (!o) return `${p.type} ${p.name}`
    if (o.type === p.type) return o.node.text
    const mods = o.node.namedChildren.find((n) => n.type === 'modifiers')?.text
    return `${mods ? `${mods} ` : ''}${p.type} ${p.name}`
  })
  ws.edit(c.fileId, list.startIndex + 1, list.endIndex - 1, code.join(', '))
}

/** Rename a method, everything it overrides or is overridden by, and all calls we can be sure about. */
function renameMethod(ws: Workspace, c: UmlClass, index: number, to: string) {
  const { name: from, params } = c.methods[index]
  const count = params.length
  const types = params.map((p) => p.type).join()
  const has = (k: UmlClass) => k.methods.some((m) => m.returnType !== null && m.name === from && m.params.map((p) => p.type).join() === types)
  const family = new Set([c])
  for (const member of family) {
    for (const other of ws.project.classes) {
      if (!family.has(other) && has(other) && (ws.resolver.lineage(other).includes(member) || ws.resolver.lineage(member).includes(other))) {
        family.add(other)
      }
    }
  }
  for (const k of family) {
    const parsed = ws.node(k)
    methodNodes(parsed).forEach((node, i) => {
      const m = k.methods[i]
      if (!m || m.returnType === null || m.name !== from || m.params.map((p) => p.type).join() !== types) return
      const label = node.childForFieldName('name')!
      ws.edit(k.fileId, label.startIndex, label.endIndex, to)
    })
  }
  let unsure = 0
  ws.references((fileId) => ({
    member: (r) => {
      if (r.kind !== 'method' || r.node.text !== from) return
      const known = r.owner !== null && family.has(r.owner)
      if (known && !r.ambiguous && (r.argCount === count || params.at(-1)?.type.endsWith('...'))) {
        ws.edit(fileId, r.node.startIndex, r.node.endIndex, to)
      } else if (known ? r.ambiguous : !r.owner && (r.argCount === count || r.argCount < 0)) unsure++
    },
  }))
  if (unsure) ws.notices.push(`${plural(unsure, 'other call')} to "${from}" may refer to this method. I couldn't tell, so check ${unsure === 1 ? 'it' : 'them'}.`)
}

export function removeMethod(ws: Workspace, c: UmlClass, index: number) {
  const node = methodNodes(ws.node(c))[index]
  if (!node) throw new EditError('That method is no longer in the code.')
  ws.confirm(
    c, `Delete ${c.methods[index].name}()?`,
    `This removes ${formatMethod(c.methods[index])} and its body from ${ws.file(c.fileId).name}. Code that calls it will need fixing.`,
    'Delete method',
  )
  ws.deleteNode(c.fileId, node)
}
