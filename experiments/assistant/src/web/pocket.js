// The dashboard as an app on a phone or a computer, and notifications on this device.
// Loaded by index.html; the server side is src/parts/pocket.ts (the app) and
// src/parts/webpush.ts (notifications). docs/phone-and-voice.md is the owner's guide.
//
//   - Starts the service worker (/sw.js), which keeps the page for offline use and shows
//     notifications. Only where the browser allows one: https, or this machine itself.
//   - Offers to install the app: the browser's own prompt where there is one (Chrome, Edge),
//     the Share menu's "Add to Home Screen" on an iPhone.
//   - Turns notifications on for this device with one clear button: the browser asks for
//     permission, and the subscription goes to POST /api/webpush/devices.
//   - In an installed app that is signed out (an iPhone keeps an app's cookies apart from
//     Safari's), a field to paste the link with the key.
//
// pocketBlock() is the offer on Now; pocketSection() is the part of the voice and
// notifications panel (voice-chat.js) about this device. "Not now" is remembered per offer.

import { button, h, put } from './dom.js'
import { api, has, on } from './state.js'
import { confirmButton, toast } from './ui.js'

const DISMISSED = 'assistant:pocket-dismissed'
const DEVICE = 'assistant:push-device'

// --- what this browser can do ----------------------------------------------------------------------

export const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const apple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const workers = () => 'serviceWorker' in navigator && window.isSecureContext
/** Web Push needs a worker, the Push API, and, on an iPhone, the app added to the home screen. */
export const pushable = () => workers() && 'PushManager' in window && 'Notification' in window
const pushOffered = () => has('GET', '/api/webpush')

/** "Chrome on Android": enough to tell devices apart in a list. */
export function deviceLabel(ua = navigator.userAgent) {
  const system = /android/i.test(ua) ? 'Android' : /iphone|ipod/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /mac os x/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : /cros/i.test(ua) ? 'ChromeOS' : /linux/i.test(ua) ? 'Linux' : 'a device'
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox\/|fxios/i.test(ua) ? 'Firefox' : /opr\//i.test(ua) ? 'Opera' : /chrome\/|crios/i.test(ua) ? 'Chrome' : /safari\//i.test(ua) ? 'Safari' : 'A browser'
  return `${browser} on ${system}${standalone() ? ', installed' : ''}`
}

const dismissed = () => {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED) ?? '{}')
  } catch {
    return {}
  }
}
function dismiss(what) {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify({ ...dismissed(), [what]: Date.now() }))
  } catch {
    // No storage: the offer comes back on the next visit.
  }
  redraw()
}

// --- the worker and installing ---------------------------------------------------------------------

let installPrompt = null
let registration = null
/** What this device's subscription is: unknown until the worker is ready, then 'none', 'on' or 'other' (made for another home). */
let subscribed = 'unknown'

window.addEventListener('beforeinstallprompt', (e) => {
  // The browser's own mini bar is kept back; the offer on Now says what it is for first.
  e.preventDefault()
  installPrompt = e
  redraw()
})
window.addEventListener('appinstalled', () => {
  installPrompt = null
  toast('Installed. It opens from your home screen or app list like any app.')
  redraw()
})

if (workers()) {
  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then(async (made) => {
      registration = made
      await checkSubscription()
    })
    .catch(() => {
      // Without the worker the page works as before: no offline copy and no notifications.
    })
}

const bytes = (b64) => {
  const text = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4))
  return Uint8Array.from(text, (c) => c.charCodeAt(0))
}
const b64 = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

let info = null
async function loadInfo() {
  info = pushOffered() ? await api('/api/webpush').catch(() => null) : null
  return info
}

async function checkSubscription() {
  if (!registration || !pushable()) return
  const current = await registration.pushManager.getSubscription().catch(() => null)
  await loadInfo()
  const key = current?.options?.applicationServerKey
  subscribed = !current ? 'none' : !key || !info || b64(key) === info.publicKey ? 'on' : 'other'
  redraw()
}

async function install() {
  if (!installPrompt) return
  installPrompt.prompt()
  const choice = await installPrompt.userChoice.catch(() => null)
  installPrompt = null
  if (choice?.outcome !== 'accepted') dismiss('install')
  redraw()
}

