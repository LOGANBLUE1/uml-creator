/** Speed checks. They run after the other tests, one at a time, so nothing else competes for the processor. */
import { expect, test, type Page } from '@playwright/test'
import { block, goToStart, open, openTab, saved } from './helpers'

function fiftyClasses(): Record<string, string> {
  const files: Record<string, string> = {}
  for (let i = 0; i < 50; i++) {
    const other = (n: number) => `C${(i * 7 + n) % 50}`
    files[`C${i}.java`] = `public class C${i}${i % 5 ? ` extends C${i - (i % 5)}` : ''} {\n    private ${other(3)} a = new ${other(3)}();\n    private java.util.List<${other(11)}> list;\n    private int number;\n\n    public C${i}() {\n    }\n\n    public ${other(17)} make(String text, int count) {\n        return null;\n    }\n}\n`
  }
  return files
}

const watchFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { frameTimes: number[] }
    w.frameTimes = []
    let last = performance.now()
    const tick = (now: number) => {
      w.frameTimes.push(now - last)
      last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

async function frameTimes(page: Page) {
  const all = await page.evaluate(() => (window as unknown as { frameTimes: number[] }).frameTimes.slice(2))
  all.sort((a, b) => a - b)
  return { p95: all[Math.floor(all.length * 0.95)], worst: all.at(-1)! }
}

test('50 classes stay smooth while typing', async ({ page }) => {
  await open(page, fiftyClasses())
  await expect(page.locator('.block')).toHaveCount(50)
  await openTab(page, 'C1.java')
  await goToStart(page)
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await watchFrames(page)
  for (const chunk of ['\n    private String first;', '\n    private C40 extra;', '\n    void run() { int x = 1; }']) {
    await page.keyboard.type(chunk, { delay: 35 })
    await page.waitForTimeout(350)
  }
  await expect(block(page, 'C1')).toContainText('extra: C40')
  const { p95, worst } = await frameTimes(page)
  console.log(`typing: 95% of frames under ${p95.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`)
  expect(p95).toBeLessThan(34)
  expect(worst).toBeLessThan(150)
})

test('50 classes stay smooth while dragging a block', async ({ page }) => {
  await open(page, fiftyClasses())
  const box = (await block(page, 'C25').boundingBox())!
  await watchFrames(page)
  await page.mouse.move(box.x + box.width / 2, box.y + 5)
  await page.mouse.down()
  for (let i = 0; i < 90; i++) await page.mouse.move(box.x + box.width / 2 + Math.sin(i / 8) * 120, box.y + 5 + i)
  await page.mouse.up()
  const { p95, worst } = await frameTimes(page)
  console.log(`dragging: 95% of frames under ${p95.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`)
  expect(p95).toBeLessThan(34)
})

test('50 classes in five packages stay smooth while dragging a frame', async ({ page }) => {
  await open(page, Object.fromEntries(Object.entries(fiftyClasses()).map(([name, text], i) => [name, `package p${i % 5};\n\n${text}`])))
  await expect(page.locator('.frame')).toHaveCount(5)
  const box = (await page.locator('.frame-tab').first().boundingBox())!
  await watchFrames(page)
  await page.mouse.move(box.x + 4, box.y + 3)
  await page.mouse.down()
  for (let i = 0; i < 90; i++) await page.mouse.move(box.x + 4 + Math.sin(i / 8) * 120, box.y + 3 + i)
  await page.mouse.up()
  const { p95, worst } = await frameTimes(page)
  console.log(`dragging a frame: 95% of frames under ${p95.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`)
  expect(p95).toBeLessThan(34)
})

test('the diagram follows within 300 ms of the last key', async ({ page }) => {
  await open(page, { 'A.java': 'class A { }' })
  await openTab(page, 'A.java')
  await page.evaluate(() => {
    const w = window as unknown as { key: number; seen: number }
    addEventListener('keydown', () => { w.key = performance.now() }, true)
    new MutationObserver(() => {
      if (!w.seen && document.querySelector('.block')?.textContent?.includes('count: int')) w.seen = performance.now()
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('int count;')
  await expect(block(page, 'A')).toContainText('count: int')
  const lag = await page.evaluate(() => {
    const w = window as unknown as { key: number; seen: number }
    return w.seen - w.key
  })
  expect(lag).toBeLessThan(300)
  expect((await saved(page)).classes).toHaveLength(1)
})
