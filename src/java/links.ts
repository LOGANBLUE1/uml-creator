/** Diagram edits to lines: drawing, changing and deleting them. */
import type { Node } from 'web-tree-sitter'
import {
  isMany, isStructural, newId, type Project, type Relation, type RelationOverride, type RelationType, type UmlClass,
} from '../model/types'
import { checkIdentifier, EditError } from '../model/uml'
import { assignedField, bodyMembers, readParams, readType, typeParamNames } from './extract'
import { fieldRelationId, inferRelations } from './infer'
import { Resolver } from './resolve'
import { appendParam, fieldCode, fieldHandles, forgetOverride, methodNodes, removeField, renameField, typeNodeOf, useType } from './members'
import { plural, type Workspace } from './workspace'

export interface LinkOptions {
  targetMultiplicity?: string
  sourceMultiplicity?: string
  targetRole?: string
  sourceRole?: string
}

export const RELATION_LABEL: Record<RelationType, string> = {
  inheritance: 'Inheritance', realization: 'Realization', composition: 'Composition',
  aggregation: 'Aggregation', association: 'Association', dependency: 'Dependency',
}

/** Why this line can't be drawn, or null when it can. */
export function linkProblem(
  project: Project, classes: { from: UmlClass; to: UmlClass }, type: RelationType, lineage: (c: UmlClass) => UmlClass[],
  relations: readonly Relation[], ignoredLink?: string,
): string | null {
  const { from, to } = classes
  const [a, b] = [from.path, to.path]
  const between = relations.filter((r) => r.from === from.id && r.to === to.id)
  if (type === 'inheritance') {
    if (from.id === to.id) return `${a} can't extend itself.`
    if (from.kind === 'enum' || from.kind === 'record') return `${a} is ${from.kind === 'enum' ? 'an enum' : 'a record'}, and those can't extend a class.`
    if (from.kind === 'interface' && to.kind !== 'interface') return `${a} is an interface, so it can only extend another interface.`
    if (from.kind !== 'interface' && to.kind === 'interface') return `${b} is an interface. Use realization, so ${a} implements it.`
    if (between.some((r) => r.type === 'inheritance')) return `${a} already extends ${b}.`
    if (from.kind !== 'interface' && from.extends.length) return `${a} already extends ${from.extends[0]}, and a Java class can extend only one class.`
    if (to.isFinal) return `${b} is ${to.kind === 'enum' ? 'an enum' : to.kind === 'record' ? 'a record' : 'final'}, so nothing can extend it.`
    if (lineage(to).includes(from)) return `${b} already inherits from ${a}, so this would make a cycle.`
    return null
  }
  if (type === 'realization') {
    if (from.id === to.id) return `${a} can't implement itself.`
    if (to.kind !== 'interface') return `${b} is not an interface, so it can't be implemented.`
    if (from.kind === 'interface') return `${a} is an interface. Interfaces extend each other, so use inheritance.`
    if (between.some((r) => r.type === 'realization')) return `${a} already implements ${b}.`
    return null
  }
  if (type === 'dependency') {
    if (from.id === to.id) return `${a} always depends on itself, so there is nothing to draw.`
    const stronger = relations.find(
      (r) => r.type !== 'dependency' && ((r.from === from.id && r.to === to.id) || (r.from === to.id && r.to === from.id)),
    )
    if (stronger) return `${a} and ${b} already have a stronger link (${RELATION_LABEL[stronger.type].toLowerCase()}).`
    if (between.length || project.links.some((l) => l.id !== ignoredLink && l.from === from.id && l.to === to.id)) return `${a} already depends on ${b}.`
    return null
  }
  if (from.kind === 'interface') return `${a} is an interface, and interfaces can't have instance fields.`
  if (type === 'aggregation' && from.kind === 'enum') {
    return `${a} is an enum, so its constants would all have to pass a ${b} in. Use association or composition.`
  }
  return null
}

