/** Moves files between packages, and keeps every name in every file pointing at the class it meant before. */
import type { Node } from 'web-tree-sitter'
import type { Project, UmlClass } from '../model/types'
import { EditError } from '../model/uml'
import { headerName, isComment } from './extract'
import { allFolders, isInside, movedName, packageOf, parentOf, pathOf, renamed } from './folders'
import { visitReferences } from './references'
import { Resolver } from './resolve'
import type { Workspace } from './workspace'

/** A top-level type and its package before and after the move. */
interface Top {
  name: string
  fileId: string
  before: string
  after: string
}
type When = 'before' | 'after'

interface Import {
  node: Node
  name: Node
  path: string
  star: boolean
  isStatic: boolean
}
type ImportText = Pick<Import, 'path' | 'star' | 'isStatic'>

const words = (text: string) => new Set(text.split(' '))
/** Common library classes that code can use without naming them in an import. */
const LIBRARY: Record<string, Set<string>> = {
  'java.lang': words(
    'Object String Integer Long Short Byte Double Float Boolean Character Number Math System Thread Runnable Iterable Comparable ' +
      'CharSequence StringBuilder StringBuffer Enum Record Class Void Process ProcessBuilder Runtime Module Package Throwable Exception ' +
      'Error RuntimeException IllegalArgumentException IllegalStateException NullPointerException IndexOutOfBoundsException ' +
      'UnsupportedOperationException ArithmeticException ClassCastException NumberFormatException CloneNotSupportedException ' +
      'InterruptedException Cloneable AutoCloseable Override Deprecated FunctionalInterface SuppressWarnings SafeVarargs ThreadLocal ' +
      'StackTraceElement ClassLoader Readable Appendable',
  ),
  'java.util': words(
    'List ArrayList LinkedList Set HashSet LinkedHashSet TreeSet SortedSet NavigableSet Map HashMap LinkedHashMap TreeMap SortedMap ' +
      'NavigableMap EnumMap EnumSet Collection Collections Queue Deque ArrayDeque PriorityQueue Stack Vector Hashtable Iterator ' +
      'ListIterator Optional OptionalInt OptionalLong OptionalDouble Arrays Objects Date Calendar Locale Currency Random Scanner UUID ' +
      'Timer TimerTask Properties StringJoiner StringTokenizer Comparator BitSet Base64 Formatter Observer Observable EventObject ' +
      'EventListener NoSuchElementException ConcurrentModificationException',
  ),
  'java.io': words('File Reader Writer InputStream OutputStream PrintStream PrintWriter BufferedReader BufferedWriter IOException Serializable Closeable Console'),
  'java.util.function': words('Function BiFunction Supplier Consumer BiConsumer Predicate BiPredicate UnaryOperator BinaryOperator'),
  'java.util.stream': words('Stream IntStream LongStream DoubleStream Collectors Collector'),
  'java.time': words('Clock Duration Instant LocalDate LocalTime LocalDateTime Month Period Year ZonedDateTime ZoneId DayOfWeek'),
}

const lastName = (path: string) => path.slice(path.lastIndexOf('.') + 1)
const fullName = (t: Top, when: When) => (t[when] ? `${t[when]}.${t.name}` : t.name)
const key = (packageName: string, name: string) => `${packageName}|${name}`
const plain = (i: ImportText) => !i.star && !i.isStatic
const write = (i: ImportText) => `import ${i.isStatic ? 'static ' : ''}${i.path}${i.star ? '.*' : ''};`

/** What is written in front of a name, such as `com.shop` in `com.shop.Car`. */
function qualifierOf(name: Node): Node | null {
  const parent = name.parent
  switch (parent?.type) {
    case 'scoped_type_identifier':
      return parent.namedChildren.at(-1)?.id === name.id && parent.namedChildCount > 1 ? parent.namedChildren[0] : null
    case 'field_access':
      return parent.childForFieldName('field')?.id === name.id ? parent.childForFieldName('object') : null
    case 'scoped_identifier':
      return parent.childForFieldName('name')?.id === name.id ? parent.childForFieldName('scope') : null
    default:
      return null
  }
}

