import type { Node } from 'web-tree-sitter'
import type { ClassKind, ClassShape, TypeRef, UmlField, UmlMethod, UmlParam, Visibility } from '../model/types'
import type { ParsedClass } from './parser'

export const TYPE_DECLARATIONS: Record<string, ClassKind> = {
  class_declaration: 'class',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
  record_declaration: 'record',
}

const COLLECTIONS = new Set([
  'Collection', 'Iterable', 'Iterator', 'List', 'ArrayList', 'LinkedList', 'Vector', 'Stack', 'CopyOnWriteArrayList',
  'Set', 'HashSet', 'LinkedHashSet', 'TreeSet', 'SortedSet', 'NavigableSet', 'EnumSet', 'CopyOnWriteArraySet',
  'Queue', 'Deque', 'ArrayDeque', 'PriorityQueue', 'BlockingQueue', 'ConcurrentLinkedQueue', 'LinkedBlockingQueue',
  'Stream', 'SequencedCollection',
])
const MAPS = new Set([
  'Map', 'HashMap', 'LinkedHashMap', 'TreeMap', 'SortedMap', 'NavigableMap', 'EnumMap', 'ConcurrentHashMap',
  'ConcurrentMap', 'Hashtable', 'WeakHashMap', 'IdentityHashMap',
])
const lastSegment = (name: string) => name.slice(name.lastIndexOf('.') + 1)

export const isCollectionName = (name: string) => COLLECTIONS.has(lastSegment(name))
export const isMapName = (name: string) => MAPS.has(lastSegment(name))

export const isComment = (node: Node) => node.type === 'line_comment' || node.type === 'block_comment'
const compact = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Split a type into the class a field of this type links to, and the other names it mentions. */
export function readType(node: Node): { ref: TypeRef | null; others: string[] } {
  switch (node.type) {
    case 'type_identifier':
    case 'scoped_type_identifier':
      return { ref: { name: compact(node.text), many: false, optional: false }, others: [] }
    case 'array_type': {
      const inner = readType(node.childForFieldName('element')!)
      return { ref: inner.ref && { ...inner.ref, many: true, optional: false }, others: inner.others }
    }
    case 'annotated_type':
    case 'wildcard': {
      const inner = node.namedChildren.filter((c) => !c.type.endsWith('annotation')).at(-1)
      return inner ? readType(inner) : { ref: null, others: [] }
    }
    case 'generic_type': {
      const base = node.namedChildren[0]
      const args = (node.namedChildren.find((c) => c.type === 'type_arguments')?.namedChildren ?? [])
        .filter((c) => !isComment(c))
        .map(readType)
      const name = compact(base.text)
      const names = (list: typeof args) => list.flatMap((a) => [...(a.ref ? [a.ref.name] : []), ...a.others])
      if (isCollectionName(name) && args.length === 1) {
        return { ref: args[0].ref && { ...args[0].ref, many: true, optional: false }, others: args[0].others }
      }
      if (isMapName(name) && args.length === 2) {
        return {
          ref: args[1].ref && { ...args[1].ref, many: true, optional: false },
          others: [...args[1].others, ...names([args[0]])],
        }
      }
      if (lastSegment(name) === 'Optional' && args.length === 1) {
        return { ref: args[0].ref && { ...args[0].ref, optional: !args[0].ref.many }, others: args[0].others }
      }
      return { ref: { name, many: false, optional: false }, others: names(args) }
    }
    default:
      return { ref: null, others: [] }
  }
}

function typeNames(node: Node | null | undefined): string[] {
  if (!node) return []
  const { ref, others } = readType(node)
  return ref ? [ref.name, ...others] : others
}

export function modifiersOf(node: Node): Set<string> {
  const mods = node.namedChildren.find((c) => c.type === 'modifiers')
  return new Set(mods?.children.filter((c) => !c.isNamed).map((c) => c.type) ?? [])
}

function visibilityOf(mods: Set<string>, fallback: Visibility): Visibility {
  if (mods.has('public')) return 'public'
  if (mods.has('private')) return 'private'
  if (mods.has('protected')) return 'protected'
  return fallback
}

/** `int x[]` puts part of the type after the name. */
const withDimensions = (type: string, holder: Node | null) =>
  type + (holder?.childForFieldName('dimensions')?.text.replace(/\s/g, '') ?? '')

export interface ParamNode {
  node: Node
  typeNode: Node
  nameNode: Node
  type: string
  name: string
}

