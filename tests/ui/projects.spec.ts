import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import JSZip from 'jszip'
import { block, clickLine, code, confirmDialog, KEY, line, open, positions, saved, toast } from './helpers'

const CAR = { 'Car.java': 'package shop;\n\npublic class Car {\n    private Engine engine;\n}\n', 'Engine.java': 'package shop;\n\npublic class Engine {\n}\n' }
const APART = { Car: { x: 40, y: 60 }, Engine: { x: 500, y: 60 } }

const fileMenu = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}
const switchTo = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(page).toHaveTitle(`${name} - UML Creator`)
}
const names = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => /projects\/.*\/name$/.test(k)).map((k) => localStorage.getItem(k)).sort())
const rename = async (page: Page, name: string) => {
  await fileMenu(page, 'Rename project')
  await page.getByRole('textbox', { name: 'Project name' }).fill(name)
  await page.keyboard.press('Enter')
}
/** Leave this many characters of storage free. */
const fill = (page: Page, free: number) => page.evaluate((left) => {
  let size = 6_000_000
  let text = ''
  while (size >= 1) {
    try {
      localStorage.setItem('filler', text + 'x'.repeat(size))
      text += 'x'.repeat(size)
    } catch { size = Math.floor(size / 2) }
  }
  localStorage.setItem('filler', text.slice(left))
}, free)

