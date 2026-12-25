import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { block, code, confirmDialog, goToStart, line, open, positions, saved, toast } from './helpers'

const SHOP = {
  'Car.java': 'package shop;\n\npublic class Car {\n    private Engine engine = new Engine();\n}\n',
  'Engine.java': 'package shop;\n\npublic class Engine {\n}\n',
  'Main.java': 'public class Main {\n}\n',
}
const tree = (page: Page) => page.getByRole('tree')
const row = (page: Page, name: string) => tree(page).getByRole('treeitem', { name, exact: true })
const rows = (page: Page) => tree(page).getByRole('treeitem').evaluateAll((all) => all.map((r) => `${r.getAttribute('aria-level')} ${r.getAttribute('aria-label')}`))
const menu = async (page: Page, name: string, ...items: string[]) => {
  await row(page, name).click({ button: 'right' })
  for (const item of items) await page.getByRole('menuitem', { name: item, exact: true }).click()
}
const newFolder = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('textbox', { name: 'New folder name' }).fill(name)
  await page.keyboard.press('Enter')
}
const settle = (page: Page) => page.waitForTimeout(900)

test('shows packages as folders and opens files', async ({ page }) => {
  await open(page, { ...SHOP, 'Deep.java': 'package shop.a.b;\nclass Deep { }\n' })
  expect(await rows(page)).toEqual(['1 shop', '2 a', '3 b', '4 Deep.java', '2 Car.java', '2 Engine.java', '1 Main.java'])
  await row(page, 'Engine.java').click()
  await expect(page.getByRole('tab', { name: 'Engine.java' })).toHaveAttribute('aria-selected', 'true')
  await row(page, 'a').click()
  await expect(row(page, 'Deep.java')).toHaveCount(0)
  await page.reload()
  await expect(row(page, 'a')).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'File tree' }).click()
  await expect(tree(page)).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.block').first()).toBeVisible()
  await expect(tree(page)).toHaveCount(0)
})

