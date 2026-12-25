import { expect, type Page } from '@playwright/test'

interface Saved {
  files: { id: string; name: string; text: string; attached: boolean }[]
  classes: { id: string; path: string }[]
  layout: Record<string, { x: number; y: number }>
}

/** Where versions with only one project kept it. The app copies it, so every test starts with a migration. */
export const KEY = 'uml-creator.project'

/** Open the app with these Java files instead of the sample. Fails the test on any page error. */
export async function open(page: Page, files: Record<string, string>, layout?: Record<string, { x: number; y: number }>) {
  page.on('pageerror', (e) => { throw e })
  const project = {
    version: 1, links: [], overrides: {}, lastSeen: layout ? Object.fromEntries(Object.keys(layout).map((n) => [n, `id-${n}`])) : {},
    classes: [], layout: layout ? Object.fromEntries(Object.entries(layout).map(([n, p]) => [`id-${n}`, p])) : {},
    files: Object.entries(files).map(([name, text], i) => ({ id: `f${i}`, name, text, attached: true })),
  }
  await page.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value)
  }, [KEY, JSON.stringify(project)] as const)
  await page.goto('/')
  await expect(page.locator('.toolbar')).toBeVisible()
  if (Object.keys(files).length) await expect(page.locator('.block').first()).toBeVisible()
  await page.waitForTimeout(500)
}

/** The project as autosave wrote it. */
export async function saved(page: Page): Promise<Saved> {
  await page.waitForTimeout(50)
  await expect(page.locator('.saved')).toHaveText('Saved in this browser')
  return page.evaluate(() => JSON.parse(localStorage.getItem(`uml-creator.projects/${sessionStorage.getItem('uml-creator.open')}/data`)!)) as Promise<Saved>
}

export async function code(page: Page, name: string): Promise<string> {
  const project = await saved(page)
  const file = project.files.find((f) => f.name === name)
  if (!file) throw new Error(`No ${name}, only ${project.files.map((f) => f.name).join(', ')}`)
  return file.text
}

export const block = (page: Page, path: string) => page.locator(`.block[data-class="${path}"]`)
export const lines = (page: Page) => page.locator('.react-flow__edges .relation')
export const line = (page: Page, type: string) => page.locator(`.react-flow__edges .relation[data-type="${type}"]`)

/** Where every block sits, in diagram coordinates. */
export const positions = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((n) => [n.querySelector<HTMLElement>('.block')!.dataset.class, n.style.transform]),
    ),
  )

export async function openTab(page: Page, name: string) {
  await page.getByRole('tab', { name }).click()
  await page.locator('.monaco-editor .view-lines').click()
}

/** Replace the open file by typing. Closing brackets are typed too, so auto-close has to cope. */
export async function retypeFile(page: Page, text: string, delay = 0) {
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type(text, { delay })
}

export async function connect(page: Page, from: string, to: string) {
  await block(page, from).hover()
  const handle = block(page, from).locator('xpath=..').locator('.react-flow__handle-right')
  const start = (await handle.boundingBox())!
  const end = (await block(page, to).boundingBox())!
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 })
  await page.mouse.up()
}

export const pick = (page: Page, type: string) =>
  page.getByRole('dialog', { name: 'Choose a relationship' }).getByRole('button', { name: type }).click()

export async function clickLine(page: Page, type: string) {
  const point = await line(page, type).first().locator('.hit').first().evaluate((el) => {
    const path = el as unknown as SVGPathElement
    const p = path.getPointAtLength(path.getTotalLength() / 2)
    const m = path.getScreenCTM()!
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f }
  })
  await page.mouse.click(point.x, point.y)
  await expect(page.getByRole('dialog', { name: 'Edit relationship' })).toBeVisible()
}

export const toast = (page: Page) => page.locator('.toast')
export const confirmDialog = (page: Page) => page.locator('dialog[open]')

/** Put the cursor at the start of the open file. The Mac has its own key for that. */
export const goToStart = (page: Page) => page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
