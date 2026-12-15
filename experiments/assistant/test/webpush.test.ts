// Web Push: the encryption against the RFC's own example, the VAPID token, and the channel as
// the owner meets it: through the assistant, so quiet hours and the daily limit have their say,
// with a stand-in push service in place of Google's, Mozilla's or Apple's.

import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { after, test } from 'node:test'
import { fromZoned } from '../src/clock.ts'
import { checkConfig } from '../src/config.ts'
import { decide } from '../src/policy.ts'
import { startServer } from '../src/server.ts'
import { b64u, decryptPayload, encryptPayload, publicKeyObject, vapidFile, vapidHeader, vapidJwt, vapidKeys, verifyVapidJwt } from '../src/webpush/crypto.ts'
import { devices, saveDevice } from '../src/webpush/store.ts'
import { useTestFetch, webpushChannel, webpushSettings, type PushFetch } from '../src/parts/webpush.ts'
import type { Script } from '../src/engine.ts'
import { TZ, careful, until, world, type Settings } from './support.ts'

// --- the cryptography ---------------------------------------------------------------------------------

// RFC 8291, Section 5 and Appendix A: every value of the worked example, base64url.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  sharedSecret: 'kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  prkKey: 'Snr3JMxaHVDXHWJn5wdC52WjpCtd2EIEGBykDcZW32k',
  ikm: 'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg',
  prk: '09_eUZGrsvxChDCGRCdkLiDXrReGOEVeSCdCcPBSJSc',
  cek: 'oIhVW04MRdy2XN9CiKLxTg',
  nonce: '4h_95klXJ5E_qnoN',
  header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
}

test('encryption gives the RFC 8291 example byte for byte, every step of the way', () => {
  const { body, steps } = encryptPayload(Buffer.from(RFC.plaintext), b64u.decode(RFC.uaPublic), b64u.decode(RFC.authSecret), { salt: b64u.decode(RFC.salt), serverPrivate: b64u.decode(RFC.asPrivate) })
  assert.equal(b64u.encode(steps.serverPublic), RFC.asPublic)
  assert.equal(b64u.encode(steps.sharedSecret), RFC.sharedSecret)
  assert.equal(b64u.encode(steps.prkKey), RFC.prkKey)
  assert.equal(b64u.encode(steps.ikm), RFC.ikm)
  assert.equal(b64u.encode(steps.prk), RFC.prk)
  assert.equal(b64u.encode(steps.cek), RFC.cek)
  assert.equal(b64u.encode(steps.nonce), RFC.nonce)
  assert.deepEqual(body, Buffer.concat([b64u.decode(RFC.header), b64u.decode(RFC.ciphertext)]), 'header then ciphertext, as one body')
  assert.equal(b64u.encode(body.subarray(0, 86)), RFC.header)
  assert.equal(b64u.encode(body.subarray(86)), RFC.ciphertext)
  // And the browser's side opens it.
  assert.equal(decryptPayload(body, b64u.decode(RFC.uaPrivate), b64u.decode(RFC.authSecret)).toString(), RFC.plaintext)
})

test('a fresh encryption is different every time, opens only with the right keys, and refuses what is not a browser key', () => {
  const browser = createECDH('prime256v1')
  browser.generateKeys()
  const auth = randomBytes(16)
  const text = Buffer.from('{"t":"Nyx","id":"abc"}')
  const one = encryptPayload(text, browser.getPublicKey(), auth).body
  const two = encryptPayload(text, browser.getPublicKey(), auth).body
  assert.notDeepEqual(one, two, 'new salt and new sender key each time')
  assert.equal(decryptPayload(one, browser.getPrivateKey(), auth).toString(), text.toString())
  assert.throws(() => decryptPayload(one, browser.getPrivateKey(), randomBytes(16)), 'another auth secret cannot open it')
  assert.throws(() => encryptPayload(text, Buffer.alloc(65, 1), auth), 'a point that is not on the curve')
  assert.throws(() => encryptPayload(text, browser.getPublicKey(), randomBytes(8)), /16 bytes/)
  assert.throws(() => encryptPayload(Buffer.alloc(5000), browser.getPublicKey(), auth), /too long/)
})