/** Throws when a line isn't allowed. `replacing` is a line that is about to go, so it doesn't count. */
function check(ws: Workspace, from: UmlClass, to: UmlClass, type: RelationType, replacing?: Relation) {
  const without = (names: string[], c: UmlClass) => names.filter((n) => ws.resolver.resolve(n, c)?.id !== replacing?.to)
  const classes = ws.project.classes.map((c) => {
    if (c.id !== replacing?.from) return c
    if (replacing.type === 'inheritance') return { ...c, extends: without(c.extends, c) }
    return replacing.type === 'realization' ? { ...c, implements: without(c.implements, c) } : c
  })
  const resolver = new Resolver(classes)
  const relations = inferRelations(classes, ws.project.links, ws.project.overrides).filter((r) => r.id !== replacing?.id)
  const ends = { from: resolver.byId.get(from.id)!, to: resolver.byId.get(to.id)! }
  const problem = linkProblem(ws.project, ends, type, (c) => resolver.lineage(c), relations, replacing?.id)
  if (problem) throw new EditError(problem)
}

/** How `from` should write the name of `to`, importing it when it lives in another package. */
function nameFor(ws: Workspace, from: UmlClass, to: UmlClass): string {
  if (ws.resolver.resolve(to.name, from) === to && to.parentId !== null && from.path.split('.')[0] === to.path.split('.')[0]) return to.name
  if (to.packageName === from.packageName || !to.packageName) return to.path
  const full = `${to.packageName}.${to.path}`
  const top = to.path.split('.')[0]
  const clash = ws.project.classes.some((c) => c.name === top && c.packageName === from.packageName && !c.parentId)
  if (clash || from.imports.some((i) => i.endsWith(`.${top}`) && i !== `${to.packageName}.${top}`)) return full
  ws.addImport(from.fileId, `${to.packageName}.${top}`)
  return to.path
}

function appendParent(ws: Workspace, c: UmlClass, clause: 'extends' | 'implements', name: string) {
  const { node } = ws.node(c)
  const superclass = node.childForFieldName('superclass')
  const list = clause === 'implements'
    ? node.childForFieldName('interfaces')
    : node.namedChildren.find((n) => n.type === 'extends_interfaces')
  if (list) {
    ws.edit(c.fileId, list.endIndex, list.endIndex, `, ${name}`)
    return
  }
  const header = [
    clause === 'implements' ? superclass : null, node.childForFieldName('parameters'), node.childForFieldName('type_parameters'),
    node.childForFieldName('name'),
  ].find((n) => n !== null)!
  ws.edit(c.fileId, header.endIndex, header.endIndex, ` ${clause} ${name}`)
}

function removeParent(ws: Workspace, c: UmlClass, to: UmlClass, type: RelationType) {
  const { node } = ws.node(c)
  const clause = type === 'realization'
    ? node.childForFieldName('interfaces')
    : (node.childForFieldName('superclass') ?? node.namedChildren.find((n) => n.type === 'extends_interfaces'))
  if (!clause) throw new EditError("Can't find that relationship in the code.")
  const list = clause.namedChildren.find((n) => n.type === 'type_list')
  const entries = (list ?? clause).namedChildren.filter((n) => !n.type.endsWith('comment'))
  const entry = entries.find((n) => {
    const base = n.type === 'generic_type' ? n.namedChildren[0] : n
    return ws.resolver.resolve(base.text.replace(/\s/g, ''), c)?.id === to.id
  })
  if (!entry) throw new EditError("Can't find that relationship in the code.")
  const word = type === 'realization' ? 'implements' : 'extends'
  ws.confirm(
    c, `Remove "${word} ${to.path}" from ${c.path}?`,
    `This edits ${ws.file(c.fileId).name}. Code in ${c.path} that relies on ${to.path} may need fixing.`, 'Remove',
  )
  if (entries.length > 1) ws.deleteFromList(c.fileId, entry)
  else {
    const { text } = ws.parsed(c.fileId)
    let start = clause.startIndex
    while (/\s/.test(text[start - 1] ?? '')) start--
    ws.edit(c.fileId, start, clause.endIndex, '')
  }
}

