// Voice notes: the reader that turns an audio file on an incoming message into text, with
// the "command" transcriber run against a tiny stand-in program (written into the throwaway
// home at test time and started with node) and the "http" transcriber against a stand-in
// fetch. No speech model is involved anywhere, so what these tests show is the plumbing:
// what is run or sent, what comes back into the message, and that a failure never costs the
// owner their message. Whether a real model hears the words right cannot be checked here.

import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Attachment } from '../src/assistant.ts'
import { audioSeconds, formBody, isVoice, registerTranscriber, setVoiceFetch, transcribe, voiceStatus, type VoiceFetch } from '../src/parts/voice.ts'
import * as registry from '../src/registry.ts'
import { findRoute } from '../src/registry.ts'
import { makeHome, world, type Settings, type World } from './support.ts'

// --- helpers ---

const voice = (settings: Record<string, unknown>) => ({ settings: { voice: settings } }) as unknown as Settings
const userTexts = (w: World) => w.assistant.store.recentMessages(50).filter((m) => m.role === 'user').map((m) => m.text)
const errors = (w: World) => w.assistant.store.activity(100).filter((a) => a.kind === 'error').map((a) => a.text)
const everything = (w: World) => JSON.stringify([w.assistant.store.activity(500), w.assistant.store.recentMessages(100), w.assistant.store.all('SELECT * FROM kv'), w.assistant.store.all('SELECT * FROM events'), w.assistant.store.all('SELECT * FROM steps')])
/** Folders this part made in the temp folder and has not removed. */
const leftovers = () => readdirSync(tmpdir()).filter((name) => name.startsWith('assistant-voice-'))

/** A stand-in for a speech program. It "hears" whatever stands after "SAYS:" in the file, and does as the file's first word tells it. */
function fakeProgram(paths: { root: string }): string {
  const file = join(paths.root, 'fake-transcriber.mjs')
  writeFileSync(
    file,
    `import { readFileSync, existsSync } from 'node:fs'
const args = process.argv.slice(2)
const audio = args.map((a) => a.replace(/^--input=/, '')).find((a) => existsSync(a))
const content = audio ? readFileSync(audio, 'latin1') : ''
if (content.startsWith('FAIL')) { console.error('loading model...'); console.error('cannot decode ' + audio); process.exit(3) }
if (content.startsWith('HANG')) setInterval(() => {}, 1000)
else if (content.startsWith('FLOOD')) process.stdout.write('word '.repeat(300000))
else if (content.startsWith('ARGS')) console.log(JSON.stringify({ args: args.map((a) => (a === audio ? '<file>' : a)), secret: process.env.TEST_VOICE_SECRET ?? null, name: audio.split('/').pop() }))
else console.log('  ' + (content.split('SAYS:')[1] ?? '[BLANK_AUDIO]') + '\\n')
`,
  )
  return file
}
const note = (content: string, name = 'voice-7.ogg', mimeType = 'audio/ogg'): Attachment => ({ name, mimeType, data: Buffer.from(content, 'latin1') })

/** A world whose transcriber is the stand-in program. */
function programWorld(more: Record<string, unknown> = {}): World {
  const paths = makeHome(voice({ provider: 'command', command: process.execPath, args: ['PLACEHOLDER', '{file}'], ...more }))
  const program = fakeProgram(paths)
  // The program's own path is only known once the home exists.
  const config = JSON.parse(readFileSync(paths.config, 'utf8')) as { settings: { voice: { args: string[] } } }
  config.settings.voice.args = config.settings.voice.args.map((arg) => (arg === 'PLACEHOLDER' ? program : arg))
  writeFileSync(paths.config, JSON.stringify(config))
  return world(({ request }) => `Heard: ${/\(voice note[^)]*\) ([^\n]*)/.exec(request.prompt)?.[1] ?? 'nothing'}`, { paths })
}

// --- which files, and how long ---