export function readParams(list: Node | null): ParamNode[] {
  const params: ParamNode[] = []
  for (const node of list?.namedChildren ?? []) {
    if (node.type === 'formal_parameter') {
      const typeNode = node.childForFieldName('type')
      const nameNode = node.childForFieldName('name')
      if (!typeNode || !nameNode) continue
      params.push({ node, typeNode, nameNode, type: withDimensions(compact(typeNode.text), node), name: nameNode.text })
    } else if (node.type === 'spread_parameter') {
      const declarator = node.namedChildren.find((c) => c.type === 'variable_declarator')
      const nameNode = declarator?.childForFieldName('name')
      const typeNode = node.namedChildren.find((c) => c.type !== 'modifiers' && c.type !== 'variable_declarator')
      if (!typeNode || !nameNode) continue
      params.push({ node, typeNode, nameNode, type: `${compact(typeNode.text)}...`, name: nameNode.text })
    }
  }
  return params
}

/** Direct members of a type body. Enum members sit one level deeper than the constants. */
export function bodyMembers(typeNode: Node): Node[] {
  const body = typeNode.childForFieldName('body')
  if (!body) return []
  if (body.type !== 'enum_body') return body.namedChildren
  return body.namedChildren.flatMap((c) => (c.type === 'enum_body_declarations' ? c.namedChildren : []))
}

export const enumConstants = (typeNode: Node): Node[] =>
  typeNode.childForFieldName('body')?.namedChildren.filter((c) => c.type === 'enum_constant') ?? []

export const isFieldNode = (n: Node) => n.type === 'field_declaration' || n.type === 'constant_declaration'
export const isMethodNode = (n: Node) => n.type === 'method_declaration' || n.type === 'constructor_declaration'

export const declaratorsOf = (field: Node): Node[] => field.childrenForFieldName('declarator').filter((c) => c !== null)

const WRAPPING_CALLS = new Set([
  'requireNonNull', 'requireNonNullElse', 'copyOf', 'of', 'asList', 'unmodifiableList', 'unmodifiableSet',
  'unmodifiableMap', 'unmodifiableCollection', 'unmodifiableSortedSet', 'unmodifiableSortedMap',
])

/** Decide whether a value was created here or handed in. Looks through casts, ternaries and null checks. */
function valueOrigin(node: Node | null, params: Set<string>): 'new' | 'param' | null {
  if (!node) return null
  const strongest = (nodes: (Node | null)[]) => {
    const found = nodes.map((n) => valueOrigin(n, params))
    return found.includes('new') ? 'new' : found.includes('param') ? 'param' : null
  }
  switch (node.type) {
    case 'object_creation_expression':
    case 'array_creation_expression':
      return 'new'
    case 'array_initializer':
      return strongest(node.namedChildren)
    case 'identifier':
      return params.has(node.text) ? 'param' : null
    case 'parenthesized_expression':
      return strongest(node.namedChildren)
    case 'cast_expression':
      return valueOrigin(node.childForFieldName('value'), params)
    case 'ternary_expression':
      return strongest([node.childForFieldName('consequence'), node.childForFieldName('alternative')])
    case 'assignment_expression':
      return valueOrigin(node.childForFieldName('right'), params)
    case 'method_invocation':
      return WRAPPING_CALLS.has(node.childForFieldName('name')?.text ?? '')
        ? strongest(node.childForFieldName('arguments')?.namedChildren ?? [])
        : null
    default:
      return null
  }
}

export function walk(node: Node, visit: (node: Node) => boolean | void): void {
  if (visit(node) === false) return
  for (const child of node.namedChildren) walk(child, visit)
}

/** The field name written by `this.x = ...` or `x = ...`, or null. */
export function assignedField(assignment: Node, locals: Set<string>): string | null {
  const left = assignment.childForFieldName('left')
  if (assignment.childForFieldName('operator')?.text !== '=' || !left) return null
  if (left.type === 'field_access' && left.childForFieldName('object')?.type === 'this') {
    return left.childForFieldName('field')?.text ?? null
  }
  return left.type === 'identifier' && !locals.has(left.text) ? left.text : null
}