const lowerFirst = (s: string) => (/^[A-Z]{2,}$/.test(s) ? s.toLowerCase() : s[0].toLowerCase() + s.slice(1))
const pluralName = (s: string) =>
  /(s|x|z|ch|sh)$/.test(s) ? `${s}es` : /[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : `${s}s`

function freeFieldName(c: UmlClass, stem: string): string {
  const taken = new Set([...c.fields.map((f) => f.name), ...c.constants])
  let base = stem
  try {
    checkIdentifier(stem, 'field')
  } catch {
    base = `${stem}Value`
  }
  let name = base
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`
  return name
}

/** Whether `new X()` compiles. */
const canCreate = (c: UmlClass) => {
  const constructors = c.methods.filter((m) => m.returnType === null)
  return c.kind === 'class' && (!constructors.length || constructors.some((m) => !m.params.length))
}

function setOverride(ws: Workspace, id: string, change: RelationOverride) {
  const merged = Object.fromEntries(
    Object.entries({ ...ws.project.overrides[id], ...change }).filter(([, v]) => v !== undefined && v !== ''),
  ) as RelationOverride
  const { [id]: _, ...rest } = ws.project.overrides
  const empty = Object.keys(merged).every((k) => k === 'many')
  ws.project = { ...ws.project, overrides: empty ? rest : { ...rest, [id]: merged } }
}

export function addLink(ws: Workspace, from: UmlClass, to: UmlClass, type: RelationType, options: LinkOptions = {}, replacing?: Relation) {
  check(ws, from, to, type, replacing)
  if (type === 'dependency') {
    const { sourceMultiplicity = '', targetMultiplicity = '', sourceRole = '', targetRole = '' } = options
    const link = { id: newId('d'), from: from.id, to: to.id, sourceMultiplicity, targetMultiplicity, sourceRole, targetRole }
    ws.project = { ...ws.project, links: [...ws.project.links, link] }
    return
  }
  const parsed = ws.node(from)
  const generics = typeParamNames(ws.node(to).node)
  if (generics.length) ws.notices.push(`${to.path} is generic, so replace "${to.path}" with "${to.path}<...>" in ${from.path}. Java compiles it without, but then ${generics.join(', ')} ${generics.length === 1 ? 'is' : 'are'} not checked.`)
  if (type === 'inheritance' || type === 'realization') {
    appendParent(ws, from, type === 'inheritance' ? 'extends' : 'implements', nameFor(ws, from, to))
    return
  }

  const multiplicity = options.targetMultiplicity || '1'
  const many = isMany(multiplicity)
  const target = nameFor(ws, from, to)
  const type_ = many ? `List<${target}>` : target
  const stem = lowerFirst(to.name)
  const name = options.targetRole
    ? checkIdentifier(options.targetRole, 'role')
    : freeFieldName(from, many ? pluralName(stem) : stem)
  if (from.fields.some((f) => f.name === name) || from.constants.includes(name)) throw new EditError(`${from.path} already has "${name}".`)
  if (many) useType(ws, from, `List<${target}>`)

  let inferred: RelationType = 'association'
  if (from.kind === 'record') {
    appendParam(ws, from, parsed.node, `${type_} ${name}`)
    inferred = 'aggregation'
  } else {
    let value = ''
    if (type === 'composition') {
      if (many) {
        useType(ws, from, 'ArrayList<Object>')
        value = 'new ArrayList<>()'
      } else if (from !== to && canCreate(to)) value = `new ${target}()`
      else {
        // A class that creates itself would never stop, so that case leaves the field empty too.
        ws.notices.push(`${to.path} can't be created here with "new ${to.path}()", so set the field "${name}" yourself. The line stays a composition.`)
      }
      if (value) inferred = 'composition'
    }
    ws.insert(from, 'fields', fieldCode(from, { visibility: 'private', type: type_, name }, value))
    if (type === 'aggregation') {
      passThroughConstructor(ws, from, type_, name)
      inferred = 'aggregation'
    }
  }
  forgetOverride(ws, from.id, name)
  setOverride(ws, fieldRelationId(from.id, name), {
    type: inferred === type ? undefined : type,
    ...(multiplicity === '1' || multiplicity === '0..*' ? {} : { targetMultiplicity: multiplicity, many }),
    sourceMultiplicity: options.sourceMultiplicity, sourceRole: options.sourceRole,
  })
}