test('the VAPID token is ES256, verifies with the public key, and names the push service and when it ends', () => {
  const w = world(() => 'ok')
  const keys = vapidKeys(w.paths)
  const now = Date.UTC(2026, 11, 15, 12)
  const header = vapidHeader('https://push.example.test/send/abc?x=1', 'mailto:sam@example.net', keys, now)
  const [, token, key] = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(header) ?? []
  assert.ok(token && key, 'vapid t=<token>, k=<public key>')
  assert.equal(key, keys.publicKey)
  assert.equal(b64u.decode(key).length, 65)
  const claims = verifyVapidJwt(token, keys.publicKey)
  assert.deepEqual(claims, { aud: 'https://push.example.test', exp: now / 1000 + 12 * 3600, sub: 'mailto:sam@example.net' })
  assert.deepEqual(JSON.parse(b64u.decode(token.split('.')[0]!).toString()), { typ: 'JWT', alg: 'ES256' })
  assert.equal(b64u.decode(token.split('.')[2]!).length, 64, 'r and s, 32 bytes each')
  // Another key, or a changed claim, does not verify.
  const other = createECDH('prime256v1')
  other.generateKeys()
  assert.equal(verifyVapidJwt(token, b64u.encode(other.getPublicKey())), undefined)
  const [h, c, s] = token.split('.')
  const forged = b64u.encode(Buffer.from(JSON.stringify({ aud: 'https://push.example.test', exp: 9e9, sub: 'mailto:sam@example.net' })))
  assert.equal(verifyVapidJwt(`${h}.${forged}.${s}`, keys.publicKey), undefined)
  assert.ok(c)
  assert.ok(publicKeyObject(keys.publicKey))
  assert.ok(vapidJwt('https://a.test', 'https://example.net/', 1, keys.privateKey).split('.').length === 3)
})

test('the VAPID keys are made once, kept in private/ for the owner only, and never in the settings', () => {
  const w = world(() => 'ok')
  const first = vapidKeys(w.paths).publicKey
  assert.equal(vapidKeys(w.paths).publicKey, first, 'the same keys on every call')
  const file = vapidFile(w.paths)
  assert.ok(file.startsWith(w.paths.private))
  assert.equal(statSync(file).mode & 0o077, 0, 'nobody but the owner can read it')
  const secret = (JSON.parse(readFileSync(file, 'utf8')) as { privateKey: { d: string } }).privateKey.d
  assert.ok(secret.length > 20)
  assert.ok(!readFileSync(w.paths.config, 'utf8').includes(secret))
  // The assistant's own tools may not read it, at full power too.
  assert.equal(decide({ tool: 'read', kind: 'read', path: file, input: { path: file } }, { ...w.assistant.policyContext(), policy: w.assistant.policy(), tainted: false }).action, 'deny')
})

// --- the channel, through the assistant ---------------------------------------------------------------

type Pushed = { url: string; headers: Record<string, string>; body: Uint8Array }
/** A push service: records each push and answers with what `answer` says (201 by default). */
function service(answer: (pushed: Pushed) => number | Error = () => 201) {
  const pushed: Pushed[] = []
  const http: PushFetch = async (url, init) => {
    const entry = { url, headers: init.headers, body: init.body }
    pushed.push(entry)
    const status = answer(entry)
    if (status instanceof Error) throw status
    return { ok: status >= 200 && status < 300, status }
  }
  return { pushed, http }
}

/** A browser that subscribed: its keys, so a test can open what was sent to it. */
function browser(w: ReturnType<typeof world>, endpoint = `https://push.example.test/send/${randomBytes(6).toString('hex')}`, label = 'Chrome on Android') {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = randomBytes(16)
  const { id } = saveDevice(w.assistant.store, { endpoint, p256dh: b64u.encode(ecdh.getPublicKey()), auth: b64u.encode(auth), label }, w.clock.now())
  return { id, endpoint, open: (body: Uint8Array) => JSON.parse(decryptPayload(body, ecdh.getPrivateKey(), auth).toString()) as Record<string, any> }
}

