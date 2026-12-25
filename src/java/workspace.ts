/** Collects small text edits across files and applies them together, or not at all. */
import type { Node } from 'web-tree-sitter'
import type { Project, SourceFile, UmlClass } from '../model/types'
import { EditError } from '../model/uml'
import { syncFromCode } from '../sync/reconcile'
import { bodyMembers, isComment, isFieldNode } from './extract'
import { parseFile, withTree, type ParsedClass, type ParsedFile } from './parser'
import { visitReferences, type ReferenceVisitor } from './references'
import { Resolver } from './resolve'

export interface TextEdit {
  start: number
  end: number
  text: string
}

export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = edits
    .map((edit, order) => ({ ...edit, order }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order)
  let out = ''
  let at = 0
  for (const e of sorted) {
    if (e.start < at) {
      // The same rename can be found twice, and a delete can swallow a smaller edit inside it.
      if (e.end <= at) continue
      throw new EditError('These changes overlap. Edit this part in the code instead.')
    }
    out += text.slice(at, e.start) + e.text
    at = e.end
  }
  return out + text.slice(at)
}

/** Asks the user before code they wrote is removed. The action is run again once they agree. */
export class ConfirmNeeded extends Error {
  constructor(readonly title: string, readonly detail: string, readonly action: string) {
    super(title)
  }
}

interface Insertions {
  cls: UmlClass
  fields: string[]
  constructors: string[]
  methods: string[]
}