function passThroughConstructor(ws: Workspace, c: UmlClass, type: string, name: string) {
  const constructors = bodyMembers(ws.node(c).node).filter((m) => m.type === 'constructor_declaration')
  // A constructor that starts with this(...) leaves the fields to another one.
  const main = constructors
    .filter((m) => {
      const call = m.childForFieldName('body')?.namedChildren.find((n) => n.type === 'explicit_constructor_invocation')
      return call?.childForFieldName('constructor')?.type !== 'this'
    })
    .sort((a, b) => readParams(b.childForFieldName('parameters')).length - readParams(a.childForFieldName('parameters')).length)[0]
  if (!main) {
    ws.insert(c, 'constructors', `public ${c.name}(${type} ${name}) {\n\tthis.${name} = ${name};\n}`)
    return
  }
  const params = readParams(main.childForFieldName('parameters'))
  let param = name
  for (let i = 2; params.some((p) => p.name === param); i++) param = `${name}${i}`
  appendParam(ws, c, main, `${type} ${param}`)
  const body = main.childForFieldName('body')!
  const { text } = ws.parsed(c.fileId)
  const inner = text.slice(body.startIndex + 1, body.endIndex - 1)
  const statement = `this.${name} = ${param};`
  const last = body.namedChildren.at(-1)
  if (last && !inner.includes('\n') && last.type !== 'line_comment') {
    ws.edit(c.fileId, last.endIndex, last.endIndex, ` ${statement}`)
  } else {
    const { member, unit } = ws.indentOf(c)
    const eol = ws.eol(c.fileId)
    if (last) ws.edit(c.fileId, last.endIndex, last.endIndex, eol + member + unit + statement)
    else ws.edit(c.fileId, body.startIndex + 1, body.endIndex - 1, eol + member + unit + statement + eol + member)
  }
  let callers = 0
  ws.references(() => ({
    type: (n, t) => {
      if (t.id !== c.id) return
      const outer = n.parent?.type === 'generic_type' ? n.parent : n
      if (outer.parent?.type === 'object_creation_expression' && outer.parent.childForFieldName('type')?.id === outer.id) callers++
    },
  }))
  if (callers) ws.notices.push(`The constructor of ${c.path} has a new parameter. ${plural(callers, 'call')} to new ${c.name}(...) will need it too.`)
}

export function deleteLink(ws: Workspace, r: Relation) {
  const from = ws.resolver.byId.get(r.from)!
  const to = ws.resolver.byId.get(r.to)!
  if (r.type === 'inheritance' || r.type === 'realization') removeParent(ws, from, to, r.type)
  else if (r.field) removeField(ws, from, r.field)
  else if (r.origin === 'diagram') ws.project = { ...ws.project, links: ws.project.links.filter((l) => l.id !== r.id) }
  else {
    setOverride(ws, r.id, { hidden: true })
    ws.notices.push(`Hid the dependency. ${from.path} still uses ${to.path} in its code.`)
  }
}

const optionsOf = (r: Relation): LinkOptions => ({
  sourceMultiplicity: r.sourceMultiplicity, targetMultiplicity: r.targetMultiplicity,
  sourceRole: r.sourceRole, targetRole: r.targetRole,
})

export function changeLinkType(ws: Workspace, r: Relation, type: RelationType) {
  if (type === r.type) return
  // Composition, aggregation and association are all a field in Java, so only the meaning changes.
  if (r.field && isStructural(type)) {
    setOverride(ws, r.id, { type: type === r.inferredType ? undefined : type })
    return
  }
  const from = ws.resolver.byId.get(r.from)!
  const to = ws.resolver.byId.get(r.to)!
  check(ws, from, to, type, r)
  if (r.type !== 'dependency' || r.origin === 'diagram') deleteLink(ws, r)
  addLink(ws, from, to, type, r.type === 'dependency' || type === 'dependency' ? optionsOf(r) : {}, r)
}

export function flipLink(ws: Workspace, r: Relation) {
  const from = ws.resolver.byId.get(r.from)!
  const to = ws.resolver.byId.get(r.to)!
  if (from === to) throw new EditError('This line starts and ends at the same block.')
  if (r.type === 'dependency' && r.origin === 'code') {
    throw new EditError(`This direction comes from the code: ${from.path} uses ${to.path}.`)
  }
  check(ws, to, from, r.type, r)
  deleteLink(ws, r)
  const o = optionsOf(r)
  addLink(ws, to, from, r.type, {
    sourceMultiplicity: r.type === 'dependency' ? o.targetMultiplicity : '',
    targetMultiplicity: o.sourceMultiplicity, sourceRole: r.type === 'dependency' ? o.targetRole : '', targetRole: o.sourceRole,
  }, r)
}

