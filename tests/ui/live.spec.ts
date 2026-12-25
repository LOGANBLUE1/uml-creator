import { expect, test, type Page } from '@playwright/test'
import { block, code, open, positions, saved } from './helpers'

const problems = (page: Page) => page.getByRole('region', { name: 'Problems', exact: true })
const bar = (page: Page) => page.locator('.live-bar')
const FILES = {
  'Car.java': 'package shop;\n\npublic class Car {\n    int speed() { return 1; }\n}\n',
  'Main.java': 'package shop;\n\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println(new Car().speed());\n    }\n}\n',
}

test('shows compile errors while typing and jumps to them', async ({ page }) => {
  await open(page, FILES)
  await expect(bar(page)).toHaveText('No problems', { timeout: 15_000 })
  await page.getByRole('tab', { name: 'Main.java' }).click()
  await page.locator('.view-line', { hasText: 'println' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' int n = "x"; Missing m;')
  await expect(bar(page)).toHaveText('2 errors')
  await expect(page.locator('.squiggly-error')).not.toHaveCount(0)
  await page.getByRole('tab', { name: 'Car.java' }).click()
  await bar(page).click()
  const list = problems(page).getByRole('button', { name: /Main.java:5/ })
  await expect(list).toHaveCount(2)
  await expect(list.last()).toContainText('class Missing')
  await list.first().click()
  await expect(page.getByRole('tab', { name: 'Main.java' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.monaco-editor.focused')).toBeVisible()
  // The mark follows the text and goes away with the mistake.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(bar(page)).toHaveText('No problems')
  await expect(page.locator('.squiggly-error')).toHaveCount(0)
})

test('calls missing library parts warnings, and can be turned off', async ({ page }) => {
  await open(page, { 'A.java': 'import javax.swing.JFrame;\n\nclass A {\n    int n;\n}\n' })
  await expect(bar(page)).toHaveText('1 warning', { timeout: 15_000 })
  await bar(page).click()
  await expect(problems(page)).toContainText('may be fine with a real JDK')
  await expect(page.locator('.squiggly-warning')).not.toHaveCount(0)
  await page.getByRole('button', { name: 'View', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Check code while typing' }).click()
  await expect(problems(page)).toHaveCount(0)
  await expect(page.locator('.squiggly-warning')).toHaveCount(0)
})

test('package frames follow, move and export their blocks', async ({ page }) => {
  await open(page, {
    'Car.java': 'package shop;\n\nclass Car {\n    Engine engine;\n}\n', 'Engine.java': 'package shop;\n\nclass Engine {\n}\n',
    'Tool.java': 'package shop.tools;\n\nclass Tool {\n}\n', 'User.java': 'package people;\n\nclass User {\n    Car car;\n}\n',
  })
  const frame = (name: string) => page.locator(`.frame[data-package="${name}"]`)
  const rect = async (name: string) => (await frame(name).boundingBox())!
  await expect(page.locator('.frame')).toHaveCount(3)
  // The first layout keeps packages apart.
  const [shop, people, tools] = [await rect('shop'), await rect('people'), await rect('shop.tools')]
  expect(shop.y + shop.height <= people.y || people.y + people.height <= shop.y || shop.x + shop.width <= people.x || people.x + people.width <= shop.x).toBe(true)
  expect(tools.x > shop.x && tools.y > shop.y && tools.x + tools.width < shop.x + shop.width && tools.y + tools.height < shop.y + shop.height).toBe(true)

  const before = await positions(page)
  const files = (await saved(page)).files
  const tab = (await frame('shop').locator('.frame-tab').boundingBox())!
  await page.mouse.move(tab.x + 15, tab.y + 8)
  await page.mouse.down()
  await page.mouse.move(tab.x + 75, tab.y + 48, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => positions(page)).not.toEqual(before)
  const after = await positions(page)
  expect(after.User).toBe(before.User)
  expect(['Car', 'Engine', 'Tool'].every((n) => after[n] !== before[n])).toBe(true)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => positions(page)).toEqual(before)

  // Into another frame: the frame grows, the code stays.
  const from = (await block(page, 'User').locator('header').boundingBox())!
  const to = (await block(page, 'Engine').boundingBox())!
  await page.mouse.move(from.x + 10, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(to.x + 30, to.y + 20, { steps: 5 })
  await page.mouse.up()
  expect((await saved(page)).files).toEqual(files)
  expect(await code(page, 'User.java')).toContain('package people;')
  await expect(frame('people')).toBeVisible()

  // A click picks the blocks, and the keyboard can do the same.
  await frame('shop.tools').getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)
  await page.keyboard.press('p')
  await expect(page.locator('.frame')).toHaveCount(0)
})

test('one package needs no frame until it is asked for', async ({ page }) => {
  await open(page, FILES)
  await expect(page.locator('.block')).toHaveCount(2)
  await expect(page.locator('.frame')).toHaveCount(0)
  await page.getByRole('button', { name: 'View', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Show package frames' }).click()
  await expect(page.locator('.frame')).toHaveCount(1)
})