test('carries the old project over, and keeps projects apart', async ({ page }) => {
  await open(page, CAR, APART)
  await expect(page).toHaveTitle('My project - UML Creator')
  const before = await positions(page)
  const old = await page.evaluate((key) => localStorage.getItem(key), KEY)
  await clickLine(page, 'association')
  await page.getByRole('dialog', { name: 'Edit relationship' }).getByLabel('Type').selectOption('composition')
  await page.keyboard.press('Escape')

  await fileMenu(page, 'New project')
  await expect(page).toHaveTitle('Untitled - UML Creator')
  await expect(page.locator('.block')).toHaveCount(0)
  // The history belongs to the other project.
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
  await page.keyboard.press('ControlOrMeta+Z')
  await expect(page.locator('.block')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add file' }).click()
  await page.keyboard.press('Escape')
  await expect(block(page, 'NewClass')).toBeVisible()
  await fileMenu(page, 'New project')
  await expect(page).toHaveTitle('Untitled 2 - UML Creator')

  await switchTo(page, 'My project')
  await expect(line(page, 'composition')).toBeVisible()
  expect(await positions(page)).toEqual(before)
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(old)
  await switchTo(page, 'Untitled')
  await expect(block(page, 'NewClass')).toBeVisible()
  await page.reload()
  await expect(page).toHaveTitle('Untitled - UML Creator')
  await expect(block(page, 'NewClass')).toBeVisible()
  expect(await names(page)).toEqual(['My project', 'Untitled', 'Untitled 2'])
})

test('saves what was just typed before it switches', async ({ page }) => {
  await open(page, { 'A.java': 'class A { }' })
  await fileMenu(page, 'New project')
  await switchTo(page, 'My project')
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('class B { }')
  await switchTo(page, 'Untitled')
  await switchTo(page, 'My project')
  await expect(block(page, 'B')).toBeVisible()
  expect(await code(page, 'B.java')).toBe('class B { }')
})

test('renames and deletes projects', async ({ page }) => {
  await open(page, CAR)
  await rename(page, 'Shop')
  await expect(page).toHaveTitle('Shop - UML Creator')
  await fileMenu(page, 'Open sample')
  await expect(page).toHaveTitle('Sample - UML Creator')
  await rename(page, 'shop')
  await expect(toast(page)).toContainText('already a project called shop')
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()

  await fileMenu(page, 'Delete project Sample')
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(page).toHaveTitle('Sample - UML Creator')
  await fileMenu(page, 'Delete project Sample')
  await confirmDialog(page).getByRole('button', { name: 'Delete project' }).click()
  await expect(page).toHaveTitle('Shop - UML Creator')
  await fileMenu(page, 'Delete project Shop')
  await confirmDialog(page).getByRole('button', { name: 'Delete project' }).click()
  await expect(page).toHaveTitle('Untitled - UML Creator')
  await page.reload()
  await expect(page).toHaveTitle('Untitled - UML Creator')
  expect(await names(page)).toEqual(['Untitled'])
})

test('forgets the output and errors of the project before', async ({ page }) => {
  await open(page, { 'A.java': 'class A { int n = "s"; }' })
  await page.locator('.toolbar').getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.problem')).toHaveCount(1, { timeout: 30_000 })
  await fileMenu(page, 'New project')
  await expect(page.getByRole('region', { name: 'Output' })).toHaveCount(0)
  await switchTo(page, 'My project')
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('class')
  await expect(page.locator('.squiggly-error')).toHaveCount(0)
})

test('keeps a damaged project and opens the sample', async ({ page }) => {
  await page.addInitScript((key) => { if (!localStorage.getItem(key)) localStorage.setItem(key, '{"files": oops') }, KEY)
  await page.goto('/')
  await expect(toast(page)).toContainText('could not be read')
  await expect(page).toHaveTitle('Sample - UML Creator')
  expect(await page.evaluate((key) => [localStorage.getItem(key), localStorage.getItem(`${key}.damaged`)], KEY)).toEqual(['{"files": oops', '{"files": oops'])
  await saved(page)
  await page.reload()
  await expect(page).toHaveTitle('Sample - UML Creator')
  expect(await names(page)).toEqual(['Sample'])
})

test('loses nothing when the storage is full', async ({ page }) => {
  await open(page, { 'A.java': 'class A { }' })
  await fileMenu(page, 'New project')
  await switchTo(page, 'My project')
  await saved(page)
  await fill(page, 40)
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(`class A { String text = "${'long '.repeat(200)}"; }`)
  await expect(page.locator('.saved')).toHaveText('Not saved')
  await expect(toast(page).first()).toContainText('"My project" is no longer saved')
  // Leaving would lose the work, so it stays.
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Untitled', exact: true }).click()
  await expect(toast(page).last()).toContainText('"My project" couldn\'t be saved, so it stays open')
  await expect(page).toHaveTitle('My project - UML Creator')
  await expect(block(page, 'A')).toContainText('text')
  await fileMenu(page, 'New project')
  await expect(page).toHaveTitle('My project - UML Creator')
  await page.evaluate(() => localStorage.removeItem('filler'))
  await switchTo(page, 'Untitled')
  await switchTo(page, 'My project')
  await expect(block(page, 'A')).toContainText('text')
})

test('two tabs with different projects leave each other alone', async ({ page, context }) => {
  await open(page, { 'A.java': 'class A { }' })
  const other = await context.newPage()
  await other.goto('/')
  await expect(block(other, 'A')).toBeVisible()
  await fileMenu(other, 'New project')
  await expect(other).toHaveTitle('Untitled - UML Creator')
  const add = async (p: Page, name: string) => {
    await p.bringToFront()
    await p.getByRole('button', { name: 'New file' }).click()
    await p.getByRole('textbox', { name: 'New file name' }).fill(name)
    await p.keyboard.press('Enter')
    await expect(block(p, name)).toBeVisible()
    await saved(p)
  }
  await add(other, 'Two')
  await add(page, 'One')
  await add(other, 'Three')
  await page.reload()
  await other.reload()
  await expect(page).toHaveTitle('My project - UML Creator')
  await expect(page.locator('.block')).toHaveCount(2)
  await expect(other).toHaveTitle('Untitled - UML Creator')
  await expect(other.locator('.block')).toHaveCount(2)
  await expect(block(other, 'Three')).toBeVisible()
  await rename(other, 'Second')
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Second' })).toBeVisible()
})

test('imports a JSON export as a new project with its name', async ({ page }) => {
  await open(page, CAR, APART)
  await rename(page, 'Shop: old')
  await page.getByRole('button', { name: 'File', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Export project (JSON)' }).click()])
  expect(download.suggestedFilename()).toBe('Shop_ old.json')
  const before = await positions(page)
  await page.getByLabel('Import files').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: await readFile(await download.path()) })
  await expect(page).toHaveTitle('Shop: old 2 - UML Creator')
  expect(await positions(page)).toEqual(before)
})

// ---------------------------------------------------------------- folders on disk

/** Stand in for the folder picker. The files it holds are in `window.disk`. */
const fakePicker = (page: Page, mode: 'works' | 'cancelled' | 'refused' | 'locked') => page.addInitScript((how) => {
  const fail = (name: string) => { throw new DOMException(name, name) }
  type Disk = { [name: string]: string | Disk }
  const folder = (name: string, disk: Disk): unknown => ({
    kind: 'directory', name,
    getDirectoryHandle: async (key: string, o?: { create?: boolean }) => {
      if (disk[key] === undefined && !o?.create) fail('NotFoundError')
      return folder(key, (disk[key] ??= {}) as Disk)
    },
    getFileHandle: async (key: string, o?: { create?: boolean }) => {
      if (disk[key] === undefined && !o?.create) fail('NotFoundError')
      return file(key, disk)
    },
    async *values() { for (const key of Object.keys(disk)) yield typeof disk[key] === 'string' ? file(key, disk) : folder(key, disk[key] as Disk) },
  })
  const file = (key: string, disk: Disk) => ({
    kind: 'file', name: key, getFile: async () => new File([disk[key] as string], key),
    createWritable: async () => {
      if (how === 'locked' && key === 'Car.java') fail('NotAllowedError')
      let text = ''
      return { write: async (t: string) => { text += t }, close: async () => { disk[key] = text } }
    },
  })
  const w = window as unknown as { disk: Disk; showDirectoryPicker: unknown }
  w.disk = {}
  w.showDirectoryPicker = async () => {
    if (!navigator.userActivation.isActive) fail('SecurityError')
    if (how === 'cancelled') fail('AbortError')
    if (how === 'refused') fail('NotAllowedError')
    return folder('Desktop', w.disk)
  }
}, mode)
const disk = (page: Page) => page.evaluate(() => (window as unknown as { disk: Record<string, unknown> }).disk)

test('exports to a folder and asks before it replaces files', async ({ page }) => {
  await fakePicker(page, 'works')
  await open(page, CAR)
  await fileMenu(page, 'Export Java (folder)')
  await expect(toast(page)).toContainText('Wrote 2 Java files to Desktop/My project.')
  expect(await disk(page)).toEqual({ 'My project': { shop: CAR } })

  await page.evaluate(() => {
    const { shop } = (window as unknown as { disk: Record<string, Record<string, Record<string, string>>> }).disk['My project']
    Object.assign(shop, { 'Car.java': 'mine', 'Old.java': 'class Old {}' })
  })
  await fileMenu(page, 'Export Java (folder)')
  await expect(confirmDialog(page)).toContainText('Replace 1 file in My project?')
  await expect(confirmDialog(page).locator('li')).toHaveText(['shop/Car.java'])
  await expect(confirmDialog(page)).toContainText('1 Java file that is not in the project will stay there')
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(await disk(page)).toEqual({ 'My project': { shop: { ...CAR, 'Car.java': 'mine', 'Old.java': 'class Old {}' } } })
  await fileMenu(page, 'Export Java (folder)')
  await confirmDialog(page).getByRole('button', { name: 'Replace' }).click()
  await expect(toast(page).last()).toContainText('Wrote 1 Java file to Desktop/My project. 1 file already had the same text. Files that are not in the project stay there: shop/Old.java.')
  expect(await disk(page)).toEqual({ 'My project': { shop: { ...CAR, 'Old.java': 'class Old {}' } } })
})

test('says when a folder export fails, and nothing when it is cancelled', async ({ browser }) => {
  for (const [mode, message] of [['cancelled', null], ['refused', "didn't give access to a folder"], ['locked', 'Not written to Desktop/My project: shop/Car.java (no permission). Written: shop/Engine.java.']] as const) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await fakePicker(page, mode)
    await open(page, CAR)
    await fileMenu(page, 'Export Java (folder)')
    if (message) await expect(toast(page)).toContainText(message)
    else {
      await page.waitForTimeout(400)
      await expect(toast(page)).toHaveCount(0)
    }
    await context.close()
  }
})