/** Stand-ins for `@interface` types. They have no block, but other files import them too. */
function annotationTypes(ws: Workspace): UmlClass[] {
  return ws.project.files.flatMap((file) =>
    ws.parsed(file.id).root.namedChildren.filter((n) => n.type === 'annotation_type_declaration').map((n): UmlClass => {
      const name = n.childForFieldName('name')?.text ?? ''
      return {
        id: `annotation:${file.id}:${name}`, fileId: file.id, parentId: null, name, path: name, kind: 'interface', isFinal: false,
        packageName: packageOf(file), imports: ws.parsed(file.id).imports, typeParams: [], extends: [], implements: [], constants: [],
        fields: [], methods: [], uses: [], stale: false, partial: false, aliases: [],
      }
    }))
}

function lookup(tops: Map<string, Top>, name: string, packageName: string, imports: ImportText[], when: When): Top | 'outside' | null {
  const single = imports.find((i) => !i.star && lastName(i.path) === name)
  if (single) {
    const top = tops.get(key(parentOf(single.path), name))
    return top && fullName(top, when) === single.path ? top : 'outside'
  }
  const own = tops.get(key(packageName, name))
  if (own) return own
  const wild = new Set(imports.filter((i) => i.star && !i.isStatic).flatMap((i) => tops.get(key(i.path, name)) ?? []))
  return wild.size === 1 ? [...wild][0] : null
}

const inFolder = (packageName: string) => packageName || 'the top folder'

