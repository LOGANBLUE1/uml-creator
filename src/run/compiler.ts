import type { CompilerRequest } from './compiler.worker'
import type { Build, JavaFile, Problem } from './javac'
import CompilerWorker from './compiler.worker?worker'

type Reply = { id: number; result?: unknown; error?: string }

let worker: Worker | null = null
let nextId = 0
/** Set when the compiler can't run here, so diagram edits don't try again every time. */
let broken = false
let answered = false
const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>()

function fail(message: string) {
  broken = !answered
  answered = false
  worker?.terminate()
  worker = null
  for (const { reject } of waiting.values()) reject(new Error(message))
  waiting.clear()
  startHeld()
}

/** Download and start the compiler, unless that has happened already. */
export function startCompiler(): Worker {
  if (worker) return worker
  worker = new CompilerWorker()
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const entry = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.error === undefined) {
      broken = false
      answered = true
      entry?.resolve(data.result as never)
      startHeld()
    } else {
      // A compiler that crashed may be in any state, so the next request starts a new one.
      entry?.reject(new Error(data.error))
      fail(data.error)
    }
  }
  worker.onerror = (e) => fail(e.message || 'The Java compiler could not start.')
  return worker
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never

function ask<T>(request: WithoutId<CompilerRequest>): Promise<T> {
  const target = startCompiler()
  return new Promise<T>((resolve, reject) => {
    const id = ++nextId
    waiting.set(id, { resolve, reject })
    target.postMessage({ ...request, id })
  })
}

const plain = (files: JavaFile[]) => files.map(({ name, text }) => ({ name, text }))

let last: { files: JavaFile[]; problems: Promise<Problem[]> } | null = null
const same = (a: JavaFile[], b: JavaFile[]) => a.length === b.length && a.every((f, i) => f.name === b[i].name && f.text === b[i].text)

/** Compile without building a program. The last answer is kept, because edits follow each other. */
export function check(files: JavaFile[]): Promise<Problem[]> {
  if (broken) return Promise.resolve([])
  if (last && same(last.files, files)) return last.problems
  const entry = { files: plain(files), problems: ask<Problem[]>({ type: 'check', files: plain(files) }) }
  last = entry
  entry.problems.catch(() => {
    if (last === entry) last = null
  })
  return entry.problems
}

let held: { files: JavaFile[]; resolve: (problems: Promise<Problem[]> | null) => void } | null = null

function startHeld() {
  if (waiting.size || !held) return
  const { files, resolve } = held
  held = null
  resolve(broken ? Promise.reject(new Error('The Java compiler does not work here.')) : check(files))
}

/**
 * A check that lets everything else go first. Only the newest one is kept, and the others give null,
 * so a program that has to run waits for one check at most.
 */
export function checkWhenIdle(files: JavaFile[]): Promise<Problem[] | null> {
  held?.resolve(null)
  return new Promise((resolve) => {
    held = { files, resolve }
    startHeld()
  })
}

export const build = (files: JavaFile[], main: string | null) => ask<Build>({ type: 'build', files: plain(files), main })