export function setLinkEnd(ws: Workspace, r: Relation, key: keyof LinkOptions, wanted: string) {
  const value = wanted.trim()
  if (value === r[key]) return
  if (key.endsWith('Multiplicity') && value && !/^(\d+|\*|\d+\.\.(\d+|\*))$/.test(value)) {
    throw new EditError('Use a multiplicity like 1, 0..1, 0..* or 1..*.')
  }
  if (r.origin === 'diagram') {
    ws.project = { ...ws.project, links: ws.project.links.map((l) => (l.id === r.id ? { ...l, [key]: value } : l)) }
    return
  }
  if (key === 'targetRole') {
    if (!r.field) throw new EditError('Only a line that comes from a field can have a role at this end.')
    renameField(ws, ws.resolver.byId.get(r.from)!, r.field, value, 'role')
    return
  }
  if (key === 'targetMultiplicity' && r.field) {
    const from = ws.resolver.byId.get(r.from)!
    const ref = from.fields.find((f) => f.name === r.field)!.ref!
    const target = value || '1'
    if (isMany(target) !== ref.many) changeCount(ws, from, ws.resolver.byId.get(r.to)!, r.field, isMany(target))
    const plain = isMany(target) ? '0..*' : ref.optional && !ref.many ? '0..1' : '1'
    setOverride(ws, r.id, target === plain ? { targetMultiplicity: undefined, many: undefined } : { targetMultiplicity: target, many: isMany(target) })
    return
  }
  setOverride(ws, r.id, { [key]: value })
}

/** Turn a field from one object into a list, or back, with the constructor, setter and getter that go with it. */
function changeCount(ws: Workspace, c: UmlClass, to: UmlClass, name: string, many: boolean) {
  const parsed = ws.node(c)
  const handle = fieldHandles(parsed).find((h) => (h.kind === 'component' ? h.param.name : h.declarator.childForFieldName('name')?.text) === name)
  if (!handle) throw new EditError(`Can't find "${name}" in the code.`)
  if (handle.kind === 'declared' && handle.shared) throw new EditError('This field shares its declaration with others. Split it in the code first.')
  const typeNode = typeNodeOf(handle)
  const oldType = typeNode.text
  const element = readType(typeNode).ref?.name ?? to.path
  const newType = many ? `List<${element}>` : element
  ws.confirm(
    c, `Change "${name}" to ${newType}?`,
    `This changes the type of "${name}" in ${ws.file(c.fileId).name} from ${c.fields.find((f) => f.name === name)!.type} to ${newType}, with its simple getter, setter and constructor. Other code that uses it will need fixing.`,
    'Change type',
  )
  if (many) useType(ws, c, newType)
  const edit = (n: Node, text: string) => ws.edit(c.fileId, n.startIndex, n.endIndex, text)
  const created = many ? 'new ArrayList<>()' : c !== to && canCreate(to) ? `new ${element}()` : 'null'
  const replaceNew = (value: Node | null | undefined) => {
    if (value?.type !== 'object_creation_expression' && value?.type !== 'array_creation_expression') return
    if (many) useType(ws, c, 'ArrayList<Object>')
    edit(value, created)
  }
  const holder = handle.kind === 'component' ? handle.param.node : handle.declarator
  const dimensions = holder.childForFieldName('dimensions')
  if (holder.type === 'spread_parameter') ws.edit(c.fileId, typeNode.startIndex, handle.kind === 'component' ? handle.param.nameNode.startIndex : typeNode.endIndex, `${newType} `)
  else edit(typeNode, newType)
  if (dimensions) edit(dimensions, '')
  if (handle.kind === 'component') return
  replaceNew(handle.declarator.childForFieldName('value'))

  const isField = (n: Node | null | undefined) =>
    n?.type === 'identifier' ? n.text === name : n?.type === 'field_access' && n.text.replace(/\s/g, '') === `this.${name}`
  for (const method of methodNodes(parsed)) {
    const params = readParams(method.childForFieldName('parameters'))
    const locals = new Set(params.map((p) => p.name))
    const statements = method.childForFieldName('body')?.namedChildren ?? []
    for (const s of statements) {
      const assignment = s.type === 'expression_statement' ? s.namedChildren[0] : null
      if (assignment?.type !== 'assignment_expression' || assignedField(assignment, locals) !== name) continue
      const value = assignment.childForFieldName('right')
      if (method.type === 'constructor_declaration') replaceNew(value)
      const param = value?.type === 'identifier' ? params.find((p) => p.name === value.text && p.type === oldType) : null
      if (param) edit(param.typeNode, newType)
    }
    const returned = statements.length === 1 && statements[0].type === 'return_statement' ? statements[0].namedChildren[0] : null
    const returnType = method.childForFieldName('type')
    if (returnType?.text === oldType && isField(returned) && !(returned?.type === 'identifier' && locals.has(name))) edit(returnType, newType)
  }
}
