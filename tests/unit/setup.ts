import { readFileSync } from 'node:fs'
import { beforeAll } from 'vitest'
import { initParser } from '../../src/java/parser'

beforeAll(async () => {
  await initParser(undefined, readFileSync('src/java/grammar/tree-sitter-java.wasm'))
})
