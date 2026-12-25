/**
 * Keeps one whole version of the app in this browser, so it starts without a connection.
 * The build fills in VERSION, FILES and ENTRY. Saved projects are in local storage, which this never touches.
 */
const VERSION = '__VERSION__'
const FILES = __FILES__
const ENTRY = '__ENTRY__'
const PREFIX = 'uml-creator-'
const CACHE = PREFIX + VERSION
const at = (file) => new URL(file, self.registration.scope).href

self.addEventListener('install', (event) => event.waitUntil(fill()))

async function fill() {
  const cache = await caches.open(CACHE)
  try {
    await Promise.all(FILES.map(async (file) => {
      const url = at(file)
      // A name with a hash always has the same content, so an older version's copy is as good as a new download.
      const known = file.startsWith('assets/') && await caches.match(url)
      const response = known || await fetch(url, { cache: file.startsWith('assets/') ? 'default' : 'reload' })
      if (!response.ok) throw new Error(`${file}: ${response.status}`)
      // The server may already have a newer page. Mixing it with these files would break the app.
      if (file === 'index.html' && !(await response.clone().text()).includes(ENTRY)) throw new Error('The page belongs to another version')
      await cache.put(url, response)
    }))
  } catch (error) {
    await caches.delete(CACHE)
    throw error
  }
}

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('message', (event) => {
  if (event.data === 'activate') event.waitUntil(self.skipWaiting())
  if (event.data === 'tidy') event.waitUntil(tidy())
})

/** Other tabs may still run an older version and load parts of it later, so old files go when only one tab is left. */
async function tidy() {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (pages.length > 1 || self.registration.waiting || self.registration.installing) return
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name)
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  const page = request.mode === 'navigate' && [at(''), at('index.html')].includes(url.origin + url.pathname)
  event.respondWith(answer(request, page ? at('index.html') : url.origin + url.pathname))
})

async function answer(request, key) {
  const cache = await caches.open(CACHE)
  return (await cache.match(key)) || (await caches.match(key)) || fetch(request)
}
