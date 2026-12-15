// Notifications on the owner's phone and computer through the browser itself (Web Push), with
// no app store, no account at a notification service and no cost. A channel kind "webpush",
// and the routes the dashboard uses to turn it on for a device. docs/phone-and-voice.md is the
// owner's guide.
//
// How it fits together:
//   1. On the dashboard the owner presses "Turn on notifications". The browser asks for
//      permission and hands over a subscription (a push address and two keys), which
//      POST /api/webpush/devices keeps, one row per device (src/webpush/store.ts). If the
//      settings have no webpush channel yet, one called "webpush" is added to config.json.
//   2. The channel is an outlet() like the other send-only kinds (src/parts/channels.ts), so
//      quiet hours, the daily limit, "gets" and "only" apply exactly as they do to ntfy.
//   3. Each notice is kept in webpush_notices, and every device gets an encrypted push
//      (src/webpush/crypto.ts, RFC 8291 and RFC 8292) that holds only a short title and that
//      notice's id. The service worker (src/pocket/sw.js) fetches the text from
//      GET /api/webpush/notices/:id with the owner's key, and opens the right view on a click.
//   4. A card's buttons ride along as notification actions ("Approve", "Do it") where the
//      browser shows them; pressing one calls POST /api/webpush/notices/:id/act.
//   5. A device whose push service answers 404 or 410 has gone (the browser dropped the
//      subscription) and is removed.
//
// The channel's own settings (beside "kind": "webpush" in config.channels):
//   subject     how a push service can reach whoever runs this: "mailto:you@example.net" or an
//               https address. Apple's service needs a real one. Default: "dashboardUrl" when it
//               is https, otherwise a placeholder.
//   ttlHours    how long a push service keeps a notification for a device that is off. Default 24.
//   urgency     per kind of thing, how hard a phone should try to deliver it at once:
//               "very-low", "low", "normal" or "high".
//   actions     false: no buttons on notifications, every answer is given on the dashboard.
//   devices     only these device ids (GET /api/webpush lists them). Default: every device.
// and those every send-only channel takes: "only", "messages", "cards", "dashboardUrl".
//
// The VAPID key pair lives in the home's private/ folder, never in config.json or a log.
// Sending uses fetch, which tests replace (webpushChannel's last argument).

import { createECDH } from 'node:crypto'
import type { Assistant, Card, Channel, PartCard } from '../assistant.ts'
import { updateConfigFile } from '../home.ts'
import { refuse, registerChannelKind, registerConfigCheck, registerRoute } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { b64u, encryptPayload, vapidHeader, vapidKeys } from '../webpush/crypto.ts'
import { addNotice, deviceSent, devices, markActed, notice as noticeRow, removeDevice, saveDevice, type Device, type NoticeAction, type NoticeRef } from '../webpush/store.ts'
import { cutText, outlet, type Notice } from './channels.ts'

registerWords('webpush', {
  open: { text: 'Open to read it.', note: 'The text of a notification when the phone could not fetch the message itself.' },
  approve: { text: 'Approve', note: 'The button on a notification about an approval.' },
  decline: { text: 'No', note: 'The other button on a notification about an approval.' },
  do: { text: 'Do it', note: 'The button on a notification about an idea.' },
  later: { text: 'Later', note: 'The other button on a notification about an idea.' },
  'test-title': { text: 'Notifications are on', note: 'The title of the test notification.' },
  'test-text': { text: 'This is how {{name}} reaches this device.', note: 'The text of the test notification.' },
  gone: { text: 'The device "{{label}}" stopped taking notifications, so it was removed.', note: 'In the activity list, when a push service says a device is gone.' },
  used: { text: 'That was already answered.', note: 'A notification button pressed a second time.' },
})

const URGENCIES = ['very-low', 'low', 'normal', 'high'] as const
type Urgency = (typeof URGENCIES)[number]
const KINDS: Notice['kind'][] = ['message', 'urgent', 'error', 'approval', 'question', 'idea', 'card']
const URGENCY: Record<Notice['kind'], Urgency> = { message: 'normal', urgent: 'high', error: 'normal', approval: 'high', question: 'high', idea: 'low', card: 'normal' }

/** What the dashboard is asked to open for a notification. */
const VIEW = { message: '/#/chat', card: '/#/now' }

// --- sending ----------------------------------------------------------------------------------------

export type PushFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>
const realFetch: PushFetch = async (url, init) => {
  const response = await fetch(url, { ...init, body: new Uint8Array(init.body) })
  void response.body?.cancel()
  return response
}

/** What a push carries, encrypted: a short title and the notice's id, and nothing the owner wrote or was told. */
export type PushPayload = { t: string; id: string; u: string; b: string; k: string; a: NoticeAction[] }

