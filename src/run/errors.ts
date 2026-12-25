import { packageOf, pathOf } from '../java/folders'
import type { SourceFile } from '../model/types'
import { baseName, type Problem } from './javac'

/** The browser's Java library is only part of the JDK, so a missing class there says nothing about the code. */
export const isMissingLibrary = (p: Problem) =>
  /^package javax?\.\S+ does not exist/.test(p.message) || /^cannot find symbol[\s\S]*location: (package|class|interface) javax?\./.test(p.message)

/**
 * The errors an edit introduced. Line numbers move with every edit, so errors are compared by file and message.
 * A move changes the folder too, so only the name of the file counts.
 * Fixing one error can bring up another that was there all along, so an edit that leaves no more errors than before is fine.
 */
export function newProblems(before: Problem[], after: Problem[]): Problem[] {
  // The compiler ignores folders, so a wildcard import in a file without a package can confuse it. The code is fine.
  if (after.some((p) => p.message.includes('bad source file:'))) after = after.filter((p) => !/bad source file:|^duplicate class/.test(p.message))
  if (after.length <= before.length) return []
  const known = new Map<string, number>()
  const key = (p: Problem) => `${baseName(p.file)}\n${p.message}`
  for (const p of before) known.set(key(p), (known.get(key(p)) ?? 0) + 1)
  return after.filter((p) => {
    const left = known.get(key(p)) ?? 0
    if (left) known.set(key(p), left - 1)
    return !left && !isMissingLibrary(p)
  })
}

/** One line, like `Dog.java:4: cannot find symbol: class Leash`. */
export function describe(p: Problem): string {
  const [first, ...rest] = p.message.split('\n').map((l) => l.trim())
  const symbol = rest.find((l) => l.startsWith('symbol:'))?.replace(/^symbol:\s*/, '').replace(/\s+/g, ' ')
  const text = symbol ? `${first}: ${symbol}` : [first, ...rest].join(' ')
  return p.file && p.line ? `${baseName(p.file)}:${p.line}: ${text}` : text
}

export const findFile = (files: SourceFile[], p: Problem) => files.find((f) => f.attached && pathOf(f.name, packageOf(f)) === p.file)
