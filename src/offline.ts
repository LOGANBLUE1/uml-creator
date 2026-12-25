/** Works without a connection after the first visit, and offers new versions without forcing them. */
import { flushTyping, saveNow, toast, useStore } from './store'

let registration: ServiceWorkerRegistration | undefined
let reloading = false

const offer = () => useStore.setState({ update: true })

function watch(worker: ServiceWorker | null) {
  // Without a controller this is the first visit, so there is nothing older to replace.
  const first = !navigator.serviceWorker.controller
  worker?.addEventListener('statechange', () => {
    if (worker.state === 'installed' && !first) offer()
    if (worker.state === 'activated' && first) toast('The app is stored in this browser now, so it also works offline.')
  })
}

export async function startOffline() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  let had = !!navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) location.reload()
    // Another tab took the new version. This one goes on with its own files until it is reloaded.
    else if (had) offer()
    had = true
  })
  try {
    registration = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' })
  } catch {
    // Private windows and strict settings can forbid it. The app itself needs none of this.
    return
  }
  if (!registration) return
  if (registration.waiting && had) offer()
  else registration.active?.postMessage('tidy')
  if (registration.installing) watch(registration.installing)
  registration.addEventListener('updatefound', () => watch(registration!.installing))
  let checked = Date.now()
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - checked < 3_600_000) return
    checked = Date.now()
    registration!.update().catch(() => {})
  })
}

/** Only on the user's request, and never when something would be lost. */
export function takeUpdate() {
  flushTyping()
  if (!saveNow()) {
    toast('The update has to wait, because your last changes are not saved. Export the project as JSON first, or free some storage.', 'error')
    return
  }
  const waiting = registration?.waiting
  if (!waiting) {
    location.reload()
    return
  }
  reloading = true
  waiting.postMessage('activate')
}