export type SendOptions = { subject: string; ttl: number; urgency: Urgency; only?: string[] }
export type SendResult = { sent: number; gone: number; failed: string[] }

/**
 * Send one payload to every device (or the ones named). Each push is encrypted for its device
 * alone. A push service that says the device is gone gets it removed; any other failure is
 * remembered on the device by status only, never with its address.
 */
export async function pushToDevices(assistant: Assistant, payload: PushPayload, options: SendOptions, http: PushFetch = realFetch): Promise<SendResult> {
  const { store, clock, paths } = assistant
  const keys = vapidKeys(paths)
  const result: SendResult = { sent: 0, gone: 0, failed: [] }
  const body = Buffer.from(JSON.stringify(payload))
  for (const device of devices(store).filter((d) => !options.only || options.only.includes(d.id))) {
    let status: number
    try {
      const sealed = encryptPayload(body, b64u.decode(device.p256dh), b64u.decode(device.auth)).body
      const answer = await http(device.endpoint, {
        method: 'POST',
        headers: { authorization: vapidHeader(device.endpoint, options.subject, keys, clock.now()), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(options.ttl), urgency: options.urgency },
        body: sealed,
        signal: AbortSignal.timeout(15_000),
      })
      status = answer.status
      if (answer.ok) {
        deviceSent(store, device.id, clock.now(), null)
        result.sent++
        continue
      }
    } catch (e) {
      const error = e as { name?: string; cause?: { code?: unknown } } | null
      const why = error?.name === 'TimeoutError' ? 'no answer in time' : typeof error?.cause?.code === 'string' ? error.cause.code : 'could not be reached'
      deviceSent(store, device.id, clock.now(), why)
      result.failed.push(`${device.label}: ${why}`)
      continue
    }
    // 404 and 410: the subscription is over (the browser dropped it, or the site's data was cleared).
    if (status === 404 || status === 410) {
      removeDevice(store, device.id)
      store.log('channel', say(paths, 'webpush.gone', { label: device.label }))
      result.gone++
      continue
    }
    deviceSent(store, device.id, clock.now(), `HTTP ${status}`)
    result.failed.push(`${device.label}: HTTP ${status}`)
  }
  return result
}

// --- the channel ------------------------------------------------------------------------------------

/** The settings of one webpush channel, checked. A wrong value is an error when the channel starts, not a silent default. */
export function webpushSettings(settings: Record<string, unknown>) {
  const dashboard = typeof settings.dashboardUrl === 'string' && settings.dashboardUrl.startsWith('https://') ? settings.dashboardUrl : undefined
  const subject = settings.subject ?? dashboard ?? 'mailto:assistant@localhost'
  if (typeof subject !== 'string' || !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(subject)) throw Error('"subject" of a webpush channel is "mailto:you@example.net" or an https address')
  const hours = settings.ttlHours ?? 24
  if (typeof hours !== 'number' || !(hours >= 0 && hours <= 672)) throw Error('"ttlHours" of a webpush channel is a number of hours from 0 to 672 (four weeks)')
  const urgency = { ...URGENCY, ...((settings.urgency as Record<string, unknown> | undefined) ?? {}) }
  for (const [kind, value] of Object.entries(urgency)) if (!KINDS.includes(kind as Notice['kind']) || !URGENCIES.includes(value as Urgency)) throw Error(`"urgency" of a webpush channel maps ${KINDS.join(', ')} to ${URGENCIES.join(', ')}`)
  if (settings.actions !== undefined && typeof settings.actions !== 'boolean') throw Error('"actions" of a webpush channel is true or false')
  const only = settings.devices
  if (only !== undefined && !(Array.isArray(only) && only.every((id) => typeof id === 'string'))) throw Error('"devices" of a webpush channel is a list of device ids (GET /api/webpush lists them)')
  return { subject, ttl: Math.round(hours * 3600), urgency: urgency as Record<Notice['kind'], Urgency>, actions: settings.actions !== false, devices: only as string[] | undefined }
}

/** What a notice stands for, so a press on the notification reaches the right thing. */
function refOf(notice: Notice): NoticeRef {
  const card = notice.card
  if (!card) return { type: 'message', id: notice.message?.id ?? 0 }
  if (card.type === 'part') return { type: 'part', part: card.part, id: card.id }
  if (card.type === 'question') return { type: 'question', id: card.id, options: card.options }
  return { type: card.type, id: card.id }
}

/**
 * The buttons a card gets on a notification, at most two (what most browsers show). An approval
 * that followed outside content gets none: that one should be read in full before a yes.
 */
