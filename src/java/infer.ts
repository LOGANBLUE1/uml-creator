import {
  isStructural, type DiagramLink, type Relation, type RelationOverride, type RelationType, type UmlClass,
} from '../model/types'
import { Resolver } from './resolve'

export const fieldRelationId = (classId: string, field: string) => `field:${classId}:${field}`
export const dependencyId = (from: string, to: string) => `uses:${from}:${to}`

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

/** Build every line on the diagram from the classes, the diagram-only links and the user's overrides. */
export function inferRelations(
  classes: readonly UmlClass[],
  links: readonly DiagramLink[] = [],
  overrides: Readonly<Record<string, RelationOverride>> = {},
): Relation[] {
  const resolver = new Resolver(classes)
  const relations: Relation[] = []
  const linked = new Set<string>()

  const plain = (id: string, type: RelationType, from: string, to: string): Relation => ({
    id, type, from, to, origin: 'code', inferredType: type,
    sourceMultiplicity: '', targetMultiplicity: '', sourceRole: '', targetRole: '', overridden: false,
  })

  for (const c of classes) {
    const seen = new Set<string>()
    const addParents = (names: string[], type: RelationType) => {
      for (const name of names) {
        const target = resolver.resolve(name, c)
        const id = target && `${type}:${c.id}:${target.id}`
        if (!target || !id || seen.has(id) || target.id === c.id) continue
        seen.add(id)
        relations.push(plain(id, type, c.id, target.id))
        linked.add(pairKey(c.id, target.id))
      }
    }
    addParents(c.extends, 'inheritance')
    addParents(c.implements, 'realization')

    for (const field of c.fields) {
      const target = field.ref && resolver.resolve(field.ref.name, c)
      if (!field.ref || !target) continue
      const id = fieldRelationId(c.id, field.name)
      const inferred: RelationType =
        field.origin === 'new' ? 'composition' : field.origin === 'param' ? 'aggregation' : 'association'
      const own = overrides[id] ?? {}
      const inferredMultiplicity = field.ref.many ? '0..*' : field.ref.optional ? '0..1' : '1'
      const multiplicityHolds = own.targetMultiplicity !== undefined && own.many === field.ref.many
      const type = own.type && isStructural(own.type) ? own.type : inferred
      relations.push({
        id, type, from: c.id, to: target.id, origin: 'code', field: field.name, inferredType: inferred,
        sourceMultiplicity: own.sourceMultiplicity ?? '',
        targetMultiplicity: multiplicityHolds ? own.targetMultiplicity! : inferredMultiplicity,
        sourceRole: own.sourceRole ?? '',
        targetRole: field.name,
        overridden: type !== inferred,
      })
      linked.add(pairKey(c.id, target.id))
    }
  }

  const dependencies = new Set<string>()
  for (const link of links) {
    if (!resolver.byId.has(link.from) || !resolver.byId.has(link.to) || linked.has(pairKey(link.from, link.to))) continue
    dependencies.add(`${link.from}|${link.to}`)
    relations.push({
      ...link, type: 'dependency', inferredType: 'dependency', origin: 'diagram', overridden: false,
    })
  }
  for (const c of classes) {
    for (const name of c.uses) {
      const target = resolver.resolve(name, c)
      if (!target || target.id === c.id || linked.has(pairKey(c.id, target.id))) continue
      const key = `${c.id}|${target.id}`
      if (dependencies.has(key)) continue
      dependencies.add(key)
      const id = dependencyId(c.id, target.id)
      const own = overrides[id]
      if (own?.hidden) continue
      relations.push({
        ...plain(id, 'dependency', c.id, target.id),
        sourceMultiplicity: own?.sourceMultiplicity ?? '',
        targetMultiplicity: own?.targetMultiplicity ?? '',
        sourceRole: own?.sourceRole ?? '',
      })
    }
  }
  return relations
}
