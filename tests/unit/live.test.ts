import { beforeEach, expect, it, vi } from 'vitest'

interface Sent { id: number; type: string; files: { text: string }[] }
const sent: Sent[] = []
let page: { onmessage?: (e: { data: object }) => void }
vi.mock('../../src/run/compiler.worker?worker', () => ({
  default: class {
    onmessage = undefined
    constructor() { page = this as never }
    postMessage(m: Sent) { sent.push(m) }
    terminate() {}
  },
}))
const files = (text: string) => [{ name: 'A.java', text }]
const answer = (m: Sent, result: unknown) => page.onmessage!({ data: { id: m.id, result } })

beforeEach(() => {
  sent.length = 0
  vi.resetModules()
})

it('keeps only the newest check and lets a run go first', async () => {
  const { build, checkWhenIdle } = await import('../../src/run/compiler')
  const first = checkWhenIdle(files('1'))
  const second = checkWhenIdle(files('2'))
  const run = build(files('3'), null)
  const third = checkWhenIdle(files('3'))
  expect(await second).toBeNull()
  expect(sent.map((m) => [m.type, m.files[0].text])).toEqual([['check', '1'], ['build', '3']])
  answer(sent[0], ['old'])
  expect(await first).toEqual(['old'])
  expect(sent).toHaveLength(2)
  answer(sent[1], { problems: [] })
  expect(await run).toEqual({ problems: [] })
  expect(sent.at(-1)).toMatchObject({ type: 'check', files: files('3') })
  answer(sent[2], [])
  expect(await third).toEqual([])
})

it('says so when the compiler does not start', async () => {
  const { checkWhenIdle } = await import('../../src/run/compiler')
  const check = checkWhenIdle(files('1'))
  page.onmessage!({ data: { id: sent[0].id, error: 'no WASM' } })
  await expect(check).rejects.toThrow('no WASM')
  await expect(checkWhenIdle(files('2'))).rejects.toThrow('does not work here')
})
