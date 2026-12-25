import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin } from 'vite'

const LICENCES = 'licenses.txt'

/** Writes the service worker, with the names of all files in this build. The dev server never has one. */
export function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    writeBundle(options) {
      const dir = options.dir!
      const files = (readdirSync(dir, { recursive: true }) as string[])
        .filter((f) => statSync(join(dir, f)).isFile() && !f.endsWith('sw.js') && !f.endsWith('.map'))
        .map((f) => f.split(sep).join('/')).sort()
      const hash = createHash('sha256')
      const template = readFileSync(join(import.meta.dirname, 'sw.js'), 'utf8')
      hash.update(template)
      for (const f of files) hash.update(f).update(readFileSync(join(dir, f)))
      const entry = /assets\/index-[\w-]+\.js/.exec(readFileSync(join(dir, 'index.html'), 'utf8'))?.[0]
      if (!entry) throw new Error('index.html has no main script')
      writeFileSync(join(dir, 'sw.js'), template
        .replace('__VERSION__', () => hash.digest('hex').slice(0, 16))
        .replace('__FILES__', () => JSON.stringify(files))
        .replace('__ENTRY__', () => entry))
    },
  }
}

interface Locked { version: string; license?: string; dev?: boolean; devOptional?: boolean; optional?: boolean }

const INTRO = `UML Creator uses the software below. Each part keeps its own licence.

The Java compiler (compiler-*.wasm and compile-classlib-*.bin in the assets folder) contains javac and the Java class
library from OpenJDK, under the GNU General Public License, version 2, with the Classpath Exception. It is used unchanged,
as published in the npm package @live-codes/java-wasm. It comes without any warranty. Where to get its source, and the
full licence, are in the section "@live-codes/java-wasm".

elkjs is used unchanged under the Eclipse Public License 2.0. Its source is at https://github.com/kieler/elkjs.
DOMPurify is used under the Apache License 2.0, and JSZip under the MIT licence.
The icon font in Monaco (codicon-*.ttf) is by Microsoft, under Creative Commons Attribution 4.0:
https://github.com/microsoft/vscode-codicons
`

/** The licence texts of everything that ends up in the app. */
export function licenceText(root: string): string {
  const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, Locked> }
  const parts = [INTRO]
  const add = (title: string, texts: string[]) => parts.push(`${'='.repeat(80)}\n${title}\n${'='.repeat(80)}\n\n${texts.map((t) => t.trim()).join('\n\n')}\n`)
  add('Java grammar for tree-sitter (MIT)', [readFileSync(join(root, 'src/java/grammar/LICENSE'), 'utf8')])
  for (const [path, { version, license, dev, devOptional }] of Object.entries(packages)) {
    const dir = join(root, path)
    // Types are gone after the build.
    if (!path || dev || devOptional || path.includes('/@types/') || !existsSync(dir)) continue
    const texts = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|third-?party)/i.test(f)).map((f) => readFileSync(join(dir, f), 'utf8'))
    const { homepage, author } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    add(`${relative('node_modules', path)} ${version} (${license ?? 'see below'})`, texts.length
      ? texts
      : [`The package has no licence file. Licence: ${license}. Author: ${author?.name ?? author ?? 'see its page'}. ${homepage ?? ''}`])
  }
  return parts.join('\n')
}

export function licences(): Plugin {
  let root = ''
  return {
    name: 'licences',
    configResolved(config) {
      root = config.root
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: LICENCES, source: licenceText(root) })
    },
    configureServer(server) {
      server.middlewares.use(`/${LICENCES}`, (_, response) => {
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.end(licenceText(root))
      })
    },
  }
}