test('audio files are told from other files by type or by name, and Ogg and WAV recordings know their length', () => {
  for (const [name, type] of [['voice-1.ogg', 'audio/ogg'], ['a.bin', 'audio/ogg; codecs=opus'], ['memo.m4a', 'audio/mp4'], ['x', 'audio/mpeg'], ['x', 'audio/x-wav'], ['rec.webm', 'audio/webm'], ['Recording.M4A', 'application/octet-stream'], ['note.opus', ''], ['a.wav', 'application/octet-stream']] as const)
    assert.equal(isVoice({ name, mimeType: type }), true, `${name} (${type})`)
  for (const [name, type] of [['clip.webm', 'video/webm'], ['photo.jpg', 'image/jpeg'], ['report.pdf', 'application/pdf'], ['song.ogg.txt', 'text/plain'], ['notes.ogg', 'text/plain'], ['file', 'application/octet-stream']] as const)
    assert.equal(isVoice({ name, mimeType: type }), false, `${name} (${type})`)

  // WAV: 16,000 bytes a second, 48,000 bytes of sound.
  const wav = Buffer.alloc(44 + 48_000)
  wav.write('RIFF', 0, 'latin1')
  wav.write('WAVEfmt ', 8, 'latin1')
  wav.writeUInt32LE(16_000, 28)
  wav.write('data', 36, 'latin1')
  wav.writeUInt32LE(48_000, 40)
  assert.equal(audioSeconds(wav), 3)

  // Ogg Opus, as a phone records it: the last page counts the samples, at 48,000 a second.
  const page = (samples: number, payload: string) => {
    const head = Buffer.alloc(27)
    head.write('OggS', 0, 'latin1')
    head.writeBigUInt64LE(BigInt(samples), 6)
    return Buffer.concat([head, Buffer.from(payload, 'latin1')])
  }
  assert.equal(audioSeconds(Buffer.concat([page(0, 'OpusHead-and-settings'), page(0, 'OpusTags'), page(48_000 * 12, 'x'.repeat(200)), page(48_000 * 75, 'y'.repeat(200))])), 75)
  assert.equal(audioSeconds(Buffer.from('ID3 an mp3 file, whose length is not worked out here'.repeat(3))), undefined)
  assert.equal(audioSeconds(Buffer.from('OggS')), undefined)
})

// --- "command" ---

test('a voice note becomes the words in it, marked as a voice note, and the audio stays attached', async () => {
  const w = programWorld()
  const before = leftovers()
  const received = await w.assistant.take('', 'telegram', [note('OPUS-BYTES SAYS:Remind me to   call the plumber\ntomorrow at nine.')])
  assert.equal(received.how, 'queued')
  await w.assistant.settle()
  // The owner's message, as the conversation shows it and as the model reads it.
  assert.equal(userTexts(w)[0], '(voice note) Remind me to call the plumber tomorrow at nine.\n\n[file: voice-7.ogg]')
  assert.match(w.engine.requests[0]!.prompt, /Sam says:\n\n\(voice note\) Remind me to call the plumber tomorrow at nine\./)
  assert.equal(w.assistant.store.recentMessages(5).at(-1)!.text, 'Heard: Remind me to call the plumber tomorrow at nine.')
  // The audio is kept where every attachment is, and the copy made for the program is gone.
  const saved = /- (\S*voice-7\.ogg) \(audio\/ogg\)/.exec(w.engine.requests[0]!.prompt)?.[1]
  assert.ok(saved && saved.startsWith(w.paths.workspace) && readFileSync(saved, 'latin1').startsWith('OPUS-BYTES'))
  assert.deepEqual(leftovers(), before)

  // Typed words stay first, each of several notes is named, and a file that is not audio is left alone.
  await w.assistant.take('Two thoughts:', 'dashboard', [note('SAYS:first', 'a.ogg'), { name: 'photo.jpg', mimeType: 'image/jpeg', data: Buffer.from('jpg') }, note('SAYS:second', 'b.m4a', 'application/octet-stream')])
  await w.assistant.settle()
  assert.equal(userTexts(w)[1], 'Two thoughts:\n\n(voice note a.ogg) first\n\n(voice note b.m4a) second\n\n[file: a.ogg] [file: photo.jpg] [file: b.m4a]')
  // Audio that came as base64 text, as the dashboard sends it.
  await w.assistant.take('', 'dashboard', [{ name: 'memo.wav', mimeType: 'audio/wav', data: Buffer.from('SAYS:from the browser').toString('base64') }])
  await w.assistant.settle()
  assert.match(userTexts(w)[2]!, /^\(voice note\) from the browser\n\n/)
  assert.deepEqual(errors(w), [])
  // What is said is never a command: "/status" spoken aloud is words for the model.
  const turns = w.engine.requests.length
  await w.assistant.take('', 'dashboard', [note('SAYS:/status', 'said.ogg')])
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, turns + 1)
  assert.equal(userTexts(w)[3], '(voice note) /status\n\n[file: said.ogg]')
})