/** Give files another package. `moves` says which package each file goes to. */
function changePackages(ws: Workspace, moves: ReadonlyMap<string, string>) {
  const { files } = ws.project
  const target = (fileId: string, now: string) => moves.get(fileId) ?? now
  for (const file of files) {
    if (moves.has(file.id) && ws.parsed(file.id).hasError) throw new EditError(`${file.name} has a syntax error. Fix it before you move the file.`)
  }

  const annotations = annotationTypes(ws)
  const classes = [...ws.project.classes, ...annotations]
  const tops = classes.filter((c) => !c.parentId).map((c): Top => (
    { name: c.name, fileId: c.fileId, before: c.packageName, after: target(c.fileId, c.packageName) }
  ))
  const byId = new Map(classes.filter((c) => !c.parentId).map((c, i) => [c.id, tops[i]]))
  const before = new Map(tops.map((t) => [key(t.before, t.name), t]))
  const after = new Map<string, Top>()
  const isMoved = (t: Top) => t.before !== t.after
  for (const t of tops) {
    const other = after.get(key(t.after, t.name))
    if (other && other.fileId !== t.fileId && (isMoved(t) || isMoved(other))) {
      const there = isMoved(other) ? t : other
      throw new EditError(`${inFolder(t.after)} already has a type called ${t.name}, in ${ws.file(there.fileId).name}. Rename one of them first.`)
    }
    after.set(key(t.after, t.name), t)
  }

  const next = files.map((f) => {
    const from = packageOf(f)
    const to = target(f.id, from)
    return { file: f, from, to, name: from === to ? f.name : movedName(f.name, from, to) }
  })
  const paths = new Map<string, typeof next[number]>()
  for (const n of next) {
    const path = pathOf(n.name, n.to).toLowerCase()
    const other = paths.get(path)
    if (other && (n.from !== n.to || other.from !== other.to)) {
      throw new EditError(`${inFolder(n.to)} already has a file called ${lastName(`.${n.file.name.replace(/\.java$/i, '')}`).split('/').at(-1)}.java. Rename one of them first.`)
    }
    paths.set(path, n)
  }

  const resolver = new Resolver(classes)
  /** Classes without a package that code in a package needs, and the files that need them. */
  const lost = { classes: new Set<string>(), files: new Set<string>() }

  for (const { file, from, to } of next) {
    const { root } = ws.parsed(file.id)
    const imports = root.namedChildren.filter((n) => n.type === 'import_declaration').flatMap((node): Import[] => {
      const name = headerName(node)
      if (!name) return []
      return [{
        node, name, path: name.text.replace(/\s/g, ''), star: node.namedChildren.some((c) => c.type === 'asterisk'),
        isStatic: node.children.some((c) => c.type === 'static'),
      }]
    })
    const changes = new Map<Import, ImportText | null>()
    for (const i of imports) changes.set(i, changeImport(i, from, to))
    // Two wildcards can end up as the same one.
    const seen = new Set<string>()
    for (const [i, now] of changes) {
      if (now && now !== i && (seen.has(write(now)) || imports.some((j) => j !== i && write(j) === write(now) && changes.get(j) === j))) changes.set(i, null)
      if (now) seen.add(write(now))
    }

    function changeImport(i: Import, from: string, to: string): ImportText | null {
      if (i.star && !i.isStatic) {
        const there = next.filter((n) => n.from === i.path)
        if (there.length) {
          if (from !== to && i.path === to) return null
          if (next.some((n) => n.to === i.path)) return i
          const goals = new Set(there.map((n) => n.to))
          const [goal] = goals
          const shared = next.some((n) => n.to === goal && n.from !== i.path)
          return goals.size === 1 && goal && goal !== to && !shared ? { ...i, path: goal } : null
        }
      }
      const top = tops.find((t) => i.path === fullName(t, 'before') || i.path.startsWith(`${fullName(t, 'before')}.`))
      if (!top || (!isMoved(top) && from === to)) return i
      const direct = plain(i) && i.path === fullName(top, 'before')
      if (direct && (top.after === to || !top.after)) {
        if (!top.after && to) lose(top)
        return null
      }
      if (!isMoved(top)) return i
      if (!top.after) {
        throw new EditError(`${file.name} imports something from inside ${top.name}, and Java can't import from a class without a package. Move ${top.name} to another folder.`)
      }
      return { ...i, path: fullName(top, 'after') + i.path.slice(fullName(top, 'before').length) }
    }
    function lose(top: Top) {
      lost.classes.add(top.name)
      lost.files.add(file.name)
    }

    const now = (): ImportText[] => [...[...changes.values()].filter((i) => i !== null), ...added]
    const added: ImportText[] = []
    const checked = new Set<string>()
    /** A class used by its plain name. Make sure the name still means the same. */
    const use = (name: string, guess: Top, known: Top | null = null) => {
      if (checked.has(name)) return
      checked.add(name)
      const old = known ?? lookup(before, name, from, imports, 'before')
      const current = lookup(after, name, to, now(), 'after')
      if (old === 'outside' || (old && old === current)) return
      const add = (t: Top) => added.push({ path: fullName(t, 'after'), star: false, isStatic: false })
      if (old) {
        if (old.after) add(old)
        else lose(old)
        return
      }
      const packages = ['java.lang', ...imports.filter((i) => i.star && !i.isStatic).map((i) => i.path)]
      const library = packages.find((p) => LIBRARY[p]?.has(name))
      if (library) {
        if (current && current !== 'outside') {
          throw new EditError(`${file.name} uses ${library}.${name}. After this move, ${name} would mean ${fullName(current, 'after')} there. Rename that class first.`)
        }
      } else if (!current && !guess.before && guess.after && from && tops.filter((t) => t.name === name).length === 1) {
        // The class had no package, so this file couldn't import it until now.
        add(guess)
      }
    }
    const visit = (node: Node, cls: UmlClass) => {
      const top = byId.get(cls.id)
      const qualifier = qualifierOf(node)
      if (!top || (qualifier && qualifier.text.replace(/\s/g, '') !== top.before)) return
      // Imports are changed as a whole.
      for (let n: Node | null = node.parent; n?.type === 'scoped_identifier' || n?.type === 'import_declaration'; n = n.parent) {
        if (n.type === 'import_declaration') return
      }
      if (!qualifier) use(node.text, top)
      else if (isMoved(top)) {
        if (top.after) ws.edit(file.id, qualifier.startIndex, qualifier.endIndex, top.after)
        else {
          ws.edit(file.id, qualifier.startIndex, node.startIndex, '')
          use(node.text, top, top)
        }
      }
    }
    const own = new Map(classes.filter((c) => c.fileId === file.id).map((c) => [c.path, c]))
    visitReferences(ws.parsed(file.id), (path) => own.get(path), resolver, { type: visit, annotation: visit })
    editHeader(ws, file.id, from, to, changes, added.map(write).sort())
  }

  if (lost.classes.size) {
    const names = [...lost.classes].join(', ')
    const it = lost.classes.size === 1 ? 'it' : 'them'
    ws.notices.push(`${names} ${lost.classes.size === 1 ? 'has' : 'have'} no package, and Java can't import ${it}. Move ${it} into a folder too, so that ${[...lost.files].join(', ')} can use ${it}.`)
  }
  const broken = files.filter((f) => ws.parsed(f.id).hasError && tops.some((t) => isMoved(t) && f.text.includes(t.name)))
  if (broken.length) ws.notices.push(`${broken.map((f) => f.name).join(', ')} has a syntax error, so check its imports.`)
  ws.project = { ...ws.project, files: next.map(({ file, name }) => (file.name === name ? file : { ...file, name })) }
}