function readOrigins(members: Node[]): Map<string, 'new' | 'param'> {
  const origins = new Map<string, 'new' | 'param'>()
  const note = (field: string, origin: 'new' | 'param' | null) => {
    if (origin && origins.get(field) !== 'new') origins.set(field, origin)
  }
  for (const member of members) {
    if (isFieldNode(member)) {
      for (const d of declaratorsOf(member)) {
        note(d.childForFieldName('name')?.text ?? '', valueOrigin(d.childForFieldName('value'), new Set()))
      }
      continue
    }
    const isConstructor = member.type === 'constructor_declaration' || member.type === 'block'
    const isSetter = member.type === 'method_declaration' && /^set($|[A-Z_])/.test(member.childForFieldName('name')?.text ?? '')
    if (!isConstructor && !isSetter) continue
    const params = new Set(readParams(member.childForFieldName('parameters')).map((p) => p.name))
    const locals = new Set(params)
    const body = member.type === 'block' ? member : member.childForFieldName('body')
    if (!body) continue
    walk(body, (n) => {
      if (n.type === 'variable_declarator') locals.add(n.childForFieldName('name')?.text ?? '')
      if (n.type === 'assignment_expression') {
        const field = assignedField(n, locals)
        const origin = valueOrigin(n.childForFieldName('right'), params)
        // The rules only treat `new` in a constructor as ownership, so a setter can add 'param' only.
        if (field && (isConstructor || origin === 'param')) note(field, origin)
      }
    })
  }
  return origins
}

const TYPED_LOCALS = new Set([
  'local_variable_declaration', 'enhanced_for_statement', 'object_creation_expression', 'resource', 'formal_parameter',
])

function bodyUses(body: Node | null): string[] {
  const names: string[] = []
  if (body) {
    walk(body, (n) => {
      if (TYPED_LOCALS.has(n.type)) names.push(...typeNames(n.childForFieldName('type')))
    })
  }
  return names
}

export function typeParamNames(node: Node): string[] {
  const list = node.namedChildren.find((c) => c.type === 'type_parameters')
  return (list?.namedChildren ?? [])
    .filter((p) => p.type === 'type_parameter')
    .map((p) => p.namedChildren.find((c) => c.type === 'type_identifier' || c.type === 'identifier')?.text ?? '')
}

function readFields(kind: ClassKind, node: Node, members: Node[], uses: string[]): UmlField[] {
  const fields: UmlField[] = []
  if (kind === 'record') {
    for (const p of readParams(node.childForFieldName('parameters'))) {
      const { ref, others } = readType(p.typeNode)
      uses.push(...others)
      const array = p.type.endsWith('[]') || p.type.endsWith('...')
      fields.push({
        name: p.name, type: p.type, visibility: 'private', isStatic: false, isFinal: true,
        ref: ref && { ...ref, many: ref.many || array }, origin: 'param',
      })
    }
  }
  const origins = readOrigins(members)
  for (const member of members) {
    if (!isFieldNode(member)) continue
    const typeNode = member.childForFieldName('type')
    if (!typeNode) continue
    const mods = modifiersOf(member)
    const { ref, others } = readType(typeNode)
    uses.push(...others)
    for (const d of declaratorsOf(member)) {
      const name = d.childForFieldName('name')?.text
      if (!name) continue
      const type = withDimensions(compact(typeNode.text), d)
      fields.push({
        name,
        type,
        visibility: kind === 'interface' ? 'public' : visibilityOf(mods, 'package'),
        isStatic: kind === 'interface' || mods.has('static'),
        isFinal: kind === 'interface' || mods.has('final'),
        ref: ref && { ...ref, many: ref.many || d.childForFieldName('dimensions') !== null },
        origin: origins.get(name) ?? null,
      })
    }
  }
  return fields
}

export function readMethod(kind: ClassKind, node: Node): UmlMethod {
  const mods = modifiersOf(node)
  const isConstructor = node.type === 'constructor_declaration'
  const params: UmlParam[] = readParams(node.childForFieldName('parameters')).map(({ name, type }) => ({ name, type }))
  return {
    name: node.childForFieldName('name')?.text ?? '',
    returnType: isConstructor ? null : withDimensions(compact(node.childForFieldName('type')?.text ?? 'void'), node),
    params,
    visibility: visibilityOf(mods, kind === 'interface' ? 'public' : kind === 'enum' && isConstructor ? 'private' : 'package'),
    isStatic: mods.has('static'),
    isAbstract: mods.has('abstract') || (kind === 'interface' && !node.childForFieldName('body')),
  }
}

