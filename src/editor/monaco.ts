import * as monaco from 'monaco-editor/editor/editor.api.js'
import type * as Monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import 'monaco-editor/languages/definitions/java/register.js'
import 'monaco-editor/features/bracketMatching/register.js'
import 'monaco-editor/features/caretOperations/register.js'
import 'monaco-editor/features/clipboard/register.js'
import 'monaco-editor/features/comment/register.js'
import 'monaco-editor/features/contextmenu/register.js'
import 'monaco-editor/features/find/register.js'
import 'monaco-editor/features/folding/register.js'
import 'monaco-editor/features/gotoLine/register.js'
import 'monaco-editor/features/hover/register.js'
import 'monaco-editor/features/indentation/register.js'
import 'monaco-editor/features/linesOperations/register.js'
import 'monaco-editor/features/multicursor/register.js'
import 'monaco-editor/features/smartSelect/register.js'
import 'monaco-editor/features/suggest/register.js'
import 'monaco-editor/features/wordHighlighter/register.js'
import 'monaco-editor/features/wordOperations/register.js'
import { PALETTE } from '../ui/palette'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

const api = monaco as unknown as typeof Monaco

for (const theme of ['light', 'dark'] as const) {
  api.editor.defineTheme(`uml-${theme}`, {
    base: theme === 'light' ? 'vs' : 'vs-dark',
    inherit: true,
    rules: [],
    colors: { 'editor.background': PALETTE[theme].block, 'editorGutter.background': PALETTE[theme].block },
  })
}

export { api as monaco }
export type { Monaco }

/** The smallest replacement that turns one text into another. Keeps the cursor and scroll position steady. */
export function minimalChange(before: string, after: string): { start: number; end: number; text: string } | null {
  if (before === after) return null
  const limit = Math.min(before.length, after.length)
  let start = 0
  while (start < limit && before[start] === after[start]) start++
  let tail = 0
  while (tail < limit - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) }
}