const script: Script = async ({ use, request }) => {
  if (/Sam says:\n\nship it/.test(request.prompt)) {
    await use('bash', { command: 'git push origin main' })
    return 'Waiting for your yes.'
  }
  return 'ok'
}

async function connect(options: { config?: Settings; at?: number; settings?: Record<string, unknown>; answer?: (p: Pushed) => number | Error; careful?: boolean } = {}) {
  const w = world(script, { config: options.config, at: options.at, ...(options.careful ? { policy: careful({ alwaysAsk: ['Bash(git push*)'] }) } : {}) })
  const push = service(options.answer)
  const channel = webpushChannel('pocket', { kind: 'webpush', ...options.settings }, push.http)
  w.assistant.addChannel(channel)
  await channel.start?.(w.assistant)
  return { ...w, ...push, channel }
}

test('a notification carries only a short title and an id, encrypted; the text is fetched from the dashboard', async () => {
  const w = await connect({ settings: { subject: 'mailto:sam@example.net' } })
  const phone = browser(w)
  w.assistant.deliver('The invoice from Acme is due on Friday: 1,240 euros.', 'normal', null, 'background')
  await until(() => w.pushed.length === 1, 'a push')
  const [pushed] = w.pushed
  assert.equal(pushed!.url, phone.endpoint)
  assert.equal(pushed!.headers['content-encoding'], 'aes128gcm')
  assert.equal(pushed!.headers.ttl, '86400')
  assert.equal(pushed!.headers.urgency, 'normal')
  assert.match(pushed!.headers.authorization!, /^vapid t=.+, k=.+$/)
  assert.ok(!Buffer.from(pushed!.body).toString('latin1').includes('Acme'), 'nothing readable on the wire')
  const payload = phone.open(pushed!.body)
  assert.deepEqual(Object.keys(payload).sort(), ['a', 'b', 'id', 'k', 't', 'u'])
  assert.equal(payload.t, 'Nyx')
  assert.equal(payload.u, '/#/chat')
  assert.ok(!JSON.stringify(payload).includes('Acme'), 'the text is not in the push')

  // The worker asks the dashboard for the text, with the owner's key.
  const server = await startServer(w.assistant, { port: 0 })
  after(() => server.close())
  const get = (path: string, key = server.key) => fetch(server.url.replace(/\/$/, '') + path, { headers: { authorization: `Bearer ${key}` } })
  assert.equal((await get(`/api/webpush/notices/${payload.id}`, 'wrong')).status, 401)
  const notice = (await (await get(`/api/webpush/notices/${payload.id}`)).json()) as Record<string, unknown>
  assert.equal(notice.text, 'The invoice from Acme is due on Friday: 1,240 euros.')
  assert.equal(notice.url, '/#/chat')
  assert.equal(devices(w.assistant.store)[0]!.sent, 1)
})

test('a device whose push service answers 404 or 410 is removed; another failure is kept and said without the address', async () => {
  const w = await connect({ answer: (p) => (p.url.includes('gone') ? 410 : p.url.includes('lost') ? 404 : p.url.includes('broken') ? 500 : 201) })
  const kept = browser(w, 'https://push.example.test/send/fine')
  browser(w, 'https://push.example.test/send/gone', 'Old laptop')
  browser(w, 'https://push.example.test/send/lost', 'Lost phone')
  const broken = browser(w, 'https://push.example.test/send/broken-secret-token', 'Tablet')
  w.assistant.deliver('Backups finished.', 'normal', null, 'background')
  await until(() => w.pushed.length === 4, 'four pushes')
  await until(() => w.assistant.store.activity(50).some((a) => a.kind === 'error' && a.text.includes('pocket')), 'the failure is logged')
  const left = devices(w.assistant.store)
  assert.deepEqual(left.map((d) => d.id).sort(), [kept.id, broken.id].sort())
  assert.equal(left.find((d) => d.id === broken.id)!.last_error, 'HTTP 500')
  const lines = w.assistant.store.activity(50).map((a) => a.text)
  assert.ok(lines.some((t) => t.includes('"Old laptop" stopped taking notifications')))
  assert.ok(lines.some((t) => t.includes('"Lost phone" stopped taking notifications')))
  const error = lines.find((t) => t.includes('Web Push to'))!
  assert.match(error, /Tablet: HTTP 500/)
  assert.ok(!lines.join('\n').includes('broken-secret-token'), 'a push address is never written down')

  // A push service that cannot be reached at all is said by its error code.
  const down = await connect({ answer: () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) })
  browser(down, 'https://push.example.test/send/secret-two')
  down.assistant.deliver('Hello.', 'normal', null, 'background')
  await until(() => down.assistant.store.activity(50).some((a) => a.text.includes('ECONNREFUSED')), 'the error code')
  assert.ok(!down.assistant.store.activity(50).some((a) => a.text.includes('secret-two')))
})

