import { describe, expect, it } from 'vitest'
import { exportFiles, importFolder, planExport, safeName, writeFiles, type FileHandle, type FolderHandle } from '../../src/export/folder'
import { packageOf, pathOf } from '../../src/java/folders'
import { projectOf } from './helpers'

type Disk = { [name: string]: string | Disk }
const failure = (name: string) => Object.assign(new Error(name), { name })

/** A folder on disk, as the browser hands it out. */
function folder(name: string, disk: Disk, locked: string[] = []): FolderHandle {
  const file = (key: string): FileHandle => ({
    kind: 'file', name: key,
    getFile: async () => ({ text: async () => disk[key] as string }),
    createWritable: async () => {
      if (locked.includes(key)) throw failure('NotAllowedError')
      let text = ''
      return { write: async (t) => { text += t }, close: async () => { disk[key] = text } }
    },
  })
  return {
    kind: 'directory', name,
    getDirectoryHandle: async (key, options) => {
      if (disk[key] === undefined && !options?.create) throw failure('NotFoundError')
      if (typeof disk[key] === 'string') throw failure('TypeMismatchError')
      return folder(key, (disk[key] ??= {}) as Disk, locked)
    },
    getFileHandle: async (key, options) => {
      if (disk[key] === undefined && !options?.create) throw failure('NotFoundError')
      if (typeof disk[key] === 'object') throw failure('TypeMismatchError')
      disk[key] ??= ''
      return file(key)
    },
    async *values() { for (const key of Object.keys(disk)) yield typeof disk[key] === 'string' ? file(key) : folder(key, disk[key] as Disk, locked) },
  }
}
const flat = (disk: Disk, path = ''): Record<string, string> => Object.assign({}, ...Object.entries(disk).map(([k, v]) =>
  typeof v === 'string' ? { [path + k]: v } : flat(v, `${path}${k}/`)))
const chosen = (files: Record<string, string>) => importFolder(Object.entries(files).map(([path, t]) => ({ path, text: async () => t })))

const SHOP = {
  'Main.java': 'class Main {}\n', 'Car.java': 'package shop;\r\n// é 😀\r\nclass Car {}\r\n', 'Tool.java': 'package shop.build;\nclass Tool {}',
  'Info.java': 'package shop.target.out;\nclass Info {', 'package-info.java': 'package shop;\n',
}

describe('exporting to a folder', () => {
  it('comes back the same', async () => {
    const p = projectOf(SHOP)
    const disk: Disk = {}
    const { written, failed } = await writeFiles(folder('Desktop', disk), 'My shop', exportFiles(p))
    expect([written.length, failed]).toEqual([5, []])
    expect(Object.keys(flat(disk)).sort()).toEqual(['My shop/Main.java', 'My shop/shop/Car.java', 'My shop/shop/build/Tool.java', 'My shop/shop/package-info.java', 'My shop/shop/target/out/Info.java'])
    const back = await chosen(flat(disk))
    const view = (files: typeof p.files) => files.map((f) => [pathOf(f.name, packageOf(f)), f.text]).sort()
    expect(view(back.project.files)).toEqual(view(p.files))
    expect(back).toMatchObject({ name: 'My shop', read: 5, skipped: 0, misplaced: [], renamed: [] })
  })

  it('compares before it writes, and never touches other files', async () => {
    const disk: Disk = { p: { 'Main.java': SHOP['Main.java'], 'Old.java': 'class Old {}', 'notes.txt': 'x', shop: { 'Car.java': 'mine' } } }
    const root = folder('Desktop', disk)
    const before = structuredClone(disk)
    const plan = await planExport(root, 'p', exportFiles(projectOf(SHOP)))
    expect(disk).toEqual(before)
    expect(plan.same).toEqual(['Main.java'])
    expect(plan.changed.map((f) => f.name)).toEqual(['shop/Car.java'])
    expect(plan.fresh).toHaveLength(3)
    expect(plan.extra).toEqual(['Old.java'])
    await writeFiles(root, 'p', [...plan.fresh, ...plan.changed])
    expect(flat(disk)).toMatchObject({ 'p/Old.java': 'class Old {}', 'p/notes.txt': 'x', 'p/shop/Car.java': SHOP['Car.java'] })
  })

  it('says which files failed and writes the rest', async () => {
    const disk: Disk = { p: { shop: { build: 'a file' } } }
    const root = folder('Desktop', disk, ['Car.java'])
    const files = exportFiles(projectOf(SHOP))
    expect((await planExport(root, 'p', files)).failed).toEqual([{ name: 'shop/build/Tool.java', reason: 'a folder and a file have the same name' }])
    const { written, failed } = await writeFiles(root, 'p', files)
    expect(failed).toEqual([{ name: 'shop/Car.java', reason: 'no permission' }, { name: 'shop/build/Tool.java', reason: 'a folder and a file have the same name' }])
    expect(written).toHaveLength(3)
  })

  it('stays inside the chosen folder and keeps every file', () => {
    const names = (files: Record<string, string>) => exportFiles(projectOf(files)).map((f) => f.name)
    expect(names({ '../../etc/A.java': 'class A {}', '/B.java': 'class B {}', '..\\C.java': 'class C {}', 'a:b?.java': 'class D {}' })).toEqual(['etc/A.java', 'B.java', 'C.java', 'a_b_.java'])
    expect(names({ 'A.java': 'package a; class A {}', 'a/A.java': 'package a; class B {}', 'a/a.java': 'package a; class C {}' })).toEqual(['a/A.java', 'a/A2.java', 'a/a3.java'])
    expect(['../x', '..', ' a. ', 'Shop: "1"'].map(safeName)).toEqual(['_x', 'project', 'a', 'Shop_ _1_'])
  })
})

describe('importing a folder', () => {
  it('reads Java from any source root and skips what tools made', async () => {
    const out = await chosen({
      'app/src/main/java/shop/Car.java': 'package shop; class Car {}', 'app/src/main/java/Main.java': 'class Main {}', 'app/lib/shop/Extra.java': 'package shop; class Extra {}',
      'app/build/generated/shop/Gen.java': 'package shop; class Gen {}', 'app/target/X.java': 'class X {}', 'app/node_modules/x/Y.java': 'class Y {}',
      'app/.git/Z.java': 'class Z {}', 'app/README.md': '#',
    })
    expect(out.project.files.map((f) => f.name)).toEqual(['Extra.java', 'Main.java', 'Car.java'])
    expect(out).toMatchObject({ name: 'app', read: 3, skipped: 5, misplaced: [] })
  })

  it('believes the package line, and says where the folder disagrees', async () => {
    const out = await chosen({ 'app/x/A.java': 'package y.z; class A {}', 'app/util/B.java': 'class B {}', 'app/src/y/C.java': 'package y; class C {}', 'app/test/y/C.java': 'package y; class C {}' })
    expect(out.misplaced).toEqual(['util/B.java', 'x/A.java'])
    expect(out.renamed).toEqual(['test/y/C.java as C2.java'])
    expect(out.project.files.map((f) => pathOf(f.name, packageOf(f))).sort()).toEqual(['B.java', 'y/C.java', 'y/C2.java', 'y/z/A.java'])
  })
})