test('the program gets the file as one argument, its other arguments exactly as written, no shell, and none of the assistant\'s secrets', async () => {
  process.env.TEST_VOICE_SECRET = 'do-not-pass-this-on'
  const odd = '$(echo injected) ; `id` && "quoted" > /tmp/x'
  const w = programWorld({ args: ['PLACEHOLDER', '--model', 'base en', '--input={file}', odd] })
  const result = await transcribe(w.assistant, note('ARGS', 'my voice; note.oga'))
  assert.ok('text' in result, JSON.stringify(result))
  const seen = JSON.parse(result.text) as { args: string[]; secret: string | null; name: string }
  // Every argument arrived as one piece, untouched: nothing was run through a shell.
  assert.equal(seen.args.length, 4)
  assert.deepEqual([seen.args[0], seen.args[1], seen.args[3]], ['--model', 'base en', odd])
  assert.match(seen.args[2]!, /^--input=\/.*assistant-voice-.*\/voice\.oga$/)
  assert.equal(seen.secret, null)

  // Without "{file}" among the arguments, the path is added at the end. The copy has a plain name, whatever the file was called.
  const plain = programWorld({ args: ['PLACEHOLDER', '--fast'] })
  const second = await transcribe(plain.assistant, note('ARGS', '../../etc/passwd.ogg'))
  assert.ok('text' in second)
  assert.deepEqual(JSON.parse(second.text), { args: ['--fast', '<file>'], secret: null, name: 'voice.ogg' })
  delete process.env.TEST_VOICE_SECRET
})

test('a transcriber that fails, hangs, hears nothing or is not there never loses the message', async () => {
  const w = programWorld({ timeoutSeconds: 1 })
  const before = leftovers()

  await w.assistant.take('listen to this', 'telegram', [note('FAIL')])
  await w.assistant.settle()
  assert.equal(userTexts(w)[0], 'listen to this\n\n(voice note: not turned into text, so what was said is not known. Reason: the program ended with code 3: cannot decode the file.)\n\n[file: voice-7.ogg]')
  assert.equal(w.engine.requests.length, 1, 'the message still reached the assistant')
  assert.deepEqual(errors(w), ['A voice note could not be transcribed: the program ended with code 3: cannot decode the file.'])

  // Silence is not words.
  assert.deepEqual(await transcribe(w.assistant, note('no marker in here')), { problem: 'nothing could be heard in it' })
  // A program that never finishes is stopped when its time is up.
  const started = Date.now()
  assert.deepEqual(await transcribe(w.assistant, note('HANG')), { problem: 'it did not finish within 1 seconds' })
  assert.ok(Date.now() - started < 4000)
  // One that never stops talking is cut off, and what it said is cut to size.
  const flood = await transcribe(w.assistant, note('FLOOD'))
  assert.ok('text' in flood && flood.text.length < 10_100 && flood.text.endsWith('(cut: the voice note goes on)'))
  assert.deepEqual(leftovers(), before)

  // Too large, and too long, are said before anything is run.
  const small = programWorld({ maxBytes: 1000, maxSeconds: 10 })
  assert.deepEqual(await transcribe(small.assistant, note('SAYS:'.padEnd(5000, 'x'))), { problem: 'it is 0.0 MB, over the limit of 0.0 MB' })
  const wav = Buffer.alloc(900)
  wav.write('RIFF', 0, 'latin1')
  wav.write('WAVEfmt ', 8, 'latin1')
  wav.writeUInt32LE(10, 28)
  wav.write('data', 36, 'latin1')
  wav.writeUInt32LE(800, 40)
  assert.deepEqual(await transcribe(small.assistant, { name: 'long.wav', mimeType: 'audio/wav', data: wav }), { problem: 'it is 80 seconds long, over the limit of 10' })

  // The program is not installed.
  const missing = world(() => 'ok', { config: voice({ provider: 'command', command: 'no-such-transcriber-anywhere' }) })
  await missing.assistant.take('', 'telegram', [note('SAYS:hello')])
  await missing.assistant.settle()
  assert.match(userTexts(missing)[0]!, /^\(voice note: not turned into text, so what was said is not known\. Reason: could not start "no-such-transcriber-anywhere" \(ENOENT\)\.\)\n\n\[file: voice-7\.ogg\]$/)
  assert.equal(missing.engine.requests.length, 1)
  assert.deepEqual(voiceStatus(missing.assistant), { provider: 'command', available: false, detail: 'Voice notes cannot be transcribed yet: the program "no-such-transcriber-anywhere" was not found on this machine.' })
})

