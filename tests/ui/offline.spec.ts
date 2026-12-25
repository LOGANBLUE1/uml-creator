import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test as base, type Page } from '@playwright/test'
import { block, code, saved, toast } from './helpers'

/** The test build behind a server that can go away, or turn into the next version of the app. */
class Site {
  version = 1
  url = ''
  private server!: Server
  constructor(private origin: string) {}

  async start(port = 0) {
    this.server = createServer(async (request, response) => {
      const path = request.url!
      const page = await (await fetch(this.origin)).text()
      const entry = /assets\/index-[\w-]+\.js/.exec(page)![0]
      const next = entry.replace(/index-.*/, 'index-NEXT.js')
      const later = this.version === 2
      // As on a real host, a new version takes the place of the old files.
      const target = later && path === `/${next}` ? `/${entry}` : path
      const from = await fetch(this.origin + target)
      let body = Buffer.from(await from.arrayBuffer())
      if (later && target !== path) body = Buffer.from(`${body}\n;globalThis.appVersion = 2`)
      if (later && (path === '/' || path === '/index.html' || path === '/sw.js')) {
        body = Buffer.from(body.toString().replaceAll(entry, next).replace(/VERSION = '\w+'/, "VERSION = 'next'"))
      }
      const headers = Object.fromEntries([...from.headers].filter(([k]) => /^(content-type|content-security-policy|cache-control)$/.test(k)))
      response.writeHead(later && path === `/${entry}` ? 404 : from.status, headers).end(body)
    })
    await new Promise<void>((done) => this.server.listen(port, done))
    this.url = `http://localhost:${(this.server.address() as AddressInfo).port}/`
  }

  async stop() {
    this.server.closeAllConnections()
    await new Promise((done) => this.server.close(done))
  }
}

const test = base.extend<{ site: Site }>({
  site: async ({ baseURL }, use) => {
    const site = new Site(baseURL!)
    await site.start()
    await use(site)
    await site.stop().catch(() => {})
  },
})
test.use({ serviceWorkers: 'allow' })

const store = async (page: Page, site: Site) => {
  await page.goto(site.url)
  await expect(toast(page).filter({ hasText: 'works offline' })).toBeVisible({ timeout: 30_000 })
}
const version = (page: Page) => page.evaluate(() => (globalThis as { appVersion?: number }).appVersion ?? 1)
const caches = (page: Page) => page.evaluate(() => globalThis.caches.keys())

test('starts, edits and runs Java without a connection', async ({ page, site }) => {
  await store(page, site)
  await site.stop()
  await page.reload()
  await expect(page.locator('.block').first()).toBeVisible()
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New project' }).click()
  await page.getByRole('button', { name: 'Add a class' }).click()
  await expect(page.getByRole('textbox', { name: 'Class name' })).toBeFocused()
  await page.keyboard.type('Main')
  await page.keyboard.press('Enter')
  await expect(block(page, 'Main')).toBeVisible()
  await expect.poll(() => code(page, 'Main.java')).toContain('class Main')
  await page.locator('.view-line', { hasText: 'class Main' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('\npublic static void main(String[] args) { System.out.println(6 * 7); }')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.locator('.log')).toHaveText('42\n', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Auto-layout' }).click()
  await expect(page.locator('.busy')).toHaveText('')
  await page.reload()
  await expect(block(page, 'Main')).toBeVisible()
})

test('offers an update, and never mixes versions or loses work', async ({ page, site, context }) => {
  await store(page, site)
  const other = await context.newPage()
  await other.goto(site.url)
  await expect(other.locator('.block').first()).toBeVisible()
  const before = await saved(page)
  const [old] = await caches(page)

  site.version = 2
  await page.reload()
  const offer = page.locator('.update')
  await expect(offer).toBeVisible({ timeout: 30_000 })
  // Until the user agrees, everything is still the old version, even after a reload.
  expect(await version(page)).toBe(1)
  await page.reload()
  await expect(offer).toBeVisible()
  expect(await version(page)).toBe(1)

  // Nothing happens while the last changes can't be saved.
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Object.assign(globalThis, { restore: () => { Storage.prototype.setItem = set } })
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') }
  })
  await offer.getByRole('button', { name: 'Reload and update' }).click()
  await expect(toast(page).filter({ hasText: 'has to wait' })).toBeVisible()
  expect(await version(page)).toBe(1)
  await page.evaluate(() => (globalThis as unknown as { restore: () => void }).restore())

  await offer.getByRole('button', { name: 'Reload and update' }).click()
  await expect.poll(() => version(page).catch(() => 0)).toBe(2)
  await expect(page.locator('.block').first()).toBeVisible()
  expect((await saved(page)).files).toEqual(before.files)

  // The other tab was not reloaded, is told, and can still load old parts that the server no longer has.
  await expect(other.locator('.update')).toBeVisible()
  expect(await version(other)).toBe(1)
  expect(await caches(other)).toContain(old)
  await other.getByRole('button', { name: 'Reload and update' }).click()
  await expect.poll(() => version(other).catch(() => 0)).toBe(2)
  await page.close()
  await other.reload()
  await expect.poll(() => caches(other)).toEqual(['uml-creator-next'])
})

test('keeps the old version when an update is incomplete', async ({ page, site }) => {
  await store(page, site)
  const before = await caches(page)
  site.version = 2
  await page.route('**/*', (route) => route.continue())
  await site.stop()
  await page.reload()
  await expect(page.locator('.block').first()).toBeVisible()
  await expect(page.locator('.update')).toHaveCount(0)
  expect(await caches(page)).toEqual(before)
})

test('serves files with the right types and cache times, and the licences', async ({ request, page }) => {
  const index = await request.get('/')
  expect(index.headers()['cache-control']).toBe('public, max-age=0, must-revalidate')
  expect(index.headers()['content-security-policy']).toContain("default-src 'self'")
  const worker = await request.get('/sw.js')
  expect(worker.headers()['cache-control']).toContain('max-age=0')
  const files = JSON.parse(/FILES = (\[.*\])/.exec(await worker.text())![1]) as string[]
  for (const [ending, type] of [['.wasm', 'application/wasm'], ['.bin', 'application/octet-stream'], ['.js', 'text/javascript; charset=utf-8']]) {
    const file = files.find((f) => f.startsWith('assets/') && f.endsWith(ending))!
    const { [`content-type`]: found, 'cache-control': cache } = (await request.head(`/${file}`)).headers()
    expect([found, cache]).toEqual([type, 'public, max-age=31536000, immutable'])
  }
  await page.goto('/')
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
  const [licences] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Licences and source' }).click()])
  await expect(licences.locator('body')).toContainText('GNU General Public License, version 2')
  await expect(licences.locator('body')).toContainText('github.com/Vsprocessing/teavm-javac')
})
