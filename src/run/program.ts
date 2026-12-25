import type { load as Load } from '@live-codes/java-wasm/dist/teavm/compiler.wasm-runtime.js'

export type Stream = 'out' | 'err'
export type ProgramEvent =
  | { type: 'output'; stream: Stream; text: string }
  | { type: 'end'; reason: 'done' | 'crashed' | 'flooded' | 'stuck' }

export const OUTPUT_LIMIT = 500_000

const NO_FILES = 'java.io.IOException: Programs in the browser have no files to read or write.'

/** Errors the browser raises itself, before Java can turn them into exceptions. */
function javaName(error: unknown, usedFiles: boolean): string {
  if (usedFiles) return NO_FILES
  const message = error instanceof Error ? error.message : String(error)
  if (/null/i.test(message)) return 'java.lang.NullPointerException'
  if (/out of bounds|out-of-bounds/i.test(message)) return 'java.lang.ArrayIndexOutOfBoundsException'
  if (/call stack|recursion/i.test(message)) return 'java.lang.StackOverflowError'
  if (/zero/i.test(message)) return 'java.lang.ArithmeticException: / by zero'
  return message
}

/**
 * Run a compiled program and report what it prints. Resolves when nothing is left to run.
 * A program in an endless loop never gives control back, so output is sent as it comes.
 */
export async function runProgram(
  load: typeof Load, program: Int8Array, names: Int8Array, input: string, limit: number, report: (event: ProgramEvent) => void,
): Promise<void> {
  const stdin = new TextEncoder().encode(input && !input.endsWith('\n') ? `${input}\n` : input)
  let read = 0
  let text = ''
  let stream: Stream = 'out'
  let printed = 0
  let sent = 0
  let sentAt = -Infinity
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let mainDone = false
  let usedFiles = false
  let finish: () => void = () => {}
  let ended = false
  const finished = new Promise<void>((resolve) => { finish = resolve })

  const flush = () => {
    if (!text) return
    report({ type: 'output', stream, text })
    text = ''
    sent++
    sentAt = performance.now()
  }
  const end = (reason: Extract<ProgramEvent, { type: 'end' }>['reason']) => {
    if (ended) return
    ended = true
    flush()
    report({ type: 'end', reason })
    finish()
  }
  const print = (to: Stream) => (char: number) => {
    if (ended) return
    if (to !== stream) flush()
    stream = to
    text += String.fromCharCode(char)
    if (++printed >= limit) end('flooded')
    // The first lines go out one by one. After that they are bundled, so a busy loop can't bury the page in messages.
    else if (char === 10 ? sent < 200 || performance.now() - sentAt > 16 : text.length > 8000) flush()
  }
  const crash = (error: unknown) => {
    flush()
    const lines = [`Exception in thread "main" ${javaName(error, usedFiles)}`]
    // Only the browser's own errors need this. Java exceptions print their trace themselves.
    for (const frame of trace(error)) lines.push(`\tat ${frame}`)
    report({ type: 'output', stream: 'err', text: `${lines.join('\n')}\n` })
    end('crashed')
  }
  const settle = () => {
    if (timers.size) return
    if (mainDone) end('done')
    else if (usedFiles) crash(null)
    else end('stuck')
  }

  let decode: ((addresses: number[]) => Iterable<{ className: string; method: string; file: string; line: number }>) | null = null
  const trace = (error: unknown): string[] => {
    const stack = error instanceof Error ? (error.stack ?? '') : ''
    // V8, Firefox and Safari all write "wasm-function[12]:0x34ab".
    const addresses = [...stack.matchAll(/wasm-function\[\d+\]:0x([0-9a-f]+)/g)].map((m) => parseInt(m[1], 16))
    if (!decode || !addresses.length) return []
    try {
      return [...decode(addresses)]
        .filter((f) => !/^org\.teavm\.|UmlCreatorStart$/.test(f.className))
        .map((f) => `${f.className}.${f.method}(${f.file}:${f.line})`)
    } catch {
      return []
    }
  }

  try {
    const helper = await load(names)
    const loaded = await load(program, {
      stackDeobfuscator: { enabled: true, infoLocation: 'embedded', path: names },
      installImports(imports) {
        imports.teavmConsole.readStdin = () => (read < stdin.length ? stdin[read++] : -1)
        imports.teavmConsole.putcharStdout = print('out')
        imports.teavmConsole.putcharStderr = print('err')
        imports.teavmFile = new Proxy({}, { get: () => () => { usedFiles = true; return null } })
        // Threads and sleeps are timers here, so counting them tells when the program is over.
        imports.teavmAsync = {
          offer(argument: unknown, run: (argument: unknown) => void, time: number) {
            const id = setTimeout(() => {
              timers.delete(id)
              if (ended) return
              try {
                run(argument)
                flush()
                settle()
              } catch (error) {
                crash(error)
              }
            }, Math.max(0, time - Date.now()))
            timers.add(id)
            return id
          },
          kill(id: ReturnType<typeof setTimeout>) {
            timers.delete(id)
            clearTimeout(id)
          },
        }
      },
    })
    const decoder = (helper.instance.exports.createForModule as WebAssembly.Global | undefined)?.value(loaded.module)
    if (decoder) decode = (addresses) => decoder.deobfuscate(addresses)
    loaded.exports.main([], (error?: unknown) => {
      mainDone = true
      if (error) crash(error)
    })
    flush()
    settle()
  } catch (error) {
    crash(error)
  }
  await finished
}