test('switched off, a voice note goes through unchanged with one line saying it was not understood', async () => {
  const w = world(() => 'ok')
  await w.assistant.take('hello', 'telegram', [note('SAYS:secret words')])
  await w.assistant.take('just text', 'telegram')
  await w.assistant.take('a picture', 'telegram', [{ name: 'p.jpg', mimeType: 'image/jpeg', data: Buffer.from('x') }])
  await w.assistant.settle()
  assert.deepEqual(userTexts(w), [
    'hello\n\n(voice note: not turned into text, so what was said is not known. Reason: transcription is switched off (/voice says how to switch it on).)\n\n[file: voice-7.ogg]',
    'just text',
    'a picture\n\n[file: p.jpg]',
  ])
  // Off is a choice: nothing is reported as a failure.
  assert.deepEqual(errors(w), [])
  assert.deepEqual(voiceStatus(w.assistant), { provider: 'none', available: false, detail: 'Voice notes are not transcribed. Set settings.voice.provider to "command" or "http". docs/voice.md has a full example of each.' })
})

// --- "http" ---

type Sent = { url: string; headers: Record<string, string>; body: Buffer; redirect: string }
const KEY = 'sk-test-voice-key-123456'

/** A stand-in transcription server. answer may return a status and body, or an Error to throw as fetch does. */
function fakeServer(t: { after(fn: () => void): void }, answer: (sent: Sent) => { status?: number; body: string } | Error): Sent[] {
  const calls: Sent[] = []
  const fetchWith: VoiceFetch = async (url, init) => {
    const sent = { url, headers: init.headers, body: Buffer.from(init.body), redirect: init.redirect }
    calls.push(sent)
    const reply = answer(sent)
    if (reply instanceof Error) throw reply
    return { ok: (reply.status ?? 200) < 300, status: reply.status ?? 200, text: async () => reply.body }
  }
  setVoiceFetch(fetchWith)
  t.after(() => setVoiceFetch(undefined))
  return calls
}

/** The fields and the file of a multipart body. */
function readForm(sent: Sent) {
  const boundary = /boundary=(.+)$/.exec(sent.headers['content-type']!)![1]!
  const fields: Record<string, string> = {}
  let file: { filename: string; type: string; data: string } | undefined
  for (const part of sent.body.toString('latin1').split(`--${boundary}`).slice(1, -1)) {
    const [head, ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n')
    const body = rest.join('\r\n\r\n').replace(/\r\n$/, '')
    const name = /name="([^"]*)"/.exec(head!)![1]!
    const filename = /filename="([^"]*)"/.exec(head!)?.[1]
    if (filename !== undefined) file = { filename, type: /Content-Type: (.*)/.exec(head!)![1]!, data: body }
    else fields[name] = body
  }
  return { fields, file }
}