export const leadingSpace = (text: string, index: number) => {
  const line = text.lastIndexOf('\n', index - 1) + 1
  return /^[ \t]*/.exec(text.slice(line, index))![0]
}
const startsLine = (text: string, index: number) => leadingSpace(text, index).length === index - (text.lastIndexOf('\n', index - 1) + 1)
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export class Workspace {
  readonly resolver: Resolver
  readonly notices: string[] = []
  private readonly edits = new Map<string, TextEdit[]>()
  private readonly insertions = new Map<string, Insertions>()
  private readonly newImports = new Map<string, Set<string>>()

  constructor(public project: Project, readonly confirmed: boolean) {
    this.resolver = new Resolver(project.classes)
  }

  file(id: string): SourceFile {
    const file = this.project.files.find((f) => f.id === id)
    if (!file) throw new EditError('That file no longer exists.')
    return file
  }

  parsed(fileId: string): ParsedFile {
    const file = this.file(fileId)
    return parseFile(file.id, file.text)
  }

  /** The syntax node of a class. Refuses while the class has a syntax error. */
  node(c: UmlClass): ParsedClass {
    const found = this.parsed(c.fileId).classes.find((p) => p.shape.path === c.path)
    if (!found || found.hasError || c.stale) {
      throw new EditError(`${c.path} has a syntax error. Fix it in ${this.file(c.fileId).name} first.`)
    }
    return found
  }

  /** Ask once before removing code. Blocks without Java are only drawings, so undo is enough there. */
  confirm(c: UmlClass, title: string, detail: string, action: string) {
    if (!this.confirmed && this.file(c.fileId).attached) throw new ConfirmNeeded(title, detail, action)
  }

  edit(fileId: string, start: number, end: number, text: string) {
    const list = this.edits.get(fileId)
    if (list) list.push({ start, end, text })
    else this.edits.set(fileId, [{ start, end, text }])
  }

  /** Visit references file by file. The callback is told which file it is in. */
  references(visitorFor: (fileId: string) => ReferenceVisitor, only?: string) {
    for (const file of this.project.files) {
      if (only && file.id !== only) continue
      const own = new Map(this.project.classes.filter((c) => c.fileId === file.id).map((c) => [c.path, c]))
      visitReferences(this.parsed(file.id), (path) => own.get(path), this.resolver, visitorFor(file.id))
    }
  }

  insert(cls: UmlClass, slot: 'fields' | 'constructors' | 'methods', text: string) {
    let entry = this.insertions.get(cls.id)
    if (!entry) this.insertions.set(cls.id, (entry = { cls, fields: [], constructors: [], methods: [] }))
    entry[slot].push(text)
  }

  addImport(fileId: string, name: string) {
    const set = this.newImports.get(fileId) ?? new Set()
    this.newImports.set(fileId, set.add(name))
  }

  eol = (fileId: string) => (this.file(fileId).text.includes('\r\n') ? '\r\n' : '\n')

  /** Indentation of a class's members and the step between levels, read from the code around it. */
  indentOf(c: UmlClass): { member: string; unit: string } {
    const { text } = this.parsed(c.fileId)
    const { node } = this.node(c)
    const base = leadingSpace(text, node.startIndex)
    const guess = (): string => {
      for (const file of this.project.files) {
        for (const p of file.id === c.fileId ? this.parsed(file.id).classes : []) {
          const first = bodyMembers(p.node).find((m) => startsLine(file.text, m.startIndex))
          const outer = leadingSpace(file.text, p.node.startIndex)
          const inner = first && leadingSpace(file.text, first.startIndex)
          if (inner?.startsWith(outer) && inner.length > outer.length) return inner.slice(outer.length)
        }
      }
      return '    '
    }
    const own = bodyMembers(node).find((m) => startsLine(text, m.startIndex))
    const member = own ? leadingSpace(text, own.startIndex) : base + guess()
    const unit = member.startsWith(base) && member.length > base.length ? member.slice(base.length) : guess()
    return { member, unit }
  }

  /** End of a node, moved past a comment that sits on the same line. */
  endWithComment(node: Node): number {
    const next = node.nextNamedSibling
    return next && isComment(next) && next.startPosition.row === node.endPosition.row ? next.endIndex : node.endIndex
  }

  private flushInsertions({ cls, fields, constructors, methods }: Insertions) {
    const { text } = this.parsed(cls.fileId)
    const { node } = this.node(cls)
    const body = node.childForFieldName('body')!
    const eol = this.eol(cls.fileId)
    const { member, unit } = this.indentOf(cls)
    const base = leadingSpace(text, node.startIndex)
    const inner = text.slice(body.startIndex + 1, body.endIndex - 1)
    const members = bodyMembers(node)
    const render = (code: string) => code.split('\n').map((l) => (l ? member + l.replaceAll('\t', unit) : l)).join(eol)
    const isEnum = body.type === 'enum_body'
    const declarations = body.namedChildren.find((c) => c.type === 'enum_body_declarations')
    const needsSemicolon = isEnum && !declarations
    const constants = body.namedChildren.filter((c) => c.type === 'enum_constant')
    const all = [
      fields.map(render).join(eol),
      ...[...constructors, ...methods].map(render),
    ].filter(Boolean).join(eol + eol)

    if (!inner.trim()) {
      const start = needsSemicolon ? `${eol}${member};${eol}${eol}` : eol
      this.edit(cls.fileId, body.startIndex + 1, body.endIndex - 1, `${start}${all}${eol}${base}`)
      return
    }
    if (!inner.includes('\n')) {
      const flat = [...fields, ...constructors, ...methods].map((t) => t.split('\n').map((l) => l.trim()).filter(Boolean).join(' ')).join(' ')
      const at = body.startIndex + 1 + inner.trimEnd().length
      this.edit(cls.fileId, at, at, `${needsSemicolon ? ';' : ''} ${flat}${/\s$/.test(inner) ? '' : ' '}`)
      return
    }

    let start: number
    let prefix = ''
    if (needsSemicolon) {
      const last = constants.at(-1)
      const comma = last?.nextSibling?.type === ',' ? last.nextSibling : null
      start = last ? (comma ?? last).endIndex : body.startIndex + 1
      prefix = ';'
      if (last) {
        const after = this.endWithComment(comma ?? last)
        if (after !== start) {
          this.edit(cls.fileId, start, start, ';')
          prefix = ''
          start = after
        }
      }
    } else if (declarations) {
      const semicolon = declarations.children.find((c) => c.type === ';')
      start = semicolon?.endIndex ?? declarations.startIndex
    } else start = body.startIndex + 1

    const lastField = members.findLast(isFieldNode)
    const lastConstructor = members.findLast((m) => m.type === 'constructor_declaration')
    const lastMember = members.at(-1)
    const top = lastField ? this.endWithComment(lastField) : null
    const inserts = new Map<number, string>()
    const add = (at: number, code: string) => inserts.set(at, (inserts.get(at) ?? '') + code)

    const isStart = (at: number) => at === start && !lastField
    const gapBefore = (at: number, wide: boolean) => {
      const first = !inserts.has(at)
      if (isStart(at) && first) return isEnum ? eol + eol : eol
      return wide ? eol + eol : eol
    }
    for (const f of fields) add(top ?? start, gapBefore(top ?? start, false) + render(f))
    const constructorAt = lastConstructor ? this.endWithComment(lastConstructor) : (top ?? start)
    for (const c of constructors) add(constructorAt, gapBefore(constructorAt, true) + render(c))
    const methodAt = lastMember ? this.endWithComment(lastMember) : start
    for (const m of methods) add(methodAt, gapBefore(methodAt, true) + render(m))

    for (const [at, code] of inserts) {
      const followed = at === start && !lastField && lastMember !== undefined && !/^[ \t]*\r?\n[ \t]*\r?\n/.test(text.slice(at))
      this.edit(cls.fileId, at, at, (at === start ? prefix : '') + code + (followed ? eol : ''))
    }
    if (prefix && !inserts.has(start)) this.edit(cls.fileId, start, start, prefix)
  }

  private flushImports(fileId: string, names: Set<string>) {
    const { root, text } = this.parsed(fileId)
    const nodes = root.namedChildren
    const existing = new Set(nodes.filter((n) => n.type === 'import_declaration').map((n) => n.text.replace(/^import\s+|\s*;$/g, '').replace(/\s/g, '')))
    const missing = [...names].filter((n) => !existing.has(n) && !existing.has(`${n.slice(0, n.lastIndexOf('.'))}.*`)).sort()
    if (!missing.length) return
    const eol = this.eol(fileId)
    const code = missing.map((n) => `import ${n};`).join(eol)
    const lastImport = nodes.findLast((n) => n.type === 'import_declaration' && !/^import\s+static\b/.test(n.text))
    const packageNode = nodes.find((n) => n.type === 'package_declaration')
    if (lastImport) {
      const at = this.endWithComment(lastImport)
      this.edit(fileId, at, at, eol + code)
    } else if (packageNode) {
      const at = this.endWithComment(packageNode)
      this.edit(fileId, at, at, eol + eol + code)
    } else {
      // Keep a licence header first, but don't separate a class from its own Javadoc.
      const first = nodes.find((n) => !isComment(n))
      const doc = first?.previousNamedSibling
      const at = doc && isComment(doc) && doc.endPosition.row + 1 >= first!.startPosition.row ? doc.startIndex : (first?.startIndex ?? 0)
      const lineStart = text.lastIndexOf('\n', at - 1) + 1
      this.edit(fileId, lineStart, lineStart, code + eol + eol)
    }
  }

  /** Delete a whole member or type together with its own comment and the line it leaves empty. */
  deleteNode(fileId: string, node: Node) {
    const { text } = this.parsed(fileId)
    let start = node.startIndex
    for (let p = node.previousNamedSibling, below = node; p && isComment(p); below = p, p = p.previousNamedSibling) {
      const adjacent = p.endPosition.row === below.startPosition.row - 1 || p.endPosition.row === below.startPosition.row
      if (!adjacent || !startsLine(text, p.startIndex)) break
      start = p.startIndex
    }
    let end = this.endWithComment(node)
    if (startsLine(text, start)) {
      start -= leadingSpace(text, start).length
      const rest = /^[ \t]*(\r?\n|$)/.exec(text.slice(end))
      if (rest) {
        end += rest[0].length
        // Close the double gap that would be left between two neighbours.
        const blankBefore = /(^|\n)[ \t]*\r?\n$/.test(text.slice(0, start)) || /\{[ \t]*\r?\n$/.test(text.slice(0, start))
        const blankAfter = /^[ \t]*\r?\n/.exec(text.slice(end))
        if (blankBefore && blankAfter) end += blankAfter[0].length
        else if (/^\s*$|^[ \t]*\}/.test(text.slice(end))) {
          const blank = /\r?\n([ \t]*\r?\n)+$/.exec(text.slice(0, start))
          if (blank) start = blank.index + /^\r?\n/.exec(blank[0])![0].length
        }
      }
    } else {
      while (/[ \t]/.test(text[start - 1] ?? '')) start--
    }
    this.edit(fileId, start, end, '')
  }

  /** Delete one entry of a comma separated list. */
  deleteFromList(fileId: string, node: Node) {
    const next = node.nextSibling
    const previous = node.previousSibling
    if (next?.type === ',') this.edit(fileId, node.startIndex, next.nextSibling?.startIndex ?? next.endIndex, '')
    else if (previous?.type === ',') this.edit(fileId, previous.startIndex, node.endIndex, '')
    else this.edit(fileId, node.startIndex, node.endIndex, '')
  }

  /** Apply everything and bring the model up to date. */
  finish(): Project {
    for (const entry of this.insertions.values()) this.flushInsertions(entry)
    for (const [fileId, names] of this.newImports) this.flushImports(fileId, names)
    if (!this.edits.size) return syncFromCode(this.project, new Set())
    const files = this.project.files.map((file) => {
      const edits = this.edits.get(file.id)
      if (!edits) return file
      const text = applyEdits(file.text, edits)
      if (!this.parsed(file.id).hasError && withTree(text, (root) => root.hasError)) {
        throw new EditError(`That would leave ${file.name} with a syntax error, so nothing was changed.`)
      }
      return { ...file, text }
    })
    return syncFromCode({ ...this.project, files }, new Set(this.edits.keys()))
  }
}