test('makes a ZIP where folders are not supported', async ({ page }) => {
  await page.addInitScript(() => { delete (window as unknown as Record<string, unknown>).showDirectoryPicker; delete (Window.prototype as unknown as Record<string, unknown>).showDirectoryPicker })
  await open(page, CAR)
  await page.getByRole('button', { name: 'File', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Export Java (folder)' }).click()])
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  expect(Object.keys(zip.files).filter((n) => n.endsWith('.java')).sort()).toEqual(['shop/Car.java', 'shop/Engine.java'])
  await expect(toast(page)).toContainText('I made a ZIP with the same folders')
})

test('imports a real folder as a new project', async ({ page }, info) => {
  const root = info.outputPath('garage')
  const files: Record<string, string> = {
    'src/main/java/shop/Car.java': CAR['Car.java'], 'src/main/java/shop/Engine.java': CAR['Engine.java'], 'wrong/Lone.java': 'package other;\nclass Lone { }\n',
    'build/Gen.java': 'class Gen { }', 'node_modules/x/Y.java': 'class Y { }', 'README.md': '#',
  }
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), text)
  }
  await open(page, { 'A.java': 'class A { }' })
  await page.getByLabel('Import folder').setInputFiles(root)
  await expect(page).toHaveTitle('garage - UML Creator')
  await expect(toast(page).first()).toContainText('Read 3 Java files from garage into a new project. Skipped 3 other files.')
  await expect(toast(page).nth(1)).toContainText('wrong/Lone.java')
  expect(await page.getByRole('treeitem').evaluateAll((all) => all.map((r) => `${r.getAttribute('aria-level')} ${r.getAttribute('aria-label')}`))).toEqual(['1 other', '2 Lone.java', '1 shop', '2 Car.java', '2 Engine.java'])
  expect(await code(page, 'Car.java')).toBe(CAR['Car.java'])
  await switchTo(page, 'My project')
  await expect(block(page, 'A')).toBeVisible()
})