function readShape(node: Node, outer: ClassShape | null, packageName: string, imports: string[]): ClassShape {
  const name = node.childForFieldName('name')?.text ?? ''
  const mods = modifiersOf(node)
  const declared = TYPE_DECLARATIONS[node.type]
  const kind = declared === 'class' && mods.has('abstract') ? 'abstract' : declared
  const members = bodyMembers(node)
  const uses: string[] = []
  const fields = readFields(kind, node, members, uses)
  const methods: UmlMethod[] = []

  for (const member of members) {
    if (isMethodNode(member)) {
      methods.push(readMethod(kind, member))
      const own = new Set(typeParamNames(member))
      const names = [
        ...typeNames(member.childForFieldName('type')),
        ...readParams(member.childForFieldName('parameters')).flatMap((p) => typeNames(p.typeNode)),
        ...bodyUses(member.childForFieldName('body')),
      ]
      uses.push(...names.filter((n) => !own.has(n)))
    } else if (member.type === 'block' || member.type === 'static_initializer') {
      uses.push(...bodyUses(member))
    } else if (member.type === 'compact_constructor_declaration') {
      uses.push(...bodyUses(member.childForFieldName('body')))
    } else if (isFieldNode(member)) {
      for (const d of declaratorsOf(member)) uses.push(...bodyUses(d.childForFieldName('value')))
    }
  }

  const listed = (holder: Node | null | undefined) => {
    const list = holder?.namedChildren.find((c) => c.type === 'type_list')?.namedChildren ?? []
    return list.filter((c) => !isComment(c))
  }
  const superclass = node.childForFieldName('superclass')?.namedChildren.filter((c) => !isComment(c)).at(-1)
  const extended = superclass ? [superclass] : listed(node.namedChildren.find((c) => c.type === 'extends_interfaces'))
  const implemented = listed(node.childForFieldName('interfaces'))
  for (const n of [...extended, ...implemented]) uses.push(...typeNames(n).filter((name) => name !== readParent(n)))

  const typeParams = [...typeParamNames(node), ...(outer?.typeParams ?? [])]
  const shadowed = new Set(typeParams)
  for (const f of fields) if (f.ref && shadowed.has(f.ref.name)) f.ref = null

  return {
    name,
    path: outer ? `${outer.path}.${name}` : name,
    kind,
    isFinal: mods.has('final') || kind === 'enum' || kind === 'record',
    packageName,
    imports,
    typeParams,
    extends: extended.map(readParent),
    implements: implemented.map(readParent),
    constants: enumConstants(node).map((c) => c.childForFieldName('name')?.text ?? ''),
    fields,
    methods,
    uses: [...new Set(uses)].filter((n) => !shadowed.has(n)).sort(),
  }
}

/** The class name in an extends or implements clause, without type arguments. */
function readParent(node: Node): string {
  if (node.type === 'generic_type') return compact(node.namedChildren[0].text)
  if (node.type === 'annotated_type') return readParent(node.namedChildren.at(-1)!)
  return compact(node.text)
}

const isTypeNode = (n: Node) => n.type in TYPE_DECLARATIONS || n.type === 'annotation_type_declaration'

/** The name in a package or import declaration. */
export const headerName = (declaration: Node) => declaration.namedChildren.find((c) => c.type.endsWith('identifier')) ?? null

export interface FileHeader {
  packageName: string
  imports: string[]
  /** Something above the first type is half typed, so the package can't be trusted. */
  headerBroken: boolean
}

export function readHeader(root: Node): FileHeader {
  const nodes = root.namedChildren
  const packageNode = nodes.find((n) => n.type === 'package_declaration')
  const firstType = nodes.findIndex(isTypeNode)
  return {
    packageName: (packageNode && headerName(packageNode)?.text.replace(/\s/g, '')) ?? '',
    imports: nodes
      .filter((n) => n.type === 'import_declaration')
      .map((n) => (headerName(n)?.text ?? '') + (n.namedChildren.some((c) => c.type === 'asterisk') ? '.*' : '')),
    headerBroken: nodes.slice(0, firstType < 0 ? undefined : firstType).some((n) => n.hasError),
  }
}

export function extractClasses(root: Node, { packageName, imports }: FileHeader): ParsedClass[] {
  const classes: ParsedClass[] = []
  const visit = (nodes: Node[], parent: number) => {
    for (const node of nodes) {
      if (node.isError && parent === -1) {
        visit(node.namedChildren, parent)
        continue
      }
      if (!(node.type in TYPE_DECLARATIONS)) continue
      const body = node.childForFieldName('body')
      if (!node.childForFieldName('name')?.text || !body || body.isMissing) continue
      const outer = parent === -1 ? null : classes[parent].shape
      classes.push({ shape: readShape(node, outer, packageName, imports), parent, node, hasError: node.hasError })
      visit(bodyMembers(node), classes.length - 1)
    }
  }
  visit(root.namedChildren, -1)
  return classes
}
