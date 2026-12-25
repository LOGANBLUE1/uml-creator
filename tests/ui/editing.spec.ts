import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { block, clickLine, code, confirmDialog, connect, line, lines, open, openTab, pick, positions, saved, toast } from './helpers'

const CAR = { 'Car.java': 'public class Car {\n    private Engine engine;\n}\n', 'Engine.java': 'public class Engine {\n}\n' }
const APART = { Car: { x: 0, y: 0 }, Engine: { x: 400, y: 0 } }

test('adds a block with a valid file and names it', async ({ page }) => {
  await open(page, CAR)
  await page.getByRole('button', { name: 'Add block' }).click()
  await page.getByRole('menuitem', { name: 'Interface' }).click()
  await expect(page.getByRole('textbox', { name: 'Class name' })).toBeFocused()
  await page.keyboard.type('Drivable')
  await page.keyboard.press('Enter')
  await expect(block(page, 'Drivable')).toContainText('«interface»')
  expect(await code(page, 'Drivable.java')).toBe('public interface Drivable {\n}\n')
  await expect(page.getByRole('tab', { name: 'Drivable.java' })).toHaveAttribute('aria-selected', 'true')
})

test('edits members in place', async ({ page }) => {
  await open(page, CAR)
  await block(page, 'Car').locator('header').click()
  await page.getByRole('button', { name: '+ Method' }).click()
  await page.keyboard.type('+ getName(id: int): String')
  await page.keyboard.press('Enter')
  await expect(block(page, 'Car')).toContainText('+ getName(id: int): String')
  await page.keyboard.press('Escape')
  await block(page, 'Car').getByText('- engine: Engine').dblclick()
  await page.getByRole('textbox', { name: 'Edit field' }).fill('# motor: Engine')
  await page.getByTitle('Static').click()
  await page.getByRole('textbox', { name: 'Edit field' }).press('Enter')
  await expect(block(page, 'Car').locator('.is-static')).toHaveText('# motor: Engine')
  expect(await code(page, 'Car.java')).toBe(
    'public class Car {\n    protected static Engine motor;\n\n    public String getName(int id) {\n        return null;\n    }\n}\n',
  )
  // A mistake keeps the row open and explains itself.
  await block(page, 'Car').getByText('# motor: Engine').dblclick()
  await page.getByRole('textbox', { name: 'Edit field' }).fill('motor')
  await page.keyboard.press('Enter')
  await expect(toast(page)).toContainText('Write a field as')
  await expect(page.getByRole('textbox', { name: 'Edit field' })).toBeVisible()
})

test('renames a block and every reference', async ({ page }) => {
  await open(page, CAR)
  const before = await positions(page)
  await block(page, 'Engine').locator('header').dblclick()
  await page.keyboard.type('Motor')
  await page.keyboard.press('Enter')
  await expect(block(page, 'Motor')).toBeVisible()
  expect(await code(page, 'Car.java')).toContain('private Motor engine;')
  expect(await code(page, 'Motor.java')).toBe('public class Motor {\n}\n')
  expect((await positions(page)).Motor).toBe(before.Engine)
})

test('changes a line and keeps the choice', async ({ page }) => {
  await open(page, CAR, APART)
  await expect(line(page, 'association')).toHaveAttribute('data-symbol', 'open-arrow')
  await clickLine(page, 'association')
  const menu = page.getByRole('dialog', { name: 'Edit relationship' })
  await menu.getByLabel('Type').selectOption('composition')
  await expect(line(page, 'composition')).toBeVisible()
  await expect(menu).toContainText('The code suggests association')
  await menu.getByLabel('Engine multiplicity').selectOption('0..1')
  await expect(line(page, 'composition')).toContainText('0..1')
  expect(await code(page, 'Car.java')).toBe(CAR['Car.java'])
  await openTab(page, 'Car.java')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('class Extra { }')
  await expect(block(page, 'Extra')).toBeVisible()
  await expect(line(page, 'composition')).toContainText('0..1')
  await page.reload()
  await expect(line(page, 'composition')).toContainText('0..1')
})

test('asks before a line deletes code', async ({ page }) => {
  await open(page, CAR, APART)
  await clickLine(page, 'association')
  await page.getByRole('button', { name: 'Delete line' }).click()
  await expect(confirmDialog(page)).toContainText('Delete the field "engine"?')
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(await code(page, 'Car.java')).toBe(CAR['Car.java'])
  await page.getByRole('button', { name: 'Delete line' }).click()
  await confirmDialog(page).getByRole('button', { name: 'Delete field' }).click()
  await expect(lines(page)).toHaveCount(0)
  expect(await code(page, 'Car.java')).toBe('public class Car {\n}\n')
})

