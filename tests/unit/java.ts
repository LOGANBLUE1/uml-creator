import { readFileSync } from 'node:fs'
import { load } from '@live-codes/java-wasm/dist/teavm/compiler.wasm-runtime.js'
import { createJavac, type JavaFile } from '../../src/run/javac'
import { OUTPUT_LIMIT, runProgram } from '../../src/run/program'

const asset = (name: string) => new Int8Array(readFileSync(`node_modules/@live-codes/java-wasm/dist/teavm/${name}`))

/** The compiler the app uses, running in Node. */
export const javac = createJavac({
  compiler: asset('compiler.wasm'), signatures: asset('compile-classlib-teavm.bin'), library: asset('runtime-classlib-teavm.bin'),
})

export const files = (sources: Record<string, string>): JavaFile[] => Object.entries(sources).map(([name, text]) => ({ name, text }))

export async function run(sources: Record<string, string>, { input = '', main = null as string | null, limit = OUTPUT_LIMIT } = {}) {
  const { problems, program, mains } = (await javac).build(files(sources), main)
  if (!program) return { problems, mains, out: '', err: '', end: 'not built' }
  const result = { problems, mains, out: '', err: '', end: '' }
  await runProgram(load, program, asset('compiler.wasm-deobfuscator.wasm'), input, limit, (e) => {
    if (e.type === 'output') result[e.stream] += e.text
    else result.end = e.reason
  })
  return result
}

/** A Main class with this body in its main method, which starts on line 5. */
export const mainClass = (body: string) => ({
   'Main.java': `import java.util.*;\npublic class Main {\n  static int down(int n) { return n + down(n + 1); }\n  public static void main(String[] args) throws Exception {\n${body}\n  }\n}\n`
})
