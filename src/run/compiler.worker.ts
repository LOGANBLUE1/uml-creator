import signatures from '@live-codes/java-wasm/dist/teavm/compile-classlib-teavm.bin?url'
import compiler from '@live-codes/java-wasm/dist/teavm/compiler.wasm?url'
import library from '@live-codes/java-wasm/dist/teavm/runtime-classlib-teavm.bin?url'
import { createJavac, type JavaFile } from './javac'

export type CompilerRequest = { id: number; files: JavaFile[] } & ({ type: 'check' } | { type: 'build'; main: string | null })

async function bytes(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The Java compiler could not be downloaded (${response.status}).`)
  return new Int8Array(await response.arrayBuffer())
}

const ready = Promise.all([bytes(compiler), bytes(signatures), bytes(library)]).then(([c, s, l]) =>
  createJavac({ compiler: c, signatures: s, library: l }))
ready.catch(() => {})

self.onmessage = async ({ data }: MessageEvent<CompilerRequest>) => {
  try {
    const javac = await ready
    const result = data.type === 'check' ? javac.check(data.files) : javac.build(data.files, data.main)
    self.postMessage({ id: data.id, result })
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) })
  }
}
