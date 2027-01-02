// The dashboard's service worker: what lets it be installed as an app, open without a
// connection, and show notifications while no tab is open. Served at /sw.js by
// src/parts/pocket.ts, so it covers the whole dashboard. docs/phone-and-voice.md says what it does.
//
//   offline     The page and its files are kept as they were last loaded. Online, the network
//               always wins (the page is never older than the server); offline, the kept copy
//               opens, and says it is offline. The API is never kept: its answers are live data.
//   push        A push holds only a short title and the id of a notice. The text is fetched from
//               the dashboard with the owner's key (the browser sends the cookie), so the push
//               service never sees it. If that fails, the title shows with a fixed line.
//   click       Opens the dashboard at the right view, or focuses a tab that is already open.
//               A button on the notification (Approve, Do it) answers the card from where it is.
//
// To change what is kept offline, change SHELL. Bump VERSION when the way things are kept changes.

const VERSION = 'v1'
const CACHE = `assistant-shell-${VERSION}`
/** Kept at install, so the first offline start works. Everything else under /web/ is kept as it is loaded. */
const SHELL = ['/', '/web/app.js', '/web/style.css', '/web/theme.js', '/web/icon.svg']

self.addEventListener('install', (event) => {
  // A failed fetch (signed out, say) must not stop the worker from installing: it keeps files as they load later.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(SHELL.map((path) => fetch(path, { cache: 'no-store' }).then((res) => (res.ok ? cache.put(path, res) : undefined)).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith('assistant-shell-') && name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

// The sentences this worker shows. src/parts/pocket.ts fills in the line below with the wording in
// force for the home (words.json, "pocket.*") when it serves this file; these are the defaults.
const WORDS = /* words */ { name: 'Assistant', 'offline-title': 'No connection', 'offline-text': 'The assistant cannot be reached from here right now. It keeps working on its own; open this again when you are back online.' }

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Shown when the page was never kept and there is no connection. Plain, with nothing to load. */
const OFFLINE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(WORDS['offline-title'])}</title>
<style>:root { color-scheme: light dark } body { font: 16px/1.5 system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; background: #f6f5f2; color: #1d1c1a }
@media (prefers-color-scheme: dark) { body { background: #111312; color: #e8eae8 } } main { max-width: 26em; padding: 24px; text-align: center } h1 { font-size: 20px }</style>
<main><h1>${escape(WORDS['offline-title'])}</h1><p>${escape(WORDS['offline-text'])}</p></main>`

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const page = request.mode === 'navigate'
  // Only the page and its files are kept. The API, the live stream and this worker itself always go to the network.
  if (!page && !url.pathname.startsWith('/web/')) return
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone()
          caches.open(CACHE).then((cache) => cache.put(page ? '/' : request, copy))
        }
        return res
      })
      .catch(async () => {
        const kept = await caches.match(page ? '/' : request)
        if (kept) return kept
        return page ? new Response(OFFLINE, { headers: { 'content-type': 'text/html; charset=utf-8' } }) : Response.error()
      }),
  )
})

// --- notifications -------------------------------------------------------------------------------

/** The text of a notice, from the dashboard, within a few seconds or not at all. */
async function noticeText(id) {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), 4000)
  try {
    const res = await fetch(`/api/webpush/notices/${encodeURIComponent(id)}`, { credentials: 'same-origin', signal: stop.signal, cache: 'no-store' })
    if (!res.ok) return undefined
    return await res.json()
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title = typeof data.t === 'string' && data.t ? data.t : WORDS.name
  event.waitUntil(
    (async () => {
      const notice = data.id ? await noticeText(data.id) : undefined
      const text = notice?.text ? String(notice.text) : String(data.b ?? '')
      const most = typeof Notification !== 'undefined' && Notification.maxActions ? Notification.maxActions : 2
      const actions = (Array.isArray(data.a) ? data.a : []).slice(0, most).map((a) => ({ action: String(a.id), title: String(a.label) }))
      await self.registration.showNotification(title, {
        body: text.length > 600 ? `${text.slice(0, 600)}…` : text,
        tag: data.id || undefined,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { id: data.id, url: typeof data.u === 'string' && data.u.startsWith('/') ? data.u : '/' },
        actions,
        // A card waits for an answer, so it stays until it is pressed or swiped away.
        requireInteraction: actions.length > 0 || data.k === 'urgent',
      })
    })(),
  )
})

/** Focus a tab of the dashboard that is open, on this view, or open one. */
async function openView(url) {
  const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const tab of tabs) {
    if (new URL(tab.url).origin !== self.location.origin) continue
    await tab.focus()
    if ('navigate' in tab) await tab.navigate(url).catch(() => undefined)
    return
  }
  await self.clients.openWindow(url)
}

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification
  const { id, url } = notification.data ?? {}
  notification.close()
  if (!event.action || !id) {
    event.waitUntil(openView(url || '/'))
    return
  }
  // A button: answer from here, and say how it went. If it cannot be done here, open the card.
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch(`/api/webpush/notices/${encodeURIComponent(id)}/act`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: event.action }) })
        const answer = res.ok ? await res.json() : undefined
        if (!answer) return openView(url || '/')
        await self.registration.showNotification(notification.title, { body: String(answer.text ?? ''), tag: id, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url }, silent: true })
      } catch {
        await openView(url || '/')
      }
    })(),
  )
})

// The browser renewed the subscription by itself: hand the new one to the dashboard, or notifications would stop.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const key = event.oldSubscription?.options?.applicationServerKey
      const subscription = event.newSubscription ?? (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null)
      if (!subscription) return
      await fetch('/api/webpush/devices', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: subscription.toJSON(), label: '' }) })
    })().catch(() => undefined),
  )
})