test('the http transcriber uploads the audio as a form, with the key from the environment, and reads the text', async (t) => {
  process.env.TEST_VOICE_KEY = KEY
  const calls = fakeServer(t, () => ({ body: JSON.stringify({ text: ' Buy oat milk and stamps. ' }) }))
  const w = world(({ request }) => (/oat milk/.test(request.prompt) ? 'Added to the list.' : 'What?'), { config: voice({ provider: 'http', url: 'https://speech.example.net/v1/', model: 'whisper-1', keyEnv: 'TEST_VOICE_KEY', language: 'en' }) })
  // Every byte value, so the upload is shown to be exact.
  const audio = Buffer.from(Array.from({ length: 600 }, (_v, i) => i % 256))
  await w.assistant.take('', 'telegram', [{ name: 'voice-9.oga', mimeType: 'audio/ogg', data: audio }])
  await w.assistant.settle()
  assert.equal(userTexts(w)[0], '(voice note) Buy oat milk and stamps.\n\n[file: voice-9.oga]')
  assert.equal(w.assistant.store.recentMessages(5).at(-1)!.text, 'Added to the list.')

  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.url, 'https://speech.example.net/v1/audio/transcriptions')
  assert.equal(calls[0]!.headers.authorization, `Bearer ${KEY}`)
  assert.equal(calls[0]!.redirect, 'error')
  const form = readForm(calls[0]!)
  assert.deepEqual(form.fields, { model: 'whisper-1', response_format: 'json', language: 'en' })
  // ".oga" is an Ogg file, and is named so the server can tell.
  assert.deepEqual([form.file!.filename, form.file!.type], ['voice.ogg', 'audio/ogg'])
  assert.ok(Buffer.from(form.file!.data, 'latin1').equals(audio))
  assert.deepEqual(voiceStatus(w.assistant), { provider: 'http', available: true, detail: 'Voice notes are transcribed by the server at speech.example.net, model whisper-1: the audio is sent there.' })

  // A full address is used as it is, a local server needs no key, and a plain-text answer is taken as the words.
  const local = world(() => 'ok', { config: voice({ provider: 'http', url: 'http://localhost:8000/v1/audio/transcriptions', model: 'small' }) })
  const second = fakeServer(t, () => ({ body: 'plain words\n' }))
  assert.deepEqual(await transcribe(local.assistant, note('x', 'memo.m4a', 'audio/mp4')), { text: 'plain words' })
  assert.equal(second[0]!.url, 'http://localhost:8000/v1/audio/transcriptions')
  assert.equal(second[0]!.headers.authorization, undefined)
  assert.deepEqual(readForm(second[0]!).fields, { model: 'small', response_format: 'json' })
  assert.equal(readForm(second[0]!).file!.filename, 'voice.m4a')
  assert.match(voiceStatus(local.assistant).detail, /the server at localhost:8000, model small, on this machine\.$/)

  // A form field cannot break out of its part.
  const tricky = formBody({ model: 'a\r\n--x\r\nContent-Disposition: form-data; name="evil"' }, { name: 'a"b\r\n.ogg', type: 'audio/ogg', data: Buffer.from('z') })
  assert.equal(tricky.body.toString('latin1').split('\r\n\r\n').length, 3, 'one field and one file, and no part more')
  assert.equal(/name="evil"\r\n\r\n/.test(tricky.body.toString('latin1')), false)
})

test('a failing server never loses the message, and the key never reaches an error, the conversation or the state', async (t) => {
  process.env.TEST_VOICE_KEY = KEY
  let mode = 'refused'
  const calls = fakeServer(t, () => {
    if (mode === 'refused') return { status: 401, body: JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }) }
    if (mode === 'down') return Object.assign(new TypeError(`fetch failed: https://speech.example.net/v1/audio/transcriptions with Bearer ${KEY}`), { cause: { code: 'ECONNREFUSED' } })
    if (mode === 'leaky') return new Error(`boom ${KEY}`)
    if (mode === 'html') return { body: '<html>Gateway</html>' }
    return { body: JSON.stringify({ words: [] }) }
  })
  const w = world(() => 'I could not hear that one.', { config: voice({ provider: 'http', url: 'https://speech.example.net/v1', model: 'whisper-1', keyEnv: 'TEST_VOICE_KEY' }) })
  const reason = async () => {
    const result = await transcribe(w.assistant, note('x'))
    assert.ok('problem' in result)
    return result.problem
  }

  await w.assistant.take('what about this', 'telegram', [note('x')])
  await w.assistant.settle()
  assert.equal(userTexts(w)[0], 'what about this\n\n(voice note: not turned into text, so what was said is not known. Reason: the transcription server answered HTTP 401.)\n\n[file: voice-7.ogg]')
  assert.equal(w.engine.requests.length, 1)

  mode = 'down'
  assert.equal(await reason(), 'the transcription server could not be reached (ECONNREFUSED)')
  mode = 'leaky'
  assert.equal(await reason(), 'the transcription server could not be reached')
  mode = 'html'
  assert.equal(await reason(), 'the transcription server answered with something that holds no text')
  mode = 'empty'
  assert.equal(await reason(), 'the transcription server answered with something that holds no text')
  assert.equal(everything(w).includes(KEY), false)
  assert.equal(everything(w).includes('sk-test'), false)
  assert.equal(w.engine.requests.map((r) => r.prompt).join('\n').includes(KEY), false)

  // A transcriber of someone else's that puts the key in its error: it is still taken out.
  registerTranscriber('careless', { available: () => ({ ok: true, detail: 'a test' }), transcribe: async () => Promise.reject(Error(`failed with key ${KEY}`)) })
  const careless = world(() => 'ok', { config: voice({ provider: 'careless', keyEnv: 'TEST_VOICE_KEY' }) })
  assert.deepEqual(await transcribe(careless.assistant, note('x')), { problem: 'failed with key [key]' })

  // Settings that would send the key in the open, or that are incomplete, are refused before any request.
  const before = calls.length
  const bad = async (settings: Record<string, unknown>) => {
    const other = world(() => 'ok', { config: voice({ provider: 'http', model: 'm', ...settings }) })
    const result = await transcribe(other.assistant, note('x'))
    assert.equal(voiceStatus(other.assistant).available, false)
    return 'problem' in result ? result.problem : 'no problem'
  }
  assert.match(await bad({ url: 'http://speech.example.net/v1', keyEnv: 'TEST_VOICE_KEY' }), /not encrypted \(http\), so the key would be sent in the open/)
  assert.match(await bad({ url: 'https://user:pass@speech.example.net/v1' }), /must not hold a name or password/)
  assert.match(await bad({ url: 'ftp://speech.example.net' }), /must start with https:\/\/ or http:\/\//)
  assert.match(await bad({ url: '' }), /settings\.voice\.url is empty/)
  assert.match(await bad({ url: 'https://speech.example.net/v1', keyEnv: 'TEST_VOICE_KEY_NOT_SET' }), /the environment variable TEST_VOICE_KEY_NOT_SET is not set/)
  assert.match(await bad({ url: 'https://speech.example.net/v1', keyEnv: KEY }), /name of an environment variable, never the key itself/)
  assert.match(await bad({ url: 'https://speech.example.net/v1', model: '' }), /settings\.voice\.model is empty/)
  assert.equal(calls.length, before)
})