test('the channel keeps quiet hours and the daily limit like every channel: only urgent comes through at night', async () => {
  const night = fromZoned({ y: 2026, mo: 12, d: 14, h: 2, mi: 0 }, TZ)
  const w = await connect({ at: night })
  browser(w)
  w.assistant.deliver('A new release of your editor is out.', 'normal', null, 'background')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(w.pushed.length, 0, 'held for the end of quiet hours')
  w.assistant.deliver('The server is down.', 'urgent', null, 'background')
  await until(() => w.pushed.length === 1, 'the urgent one')
  assert.equal(w.pushed[0]!.headers.urgency, 'high', 'urgent is high by default')

  const day = await connect({ config: { limits: { notifyPerDay: 2 } } as Settings })
  browser(day)
  for (const text of ['one', 'two', 'three', 'four']) day.assistant.deliver(text, 'normal', null, 'background')
  await new Promise((r) => setTimeout(r, 20))
  await until(() => day.pushed.length === 2, 'two pushes')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(day.pushed.length, 2, 'the rest wait for tomorrow')
})

test('a card brings its buttons, and a press on the notification answers it once', async () => {
  const w = await connect({ careful: true })
  const phone = browser(w)
  await w.assistant.receive('ship it', 'dashboard')
  await until(() => w.pushed.length === 1, 'a push for the approval')
  const payload = phone.open(w.pushed[0]!.body)
  assert.equal(payload.t, 'Nyx needs your yes')
  assert.equal(payload.u, '/#/now')
  assert.deepEqual(payload.a, [{ id: 'approve', label: 'Approve' }, { id: 'decline', label: 'No' }])
  assert.equal(w.pushed[0]!.headers.urgency, 'high')

  const server = await startServer(w.assistant, { port: 0 })
  after(() => server.close())
  const post = (path: string, body: unknown) => fetch(server.url.replace(/\/$/, '') + path, { method: 'POST', headers: { authorization: `Bearer ${server.key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await post(`/api/webpush/notices/${payload.id}/act`, { action: 'always' })).status, 400, 'only the buttons it was given')
  const pressed = (await (await post(`/api/webpush/notices/${payload.id}/act`, { action: 'approve' })).json()) as { ok: boolean }
  assert.equal(pressed.ok, true)
  assert.equal(w.assistant.store.all<{ status: string }>('SELECT status FROM approvals')[0]!.status !== 'pending', true, 'the approval is answered')
  const again = (await (await post(`/api/webpush/notices/${payload.id}/act`, { action: 'approve' })).json()) as { ok: boolean; text: string }
  assert.deepEqual(again, { ok: false, text: 'That was already answered.' })

  // "actions": false leaves every answer to the dashboard.
  const plain = await connect({ careful: true, settings: { actions: false } })
  const other = browser(plain)
  await plain.assistant.receive('ship it', 'dashboard')
  await until(() => plain.pushed.length === 1, 'a push')
  assert.deepEqual(other.open(plain.pushed[0]!.body).a, [])
})

test('turning notifications on from the dashboard checks the subscription and adds the channel to the settings', async () => {
  const w = world(() => 'ok')
  const server = await startServer(w.assistant, { port: 0 })
  after(() => server.close())
  const call = (method: string, path: string, body?: unknown) => fetch(server.url.replace(/\/$/, '') + path, { method, headers: { authorization: `Bearer ${server.key}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const info = (await (await call('GET', '/api/webpush')).json()) as { publicKey: string; on: boolean; devices: unknown[] }
  assert.equal(info.publicKey, vapidKeys(w.paths).publicKey)
  assert.equal(info.on, false)
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const keys = { p256dh: b64u.encode(ecdh.getPublicKey()), auth: b64u.encode(randomBytes(16)) }
  assert.equal((await call('POST', '/api/webpush/devices', { subscription: { endpoint: 'http://push.example.test/x', keys } })).status, 400, 'https only')
  assert.equal((await call('POST', '/api/webpush/devices', { subscription: { endpoint: 'https://push.example.test/x', keys: { ...keys, p256dh: b64u.encode(Buffer.alloc(65, 7)) } } })).status, 400, 'a key off the curve')
  assert.equal((await call('POST', '/api/webpush/devices', { subscription: { endpoint: 'https://push.example.test/x', keys: { ...keys, auth: 'abc' } } })).status, 400, 'a short auth')
  const added = (await (await call('POST', '/api/webpush/devices', { subscription: { endpoint: 'https://push.example.test/x', keys }, label: 'Chrome on Android <script>' })).json()) as { id: string; channel: string; added: boolean }
  assert.equal(added.channel, 'webpush')
  assert.equal(added.added, true)
  const config = JSON.parse(readFileSync(w.paths.config, 'utf8')) as { channels: Record<string, unknown> }
  assert.deepEqual(config.channels.webpush, { kind: 'webpush' })
  // The same browser again is the same device, with its keys refreshed.
  const again = (await (await call('POST', '/api/webpush/devices', { subscription: { endpoint: 'https://push.example.test/x', keys } })).json()) as { id: string; added: boolean }
  assert.deepEqual([again.id, again.added], [added.id, false])
  // The next tick loads the settings and starts the channel, as after any edit.
  w.assistant.tick()
  await until(() => w.assistant.channelNames().includes('webpush'), 'the channel starts')
  const listed = (await (await call('GET', '/api/webpush')).json()) as { on: boolean; devices: { id: string; label: string }[] }
  assert.equal(listed.on, true)
  assert.equal(listed.devices[0]!.label, 'Chrome on Android script', 'a label is plain words')

  // The test notification goes out at once, whatever the hour, and only to the device named.
  const push = service()
  useTestFetch(push.http)
  try {
    const sent = (await (await call('POST', '/api/webpush/test', { device: added.id })).json()) as { sent: number }
    assert.equal(sent.sent, 1)
  } finally {
    useTestFetch(undefined)
  }
  assert.equal((await call('DELETE', `/api/webpush/devices/${added.id}`)).status, 200)
  assert.equal((await call('DELETE', `/api/webpush/devices/${added.id}`)).status, 404)
})

test('the channel settings are checked, and a wrong one is named', () => {
  assert.equal(webpushSettings({}).subject, 'mailto:assistant@localhost')
  assert.equal(webpushSettings({ dashboardUrl: 'https://me.example.net/' }).subject, 'https://me.example.net/')
  assert.equal(webpushSettings({ ttlHours: 2 }).ttl, 7200)
  assert.equal(webpushSettings({ urgency: { idea: 'very-low' } }).urgency.idea, 'very-low')
  assert.throws(() => webpushSettings({ subject: 'sam@example.net' }), /mailto:/)
  assert.throws(() => webpushSettings({ ttlHours: -1 }), /ttlHours/)
  assert.throws(() => webpushSettings({ urgency: { idea: 'loud' } }), /urgency/)
  assert.throws(() => webpushSettings({ devices: 'all' }), /devices/)
  // The settings check names the channel and the problem before anything starts.
  assert.deepEqual(checkConfig({ channels: { pocket: { kind: 'webpush', ttlHours: 9999 } } }), ['channels.pocket: "ttlHours" of a webpush channel is a number of hours from 0 to 672 (four weeks)'])
  assert.deepEqual(checkConfig({ channels: { pocket: { kind: 'webpush', subject: 'mailto:sam@example.net' } } }), [])
})