test('moves a file by dragging, with its package line and imports, in one undo step', async ({ page }) => {
  await open(page, SHOP)
  const before = await positions(page)
  await newFolder(page, 'parts')
  await expect(row(page, 'parts')).toHaveAttribute('aria-selected', 'true')
  await row(page, 'Engine.java').dragTo(row(page, 'parts'))
  expect(await rows(page)).toEqual(['1 parts', '2 Engine.java', '1 shop', '2 Car.java', '1 Main.java'])
  expect(await code(page, 'Engine.java')).toBe('package parts;\n\npublic class Engine {\n}\n')
  expect(await code(page, 'Car.java')).toBe('package shop;\n\nimport parts.Engine;\n\npublic class Car {\n    private Engine engine = new Engine();\n}\n')
  expect(await positions(page)).toEqual(before)
  await expect(line(page, 'composition')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(confirmDialog(page)).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Z')
  expect(await rows(page)).toEqual(['1 parts', '1 shop', '2 Car.java', '2 Engine.java', '1 Main.java'])
  expect(await code(page, 'Car.java')).toBe(SHOP['Car.java'])
  await page.keyboard.press('ControlOrMeta+Shift+Z')
  await expect.poll(() => code(page, 'Car.java')).toContain('import parts.Engine;')
  // The empty space below the rows is the top folder.
  await row(page, 'Engine.java').dragTo(tree(page), { targetPosition: { x: 60, y: 400 } })
  await expect.poll(() => code(page, 'Engine.java')).toBe('public class Engine {\n}\n')
  expect(await rows(page)).toEqual(['1 parts', '1 shop', '2 Car.java', '1 Engine.java', '1 Main.java'])
})

test('moves with the menu, several files at once, and warns when code stops compiling', async ({ page }) => {
  await open(page, { 'A.java': 'package a;\npublic class A {\n    int n;\n}\n', 'B.java': 'package a;\nclass B {\n    int m = new A().n;\n}\n' })
  await newFolder(page, 'b')
  await menu(page, 'B.java', 'Move to…', 'b')
  await expect(confirmDialog(page)).toContainText('B.java:5: n is not public in a.A', { timeout: 30_000 })
  await confirmDialog(page).getByRole('button', { name: 'Undo the edit' }).click()
  await expect.poll(() => rows(page)).toEqual(['1 a', '2 A.java', '2 B.java', '1 b'])
  await row(page, 'A.java').click()
  await row(page, 'B.java').click({ modifiers: ['ControlOrMeta'] })
  await row(page, 'B.java').dragTo(row(page, 'b'))
  await expect.poll(() => rows(page)).toEqual(['1 a', '1 b', '2 A.java', '2 B.java'])
  await page.waitForTimeout(1000)
  await expect(confirmDialog(page)).toHaveCount(0)
})

test('creates, renames and deletes folders and files, and keeps empty folders', async ({ page }) => {
  await open(page, SHOP)
  await menu(page, 'shop', 'New folder')
  await page.getByRole('textbox', { name: 'New folder name' }).fill('model')
  await page.keyboard.press('Enter')
  await menu(page, 'model', 'New file')
  await page.getByRole('textbox', { name: 'New file name' }).fill('Order')
  await page.keyboard.press('Enter')
  expect(await code(page, 'Order.java')).toBe('package shop.model;\n\npublic class Order {\n}\n')
  // A block goes to the selected folder too.
  await row(page, 'model').click()
  await page.getByRole('button', { name: 'Add block' }).click()
  await page.getByRole('menuitem', { name: 'Enum' }).click()
  await expect(page.getByRole('textbox', { name: 'Class name' })).toBeFocused()
  await page.keyboard.type('Size')
  await page.keyboard.press('Enter')
  await expect.poll(() => code(page, 'Size.java').catch(() => '')).toBe('package shop.model;\n\npublic enum Size {\n}\n')

  await menu(page, 'shop', 'Rename')
  await page.getByRole('textbox', { name: 'folder name' }).fill('store')
  await page.keyboard.press('Enter')
  await expect(row(page, 'store')).toBeFocused()
  expect(await code(page, 'Order.java')).toContain('package store.model;')
  expect(await code(page, 'Car.java')).toContain('package store;')

  await menu(page, 'Order.java', 'Delete')
  await confirmDialog(page).getByRole('button', { name: 'Delete file' }).click()
  await menu(page, 'Size.java', 'Delete')
  await confirmDialog(page).getByRole('button', { name: 'Delete file' }).click()
  await saved(page)
  await page.reload()
  await expect(row(page, 'model')).toBeVisible()
  await menu(page, 'model', 'Delete')
  await expect(row(page, 'model')).toHaveCount(0)
  await menu(page, 'store', 'Delete')
  await expect(confirmDialog(page)).toContainText('This deletes 2 files')
  await confirmDialog(page).getByRole('button', { name: 'Delete folder' }).click()
  expect(await rows(page)).toEqual(['1 Main.java'])
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => rows(page)).toEqual(['1 store', '2 Car.java', '2 Engine.java', '1 Main.java'])
})