// --- status ---

test('/voice and GET /api/voice say whether voice notes are transcribed and by what, and a new transcriber is one call', async () => {
  const w = programWorld()
  const status = voiceStatus(w.assistant)
  assert.deepEqual([status.provider, status.available], ['command', true])
  assert.equal(status.detail, `Voice notes are transcribed by the program ${process.execPath}, on this machine.`)
  const route = findRoute('GET', '/api/voice')!
  assert.deepEqual(await route.route.handler({ assistant: w.assistant } as never), status)

  w.assistant.receive('/voice')
  await w.assistant.settle()
  const said = w.assistant.store.recentMessages(5).at(-1)!
  assert.equal(said.role, 'note')
  assert.equal(said.text, `${status.detail}\nLimits: 25.0 MB, 600 seconds of audio (where the length can be told), 120 seconds to finish.`)
  assert.equal(w.engine.requests.length, 0)

  // An extension finds the register function on the registry's shelf, where the registry has one.
  const use = (registry as unknown as { use?: (name: string) => unknown }).use
  if (use) assert.equal(use('registerTranscriber'), registerTranscriber)
  // A transcriber added by an extension, picked by name.
  registerTranscriber('backwards', { available: () => ({ ok: true, detail: 'a test transcriber' }), transcribe: async (file) => [...file.data.toString('latin1')].reverse().join('') })
  const custom = world(() => 'ok', { config: voice({ provider: 'backwards' }) })
  assert.deepEqual(await transcribe(custom.assistant, note('olleh')), { text: 'hello' })
  assert.equal(voiceStatus(custom.assistant).detail, 'Voice notes are transcribed by a test transcriber.')
  const unknown = world(() => 'ok', { config: voice({ provider: 'whisperr' }) })
  assert.match(voiceStatus(unknown.assistant).detail, /^There is no transcriber called "whisperr"\. Known: command, http/)
  assert.match(JSON.stringify(await transcribe(unknown.assistant, note('x'))), /there is no transcriber called \\"whisperr\\"/)
  assert.equal(existsSync(join(w.paths.root, 'fake-transcriber.mjs')), true)
})

test('"maxChars" decides how much of a transcript is kept, and a words file changes what /voice says', async () => {
  registerTranscriber('backwards', { available: () => ({ ok: true, detail: 'a test transcriber' }), transcribe: async (file) => [...file.data.toString('latin1')].reverse().join('') })
  const w = world(() => 'ok', { config: voice({ provider: 'backwards', maxChars: 120 }) })
  const result = await transcribe(w.assistant, note('x'.repeat(500)))
  assert.ok('text' in result && result.text === `${'x'.repeat(120)} … (cut: the voice note goes on)`, JSON.stringify(result))
  writeFileSync(join(w.paths.root, 'words.json'), JSON.stringify({ 'voice.ready': 'Notas de voz: {{detail}}.' }))
  assert.equal(voiceStatus(w.assistant).detail, 'Notas de voz: a test transcriber.')
})