test('refuses an invalid line and says why', async ({ page }) => {
  await open(page, { 'A.java': 'class A extends B { }', 'B.java': 'class B { }' }, { A: { x: 0, y: 0 }, B: { x: 400, y: 0 } })
  await connect(page, 'B', 'A')
  // Unavailable choices still explain themselves when clicked.
  await page.getByRole('button', { name: 'Inheritance' }).click({ force: true })
  await expect(toast(page)).toContainText('A already inherits from B, so this would make a cycle.')
  expect(await code(page, 'B.java')).toBe('class B { }')
})

test('has one undo history for both sides', async ({ page }) => {
  await open(page, CAR, APART)
  await openTab(page, 'Car.java')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('class Extra { }')
  await expect(block(page, 'Extra')).toBeVisible()
  await connect(page, 'Engine', 'Car')
  await pick(page, 'Aggregation')
  await expect(line(page, 'aggregation')).toBeVisible()

  const box = (await block(page, 'Engine').locator('header').boundingBox())!
  const before = await positions(page)
  await page.mouse.move(box.x + 60, box.y + 12)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 150, { steps: 6 })
  await page.mouse.up()
  expect(await positions(page)).not.toEqual(before)

  await page.keyboard.press('ControlOrMeta+Z')
  await expect.poll(() => positions(page)).toEqual(before)
  await page.keyboard.press('ControlOrMeta+Z')
  await expect(line(page, 'aggregation')).toHaveCount(0)
  // Undo from inside the editor uses the same history.
  await openTab(page, 'Car.java')
  await page.keyboard.press('ControlOrMeta+Z')
  await expect(block(page, 'Extra')).toHaveCount(0)
  expect(await code(page, 'Car.java')).toBe(CAR['Car.java'])
  await page.keyboard.press('ControlOrMeta+Shift+Z')
  await expect(block(page, 'Extra')).toBeVisible()
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(line(page, 'aggregation')).toBeVisible()
})

test('links the cursor and the selected block', async ({ page }) => {
  await open(page, { 'Car.java': 'class Car { }\n\nclass Wheel {\n    int size;\n}\n', 'Engine.java': 'class Engine { }' })
  await block(page, 'Engine').locator('header').click()
  await expect(page.getByRole('tab', { name: 'Engine.java' })).toHaveAttribute('aria-selected', 'true')
  await openTab(page, 'Car.java')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(block(page, 'Wheel')).toHaveClass(/is-current/)
  await expect(block(page, 'Car')).not.toHaveClass(/is-current/)
})

test('draws without code and then generates Java', async ({ page }) => {
  await open(page, {})
  await page.getByLabel('Draw without code').check()
  for (const [kind, name] of [['Abstract class', 'Shape'], ['Class', 'Circle']]) {
    await page.getByRole('button', { name: 'Add block' }).click()
    await page.getByRole('menuitem', { name: kind, exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Class name' })).toBeFocused()
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
    await expect(block(page, name)).toBeVisible()
  }
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(block(page, 'Circle')).toContainText('No code')
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
  await connect(page, 'Circle', 'Shape')
  await pick(page, 'Inheritance')
  await expect(line(page, 'inheritance')).toBeVisible()
  await page.getByRole('button', { name: 'Generate Java (2)' }).click()
  await expect(page.getByRole('tab')).toHaveCount(2)
  expect(await code(page, 'Circle.java')).toBe('public class Circle extends Shape {\n}\n')
})

test('adds, renames and deletes files', async ({ page }) => {
  await open(page, CAR)
  await page.getByRole('button', { name: 'Add file' }).click()
  await page.getByRole('textbox', { name: 'File name' }).fill('Tools.java')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'Tools.java' })).toBeVisible()
  await expect(block(page, 'NewClass')).toBeVisible()
  await page.getByRole('button', { name: 'Delete Tools.java' }).click()
  await confirmDialog(page).getByRole('button', { name: 'Delete file' }).click()
  await expect(block(page, 'NewClass')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(block(page, 'NewClass')).toBeVisible()
})