test('works with the keyboard alone', async ({ page }) => {
  await open(page, SHOP)
  const before = await positions(page)
  await block(page, 'Main').locator('header').click()
  await row(page, 'Main.java').focus()
  await page.keyboard.press('Home')
  await expect(row(page, 'shop')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(row(page, 'Car.java')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(row(page, 'Car.java')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'Engine.java' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect.poll(() => code(page, 'Engine.java')).toBe('public class Engine {\n}\n')
  // Java can't import a class without a package, and the app says so.
  await expect(toast(page)).toContainText('Engine has no package')
  await expect(confirmDialog(page)).toContainText('cannot find symbol: class Engine', { timeout: 30_000 })
  await page.keyboard.press('Enter')
  await expect(row(page, 'Engine.java')).toBeFocused()
  await page.keyboard.press('F2')
  await expect(page.getByRole('textbox', { name: 'file name' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(row(page, 'Engine.java')).toBeFocused()
  // None of these keys reached the diagram.
  expect(await positions(page)).toEqual(before)
  await expect(page.getByRole('textbox', { name: 'Class name' })).toHaveCount(0)
})

test('refuses a clash, follows a typed package line, and exports folders', async ({ page }) => {
  await open(page, { ...SHOP, 'Spare.java': 'package other;\nclass Engine { }\n' })
  await row(page, 'Engine.java').dragTo(row(page, 'other'))
  await expect(toast(page)).toContainText('other already has a type called Engine, in Spare.java')
  expect(await code(page, 'Engine.java')).toBe(SHOP['Engine.java'])

  await row(page, 'Main.java').click()
  await page.locator('.monaco-editor .view-lines').click()
  await goToStart(page)
  await page.keyboard.type('package app.start', { delay: 40 })
  await page.waitForTimeout(400)
  expect(await rows(page)).toContain('1 Main.java')
  await page.keyboard.type(';\n')
  await expect.poll(() => rows(page)).toEqual(['1 app', '2 start', '3 Main.java', '1 other', '2 Spare.java', '1 shop', '2 Car.java', '2 Engine.java'])

  await page.getByRole('button', { name: 'File', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Export Java (ZIP)' }).click()])
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  expect(Object.keys(zip.files).filter((n) => n.endsWith('.java')).sort()).toEqual(['app/start/Main.java', 'other/Spare.java', 'shop/Car.java', 'shop/Engine.java'])
})

test.describe('a file named after its class', () => {
  const typeName = async (page: Page, name: string, delay = 60) => {
    // The cursor is behind the class name.
    await page.keyboard.type(name, { delay })
  }
  const startIn = async (page: Page, files: Record<string, string>) => {
    await open(page, files)
    await page.locator('.monaco-editor .view-lines').click()
    await goToStart(page)
    for (let i = 0; i < 'class a'.length; i++) await page.keyboard.press('ArrowRight')
  }
  const tabs = (page: Page) => page.getByRole('tab').allTextContents()

  test('is renamed after a pause, and undone and redone with the typing', async ({ page }) => {
    await startIn(page, { 'a.java': 'class a {\n}\n' })
    await page.keyboard.press('Backspace')
    await typeName(page, 'b')
    expect(await tabs(page)).toEqual(['a.java'])
    await expect.poll(() => tabs(page)).toEqual(['b.java'])
    expect(await rows(page)).toEqual(['1 b.java'])
    // The cursor stayed where it was.
    await page.keyboard.type('us')
    await expect.poll(() => tabs(page)).toEqual(['bus.java'])
    expect(await code(page, 'bus.java')).toBe('class bus {\n}\n')
    await page.keyboard.press('ControlOrMeta+Z')
    if ((await tabs(page))[0] !== 'a.java') await page.keyboard.press('ControlOrMeta+Z')
    await expect.poll(() => tabs(page)).toEqual(['a.java'])
    expect(await code(page, 'a.java')).toBe('class a {\n}\n')
    await settle(page)
    expect(await tabs(page)).toEqual(['a.java'])
    await page.keyboard.press('ControlOrMeta+Shift+Z')
    await expect.poll(async () => /^b(us)?\.java$/.test((await tabs(page))[0])).toBe(true)
  })

  test('survives an empty name and slow typing', async ({ page }) => {
    await startIn(page, { 'a.java': 'class a {\n}\n', 'Use.java': 'class Use {\n    a it;\n}\n' })
    await page.keyboard.press('Backspace')
    await settle(page)
    expect(await tabs(page)).toEqual(['a.java', 'Use.java'])
    await typeName(page, 'Motor', 850)
    await expect.poll(() => tabs(page)).toEqual(['Motor.java', 'Use.java'])
    await expect(block(page, 'Motor')).toBeVisible()
    expect(await code(page, 'Use.java')).toContain('a it;')
  })

  test('waits for a name that is taken, and leaves other files alone', async ({ page }) => {
    await startIn(page, { 'a.java': 'class a {\n}\nclass Helper {\n}\n', 'b.java': 'class x {\n}\n' })
    await page.keyboard.press('Backspace')
    await typeName(page, 'b')
    await expect(toast(page)).toContainText('already a file called b.java in this folder, so a.java keeps its name')
    expect(await tabs(page)).toEqual(['a.java', 'b.java'])
    await menu(page, 'b.java', 'Delete')
    await confirmDialog(page).getByRole('button', { name: 'Delete file' }).click()
    await expect.poll(() => tabs(page)).toEqual(['b.java'])
    expect(await code(page, 'b.java')).toBe('class b {\n}\nclass Helper {\n}\n')
  })

  test('never matched, so it keeps its name', async ({ page }) => {
    await startIn(page, { 'stuff.java': 'class a {\n}\n' })
    await page.keyboard.press('Backspace')
    await typeName(page, 'b')
    await expect(block(page, 'b')).toBeVisible()
    await settle(page)
    expect(await tabs(page)).toEqual(['stuff.java'])
  })
})
