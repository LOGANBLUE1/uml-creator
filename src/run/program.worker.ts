import { load } from '@live-codes/java-wasm/dist/teavm/compiler.wasm-runtime.js'
import deobfuscator from '@live-codes/java-wasm/dist/teavm/compiler.wasm-deobfuscator.wasm?url'
import { OUTPUT_LIMIT, runProgram, type ProgramEvent } from './program'

self.onmessage = async ({ data }: MessageEvent<{ program: Int8Array; input: string }>) => {
  const names = new Int8Array(await (await fetch(deobfuscator)).arrayBuffer())
  await runProgram(load, data.program, names, data.input, OUTPUT_LIMIT, (event: ProgramEvent) => self.postMessage(event))
}
