import { describe, expect, it } from 'vitest'
import { describe as text, isMissingLibrary, newProblems } from '../../src/run/errors'
import { files, javac, mainClass as main, run } from './java'

describe('running a program', () => {
  it('prints what several files produce, with packages and Unicode', async () => {
    const r = await run({
      'src/shop/Item.java': 'package shop;\npublic record Item(String name, double price) {}\n',
      'src/shop/Main.java': 'package shop;\nimport java.util.*;\nclass Main {\n  public static void main(String[] args) {\n    var items = List.of(new Item("thé", 2.5), new Item("😀", 1));\n    items.forEach(System.out::println);\n    System.out.print(String.format("%.2f", items.stream().mapToDouble(Item::price).sum()));\n  }\n}\n'.replace('class Main', 'public class Main'),
    })
    expect(r).toMatchObject({ problems: [], mains: ['shop.Main'], out: 'Item[name=thé, price=2.5]\nItem[name=😀, price=1.0]\n3.50', err: '', end: 'done' })
  })

  it('starts a main method in a class that is not public', async () => {
    expect((await run({ 'a.java': 'package p;\nclass Start { public static void main(String[] a) { System.out.println("ok"); } }' })).out).toBe('ok\n')
  })

  it('starts the main method that was chosen, also in a nested class', async () => {
    const two = {
      'A.java': 'public class A { public static void main(String[] a) { System.out.println("A"); }\n static class In { public static void main(String[] a) { System.out.println("In"); } } }',
      'B.java': 'public class B { public static void main(String[] a) { System.out.println("B"); } }',
    }
    const first = await run(two)
    expect(first.mains).toEqual(['A', 'A.In', 'B'])
    expect(first.out).toBe('A\n')
    expect((await run(two, { main: 'B' })).out).toBe('B\n')
    expect((await run(two, { main: 'A.In' })).out).toBe('In\n')
  })

  it('reads the input', async () => {
    const r = await run(main('Scanner in = new Scanner(System.in); int n = in.nextInt(); in.nextLine(); System.out.println(n * 2 + in.nextLine());'), { input: '21\nabc' })
    expect(r.out).toBe('42abc\n')
  })

  it('reports compile errors with their place and no main method', async () => {
    const bad = main('int n = "a";')
    const r = await run(bad)
    expect(r.end).toBe('not built')
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0]).toMatchObject({ file: 'Main.java', line: 5 })
    expect(bad['Main.java'].slice(r.problems[0].start, r.problems[0].end)).toBe('"a"')
    expect(await run({ 'A.java': 'class A {}' })).toMatchObject({ problems: [], mains: [], end: 'not built' })
  })

  it('refuses two files with the same name', async () => {
    const r = await run({ 'a/A.java': 'package a; public class A {}', 'b/A.java': 'package b; public class A {}' })
    expect(r.problems[0].message).toContain('two files called A.java')
  })
})

describe('errors after an edit', () => {
  const check = async (s: Record<string, string>) => (await javac).check(files(s))
  const animal = { 'Animal.java': 'public class Animal { public void speak() {} }' }

  it('finds an @Override that lost its parent', async () => {
    const before = await check({ ...animal, 'Dog.java': 'public class Dog extends Animal {\n  @Override public void speak() {}\n}' })
    const after = await check({ ...animal, 'Dog.java': 'public class Dog {\n  @Override public void speak() {}\n}' })
    expect(before).toEqual([])
    expect(newProblems(before, after).map(text)).toEqual(['Dog.java:2: method does not override or implement a method from a supertype'])
  })

  it('is not confused by a wildcard import in a file without a package', async () => {
    const car = { 'Car.java': 'package shop; public class Car {}' }
    const after = await check({ ...car, 'Main.java': 'import shop.*; class Main { Car c; }' })
    expect(after.length).toBeGreaterThan(0)
    expect(newProblems([], after)).toEqual([])
  })

  it('ignores errors that only moved, and shortens a missing symbol', async () => {
    const before = await check({ 'A.java': 'class A { B b; }' })
    const after = await check({ 'A.java': 'class A {\n C c;\n B b; }' })
    expect(newProblems(before, await check({ 'A.java': '\n\nclass A { B b; }' }))).toEqual([])
    expect(newProblems(before, after).map(text)).toEqual(['A.java:2: cannot find symbol: class C'])
  })

  it('does not blame the code for classes the browser library lacks', async () => {
    const problems = [
      ...(await check({ 'A.java': 'import java.util.concurrent.Executors;\nimport javax.swing.JFrame;\nclass A {}' })),
      ...(await check({ 'A.java': 'class A { void f() { System.exit(1); } }' })),
    ]
    expect(problems).toHaveLength(3)
    expect(problems.filter((p) => !isMissingLibrary(p))).toEqual([])
  })
})
