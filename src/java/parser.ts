import { Language, Parser, type Node, type Tree } from 'web-tree-sitter'
import type { ClassShape } from '../model/types'
import { extractClasses, readHeader, type FileHeader } from './extract'

export interface ParsedClass {
  shape: ClassShape
  /** Index into ParsedFile.classes, or -1 for a top-level type. */
  parent: number
  node: Node
  hasError: boolean
}

export interface ParsedFile extends FileHeader {
  text: string
  tree: Tree
  root: Node
  hasError: boolean
  classes: ParsedClass[]
}

let parser: Parser | null = null
const cache = new Map<string, ParsedFile>()

export async function initParser(runtimeWasm: string | undefined, grammar: string | Uint8Array): Promise<void> {
  if (parser) return
  await Parser.init(runtimeWasm ? { locateFile: () => runtimeWasm } : undefined)
  const language = await Language.load(grammar)
  parser = new Parser()
  parser.setLanguage(language)
}

export function parseTree(text: string): Tree {
  if (!parser) throw new Error('The Java parser is not ready')
  const tree = parser.parse(text)
  if (!tree) throw new Error('The Java parser returned nothing')
  return tree
}

/**
 * Parse a file, reusing the previous result while its text is unchanged.
 * Nodes stay usable until the same key is parsed with different text.
 */
export function parseFile(key: string, text: string): ParsedFile {
  const hit = cache.get(key)
  if (hit?.text === text) return hit
  hit?.tree.delete()
  const tree = parseTree(text)
  const root = tree.rootNode
  const header = readHeader(root)
  const parsed: ParsedFile = { text, tree, root, hasError: root.hasError, ...header, classes: extractClasses(root, header) }
  cache.set(key, parsed)
  return parsed
}

export function forgetFile(key: string): void {
  cache.get(key)?.tree.delete()
  cache.delete(key)
}

/** Run a callback on a throwaway tree. */
export function withTree<T>(text: string, use: (root: Node) => T): T {
  const tree = parseTree(text)
  try {
    return use(tree.rootNode)
  } finally {
    tree.delete()
  }
}

/** Character ranges the parser could not make sense of. */
export function syntaxErrors(root: Node): { start: number; end: number; message: string }[] {
  const found: { start: number; end: number; message: string }[] = []
  const visit = (node: Node) => {
    if (found.length >= 20 || !node.hasError) return
    if (node.isMissing) {
      const what = node.type === 'identifier' || node.type === 'type_identifier' ? 'a name' : `'${node.type}'`
      found.push({ start: node.startIndex, end: node.startIndex + 1, message: `Expected ${what}` })
    } else if (node.isError) {
      found.push({ start: node.startIndex, end: Math.max(node.endIndex, node.startIndex + 1), message: 'Syntax error' })
    } else {
      for (const child of node.children) visit(child)
    }
  }
  visit(root)
  return found
}
