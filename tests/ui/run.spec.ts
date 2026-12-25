import { expect, test, type Page } from '@playwright/test'
import { block, clickLine, code, confirmDialog, connect, open, pick, retypeFile, toast } from './helpers'

const MAIN = 'import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Dog dog = new Dog();\n        dog.speak();\n        System.out.println("Hi " + new Scanner(System.in).nextLine());\n        System.err.println("careful");\n    }\n}\n'
const DOG = 'public class Dog extends Animal {\n    @Override\n    public void speak() {\n        System.out.println("Woof");\n    }\n}\n'
const ANIMAL = 'public abstract class Animal {\n    public abstract void speak();\n}\n'
const PETS = { 'Main.java': MAIN, 'Dog.java': DOG, 'Animal.java': ANIMAL }

const output = (page: Page) => page.getByRole('region', { name: 'Output' })
const log = (page: Page) => output(page).getByLabel('Program output')
const status = (page: Page) => output(page).getByRole('status')
const start = (page: Page) => page.locator('.toolbar').getByRole('button', { name: 'Run', exact: true }).click()
const loop = (body: string) => ({ 'Main.java': `public class Main {\n    public static void main(String[] args) throws Exception {\n${body}\n    }\n}\n` })

test('compiles the project, runs it with input and shows what it prints', async ({ page }) => {
  await open(page, PETS)
  await start(page)
  await expect(status(page)).toHaveText(/^Ended with an error|^Finished/, { timeout: 30_000 })
  await expect(log(page)).toContainText('NoSuchElementException')
  await output(page).getByLabel('Input for System.in').fill('Ada')
  await output(page).getByRole('button', { name: 'Run again' }).click()
  await expect(log(page)).toHaveText('Woof\nHi Ada\ncareful\n')
  await expect(log(page).locator('.is-err')).toHaveText('careful\n')
  await expect(status(page)).toHaveText(/^Finished after/)
})

test('runs code that was just typed, with the keyboard', async ({ page }) => {
  await open(page, loop('        System.out.println(1);'))
  await retypeFile(page, loop('        System.out.println(6 * 7);')['Main.java'].replaceAll('\n', ''))
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(log(page)).toHaveText('42\n', { timeout: 30_000 })
})

