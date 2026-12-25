/** Serves a build with the headers from vercel.json, so what is tested here is what Vercel sends. `node build/serve.ts [folder] [port]` */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const [dir = 'dist', port = '4173'] = process.argv.slice(2)
const { headers: rules } = JSON.parse(readFileSync(join(import.meta.dirname, '../vercel.json'), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[]
}
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
}

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url!, 'http://x').pathname)
  for (const { source, headers } of rules) {
    if (new RegExp(`^${source}$`).test(path)) for (const { key, value } of headers) response.setHeader(key, value)
  }
  const file = join(dir, normalize(path).endsWith('/') ? join(normalize(path), 'index.html') : normalize(path))
  if (!existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404, { 'Cache-Control': 'no-store' }).end('Not found')
    return
  }
  response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
  response.end(readFileSync(file))
}).listen(Number(port), () => console.log(`http://localhost:${port}`))