function actionsOf(assistant: Assistant, card: Card | PartCard | undefined): NoticeAction[] {
  if (!card) return []
  const word = (key: string) => say(assistant.paths, `webpush.${key}`)
  if (card.type === 'approval') return card.outside ? [] : [{ id: 'approve', label: word('approve') }, { id: 'decline', label: word('decline') }]
  if (card.type === 'pitch') return [{ id: 'do', label: word('do') }, { id: 'later', label: word('later') }]
  if (card.type === 'question') return card.options.length && card.options.length <= 2 ? card.options.map((option, i) => ({ id: `option:${i}`, label: option.slice(0, 40) })) : []
  return [...card.actions.filter((a) => a.primary), ...card.actions.filter((a) => !a.primary)].slice(0, 2).map((a) => ({ id: a.id, label: a.label.slice(0, 40) }))
}

/** The text the notification shows once the phone fetches it: the card's own words, without the "answer in the dashboard" line other channels add. */
function textOf(notice: Notice): string {
  const card = notice.card
  if (!card) return notice.text
  if (card.type === 'approval') return `${card.summary}\n\n${card.reason}`
  if (card.type === 'question') return [card.question, ...card.options.map((o, i) => `${i + 1}. ${o}`)].join('\n')
  if (card.type === 'pitch') return `${card.title}\n\n${card.why}`
  return card.text
}

export function webpushChannel(name: string, settings: Record<string, unknown>, http: PushFetch = realFetch): Channel {
  const own = webpushSettings(settings)
  return outlet(name, settings, async (notice, assistant) => {
    const { store, clock } = assistant
    const actions = own.actions ? actionsOf(assistant, notice.card) : []
    const url = notice.card ? VIEW.card : VIEW.message
    const title = cutText(notice.title.replace(/\s+/g, ' ').trim(), 80)
    const id = addNotice(store, { channel: name, kind: notice.kind, title, text: cutText(textOf(notice), 4000), url, ref: refOf(notice), actions }, clock.now())
    const result = await pushToDevices(assistant, { t: title, id, u: url, b: say(assistant.paths, 'webpush.open'), k: notice.kind, a: actions }, { subject: own.subject, ttl: own.ttl, urgency: own.urgency[notice.kind], only: own.devices }, http)
    if (result.failed.length) throw Error(`Web Push to ${result.failed.length} of ${result.failed.length + result.sent} devices failed (${result.failed.join('; ')}).`)
  }, undefined, { detailInText: false })
}

registerChannelKind('webpush', (settings, name) => webpushChannel(name, settings))

// A wrong setting would otherwise show only as "could not start" in the activity list.
registerConfigCheck((config) =>
  Object.entries(config.channels as Record<string, Record<string, unknown>>)
    .filter(([, settings]) => settings.kind === 'webpush')
    .flatMap(([name, settings]) => {
      try {
        webpushSettings(settings)
        return []
      } catch (e) {
        return [`channels.${name}: ${e instanceof Error ? e.message : String(e)}`]
      }
    }),
)

// --- the routes the dashboard uses ------------------------------------------------------------------

/** Tests replace how the test route sends. Nothing else sets it. */
let testFetch: PushFetch | undefined
export const useTestFetch = (http: PushFetch | undefined) => {
  testFetch = http
}

const webpushChannels = (assistant: Assistant) => Object.entries(assistant.config.channels as Record<string, { kind?: unknown; enabled?: unknown }>).filter(([, s]) => s.kind === 'webpush')

const deviceView = (d: Device) => ({ id: d.id, label: d.label, created: d.created, lastSent: d.last_sent, lastError: d.last_error, sent: d.sent })

