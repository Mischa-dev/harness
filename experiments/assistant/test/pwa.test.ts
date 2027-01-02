// The dashboard as an app and by voice: the manifest, the service worker and the icons are
// served with the right types behind the key, the icons are real PNGs drawn from icon.svg, a
// message said aloud gets the voice style, and the voice controller (src/web/voice-controller.js)
// moves through its states as it should, with barge-in.

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Script as VmScript } from 'node:vm'
import { inflateSync } from 'node:zlib'
import { iconPng, readSvg } from '../src/pocket/icons.ts'
import { startServer } from '../src/server.ts'
import { world, type Settings } from './support.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const voice = (await import(new URL('../src/web/voice-controller.js', import.meta.url).href)) as Record<string, any>

const open: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of open) await s.close()
})

async function serve(script: Parameters<typeof world>[0] = () => 'ok', options: Parameters<typeof world>[1] = {}) {
  const w = world(script, options)
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const get = (path: string, key = server.key) => fetch(server.url.replace(/\/$/, '') + path, { headers: { authorization: `Bearer ${key}` } })
  const post = (path: string, body: unknown) => fetch(server.url.replace(/\/$/, '') + path, { method: 'POST', headers: { authorization: `Bearer ${server.key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { ...w, server, get, post }
}

/** Width, height and RGBA pixels of a PNG this code wrote (8-bit RGBA, no filters). */
function readPng(png: Buffer) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'the PNG signature')
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  let at = 8
  const data: Buffer[] = []
  while (at < png.length) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    if (type === 'IDAT') data.push(png.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const rows = inflateSync(Buffer.concat(data))
  const pixel = (x: number, y: number) => [...rows.subarray(y * (width * 4 + 1) + 1 + x * 4, y * (width * 4 + 1) + 1 + x * 4 + 4)]
  return { width, height, pixel }
}

// --- installing: manifest, worker, icons ------------------------------------------------------------

test('the manifest, the worker and the icons are served with their types, and only with the key', async () => {
  const { get } = await serve(() => 'ok', { config: { name: 'Nyx the long-named helper' } as Settings })
  for (const path of ['/manifest.webmanifest', '/sw.js', '/icons/icon-192.png']) assert.equal((await get(path, 'wrong')).status, 401, `${path} needs the key`)

  const res = await get('/manifest.webmanifest')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /^application\/manifest\+json/)
  const manifest = (await res.json()) as { name: string; short_name: string; start_url: string; scope: string; display: string; theme_color: string; icons: { src: string; sizes: string; type: string; purpose: string }[]; shortcuts: { name: string; url: string }[] }
  assert.equal(manifest.name, 'Nyx the long-named helper')
  assert.ok(manifest.short_name.length <= 12)
  assert.deepEqual([manifest.start_url, manifest.scope, manifest.display], ['/', '/', 'standalone'])
  assert.equal(manifest.theme_color, '#2b6a5e', 'the colour of the icon')
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'))
  assert.deepEqual(manifest.shortcuts.map((s) => s.url), ['/#/chat/talk', '/#/chat', '/#/now'])
  for (const icon of manifest.icons) {
    const got = await get(icon.src)
    assert.equal(got.status, 200, `${icon.src} is served`)
    assert.equal(got.headers.get('content-type'), icon.type)
    if (icon.type !== 'image/png') continue
    const png = readPng(Buffer.from(await got.arrayBuffer()))
    assert.equal(`${png.width}x${png.height}`, icon.sizes)
  }
  assert.equal((await get('/icons/apple-touch-icon.png')).status, 200)
  assert.equal((await get('/icons/badge-96.png')).status, 200)
  assert.equal((await get('/icons/nothing.png')).status, 404)

  const worker = await get('/sw.js')
  assert.match(worker.headers.get('content-type') ?? '', /^text\/javascript/)
  assert.equal(worker.headers.get('service-worker-allowed'), '/')
  assert.match(worker.headers.get('content-security-policy') ?? '', /default-src 'self'/)
  const code = await worker.text()
  assert.doesNotThrow(() => new VmScript(code), 'the worker is valid JavaScript')
  assert.match(code, /addEventListener\('push'/)
  assert.match(code, /pathname\.startsWith\('\/web\/'\)/, 'only the page and its files are kept offline, never the API')
})

test("the worker's sentences follow the home's wording, and nothing in them can break out of the script", async () => {
  const w = await serve()
  writeFileSync(join(w.paths.root, 'words.json'), JSON.stringify({ 'pocket.offline-title': 'Sin conexión </script><b>', 'pocket.shortcut-talk': 'Hablar' }))
  const code = await (await w.get('/sw.js')).text()
  assert.match(code, /"offline-title":"Sin conexión \\u003c\/script>\\u003cb>"/)
  assert.doesNotMatch(code, /<\/script>/)
  assert.doesNotThrow(() => new VmScript(code))
  const manifest = (await (await w.get('/manifest.webmanifest')).json()) as { shortcuts: { name: string }[] }
  assert.equal(manifest.shortcuts[0]!.name, 'Hablar')
})

test('the icons are drawn from icon.svg: round corners see-through, a maskable one filled to the edge, a white badge', () => {
  const plain = readPng(iconPng(192)!)
  assert.equal(plain.pixel(0, 0)[3], 0, 'a rounded corner is see-through')
  assert.deepEqual(plain.pixel(96, 96), [255, 255, 255, 255], 'the white dot in the middle')
  assert.deepEqual(plain.pixel(20, 96), [0x2b, 0x6a, 0x5e, 255], 'the green of the icon')
  const maskable = readPng(iconPng(512, 'maskable')!)
  assert.deepEqual(maskable.pixel(0, 0), [0x2b, 0x6a, 0x5e, 255], 'filled to the corner')
  const badge = readPng(iconPng(96, 'badge')!)
  assert.equal(badge.pixel(5, 48)[3], 0, 'no background')
  assert.deepEqual(badge.pixel(48, 48), [255, 255, 255, 255])
  // An icon this code cannot draw is not drawn wrong: it is not drawn at all.
  assert.equal(readSvg('<svg viewBox="0 0 32 32"><path d="M0 0h32v32z"/></svg>'), undefined)
  assert.equal(iconPng(64, 'plain', '<svg viewBox="0 0 32 32"><path d="M0 0h32v32z"/></svg>'), undefined)
})

// --- talking: the voice channel and its style ----------------------------------------------------------

test('a message said aloud arrives on the voice channel, and its answer is asked to be short and spoken', async () => {
  const w = await serve(() => 'It is ten past nine.')
  const answer = (await (await w.post('/api/talk', { text: 'what time is it' })).json()) as { event: number; how: string }
  assert.equal(answer.how, 'queued')
  await w.assistant.settle()
  const said = w.assistant.store.all<{ role: string; channel: string; text: string; event: number | null }>('SELECT role, channel, text, event FROM messages ORDER BY id')
  assert.deepEqual({ ...said[0] }, { role: 'user', channel: 'voice', text: 'what time is it', event: null })
  assert.ok(said.some((m) => m.role === 'assistant' && m.event === answer.event), 'the answer carries the event the page waits for')
  const prompt = w.prompts().at(-1)!
  assert.match(prompt, /talking with you by voice/)
  assert.match(prompt, /Write words to be heard, not read/)
  assert.match(prompt, /Keep it brief/)
  assert.equal((await w.post('/api/talk', { text: '   ' })).status, 400)

  // Typed on the dashboard: none of that.
  await w.post('/api/message', { text: 'and the date?' })
  await w.assistant.settle()
  assert.doesNotMatch(w.prompts().at(-1)!, /by voice|to be heard/)
})

test("the owner's own style for voice lies over the built-in one, a setting at a time", async () => {
  const w = await serve(() => 'ok', { config: { settings: { style: { channels: { voice: { length: 'thorough', language: 'Dutch' } } } } } as Settings })
  await w.post('/api/talk', { text: 'tell me about the build' })
  await w.assistant.settle()
  const prompt = w.prompts().at(-1)!
  assert.match(prompt, /Be thorough/)
  assert.doesNotMatch(prompt, /Keep it brief/)
  assert.match(prompt, /Write in Dutch/)
  assert.match(prompt, /Write words to be heard/, 'still spoken: only length and language were changed')
})

// --- the voice controller ------------------------------------------------------------------------------

const tick = () => new Promise((r) => setTimeout(r, 0))

function rig(options: { readAloud?: boolean; send?: (text: string) => unknown } = {}) {
  const ear = { calls: [] as string[], start: (continuous: boolean) => ear.calls.push(`start:${continuous}`), stop: () => ear.calls.push('stop'), abort: () => ear.calls.push('abort') }
  const speaker = { said: [] as string[], done: [] as (() => void)[], cancelled: 0, speak: (text: string, done: () => void) => (speaker.said.push(text), speaker.done.push(done)), cancel: () => speaker.cancelled++ }
  const sent: string[] = []
  let time = 0
  const views: Record<string, unknown>[] = []
  const c = voice.createVoiceController({
    ear,
    voice: speaker,
    send: async (text: string) => {
      sent.push(text)
      return options.send ? options.send(text) : { event: 7, how: 'queued' }
    },
    readAloud: () => options.readAloud ?? true,
    now: () => time,
    onChange: (v: Record<string, unknown>) => views.push(v),
  })
  return { c, ear, speaker, sent, views, advance: (ms: number) => (time += ms), state: () => c.view().state as string }
}

test('voice, hold to talk: listening while held, thinking once sent, speaking the answer, then idle', async () => {
  const r = rig()
  assert.equal(r.state(), 'idle')
  r.c.press()
  assert.equal(r.state(), 'listening')
  assert.deepEqual(r.ear.calls, ['start:true'], 'held: the ear stays open through pauses')
  r.c.heard('what time', false)
  assert.equal(r.c.view().heard, 'what time')
  r.c.release()
  assert.deepEqual(r.ear.calls.slice(1), ['stop'], 'let go: the browser is asked for its last words')
  r.c.heard('what time is it', true)
  assert.equal(r.state(), 'listening', 'still waiting for the ear to close')
  r.c.ended()
  assert.equal(r.state(), 'thinking')
  await tick()
  assert.deepEqual(r.sent, ['what time is it'])
  assert.equal(r.c.reply(8, 'Not this one.'), false, 'another turn is not read out')
  assert.equal(r.c.reply(7, '**Ten** past *nine*. See [the clock](https://example.net/clock).'), true)
  assert.equal(r.state(), 'speaking')
  assert.deepEqual(r.speaker.said, ['Ten past nine. See the clock.'])
  r.speaker.done[0]!()
  assert.equal(r.state(), 'idle')
  assert.equal(r.ear.calls.filter((c) => c.startsWith('start')).length, 1, 'push to talk does not listen by itself')
})

test('voice, barge-in: pressing while it speaks cuts it off and listens, and the cut answer does not finish later', async () => {
  const r = rig()
  r.c.press()
  r.c.release()
  r.c.heard('read me the report', true)
  r.c.ended()
  await tick()
  r.c.reply(7, 'The report has three parts. The first is long.')
  assert.equal(r.state(), 'speaking')
  r.c.press()
  assert.equal(r.speaker.cancelled, 1)
  assert.equal(r.state(), 'listening')
  assert.equal(r.c.view().bargeIns, 1)
  r.speaker.done[0]!() // the browser says the cut utterance ended
  assert.equal(r.state(), 'listening', 'a late "done" from the answer that was cut changes nothing')
})

test('voice, hands-free: it sends after a pause, keeps listening while it speaks, ignores its own echo and stops for the owner', async () => {
  const r = rig({ send: (text) => ({ event: text.includes('weather') ? 1 : 2 }) })
  r.c.setMode('hands-free')
  r.c.press()
  assert.deepEqual(r.ear.calls, ['start:false'], 'one utterance at a time')
  r.c.heard('how is the weather', true)
  assert.equal(r.state(), 'thinking', 'a pause sends')
  assert.ok(r.ear.calls.includes('abort'), 'the ear closes while it thinks')
  r.c.ended()
  await tick()
  r.c.reply(1, 'Sunny all day, with a light breeze in the afternoon.')
  assert.equal(r.state(), 'speaking')
  assert.equal(r.ear.calls.at(-1), 'start:false', 'listening again, for barge-in')
  r.c.heard('sunny all day with a light breeze', false)
  assert.equal(r.state(), 'speaking', 'its own words coming back are not the owner')
  assert.equal(r.speaker.cancelled, 0)
  r.c.heard('stop', false)
  assert.equal(r.state(), 'listening', 'a stop word cuts in, even when the answer has it')
  assert.equal(r.speaker.cancelled, 1)
  r.c.heard('actually what about tomorrow', true)
  assert.equal(r.state(), 'thinking')
  await tick()
  assert.deepEqual(r.sent, ['how is the weather', 'actually what about tomorrow'])
  r.c.ended()
  r.c.reply(2, 'Rain.')
  r.speaker.done.at(-1)!()
  assert.equal(r.state(), 'listening', 'after the answer, it listens again')
  // A tap ends the conversation.
  r.c.press()
  assert.equal(r.state(), 'idle')
})

test('voice, hands-free: after a while of silence it stops listening by itself, and says why', () => {
  const r = rig()
  r.c.setMode('hands-free')
  r.c.press()
  for (let i = 0; i < 6; i++) {
    r.advance(4000)
    r.c.ended() // the browser gives up on silence and the controller starts it again
    assert.equal(r.state(), 'listening')
  }
  r.advance(4000)
  r.c.ended()
  assert.equal(r.state(), 'idle')
  assert.equal(r.c.view().problem, 'silence')
})

test('voice: a blocked microphone, a failed send and an answer that comes early are each handled', async () => {
  const blocked = rig()
  blocked.c.press()
  blocked.c.failed('no-speech')
  assert.equal(blocked.state(), 'listening', 'silence is not a problem')
  blocked.c.failed('not-allowed')
  assert.equal(blocked.state(), 'idle')
  assert.equal(blocked.c.view().problem, 'not-allowed')

  const failing = rig({ send: () => Promise.reject(Error('offline')) })
  failing.c.press()
  failing.c.release()
  failing.c.heard('hello', true)
  failing.c.ended()
  await tick()
  await tick()
  assert.equal(failing.state(), 'idle')
  assert.equal(failing.c.view().problem, 'send')

  // The answer's message reached the page before the send said which turn it was.
  let resolve: (value: unknown) => void = () => {}
  const early = rig({ send: () => new Promise((r) => (resolve = r)) })
  early.c.press()
  early.c.release()
  early.c.heard('quick one', true)
  early.c.ended()
  await tick()
  assert.equal(early.c.reply(9, 'Done.'), false)
  resolve({ event: 9 })
  await tick()
  assert.equal(early.state(), 'speaking')
  assert.deepEqual(early.speaker.said, ['Done.'])

  // Reading aloud switched off: the answer is only shown.
  const silent = rig({ readAloud: false })
  silent.c.press()
  silent.c.release()
  silent.c.heard('hi', true)
  silent.c.ended()
  await tick()
  silent.c.reply(7, 'Hello.')
  assert.equal(silent.state(), 'idle')
  assert.deepEqual(silent.speaker.said, [])

  // A command is answered at once: nothing to wait for.
  const command = rig({ send: () => ({ event: null, how: 'command' }) })
  command.c.press()
  command.c.release()
  command.c.heard('slash status', true)
  command.c.ended()
  await tick()
  assert.equal(command.state(), 'idle')
})

test('voice: what is read aloud leaves out code and tables, reads links by name, and comes in short pieces', () => {
  assert.equal(voice.spokenText('## Done\n\n- Pushed the **release**\n- Tagged `v1.2`\n\n```sh\nnpm publish\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'), 'Done. Pushed the release. Tagged v1.2. The code is in the chat. The table is in the chat.')
  assert.equal(voice.spokenText('Read <https://example.net/a> first.'), 'Read a link first.')
  assert.equal(voice.isEcho('the build passed', 'The build passed on the second try.'), true)
  assert.equal(voice.isEcho('no wait go back', 'The build passed on the second try.'), false)
  assert.equal(voice.isEcho('wait', 'Please wait while I check.'), false, 'a stop word is never echo')
  assert.equal(voice.isEcho('', 'anything'), true, 'noise is no barge-in')
  const pieces = voice.speechChunks(`${'This is a sentence. '.repeat(30)}And one very long sentence ${'that goes on, '.repeat(30)}without end.`, 120) as string[]
  assert.ok(pieces.every((p) => p.length <= 120), 'no piece is longer than asked')
  assert.equal(pieces.join(' ').replace(/\s+/g, ' '), `${'This is a sentence. '.repeat(30)}And one very long sentence ${'that goes on, '.repeat(30)}without end.`.trim().replace(/\s+/g, ' '), 'nothing is lost')
})

test('the page starts the worker from its own files, links the manifest with the key, and keeps the key out of its code', async () => {
  const { readFileSync } = await import('node:fs')
  const html = readFileSync(new URL('../src/web/index.html', import.meta.url), 'utf8')
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials">/)
  const pocket = readFileSync(new URL('../src/web/pocket.js', import.meta.url), 'utf8')
  assert.match(pocket, /serviceWorker\s*\.register\('\/sw\.js', \{ scope: '\/' \}\)/)
  assert.doesNotMatch(pocket, /assistant_key|[?&]key=/)
})