/** Ask for permission, subscribe this browser and hand the subscription to the assistant. */
export async function turnOn() {
  if (!pushable()) return toast(apple() && !standalone() ? 'On an iPhone, notifications work from the installed app only: Share, then Add to Home Screen, then turn them on there.' : 'This browser cannot show notifications from a page.', 'error', 'push')
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') return toast('Notifications are blocked for this page. Allow them in the site settings of the browser, then try again.', 'error', 'push')
  try {
    const ready = registration ?? (await navigator.serviceWorker.ready)
    const known = await loadInfo()
    if (!known) throw Error('The assistant has no notifications part loaded.')
    let subscription = await ready.pushManager.getSubscription()
    // A subscription made for another assistant (another home on this address) has the wrong key: make a new one.
    const key = subscription?.options?.applicationServerKey
    if (subscription && key && b64(key) !== known.publicKey) {
      await subscription.unsubscribe()
      subscription = null
    }
    subscription ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(known.publicKey) })
    const saved = await api('/api/webpush/devices', { body: { subscription: subscription.toJSON(), label: deviceLabel() } })
    try {
      localStorage.setItem(DEVICE, saved.id)
    } catch {
      // Only used to mark this device in the list.
    }
    subscribed = 'on'
    toast(saved.added ? 'Notifications are on for this device. Send a test to see one.' : 'Notifications were already on for this device.', 'ok', 'push')
    await loadInfo()
  } catch (e) {
    toast(e.message || 'Notifications could not be turned on.', 'error', 'push')
  }
  redraw()
}

