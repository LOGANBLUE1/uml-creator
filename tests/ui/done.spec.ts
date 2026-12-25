/** The acceptance list from the specification, driven through the real interface. */
import { expect, test } from '@playwright/test'
import { block, code, connect, line, lines, open, openTab, pick, positions, retypeFile } from './helpers'

test('typing a composition draws a filled diamond at the owner', async ({ page }) => {
  await open(page, { 'Engine.java': 'class Engine { }', 'Car.java': '' })
  await openTab(page, 'Car.java')
  await page.keyboard.type('class Car { private Engine engine = new Engine(); }')
  await expect(line(page, 'composition')).toHaveAttribute('data-symbol', 'filled-diamond', { timeout: 1000 })
  // The diamond touches Car, not Engine.
  const diamond = (await line(page, 'composition').locator('.symbol').boundingBox())!
  const car = (await block(page, 'Car').boundingBox())!
  const near = (a: number, b: number) => Math.abs(a - b) < 4
  expect(
    near(diamond.x, car.x + car.width) || near(diamond.x + diamond.width, car.x) || near(diamond.y, car.y + car.height) || near(diamond.y + diamond.height, car.y),
  ).toBe(true)
})

test('taking the part through the constructor makes the diamond hollow and moves nothing', async ({ page }) => {
  await open(page, { 'Car.java': 'class Car { private Engine engine = new Engine(); }', 'Engine.java': 'class Engine { }', 'Other.java': 'class Other { }' })
  await expect(line(page, 'composition')).toBeVisible()
  const before = await positions(page)
  await openTab(page, 'Car.java')
  await retypeFile(page, 'class Car { private Engine engine; Car(Engine engine) { this.engine = engine; } }', 15)
  await expect(line(page, 'aggregation')).toHaveAttribute('data-symbol', 'hollow-diamond')
  await expect(lines(page)).toHaveCount(1)
  expect(await positions(page)).toEqual(before)
})

test('drawing inheritance adds extends and nothing else', async ({ page }) => {
  const dog = '/** Good dog. */\npublic class Dog {\n\tint  age;   // odd   spacing\n\n    void bark( ) { /* woof */ }\n}\n'
  await open(page, { 'Dog.java': dog, 'Animal.java': 'public class Animal {\n}\n' })
  await connect(page, 'Dog', 'Animal')
  await pick(page, 'Inheritance')
  await expect(line(page, 'inheritance')).toHaveAttribute('data-symbol', 'triangle')
  expect(await code(page, 'Dog.java')).toBe(dog.replace('class Dog', 'class Dog extends Animal'))
  expect(await code(page, 'Animal.java')).toBe('public class Animal {\n}\n')
})

test('half-typed code never clears the diagram', async ({ page }) => {
  await open(page, {
    'Car.java': 'public class Car extends Vehicle {\n    private Engine engine = new Engine();\n}\n\nclass Wheel { }\n',
    'Engine.java': 'class Engine { }', 'Vehicle.java': 'class Vehicle { }',
  })
  const before = await positions(page)
  await openTab(page, 'Car.java')
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  // Slow enough for every state in between to be parsed and drawn.
  for (const chunk of ['\n', 'private Li', 'st<Wh', 'eel> whe', 'els = new Arr', 'ayList<', '>(', ')', ';', '\nvoid go(', ') {', ' if (', 'x']) {
    await page.keyboard.type(chunk)
    await page.waitForTimeout(220)
    expect(await positions(page), `after ${chunk}`).toEqual(before)
    await expect(line(page, 'composition').first()).toBeVisible()
    await expect(line(page, 'inheritance')).toBeVisible()
  }
  await expect(page.locator('.stale-badge').first()).toBeVisible()
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Delete')
  await page.keyboard.type('}}} class { " /*')
  await page.waitForTimeout(400)
  expect(Object.keys(await positions(page)).sort()).toEqual(Object.keys(before).sort())
})