test('lists compile errors, underlines them and jumps to them', async ({ page }) => {
  await open(page, { ...PETS, 'Dog.java': DOG.replace('"Woof"', 'word') })
  await start(page)
  await expect(status(page)).toHaveText('1 compile error', { timeout: 30_000 })
  await log(page).getByRole('button', { name: 'Dog.java:4: cannot find symbol: variable word' }).click()
  await expect(page.getByRole('tab', { name: 'Dog.java' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.squiggly-error')).toHaveCount(1)
  // The cursor is in front of the wrong word.
  await page.keyboard.type('"Bark"); // ')
  await expect(page.locator('.squiggly-error')).toHaveCount(0)
  expect(await code(page, 'Dog.java')).toContain('println("Bark"); // word);')
})

test('stops an endless loop and runs again', async ({ page }) => {
  await open(page, loop('        System.out.println("start");\n        while (true) {}'))
  await start(page)
  await expect(log(page)).toHaveText('start\n', { timeout: 30_000 })
  await expect(status(page)).toHaveText('Running…')
  await output(page).getByRole('button', { name: 'Stop' }).click()
  await expect(status(page)).toHaveText('Stopped')
  await output(page).getByRole('button', { name: 'Run again' }).click()
  await expect(status(page)).toHaveText('Running…', { timeout: 30_000 })
  await expect(log(page)).toHaveText('start\n')
})

test('survives a program that never stops printing', async ({ page }) => {
  await open(page, loop('        while (true) System.out.println("again and again");'))
  await start(page)
  await expect(status(page)).toContainText('printed more than 500,000 characters', { timeout: 30_000 })
  await expect(block(page, 'Main')).toBeVisible()
})

test('offers a main class when there is none, and a choice when there are several', async ({ page }) => {
  await open(page, { 'Animal.java': ANIMAL })
  await start(page)
  await output(page).getByRole('button', { name: 'Add a main class and run it' }).click({ timeout: 30_000 })
  await expect(log(page)).toHaveText('Hello\n', { timeout: 30_000 })
  await expect(block(page, 'Main')).toBeVisible()
  await expect(output(page).getByLabel('Class to start')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add file' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('public class NewClass { public static void main(String[] a) { System.out.println("Second"); } }')
  await output(page).getByRole('button', { name: 'Run again' }).click()
  await output(page).getByLabel('Class to start').selectOption('NewClass', { timeout: 30_000 })
  await output(page).getByRole('button', { name: 'Run again' }).click()
  await expect(log(page)).toHaveText('Second\n', { timeout: 30_000 })
})

test('asks before removing extends leaves a stray @Override', async ({ page }) => {
  await open(page, PETS, { Main: { x: 0, y: 0 }, Dog: { x: 0, y: 300 }, Animal: { x: 500, y: 300 } })
  const remove = async () => {
    await clickLine(page, 'inheritance')
    await page.getByRole('button', { name: 'Delete line' }).click()
    await expect(confirmDialog(page).locator('li')).toHaveText(['Dog.java:2: method does not override or implement a method from a supertype'], { timeout: 30_000 })
  }
  await remove()
  await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(await code(page, 'Dog.java')).toBe(DOG)
  await page.keyboard.press('Escape')
  await remove()
  await confirmDialog(page).locator('.danger').click()
  expect(await code(page, 'Dog.java')).toBe(DOG.replace(' extends Animal', ''))
  await page.waitForTimeout(500)
  await expect(confirmDialog(page)).toHaveCount(0)
})

test('lists the errors in the question about deleting code', async ({ page }) => {
  await open(page, PETS)
  await page.waitForTimeout(1500)
  await block(page, 'Dog').locator('header').click()
  await page.keyboard.press('Delete')
  await expect(confirmDialog(page)).toContainText('Delete Dog?')
  await expect(confirmDialog(page).locator('li')).toHaveText(['Main.java:5: cannot find symbol: class Dog', 'Main.java:5: cannot find symbol: class Dog'], { timeout: 30_000 })
  await confirmDialog(page).getByRole('button', { name: 'Delete code' }).click()
  await expect(block(page, 'Dog')).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(confirmDialog(page)).toHaveCount(0)
})

test('says nothing about edits that compile, and mentions a generic parent without types', async ({ page }) => {
  await open(page, { 'Box.java': 'public class Box<T> {\n}\n', 'Cup.java': 'public class Cup {\n}\n' }, { Box: { x: 500, y: 0 }, Cup: { x: 0, y: 0 } })
  await page.waitForTimeout(1500)
  await connect(page, 'Cup', 'Box')
  await pick(page, 'Inheritance')
  await expect(toast(page)).toContainText('Box is generic')
  await page.waitForTimeout(700)
  await expect(confirmDialog(page)).toHaveCount(0)
})

test('warns about an edit that does not compile, which can be undone or kept', async ({ page }) => {
  await open(page, { 'Cup.java': 'public class Cup {\n}\n' })
  const addLid = async () => {
    await block(page, 'Cup').locator('header').click()
    await page.getByRole('button', { name: '+ Field' }).click()
    await page.getByRole('textbox', { name: 'New field' }).fill('- lid: Lid')
    await page.keyboard.press('Enter')
    await expect(confirmDialog(page)).toContainText('Cup.java:2: cannot find symbol: class Lid', { timeout: 30_000 })
  }
  await addLid()
  await confirmDialog(page).getByRole('button', { name: 'Undo the edit' }).click()
  await expect(block(page, 'Cup')).not.toContainText('lid')
  expect(await code(page, 'Cup.java')).toBe('public class Cup {\n}\n')

  // Enter keeps the edit, and typing goes on in the next row.
  await addLid()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'New field' })).toBeFocused()
  await page.keyboard.type('- size: int')
  await page.keyboard.press('Enter')
  await expect(block(page, 'Cup')).toContainText('- size: int')
  expect(await code(page, 'Cup.java')).toContain('private Lid lid;')
})
