import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { block, clickLine, code, confirmDialog, connect, line, lines, open, positions, saved, toast } from './helpers'

const SHOP = {
  'Car.java': 'package shop;\n\npublic class Car {\n    private Engine engine;\n\n    public void start() {\n    }\n}\n',
  'Engine.java': 'package shop;\n\npublic class Engine {\n    int power;\n}\n',
  'Tree.java': 'package shop;\n\npublic class Tree {\n}\n',
}
const APART = { Car: { x: 0, y: 0 }, Engine: { x: 400, y: 60 }, Tree: { x: 100, y: 300 } }
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const find = async (page: Page, text: string) => {
  await page.keyboard.press(`${mod}+k`)
  await page.getByRole('combobox', { name: /Search/ }).fill(text)
}
const menuItem = (page: Page, name: string) => page.locator('[popover]:popover-open').getByRole(/^(Abstract|Show|Highlight)/.test(name) ? 'menuitemcheckbox' : 'menuitem', { name, exact: true })
const isSelected = (page: Page, name: string) => expect(page.locator('.react-flow__node.selected').filter({ has: block(page, name) })).toHaveCount(1)

test('finds classes, members, lines and commands', async ({ page }) => {
  await open(page, SHOP, APART)
  // From inside the code editor too, which has its own key pairs with K.
  await page.locator('.monaco-editor .view-lines').click()
  await find(page, 'eng')
  await expect(page.getByRole('option').first()).toContainText('Engine')
  await page.keyboard.press('Enter')
  await isSelected(page, 'Engine')
  await expect(page.getByRole('tab', { name: 'Engine.java' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.react-flow__node:focus')).toHaveAttribute('aria-label', 'Class Engine')

  await find(page, 'start')
  await expect(page.getByRole('option').first()).toContainText('Method in Car')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'Car.java' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.insertText('re')
  await expect.poll(() => code(page, 'Car.java')).toContain('void restart()')

  await find(page, 'Car → Engine')
  await page.keyboard.press('Enter')
  const editor = page.getByRole('dialog', { name: 'Edit relationship' })
  await expect(editor.getByLabel('Type')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)

  await find(page, 'dark theme')
  await page.keyboard.press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await find(page, 'qqqq')
  await expect(page.getByRole('dialog', { name: 'Search' })).toContainText('Nothing matches')
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
})

test('draws a line with the keyboard alone', async ({ page }) => {
  await open(page, SHOP, APART)
  await page.locator('.monaco-editor .view-lines').click()
  // Tab belongs to the code in there.
  await page.keyboard.press('F6')
  await expect(page.locator('.react-flow__node:focus')).toHaveAttribute('aria-label', 'Class Car')
  for (let i = 0; i < 12 && (await page.locator('.react-flow__node:focus').getAttribute('aria-label').catch(() => '')) !== 'Class Tree'; i++) await page.keyboard.press('Tab')
  await isSelected(page, 'Tree')
  await page.keyboard.press('Shift+F10')
  await expect(menuItem(page, 'Rename')).toBeFocused()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.getByRole('combobox', { name: 'Block to connect to' }).fill('eng')
  await page.keyboard.press('Enter')
  const choose = page.getByRole('dialog', { name: 'Choose a relationship' })
  await choose.getByRole('button', { name: 'Dependency' }).focus()
  await page.keyboard.press('Enter')
  await expect(line(page, 'dependency')).toHaveCount(1)
  await expect(page.locator('.react-flow__node:focus')).toHaveAttribute('aria-label', 'Class Tree')
})

test('right-click menus work on blocks, lines and the canvas', async ({ page }) => {
  await open(page, SHOP, APART)
  await block(page, 'Engine').click({ button: 'right' })
  await isSelected(page, 'Engine')
  await menuItem(page, 'Abstract').click()
  await expect.poll(() => code(page, 'Engine.java')).toContain('public abstract class Engine')
  await block(page, 'Engine').click({ button: 'right' })
  await menuItem(page, 'Delete').click()
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(block(page, 'Engine')).toBeVisible()

  const point = await line(page, 'association').locator('.hit').first().evaluate((el) => {
    const path = el as unknown as SVGPathElement
    const p = path.getPointAtLength(path.getTotalLength() / 2)
    const m = path.getScreenCTM()!
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f }
  })
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await page.locator('[popover]:popover-open').getByRole('menuitemcheckbox', { name: 'Composition' }).click()
  await expect(line(page, 'composition')).toHaveCount(1)
  await page.keyboard.press('Escape')

  const box = (await page.locator('.canvas').boundingBox())!
  await page.mouse.click(box.x + box.width - 60, box.y + 80, { button: 'right' })
  await menuItem(page, 'New interface').click()
  await expect(page.getByRole('textbox', { name: 'Class name' })).toBeFocused()
  await page.keyboard.type('Part')
  await page.keyboard.press('Enter')
  await expect.poll(() => code(page, 'Part.java')).toContain('public interface Part')
})

test('duplicates, aligns and spreads blocks, one undo each', async ({ page }) => {
  await open(page, SHOP, APART)
  await block(page, 'Car').locator('header').click()
  await page.keyboard.press(`${mod}+d`)
  await expect(page.getByRole('textbox', { name: 'Class name' })).toHaveValue('CarCopy')
  await page.keyboard.press('Escape')
  expect(await code(page, 'CarCopy.java')).toBe(SHOP['Car.java'].replace('Car', 'CarCopy'))
  await expect(line(page, 'association')).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.block')).toHaveCount(3)

  const before = await positions(page)
  await page.keyboard.press(`${mod}+a`)
  await page.getByRole('button', { name: 'Align left' }).click()
  const x = () => positions(page).then((all) => Object.values(all as Record<string, string>).map((t) => t.match(/\((-?\d+)px/)![1]))
  await expect.poll(x).toEqual(['0', '0', '0'])
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => positions(page)).toEqual(before)
  await page.getByRole('button', { name: 'Same space down' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => positions(page)).toEqual(before)
})

test('hides members and fades unrelated blocks without touching the code', async ({ page }) => {
  await open(page, SHOP, APART)
  const files = (await saved(page)).files
  await page.getByRole('button', { name: 'View', exact: true }).click()
  await menuItem(page, 'Show fields').click()
  await expect(block(page, 'Engine')).not.toContainText('power')
  await expect(block(page, 'Car')).toContainText('start')
  await page.getByRole('button', { name: 'View', exact: true }).click()
  await menuItem(page, 'Show methods').click()
  await expect(block(page, 'Car')).not.toContainText('start')
  await expect(line(page, 'association')).toHaveCount(1)
  // Adding a field shows fields again.
  await block(page, 'Tree').click()
  await page.getByRole('button', { name: '+ Field' }).click()
  await expect(block(page, 'Engine')).toContainText('power')
  await page.keyboard.press('Escape')

  await block(page, 'Car').locator('header').click()
  await page.keyboard.press('h')
  const faded = page.locator('.react-flow__node.is-dim .block')
  await expect(faded).toHaveCount(1)
  await expect(faded).toHaveAttribute('data-class', 'Tree')
  await page.keyboard.press('h')
  await expect(faded).toHaveCount(0)
  expect((await saved(page)).files).toEqual(files)
})

test('helps with an empty project and shows the tip once', async ({ page }) => {
  await open(page, SHOP, APART)
  await expect(page.locator('.line-hint')).toBeVisible()
  await connect(page, 'Tree', 'Engine')
  await expect(page.locator('.line-hint')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New project' }).click()
  await page.getByRole('button', { name: 'Add a class' }).click()
  await expect(page.getByRole('textbox', { name: 'Class name' })).toBeFocused()
  await page.keyboard.type('First')
  await page.keyboard.press('Enter')
  await expect(block(page, 'First')).toBeVisible()
  await expect(page.locator('.canvas-empty')).toHaveCount(0)
})

test('zooms, and lists the shortcuts', async ({ page }) => {
  await open(page, SHOP, APART)
  await block(page, 'Car').locator('header').click()
  await page.keyboard.press('0')
  await expect(page.locator('.zoom-level')).toHaveText('100%')
  await page.keyboard.press('+')
  await expect(page.locator('.zoom-level')).toHaveText('120%')
  await page.keyboard.press('?')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await dialog.getByRole('textbox').fill('duplicate')
  await expect(dialog.locator('dt')).toHaveText(['Duplicate the selected blocks'])
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.react-flow__node:focus')).toHaveCount(1)
})

test('offers the project when the app breaks, and asks before losing work', async ({ page }) => {
  await open(page, SHOP, APART)
  page.removeAllListeners('pageerror')
  await page.evaluate(() => { Element.prototype.scrollIntoView = () => { throw new Error('test') } })
  await page.getByRole('tab', { name: 'Engine.java' }).click()
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export project' }).click()])
  expect(JSON.parse(await readFile(await download.path(), 'utf8')).files).toHaveLength(3)
  await page.getByRole('button', { name: 'Reload the page' }).click()
  await expect(block(page, 'Car')).toBeVisible()

  let asked = 0
  page.on('dialog', (d) => { asked++; void d.accept() })
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.type(' ')
  await page.reload()
  expect(asked).toBe(0)
  await expect(block(page, 'Car')).toBeVisible()
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') } })
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.type(' ')
  await expect(page.locator('.saved')).toHaveText('Not saved')
  await page.reload()
  expect(asked).toBe(1)
})

test('nothing is cut off, unnamed or hard to read', async ({ page }) => {
  await open(page, SHOP, APART)
  await page.getByLabel('Draw without code').check()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add block' }).click()
  await menuItem(page, 'Enum').click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /Generate Java/ })).toBeVisible()
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 700 })
    const wide = await page.locator('.toolbar').evaluate((bar) => {
      const last = bar.lastElementChild!.getBoundingClientRect()
      return Math.max(bar.scrollWidth, last.right)
    })
    expect(wide).toBeLessThanOrEqual(width)
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t }, theme)
    const bad = await page.evaluate(() => {
      const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const rgb = (color: string, under: number[]) => {
        canvas.fillStyle = `rgb(${under.join()})`
        canvas.fillRect(0, 0, 1, 1)
        canvas.fillStyle = color
        canvas.fillRect(0, 0, 1, 1)
        return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
      }
      const light = (c: number[]) => {
        const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const out: string[] = []
      for (const el of document.querySelectorAll<HTMLElement>('.app *')) {
        if (el.closest('.monaco-editor, .react-flow__attribution, svg') || !el.checkVisibility({ visibilityProperty: true })) continue
        if (el.matches('button, input:not([type=file]), select, textarea') && !(el.ariaLabel || el.title || el.textContent!.trim() || (el as HTMLInputElement).labels?.length)) out.push(`no name: ${el.outerHTML.slice(0, 80)}`)
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
        if (!own || el.closest(':disabled, [aria-disabled="true"]')) continue
        const layers: string[] = []
        for (let up: HTMLElement | null = el; up; up = up.parentElement) layers.unshift(getComputedStyle(up).backgroundColor)
        const back = layers.reduce((under, c) => rgb(c, under), [255, 255, 255])
        const [a, b] = [light(back), light(rgb(getComputedStyle(el).color, back))]
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        if (ratio < 4.5) out.push(`${ratio.toFixed(2)}: ${el.className} "${el.textContent!.slice(0, 30)}"`)
      }
      return out
    })
    expect(bad, theme).toEqual([])
  }
})

test('keeps many blocks on one level within reach', async ({ page }) => {
  const files: Record<string, string> = { 'Top.java': 'interface Top { }' }
  for (let i = 0; i < 40; i++) files[`C${i}.java`] = `class C${i} implements Top { }`
  await open(page, files)
  await expect(lines(page)).toHaveCount(40)
  const zoom = Number((await page.locator('.zoom-level').textContent())!.replace('%', ''))
  expect(zoom).toBeGreaterThan(20)
  await clickLine(page, 'realization').catch(() => {})
  await expect(toast(page)).toHaveCount(0)
})