/** Change the package line and the imports, and leave everything around them alone. */
function editHeader(ws: Workspace, fileId: string, from: string, to: string, changes: Map<Import, ImportText | null>, added: string[]) {
  const { root, text } = ws.parsed(fileId)
  const eol = ws.eol(fileId)
  const nodes = root.namedChildren
  const packageNode = nodes.find((n) => n.type === 'package_declaration')
  const lineStart = (at: number) => text.lastIndexOf('\n', at - 1) + 1
  const rest = [...added]
  const removed: Node[] = []
  const kept: Import[] = []
  for (const [i, now] of changes) {
    if (now) {
      if (now.path !== i.path) ws.edit(fileId, i.name.startIndex, i.name.endIndex, now.path)
    } else if (rest.length) ws.edit(fileId, i.node.startIndex, i.node.endIndex, rest.shift()!)
    else {
      removed.push(i.node)
      continue
    }
    kept.push(i)
  }

  if (packageNode && from !== to) {
    if (to) {
      const name = headerName(packageNode)!
      ws.edit(fileId, name.startIndex, name.endIndex, to)
    } else if (rest.length && !kept.length) ws.edit(fileId, packageNode.startIndex, packageNode.endIndex, rest.splice(0).join(eol))
    else removed.unshift(packageNode)
  }

  const packageLine = !packageNode && to ? `package ${to};${eol}${eol}` : ''
  const lastKept = (kept.findLast((i) => !i.isStatic) ?? kept.at(-1))?.node
  const anchor = lastKept ?? (to ? packageNode : undefined)
  const code = rest.join(eol)
  if (code && anchor) {
    const at = ws.endWithComment(anchor)
    ws.edit(fileId, at, at, (lastKept ? eol : eol + eol) + code)
  }
  const top = packageLine + (code && !anchor ? code + eol + eol : '')
  if (top) {
    // Keep a licence header first, but don't separate a class from its own Javadoc.
    const first = nodes.find((n) => !isComment(n))
    const doc = first?.previousNamedSibling
    const isDoc = doc && isComment(doc) && first?.type !== 'import_declaration' && doc.endPosition.row + 1 >= first!.startPosition.row
    const at = first ? lineStart(isDoc ? doc.startIndex : first.startIndex) : text.length
    ws.edit(fileId, at, at, (at && text[at - 1] !== '\n' ? eol : '') + top)
  }

  // Neighbours go together, so that no blank lines pile up where they were.
  for (let i = 0; i < removed.length; ) {
    const first = removed[i]
    let last = removed[i++]
    while (i < removed.length && !text.slice(last.endIndex, removed[i].startIndex).trim()) last = removed[i++]
    let start = first.startIndex
    let end = last.endIndex
    const line = lineStart(start)
    const tail = /^[ \t]*(\r?\n|$)/.exec(text.slice(end))
    if (!text.slice(line, start).trim() && tail) {
      start = line
      end += tail[0].length
      if (/(^|\n)[ \t]*\r?\n$|^$/.test(text.slice(0, start))) end += /^([ \t]*\r?\n)*/.exec(text.slice(end))![0].length
    } else end += /^[ \t]*/.exec(text.slice(end))![0].length
    ws.edit(fileId, start, end, '')
  }
}

const keep = (project: Project, folders: string[]) => [...new Set([...project.folders, ...folders])].filter(Boolean)

/** Move files to another package. The folders they leave stay, even when they are empty. */
export function moveFiles(ws: Workspace, fileIds: string[], to: string) {
  const moves = new Map(fileIds.filter((id) => packageOf(ws.file(id)) !== to).map((id) => [id, to]))
  if (!moves.size) return
  const left = [...moves.keys()].map((id) => packageOf(ws.file(id)))
  changePackages(ws, moves)
  ws.project = { ...ws.project, folders: keep(ws.project, [...left, to]) }
}

/** Rename a package with everything inside it. A new parent in the name moves the folder. */
export function renameFolder(ws: Workspace, from: string, to: string) {
  if (from === to) return
  const { files, folders } = ws.project
  if (allFolders([...files.map(packageOf), ...folders]).includes(to)) throw new EditError(`There is already a folder called ${to}.`)
  changePackages(ws, new Map(files.filter((f) => isInside(packageOf(f), from)).map((f) => [f.id, renamed(packageOf(f), from, to)])))
  ws.project = { ...ws.project, folders: keep({ ...ws.project, folders: folders.map((f) => renamed(f, from, to)) }, [parentOf(from), to]) }
}
