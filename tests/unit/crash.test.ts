import { describe, expect, it } from 'vitest'
import { mainClass as main, run } from './java'

describe('how programs end', () => {
  it('prints an uncaught exception with its line, also after a sleep', async () => {
    const r = await run(main('System.out.println("before");\nThread.sleep(5);\nthrow new IllegalStateException("bad");'))
    expect(r.out).toBe('before\n')
    expect(r.err).toContain('Exception in thread "main" java.lang.IllegalStateException: bad\n\tat Main.main(Main.java:7)')
    expect(r.end).toBe('done')
  })

  it.each([
    ['NullPointerException', 'String s = args.length == 0 ? null : ""; System.out.println(s.length());'],
    ['ArrayIndexOutOfBoundsException', 'int[] n = new int[2]; System.out.println(n[args.length + 5]);'],
    ['StackOverflowError', 'System.out.println(down(1));'],
  ])('names the browser error as %s', async (name, body) => {
    for (const sleep of ['', 'Thread.sleep(1); ']) {
      const r = await run(main(`System.out.println("x"); ${sleep}${body}`))
      expect(r).toMatchObject({ out: 'x\n', end: 'crashed' })
      expect(r.err).toContain(`Exception in thread "main" java.lang.${name}\n\tat Main.`)
    }
  })

  it('waits for threads that outlive main', async () => {
    const r = await run(main('new Thread(() -> { try { Thread.sleep(30); } catch (InterruptedException e) {} System.out.println("late"); }).start(); System.out.println("main");'))
    expect(r).toMatchObject({ out: 'main\nlate\n', end: 'done' })
  })

  it('notices a program that waits for nothing', async () => {
    expect((await run(main('Object o = new Object(); synchronized (o) { o.wait(); }'))).end).toBe('stuck')
  })

  it('says so when a program uses files', async () => {
    const r = await run(main('System.out.println(new java.io.File("x").exists()); new java.io.FileReader("x").read();'))
    expect(r.err).toContain('no files to read or write')
  })

  it('stops counting at the output limit', async () => {
    const r = await run(main('for (int i = 0; i < 5000; i++) System.out.println("line");'), { limit: 1000 })
    expect(r.end).toBe('flooded')
    expect(r.out.length).toBe(1000)
  })
})