test('exports and imports', async ({ page }) => {
  await open(page, { 'Car.java': 'package a.b;\npublic class Car<T> {\n    T load;\n}\n', 'Engine.java': 'class Engine { }' }, { Car: { x: 40, y: 60 }, Engine: { x: 500, y: 60 } })
  const get = async (item: string) => {
    await page.getByRole('button', { name: 'File', exact: true }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: item }).click()])
    return { name: download.suggestedFilename(), data: await readFile(await download.path()) }
  }
  const zip = await JSZip.loadAsync((await get('Export Java (ZIP)')).data)
  expect(Object.keys(zip.files).filter((n) => n.endsWith('.java')).sort()).toEqual(['Engine.java', 'a/b/Car.java'])
  const image = async (format: string, background: string, scale?: string) => {
    await page.getByRole('button', { name: 'File', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Export diagram image' }).click()
    const dialog = page.getByRole('dialog', { name: 'Export diagram image' })
    await dialog.getByLabel('Format').selectOption(format)
    await dialog.getByLabel('Background').selectOption(background)
    if (scale) await dialog.getByLabel('Size').selectOption(scale)
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export' }).click()])
    return { name: download.suggestedFilename(), data: await readFile(await download.path()) }
  }
  const { name, data } = await image('svg', 'white')
  const svg = data.toString()
  expect(name).toBe('My project.svg')
  expect(svg).toMatch(/<rect [^>]*fill="#ffffff"\/>/)
  expect((await image('svg', 'none')).data.toString().match(/<rect /g)).toHaveLength(2)
  expect(svg).toContain('Car&#60;T&#62;')
  expect(svg).not.toContain('foreignObject')
  const png = await image('png', 'theme', '1')
  const big = await image('png', 'theme', '3')
  expect(big.data.readUInt32BE(16)).toBe(png.data.readUInt32BE(16) * 3)
  expect(png.data.subarray(1, 4).toString()).toBe('PNG')
  const json = await get('Export project (JSON)')

  const before = await saved(page)
  await page.getByRole('button', { name: 'File', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New project' }).click()
  await expect(page.locator('.block')).toHaveCount(0)
  const upload = page.getByLabel('Import files')
  await upload.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') })
  await expect(toast(page)).toContainText('not a UML Creator project')
  await upload.setInputFiles({ name: json.name, mimeType: 'application/json', buffer: json.data })
  await expect(page.locator('.block')).toHaveCount(2)
  expect((await saved(page)).layout).toEqual(before.layout)
  await upload.setInputFiles([{ name: 'Extra.java', mimeType: 'text/plain', buffer: Buffer.from('class Extra { Engine e; }') }])
  await expect(block(page, 'Extra')).toBeVisible()
})

test('switches views and themes, and survives a reload', async ({ page }) => {
  await open(page, CAR)
  await page.getByRole('button', { name: 'Diagram', exact: true }).click()
  await expect(page.locator('.code-pane')).toBeHidden()
  await page.keyboard.press('Alt+Digit1')
  await expect(page.locator('.canvas')).toBeHidden()
  await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.keyboard.press('Alt+Digit2')
  await page.getByRole('button', { name: 'Use dark theme' }).click()
  const divider = (await page.locator('.divider').boundingBox())!
  await page.mouse.move(divider.x + 3, 400)
  await page.mouse.down()
  await page.mouse.move(900, 400, { steps: 4 })
  await page.mouse.up()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(Math.abs((await page.locator('.divider').boundingBox())!.x - 900)).toBeLessThan(10)
})

test('selects several blocks, moves them together and deletes them after asking', async ({ page }) => {
  await open(page, CAR, APART)
  await block(page, 'Car').locator('header').click()
  await block(page, 'Engine').locator('header').click({ modifiers: ['Shift'] })
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2)
  const before = (await saved(page)).layout
  const box = (await block(page, 'Car').locator('header').boundingBox())!
  await page.mouse.move(box.x + 70, box.y + 12)
  await page.mouse.down()
  await page.mouse.move(box.x + 70, box.y + 132, { steps: 6 })
  await page.mouse.up()
  const after = (await saved(page)).layout
  const shift = (id: string) => after[id].y - before[id].y
  expect(shift('id-Car')).toBeGreaterThan(40)
  expect(shift('id-Engine')).toBe(shift('id-Car'))
  await page.keyboard.press('ArrowRight')
  expect((await saved(page)).layout['id-Car'].x).toBe(after['id-Car'].x + 20)
  await page.keyboard.press('Delete')
  await confirmDialog(page).getByRole('button', { name: 'Delete code' }).click()
  await expect(page.locator('.block')).toHaveCount(0)
})

test('Enter in a row opens the question without answering it', async ({ page }) => {
  await open(page, { 'A.java': 'abstract class A {\n    int f() {\n        return 1;\n    }\n}\n' })
  await block(page, 'A').getByText('~ f(): int').dblclick()
  await page.getByTitle('Abstract', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Edit method' }).press('Enter')
  await page.waitForTimeout(300)
  await expect(confirmDialog(page)).toContainText('Delete the body of "f"?')
  expect(await code(page, 'A.java')).toContain('return 1;')
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('textbox', { name: 'Edit method' })).toBeVisible()
})
