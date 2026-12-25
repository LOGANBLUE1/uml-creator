import type { UmlClass } from '../model/types'

/** Finds the block a type name refers to, following Java's scoping closely enough for a class diagram. */
export class Resolver {
  readonly byId = new Map<string, UmlClass>()
  private readonly bySimple = new Map<string, UmlClass[]>()
  private readonly byAlias = new Map<string, UmlClass>()

  constructor(readonly classes: readonly UmlClass[]) {
    for (const c of classes) {
      this.byId.set(c.id, c)
      const list = this.bySimple.get(c.name)
      if (list) list.push(c)
      else this.bySimple.set(c.name, [c])
      for (const alias of c.aliases) this.byAlias.set(alias, c)
    }
  }

  resolve(name: string, from: UmlClass | { packageName: string; imports: string[]; path: string }): UmlClass | null {
    const simple = name.slice(name.lastIndexOf('.') + 1)
    const candidates = this.bySimple.get(simple)
    if (!candidates) return name.includes('.') ? null : (this.byAlias.get(name) ?? null)

    const full = (c: UmlClass) => (c.packageName ? `${c.packageName}.${c.path}` : c.path)
    if (name.includes('.')) {
      return candidates.find((c) => full(c) === name || c.path === name || c.path.endsWith(`.${name}`)) ?? null
    }
    // Nested types of this class, then of each enclosing class.
    for (let scope = from.path; scope; scope = scope.includes('.') ? scope.slice(0, scope.lastIndexOf('.')) : '') {
      const nested = candidates.find((c) => c.path === `${scope}.${name}` && c.packageName === from.packageName)
      if (nested) return nested
    }
    const imported = from.imports.find((i) => i.endsWith(`.${name}`))
    if (imported) return candidates.find((c) => full(c) === imported) ?? null
    return (
      candidates.find((c) => c.packageName === from.packageName && !c.path.includes('.')) ??
      candidates.find((c) => c.packageName && from.imports.includes(`${c.packageName}.*`)) ??
      candidates[0]
    )
  }

  parents(c: UmlClass): UmlClass[] {
    return [...c.extends, ...c.implements].map((n) => this.resolve(n, c)).filter((p): p is UmlClass => p !== null)
  }

  /** The class itself, then everything it inherits from, nearest first. */
  lineage(c: UmlClass): UmlClass[] {
    const seen = new Set([c])
    for (const item of seen) for (const parent of this.parents(item)) seen.add(parent)
    return [...seen]
  }
}
