/** The shared model. Everything here is plain JSON so it can be saved, compared and undone. */

export type ClassKind = 'class' | 'abstract' | 'interface' | 'enum' | 'record'
export type Visibility = 'public' | 'private' | 'protected' | 'package'
export type RelationType =
  | 'inheritance'
  | 'realization'
  | 'composition'
  | 'aggregation'
  | 'association'
  | 'dependency'

/** A user-visible type name mentioned by a declaration, before it is resolved to a block. */
export interface TypeRef {
  name: string
  /** Reached through a collection, array or map value. */
  many: boolean
  /** Reached through Optional. */
  optional: boolean
}

export interface UmlField {
  name: string
  type: string
  visibility: Visibility
  isStatic: boolean
  isFinal: boolean
  ref: TypeRef | null
  /** How the field gets its value, which decides composition or aggregation. */
  origin: 'new' | 'param' | null
}

export interface UmlParam {
  name: string
  type: string
}

export interface UmlMethod {
  name: string
  /** null for constructors. */
  returnType: string | null
  params: UmlParam[]
  visibility: Visibility
  isStatic: boolean
  isAbstract: boolean
}

/** What one type declaration says, with no identity attached. */
export interface ClassShape {
  name: string
  /** Name including enclosing types, for example `Outer.Inner`. */
  path: string
  kind: ClassKind
  isFinal: boolean
  packageName: string
  imports: string[]
  typeParams: string[]
  extends: string[]
  implements: string[]
  constants: string[]
  fields: UmlField[]
  methods: UmlMethod[]
  /** Types used in parameters, return types and method bodies. */
  uses: string[]
}

export interface UmlClass extends ClassShape {
  id: string
  fileId: string
  parentId: string | null
  /** The code has a syntax error and this is the last valid state. */
  stale: boolean
  /** The class has never been valid, so this is a best effort reading. */
  partial: boolean
  /** Earlier names that other files still use. Lets links survive a rename. */
  aliases: string[]
}

export interface Relation {
  id: string
  type: RelationType
  /** Child, implementer, owner or user. */
  from: string
  to: string
  origin: 'code' | 'diagram'
  /** The field that carries a structural link. */
  field?: string
  inferredType: RelationType
  sourceMultiplicity: string
  targetMultiplicity: string
  sourceRole: string
  targetRole: string
  overridden: boolean
}

export interface SourceFile {
  id: string
  name: string
  text: string
  /** false for blocks drawn in diagram-only mode. Their source stays hidden until Java is generated. */
  attached: boolean
  /** Id of the class this file was named after, while the class has a new name that the file doesn't have yet. */
  follows?: string
}

export interface Position {
  x: number
  y: number
}

export interface RelationOverride {
  type?: RelationType
  sourceMultiplicity?: string
  targetMultiplicity?: string
  sourceRole?: string
  /** Whether the code said "many" when targetMultiplicity was set. The value is dropped if that flips. */
  many?: boolean
  hidden?: boolean
}

/** A dependency that exists only on the diagram. */
export interface DiagramLink {
  id: string
  from: string
  to: string
  sourceMultiplicity: string
  targetMultiplicity: string
  sourceRole: string
  targetRole: string
}

export interface Project {
  version: 1
  files: SourceFile[]
  /** Derived from files, but kept so that the last valid state survives a reload. */
  classes: UmlClass[]
  layout: Record<string, Position>
  overrides: Record<string, RelationOverride>
  links: DiagramLink[]
  /** Ids of removed classes by path, so a class that comes back returns to its old place. */
  lastSeen: Record<string, string>
  /** Packages that stay in the file tree when they are empty, like `com.shop`. */
  folders: string[]
}

export const MULTIPLICITIES = ['1', '0..1', '0..*', '1..*'] as const
export const STRUCTURAL: readonly RelationType[] = ['composition', 'aggregation', 'association']

export const isMany = (m: string) => m.endsWith('*')
export const isStructural = (t: RelationType) => STRUCTURAL.includes(t)

let counter = 0
export function newId(prefix: string): string {
  counter += 1
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
}

export function emptyProject(): Project {
  return { version: 1, files: [], classes: [], layout: {}, overrides: {}, links: [], lastSeen: {}, folders: [] }
}