async function turnOff() {
  const id = (() => {
    try {
      return localStorage.getItem(DEVICE)
    } catch {
      return null
    }
  })()
  const subscription = await registration?.pushManager.getSubscription().catch(() => null)
  await subscription?.unsubscribe().catch(() => undefined)
  if (id) await api(`/api/webpush/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined)
  subscribed = 'none'
  await loadInfo()
  toast('Notifications are off for this device.', 'ok', 'push')
  redraw()
}

async function sendTest(device) {
  const result = await api('/api/webpush/test', { body: device ? { device } : {} })
  if (result.sent) toast(result.sent === 1 ? 'Sent. It should arrive in a few seconds.' : `Sent to ${result.sent} devices.`, 'ok', 'push')
  else toast(result.failed?.length ? `It did not go through: ${result.failed.join('; ')}` : 'No device took it. Turn notifications on again on that device.', 'error', 'push')
  await loadInfo()
  redraw()
}

// --- what Now shows ----------------------------------------------------------------------------------

const blocks = new Set()
/** The redraw of each open panel section. */
const sections = new Set()

/** What to offer on this device right now, most useful first. Each is dismissed on its own. */
function offers() {
  const out = []
  const no = dismissed()
  if (!standalone() && !no.install) {
    if (installPrompt) out.push({ id: 'install', title: 'Install it as an app', text: 'It gets its own icon and window, opens without the browser around it, and works without a connection for what it already showed.', act: button('Install', install, { kind: 'primary', small: true }) })
    else if (apple() && pushOffered()) out.push({ id: 'install', title: 'Add it to your home screen', text: 'In Safari, tap Share, then Add to Home Screen. On an iPhone, notifications work only from there.', act: null })
  }
  if (pushable() && pushOffered() && !no.notify && subscribed !== 'unknown' && subscribed !== 'on' && Notification.permission !== 'denied')
    out.push({ id: 'notify', title: 'Get notifications on this device', text: 'When it needs you or has something to tell you, this device shows it, also when the page is closed. Quiet hours and the daily limit still apply.', act: button('Turn on notifications', turnOn, { kind: 'primary', small: true }) })
  return out
}

function draw(el) {
  // One offer at a time, so Now still leads with what needs you.
  const list = offers().slice(0, 1)
  el.hidden = !list.length
  put(el, list.map((o) => h('div', { class: 'banner banner-info pocket-offer', role: 'note' }, h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, o.title), h('p', { class: 'banner-text' }, o.text)), h('div', { class: 'banner-actions' }, o.act, button('Not now', () => dismiss(o.id), { small: true, kind: 'quiet' })))))
}

function redraw() {
  for (const el of blocks) draw(el)
  for (const fn of sections) fn()
}

/** The offers for Now: install, notifications. Empty (and hidden) when there is nothing to offer. */
export function pocketBlock() {
  const el = h('div', { class: 'pocket-offers banners', hidden: true })
  blocks.add(el)
  draw(el)
  return el
}

// --- the panel's part: notifications on this device and the others -------------------------------------

/** Notifications for this device and the list of devices, for the voice and notifications panel. Redraws itself. */
export function pocketSection() {
  const el = h('div', { class: 'pocket-section' })
  const render = () => {
    if (!el.isConnected && sections.has(render) && el.dataset.drawn) {
      sections.delete(render)
      return
    }
    el.dataset.drawn = '1'
    const mine = (() => {
      try {
        return localStorage.getItem(DEVICE)
      } catch {
        return null
      }
    })()
    const status = !pushOffered()
      ? 'The notifications part is not loaded, so this device cannot get any.'
      : !pushable()
        ? apple() && !standalone()
          ? 'On an iPhone, notifications work from the installed app only: tap Share, then Add to Home Screen, and turn them on there.'
          : window.isSecureContext
            ? 'This browser cannot show notifications from a page.'
            : 'Notifications need the dashboard on https (or opened on this machine itself).'
        : Notification.permission === 'denied'
          ? 'Notifications are blocked for this page. Allow them in the site settings of the browser.'
          : subscribed === 'on'
            ? 'This device gets notifications.'
            : 'This device gets no notifications yet.'
    const devicesList = info?.devices ?? []
    put(
      el,
      h('p', { class: 'hint' }, status),
      info && !info.on && devicesList.length ? h('p', { class: 'hint' }, 'The notifications channel is switched off in the settings, so nothing is sent.') : null,
      h(
        'div',
        { class: 'pocket-row' },
        pushable() && pushOffered() && Notification.permission !== 'denied' && subscribed !== 'on' ? button('Turn on notifications', turnOn, { kind: 'primary', small: true, icon: 'plus' }) : null,
        subscribed === 'on' ? button('Send a test', () => sendTest(mine ?? undefined), { small: true, icon: 'send' }) : null,
        subscribed === 'on' ? button('Turn off here', turnOff, { small: true, kind: 'quiet' }) : null,
        installPrompt && !standalone() ? button('Install as an app', install, { small: true }) : null,
      ),
      devicesList.length
        ? h(
            'ul',
            { class: 'pocket-devices', 'aria-label': 'Devices that get notifications' },
            devicesList.map((d) =>
              h(
                'li',
                { class: 'pocket-device' },
                h('span', { class: 'pocket-device-name' }, d.label, d.id === mine ? h('span', { class: 'tag tag-accent' }, 'this one') : null),
                h('span', { class: 'pocket-device-note' }, d.lastError ? `Last try failed: ${d.lastError}` : d.lastSent ? `${d.sent} sent` : 'Nothing sent yet'),
                confirmButton('Remove', 'Remove this device?', async () => {
                  await api(`/api/webpush/devices/${encodeURIComponent(d.id)}`, { method: 'DELETE' })
                  if (d.id === mine) subscribed = 'none'
                  await loadInfo()
                  redraw()
                }, { small: true }),
              ),
            ),
          )
        : null,
    )
  }
  sections.add(render)
  render()
  loadInfo().then(render)
  return el
}

// --- signed out in an installed app ----------------------------------------------------------------------
// An installed app on an iPhone does not share Safari's cookies, so it opens signed out. There
// is no address bar to open the link in, so the link can be pasted here instead.

on('online', (value) => {
  if (value !== 'signedout' || !standalone()) return
  // After the page has drawn its own signed-out message.
  setTimeout(() => {
    const box = document.querySelector('.signed-out')
    if (!box || box.querySelector('.pocket-key')) return
    const field = h('input', { class: 'input', type: 'url', placeholder: 'Paste the link with the key', 'aria-label': 'The link with the key', autocomplete: 'off' })
    const open = (e) => {
      e.preventDefault()
      let url
      try {
        url = new URL(field.value.trim())
      } catch {
        return toast('That is not a link.', 'error')
      }
      if (url.origin !== location.origin || !url.searchParams.has('key')) return toast('That link is for another address, or has no key in it.', 'error')
      location.assign(url.href)
    }
    box.append(h('form', { class: 'pocket-key', onsubmit: open }, field, h('button', { type: 'submit', class: 'btn btn-primary' }, h('span', {}, 'Open'))))
  }, 0)
})

on('ready', () => {
  loadInfo().then(redraw)
})
