/** Finds uses of classes, members and parameters across files, with enough type tracking to tell them apart. */
import type { Node } from 'web-tree-sitter'
import type { UmlClass, UmlMethod } from '../model/types'
import { splitTopLevel } from '../model/uml'
import { bodyMembers, declaratorsOf, isCollectionName, isMapName, readParams, TYPE_DECLARATIONS, typeParamNames } from './extract'
import type { ParsedFile } from './parser'
import type { Resolver } from './resolve'

interface JavaType {
  name: string
  args: JavaType[]
  array: number
  /** Where the type was written, which decides what its name means. */
  from: UmlClass
}

interface Variable {
  type: JavaType | null
  /** Start of the declaring name, used as identity. */
  declaration: number
}

class Scope {
  private readonly vars = new Map<string, Variable>()
  constructor(private readonly parent: Scope | null = null) {}
  declare(name: Node | null, type: JavaType | null) {
    if (name) this.vars.set(name.text, { type, declaration: name.startIndex })
  }
  find(name: string): Variable | null {
    return this.vars.get(name) ?? this.parent?.find(name) ?? null
  }
}

export interface MemberReference {
  node: Node
  kind: 'field' | 'method'
  /** The class that declares the member, or null when the receiver's type is unknown. */
  owner: UmlClass | null
  argCount: number
  /** Several overloads take this many arguments, so we can't tell which one is meant. */
  ambiguous: boolean
  /** Written without a receiver, so a local variable could shadow it. */
  bare: boolean
  isShadowed: (name: string) => boolean
}

export interface ReferenceVisitor {
  type?: (node: Node, target: UmlClass) => void
  member?: (reference: MemberReference) => void
  variable?: (node: Node, declaration: number) => void
  /** The name in an annotation. Not reported as a type, because annotation types have no block. */
  annotation?: (node: Node, target: UmlClass) => void
}

function typeFromText(text: string, from: UmlClass): JavaType {
  let rest = text.replace(/@[\w.]+(\([^)]*\))?/g, '').trim().replace(/^\?\s*(extends|super)\s+/, '')
  let array = 0
  for (;;) {
    const suffix = /(\[\s*\]|\.\.\.)$/.exec(rest)
    if (!suffix) break
    rest = rest.slice(0, suffix.index).trim()
    array++
  }
  const open = rest.indexOf('<')
  if (open < 0) return { name: rest, args: [], array, from }
  const args = splitTopLevel(rest.slice(open + 1, rest.lastIndexOf('>'))).map((a) => typeFromText(a, from))
  return { name: rest.slice(0, open).trim(), args, array, from }
}

const ELEMENT_METHODS = new Set([
  'get', 'getFirst', 'getLast', 'removeFirst', 'removeLast', 'remove', 'next', 'poll', 'peek', 'pop', 'element',
  'first', 'last', 'pollFirst', 'pollLast', 'orElse', 'orElseThrow', 'orElseGet',
])
const takes = (m: UmlMethod, count: number) =>
  m.params.at(-1)?.type.endsWith('...') ? count >= m.params.length - 1 : m.params.length === count