/** A name the owner can tell apart in a list: letters, digits and a little punctuation, short. Empty when none was given. */
const cleanLabel = (value: unknown) =>
  (typeof value === 'string' ? value : '')
    .replace(/[^\p{L}\p{N} ,.()/+-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)

/** A subscription as a browser's PushSubscription.toJSON() gives it, checked: an https address and two keys that are what they claim to be. */
function subscriptionOf(input: unknown): { endpoint: string; p256dh: string; auth: string } {
  const sub = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint : ''
  if (!/^https:\/\/[^\s]{1,2000}$/.test(endpoint)) throw refuse(400, 'The subscription has no https push address.')
  try {
    new URL(endpoint)
  } catch {
    throw refuse(400, 'The push address cannot be read.')
  }
  const p256dh = b64u.decode(String(sub.keys?.p256dh ?? ''))
  const auth = b64u.decode(String(sub.keys?.auth ?? ''))
  if (auth.length !== 16) throw refuse(400, 'The subscription\'s "auth" key is not 16 bytes.')
  try {
    // A key that is not a point on the curve would make every push to it fail; refuse it now.
    if (p256dh.length !== 65) throw Error('length')
    const probe = createECDH('prime256v1')
    probe.generateKeys()
    probe.computeSecret(p256dh)
  } catch {
    throw refuse(400, 'The subscription\'s "p256dh" key is not a P-256 public key.')
  }
  return { endpoint, p256dh: b64u.encode(p256dh), auth: b64u.encode(auth) }
}

/** The webpush channel in force, added to config.json when there is none, so turning notifications on in the browser is all it takes. */
function ensureChannel(assistant: Assistant): string {
  const found = webpushChannels(assistant)[0]
  if (found) return found[0]
  const taken = new Set(Object.keys(assistant.config.channels))
  const name = ['webpush', 'browser', 'browser-push'].find((n) => !taken.has(n)) ?? `webpush-${taken.size + 1}`
  updateConfigFile(assistant.paths, (file) => {
    file.channels = { ...((file.channels as Record<string, unknown> | undefined) ?? {}), [name]: { kind: 'webpush' } }
  })
  // The next tick loads the settings again and starts the channel, as it does after any edit.
  assistant.store.log('channel', `Added the channel "${name}" for notifications in the browser.`)
  return name
}

registerRoute('GET', '/api/webpush', ({ assistant }) => {
  const channels = webpushChannels(assistant).map(([name, s]) => ({ name, enabled: s.enabled !== false }))
  return { publicKey: vapidKeys(assistant.paths).publicKey, channels, on: channels.some((c) => c.enabled), devices: devices(assistant.store).map(deviceView) }
})

registerRoute('POST', '/api/webpush/devices', async ({ assistant, body }) => {
  const input = await body(16_000)
  const subscription = subscriptionOf(input.subscription)
  const saved = saveDevice(assistant.store, { ...subscription, label: cleanLabel(input.label) }, assistant.clock.now())
  const channel = ensureChannel(assistant)
  return { ok: true, id: saved.id, added: saved.added, channel }
})

registerRoute('DELETE', '/api/webpush/devices/:id', ({ assistant, params }) => {
  if (!removeDevice(assistant.store, params.id!)) throw refuse(404, 'No such device.')
  return { ok: true }
})

// A notification the owner asked for, to see that it works. It is not one of the day's notifications, so no rule holds it.
registerRoute('POST', '/api/webpush/test', async ({ assistant, body }) => {
  const input = await body(4000)
  const channel = webpushChannels(assistant)[0]
  const own = webpushSettings((channel?.[1] as Record<string, unknown> | undefined) ?? {})
  const only = typeof input.device === 'string' ? [input.device] : undefined
  const title = say(assistant.paths, 'webpush.test-title')
  const id = addNotice(assistant.store, { channel: channel?.[0] ?? 'webpush', kind: 'message', title, text: say(assistant.paths, 'webpush.test-text', { name: assistant.config.name }), url: VIEW.card, ref: { type: 'message', id: 0 }, actions: [] }, assistant.clock.now())
  return pushToDevices(assistant, { t: title, id, u: VIEW.card, b: say(assistant.paths, 'webpush.open'), k: 'message', a: [] }, { subject: own.subject, ttl: 600, urgency: 'normal', only }, testFetch ?? realFetch)
})

registerRoute('GET', '/api/webpush/notices/:id', ({ assistant, params }) => {
  const row = noticeRow(assistant.store, params.id!)
  if (!row) throw refuse(404, 'That notification is too old, or was never sent from here.')
  return { id: row.id, kind: row.kind, title: row.title, text: row.text, url: row.url, actions: JSON.parse(row.actions) as NoticeAction[], acted: row.acted, created: row.created }
})

/** A button pressed on a notification: the same answer the card's button on the dashboard gives, sent on behalf of the channel it came from. */
registerRoute('POST', '/api/webpush/notices/:id/act', async ({ assistant, params, body }) => {
  const row = noticeRow(assistant.store, params.id!)
  if (!row) throw refuse(404, 'That notification is too old, or was never sent from here.')
  const action = String((await body(2000)).action ?? '')
  const offered = (JSON.parse(row.actions) as NoticeAction[]).some((a) => a.id === action)
  if (!offered) throw refuse(400, 'That notification has no such button.')
  if (row.acted) return { ok: false, text: say(assistant.paths, 'webpush.used') }
  const ref = JSON.parse(row.ref) as NoticeRef
  let result: { ok: boolean; text: string }
  if (ref.type === 'approval') result = assistant.decide(ref.id, action as 'approve' | 'decline', '', row.channel)
  else if (ref.type === 'pitch') result = await assistant.judge(ref.id, action as 'do' | 'later', '', row.channel)
  else if (ref.type === 'question') result = assistant.answer(ref.id, ref.options?.[Number(action.slice('option:'.length))] ?? '', row.channel)
  else if (ref.type === 'part') result = await assistant.act(ref.part, ref.id, action, '')
  else throw refuse(400, 'A message has nothing to answer.')
  if (result.ok) markActed(assistant.store, row.id, action)
  return result
})