export function visitReferences(
  file: ParsedFile,
  classOfNode: (path: string) => UmlClass | undefined,
  resolver: Resolver,
  visitor: ReferenceVisitor,
): void {
  const enclosing = (cls: UmlClass): UmlClass[] => {
    const chain = [cls]
    for (let c: UmlClass | undefined = cls; c?.parentId; ) {
      c = resolver.byId.get(c.parentId)
      if (c) chain.push(c)
    }
    return chain
  }
  const findField = (cls: UmlClass, name: string): { owner: UmlClass; type: JavaType } | null => {
    for (const owner of resolver.lineage(cls)) {
      const field = owner.fields.find((f) => f.name === name)
      if (field) return { owner, type: typeFromText(field.type, owner) }
      if (owner.constants.includes(name)) return { owner, type: { name: owner.path, args: [], array: 0, from: owner } }
    }
    return null
  }
  const findMethod = (cls: UmlClass, name: string, count: number) => {
    for (const owner of resolver.lineage(cls)) {
      const matches = owner.methods.filter((m) => m.returnType !== null && m.name === name && (count < 0 || takes(m, count)))
      if (matches.length) return { owner, method: matches[0], ambiguous: matches.length > 1 }
    }
    return null
  }
  const classOf = (type: JavaType | null) => (type && !type.array ? resolver.resolve(type.name, type.from) : null)
  const inOuter = <T>(cls: UmlClass, find: (c: UmlClass) => T | null): T | null => {
    for (const c of enclosing(cls)) {
      const hit = find(c)
      if (hit) return hit
    }
    return null
  }

  const typeOf = (node: Node | null, cls: UmlClass, scope: Scope): JavaType | null => {
    if (!node) return null
    const self = (c: UmlClass): JavaType => ({ name: c.path, args: [], array: 0, from: c })
    switch (node.type) {
      case 'this':
        return self(cls)
      case 'super': {
        const parent = resolver.parents(cls)[0]
        return parent ? self(parent) : null
      }
      case 'identifier': {
        const variable = scope.find(node.text)
        if (variable) return variable.type
        const field = inOuter(cls, (c) => findField(c, node.text))
        if (field) return field.type
        const named = resolver.resolve(node.text, cls)
        return named && self(named)
      }
      case 'field_access': {
        const name = node.childForFieldName('field')?.text ?? ''
        const object = node.childForFieldName('object')
        const owner = classOf(typeOf(object, cls, scope))
        if (name === 'this') return owner && self(owner)
        const field = owner && findField(owner, name)
        if (field) return field.type
        const named = resolver.resolve(node.text.replace(/\s/g, ''), cls)
        return named && self(named)
      }
      case 'method_invocation': {
        const name = node.childForFieldName('name')?.text ?? ''
        const object = node.childForFieldName('object')
        const count = node.childForFieldName('arguments')?.namedChildCount ?? 0
        if (!object) {
          const found = inOuter(cls, (c) => findMethod(c, name, count))
          return found && typeFromText(found.method.returnType ?? '', found.owner)
        }
        const receiver = typeOf(object, cls, scope)
        const owner = classOf(receiver)
        if (owner) {
          const found = findMethod(owner, name, count)
          if (found) return typeFromText(found.method.returnType ?? '', found.owner)
          return owner.kind === 'record' && count === 0 ? (findField(owner, name)?.type ?? null) : null
        }
        if (!receiver || receiver.array) return null
        if (isMapName(receiver.name)) {
          if (['get', 'getOrDefault', 'remove', 'put'].includes(name)) return receiver.args[1] ?? null
          if (name === 'values') return { name: 'Collection', args: receiver.args.slice(1), array: 0, from: receiver.from }
          return null
        }
        if (isCollectionName(receiver.name) || receiver.name === 'Optional') {
          if (name === 'iterator') return { ...receiver, name: 'Iterator' }
          return ELEMENT_METHODS.has(name) ? (receiver.args[0] ?? null) : null
        }
        return null
      }
      case 'object_creation_expression':
      case 'cast_expression': {
        const type = node.childForFieldName('type')
        return type && typeFromText(type.text, cls)
      }
      case 'array_access': {
        const array = typeOf(node.childForFieldName('array'), cls, scope)
        return array?.array ? { ...array, array: array.array - 1 } : null
      }
      case 'parenthesized_expression':
        return typeOf(node.namedChildren[0] ?? null, cls, scope)
      case 'ternary_expression':
        return typeOf(node.childForFieldName('consequence'), cls, scope)
      default:
        return null
    }
  }

  /** Type parameters of the methods we are inside. They hide classes with the same name. */
  const typeVariables: string[] = []

  const reportType = (node: Node, name: string, from: UmlClass | { packageName: string; imports: string[]; path: string }) => {
    if (typeVariables.includes(name) || ('typeParams' in from && from.typeParams.includes(name))) return false
    const target = resolver.resolve(name.replace(/\s/g, ''), from)
    if (target) visitor.type?.(node, target)
    return target !== null
  }

  const reportAnnotation = (name: Node | null, cls: UmlClass) => {
    if (!name || !visitor.annotation) return
    const last = name.type === 'scoped_identifier' ? name.childForFieldName('name') : name
    const target = resolver.resolve(name.text.replace(/\s/g, ''), cls)
    if (last && target) visitor.annotation(last, target)
    if (name.type === 'scoped_identifier') reportAnnotation(name.childForFieldName('scope'), cls)
  }

  const visitAll = (nodes: Node[], cls: UmlClass, scope: Scope) => {
    for (const n of nodes) visit(n, cls, scope)
  }
  const child = (node: Node, field: string, cls: UmlClass, scope: Scope) => {
    const n = node.childForFieldName(field)
    if (n) visit(n, cls, scope)
  }

  /** Annotations on a declaration whose parts are visited one by one. */
  const annotations = (node: Node, cls: UmlClass, scope: Scope) =>
    visitAll(node.namedChildren.filter((c) => c.type === 'modifiers'), cls, scope)

  const visit = (node: Node, cls: UmlClass, scope: Scope): void => {
    switch (node.type) {
      case 'class_declaration':
      case 'interface_declaration':
      case 'enum_declaration':
      case 'record_declaration':
        visitType(node, cls, scope)
        return
      case 'method_declaration':
      case 'constructor_declaration': {
        const inner = new Scope(scope)
        const own = typeParamNames(node)
        typeVariables.push(...own)
        for (const p of readParams(node.childForFieldName('parameters'))) {
          inner.declare(p.nameNode, typeFromText(p.type, cls))
          annotations(p.node, cls, inner)
          visit(p.typeNode, cls, inner)
        }
        const skipped = new Set([node.childForFieldName('name')?.id, node.childForFieldName('parameters')?.id])
        visitAll(node.namedChildren.filter((c) => !skipped.has(c.id)), cls, inner)
        typeVariables.length -= own.length
        return
      }
      case 'compact_constructor_declaration':
        child(node, 'body', cls, new Scope(scope))
        return
      case 'field_declaration':
      case 'constant_declaration':
        annotations(node, cls, scope)
        child(node, 'type', cls, scope)
        for (const d of declaratorsOf(node)) child(d, 'value', cls, scope)
        return
      case 'local_variable_declaration': {
        annotations(node, cls, scope)
        const type = node.childForFieldName('type')
        if (type) visit(type, cls, scope)
        for (const d of declaratorsOf(node)) {
          const value = d.childForFieldName('value')
          if (value) visit(value, cls, scope)
          const written = type && type.text !== 'var' ? typeFromText(type.text, cls) : typeOf(value, cls, scope)
          const extra = d.childForFieldName('dimensions') ? 1 : 0
          scope.declare(d.childForFieldName('name'), written && { ...written, array: written.array + extra })
        }
        return
      }
      case 'enhanced_for_statement': {
        const type = node.childForFieldName('type')
        const value = node.childForFieldName('value')
        if (type) visit(type, cls, scope)
        if (value) visit(value, cls, scope)
        const source = type?.text === 'var' ? typeOf(value, cls, scope) : null
        const element = source?.array ? { ...source, array: source.array - 1 } : (source?.args[0] ?? null)
        const inner = new Scope(scope)
        inner.declare(node.childForFieldName('name'), type && type.text !== 'var' ? typeFromText(type.text, cls) : element)
        child(node, 'body', cls, inner)
        return
      }
      case 'resource': {
        const type = node.childForFieldName('type')
        if (type) visit(type, cls, scope)
        child(node, 'value', cls, scope)
        if (type) scope.declare(node.childForFieldName('name'), typeFromText(type.text, cls))
        else visitAll(node.namedChildren, cls, scope)
        return
      }
      case 'catch_clause': {
        const inner = new Scope(scope)
        const param = node.namedChildren.find((c) => c.type === 'catch_formal_parameter')
        const type = param?.namedChildren.find((c) => c.type === 'catch_type')
        if (type) visit(type, cls, inner)
        inner.declare(param?.childForFieldName('name') ?? null, type ? typeFromText(type.text, cls) : null)
        child(node, 'body', cls, inner)
        return
      }
      case 'lambda_expression': {
        const inner = new Scope(scope)
        const params = node.childForFieldName('parameters')
        if (params?.type === 'identifier') inner.declare(params, null)
        else if (params?.type === 'inferred_parameters') for (const p of params.namedChildren) inner.declare(p, null)
        else {
          for (const p of readParams(params)) {
            visit(p.typeNode, cls, inner)
            inner.declare(p.nameNode, p.type === 'var' ? null : typeFromText(p.type, cls))
          }
        }
        child(node, 'body', cls, inner)
        return
      }
      case 'instanceof_expression': {
        child(node, 'left', cls, scope)
        const right = node.childForFieldName('right')
        if (right) visit(right, cls, scope)
        const name = node.childForFieldName('name')
        if (name && right) scope.declare(name, typeFromText(right.text, cls))
        child(node, 'pattern', cls, scope)
        return
      }
      case 'type_pattern':
      case 'record_pattern_component': {
        const name = node.namedChildren.findLast((c) => c.type === 'identifier')
        const type = node.namedChildren.find((c) => c.id !== name?.id)
        if (type) visit(type, cls, scope)
        scope.declare(name ?? null, type ? typeFromText(type.text, cls) : null)
        return
      }
      case 'record_pattern':
        for (const c of node.namedChildren) {
          if (c.type === 'identifier') reportType(c, c.text, cls)
          else visit(c, cls, scope)
        }
        return
      case 'type_identifier': {
        const parent = node.parent
        const scoped = parent?.type === 'scoped_type_identifier'
        reportType(node, scoped ? file.text.slice(parent.startIndex, node.endIndex) : node.text, cls)
        return
      }
      case 'identifier': {
        const variable = scope.find(node.text)
        if (variable) {
          visitor.variable?.(node, variable.declaration)
          return
        }
        const field = inOuter(cls, (c) => findField(c, node.text))
        if (field) {
          visitor.member?.({
            node, kind: 'field', owner: field.owner, argCount: 0, ambiguous: false, bare: true,
            isShadowed: (name) => scope.find(name) !== null,
          })
        } else reportType(node, node.text, cls)
        return
      }
      case 'field_access': {
        const object = node.childForFieldName('object')
        const name = node.childForFieldName('field')
        if (object) visit(object, cls, scope)
        if (!name || name.type !== 'identifier') return
        const owner = classOf(typeOf(object, cls, scope))
        const field = owner && findField(owner, name.text)
        if (field || !reportType(name, node.text, cls)) {
          visitor.member?.({
            node: name, kind: 'field', owner: field?.owner ?? null, argCount: 0, ambiguous: false, bare: false,
            isShadowed: () => false,
          })
        }
        return
      }
      case 'method_invocation':
      case 'method_reference': {
        const reference = node.type === 'method_reference'
        const object = reference ? node.namedChildren[0] : node.childForFieldName('object')
        const name = reference ? node.namedChildren.slice(1).findLast((c) => c.type === 'identifier') : node.childForFieldName('name')
        const args = node.childForFieldName('arguments')
        const count = reference ? -1 : (args?.namedChildren.filter((c) => !c.type.endsWith('comment')).length ?? 0)
        if (reference && object?.type === 'identifier' && node.children.at(-1)?.type === 'new') {
          reportType(object, object.text, cls)
          return
        }
        if (object) visit(object, cls, scope)
        if (name) {
          const receiver = object ? classOf(object.type.endsWith('type_identifier') ? typeFromText(object.text, cls) : typeOf(object, cls, scope)) : null
          const found = object
            ? receiver && findMethod(receiver, name.text, count)
            : inOuter(cls, (c) => findMethod(c, name.text, count))
          const accessor = !found && count <= 0 && receiver?.kind === 'record' ? findField(receiver, name.text) : null
          visitor.member?.({
            node: name, kind: accessor ? 'field' : 'method', owner: found?.owner ?? accessor?.owner ?? null,
            argCount: reference && found ? found.method.params.length : count,
            ambiguous: found?.ambiguous ?? false, bare: false, isShadowed: () => false,
          })
        }
        if (args) visit(args, cls, scope)
        return
      }
      case 'switch_expression': {
        const condition = node.childForFieldName('condition')
        if (condition) visit(condition, cls, scope)
        const subject = classOf(typeOf(condition, cls, scope))
        for (const group of node.childForFieldName('body')?.namedChildren ?? []) {
          const inner = new Scope(scope)
          for (const part of group.namedChildren) {
            if (part.type !== 'switch_label') {
              visit(part, cls, inner)
              continue
            }
            for (const label of part.namedChildren) {
              if (label.type === 'identifier' && subject?.constants.includes(label.text)) {
                visitor.member?.({
                  node: label, kind: 'field', owner: subject, argCount: 0, ambiguous: false, bare: false, isShadowed: () => false,
                })
              } else visit(label, cls, inner)
            }
          }
        }
        return
      }
      case 'enum_constant':
        annotations(node, cls, scope)
        child(node, 'arguments', cls, scope)
        child(node, 'body', cls, scope)
        return
      case 'marker_annotation':
        reportAnnotation(node.childForFieldName('name'), cls)
        return
      case 'annotation':
        reportAnnotation(node.childForFieldName('name'), cls)
        for (const a of node.childForFieldName('arguments')?.namedChildren ?? []) {
          if (a.type === 'element_value_pair') child(a, 'value', cls, scope)
          else visit(a, cls, scope)
        }
        return
      case 'labeled_statement':
        visitAll(node.namedChildren.slice(1), cls, scope)
        return
      case 'break_statement':
      case 'continue_statement':
        return
      case 'block':
      case 'constructor_body':
      case 'for_statement':
      case 'try_with_resources_statement':
        visitAll(node.namedChildren, cls, new Scope(scope))
        return
      default:
        visitAll(node.namedChildren, cls, scope)
    }
  }

  const visitType = (node: Node, outer: UmlClass | null, scope: Scope) => {
    const name = node.childForFieldName('name')
    // A class declared inside a method has no block, so its contents count towards the class around it.
    const isMember = !outer || node.parent?.type.endsWith('_body') || node.parent?.type === 'enum_body_declarations'
    const own = name && isMember ? classOfNode(outer ? `${outer.path}.${name.text}` : name.text) : undefined
    const cls = own ?? outer
    if (!cls) return
    const parameters = node.childForFieldName('parameters')
    const body = node.childForFieldName('body')
    const inner = own ? new Scope() : new Scope(scope)
    for (const p of readParams(parameters)) {
      annotations(p.node, cls, inner)
      visit(p.typeNode, cls, inner)
    }
    visitAll(node.namedChildren.filter((c) => c.id !== name?.id && c.id !== parameters?.id && c.id !== body?.id), cls, inner)
    if (body?.type === 'enum_body') visitAll(body.namedChildren.filter((c) => c.type === 'enum_constant'), cls, inner)
    visitAll(bodyMembers(node), cls, inner)
  }

  const { imports, packageName } = file
  const visitImport = (node: Node) => {
    if (node.type !== 'scoped_identifier') return
    const name = node.childForFieldName('name')
    if (name) reportType(name, node.text, { packageName, imports, path: '' })
    const scope = node.childForFieldName('scope')
    if (scope) visitImport(scope)
  }
  const visitTop = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.type === 'import_declaration') node.namedChildren.forEach(visitImport)
      else if (node.type in TYPE_DECLARATIONS) visitType(node, null, new Scope())
      else if (node.type === 'annotation_type_declaration') {
        const cls = classOfNode(node.childForFieldName('name')?.text ?? '')
        if (cls) visitAll(node.namedChildren.filter((c) => c.type !== 'identifier'), cls, new Scope())
      } else if (node.isError) visitTop(node.namedChildren)
    }
  }
  visitTop(file.root.namedChildren)
}
