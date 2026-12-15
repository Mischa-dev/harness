// Voice notes become text. When a message from the owner arrives with an audio file (from
// Telegram, the dashboard or any other channel that calls assistant.take), this part
// transcribes it and adds the words to the message as "(voice note) ...", so a thought said
// aloud is handled like one that was typed. The audio file stays attached. docs/voice.md is
// the owner's guide.
//
// Nothing is transcribed until the owner picks a transcriber in settings.voice.provider:
//   "command"  a program on this machine (whisper.cpp or anything that prints text), so the
//              audio never leaves it
//   "http"     a server with an OpenAI-style /audio/transcriptions address
// When transcription is off or fails, the message goes through exactly as it came, with one
// line saying the voice note was not understood and why. A voice note is never lost here.
//
// To add a transcriber: registerTranscriber('name', { available(settings), transcribe(file, options) })
// from a file in src/parts/ or the home's extensions folder, then set provider to its name.
// What "/voice" says is registered under "voice." below, so a words.json can reword it.
//
// The key for an "http" server is named by an environment variable and never appears in an
// error. Not run against a real speech model here: the tests use a stand-in program and a
// stand-in server.

import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, extname, join, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Type } from 'typebox'
import type { Assistant, Attachment } from '../assistant.ts'
import * as registry from '../registry.ts'
import { registerCommand, registerIncoming, registerRoute, registerSettings, settingsOf } from '../registry.ts'
import { spawnRunner, type Runner } from '../sources/core.ts'
import { registerWords, say } from '../words.ts'

// --- settings: config.settings.voice ----------------------------------------------------------------

export type VoiceSettings = {
  provider: string
  command: string
  args: string[]
  url: string
  model: string
  keyEnv: string
  language: string
  maxSeconds: number
  maxBytes: number
  timeoutSeconds: number
  maxChars: number
}

registerSettings('voice', {
  description: 'Turning voice notes into text. Off until a provider is chosen. docs/voice.md has a full example of each.',
  schema: Type.Object(
    {
      provider: Type.String({ description: '"none" (voice notes are not transcribed), "command" (a program on this machine), "http" (a server with an OpenAI-style /audio/transcriptions address), or a transcriber an extension registered.' }),
      command: Type.String({ description: 'command: the program to run. It is started directly, never through a shell, and must print the text.' }),
      args: Type.Array(Type.String(), { description: 'command: its arguments, one per entry. "{file}" is replaced by the path of the audio file. Without it, the path is added as the last argument.' }),
      url: Type.String({ description: 'http: the server, such as "https://api.openai.com/v1" or "http://localhost:8000/v1". "/audio/transcriptions" is added when it is not there.' }),
      model: Type.String({ description: 'http: the model name the server expects, such as "whisper-1".' }),
      keyEnv: Type.String({ description: 'http: the name of the environment variable that holds the API key. Empty for a server that needs none.' }),
      language: Type.String({ description: 'http: the language spoken, as a two-letter code such as "en" or "de". Empty lets the server work it out.' }),
      maxSeconds: Type.Integer({ description: 'A voice note longer than this is not transcribed. The length is only known for Ogg (what phones record) and WAV files.', minimum: 1, maximum: 86_400 }),
      maxBytes: Type.Integer({ description: 'A voice note larger than this is not transcribed.', minimum: 1000, maximum: 500_000_000 }),
      timeoutSeconds: Type.Integer({ description: 'Transcribing one voice note is given up after this long.', minimum: 1, maximum: 3600 }),
      maxChars: Type.Integer({ description: 'The most characters of one transcript that are kept. A longer one is cut and says so.', minimum: 100, maximum: 100_000 }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { provider: 'none', command: '', args: [], url: '', model: '', keyEnv: '', language: '', maxSeconds: 600, maxBytes: 25_000_000, timeoutSeconds: 120, maxChars: 10_000 },
})

export const voiceSettings = (assistant: Assistant) => settingsOf<VoiceSettings>(assistant.config, 'voice')

// --- transcribers -----------------------------------------------------------------------------------

/** One audio file, both ways a transcriber may want it: its bytes, and a path where they are saved while it runs. */
export type VoiceFile = { name: string; mimeType: string; data: Buffer; path: string }
export type VoiceFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal; redirect: 'error' },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>
export type TranscribeOptions = {
  settings: VoiceSettings
  /** Aborted when the time for this voice note is up. */
  signal: AbortSignal
  /** How to make an HTTP request and run a program (stand-ins in tests). */
  fetch: VoiceFetch
  run: Runner
}
export type Transcriber = {
  /** Could it work with these settings? Says what it would use, or what is missing. Must not send or run anything. */
  available(settings: VoiceSettings): { ok: boolean; detail: string }
  /** The words in the file. Throw with a text that is safe to show (no key, no address with a key in it). */
  transcribe(file: VoiceFile, options: TranscribeOptions): Promise<string>
}

const transcribers = new Map<string, Transcriber>()
export function registerTranscriber(name: string, transcriber: Transcriber) {
  transcribers.set(name, transcriber)
}
export const transcriberNames = () => [...transcribers.keys()]
// For an extension, which is handed the registry and should not import this file by path:
// use('registerTranscriber'). Looked up loosely, so this file also loads where the registry has no such shelf.
const offer = (registry as unknown as { provide?: (name: string, value: unknown) => void }).provide
offer?.('registerTranscriber', registerTranscriber)

let fetcher: VoiceFetch | undefined
let runner: Runner | undefined
/** Use this fetch for the "http" transcriber (tests pass a stand-in). undefined puts the real one back. */
export function setVoiceFetch(next?: VoiceFetch) {
  fetcher = next
}
/** The same for the program runner of the "command" transcriber. */
export function setVoiceRunner(next?: Runner) {
  runner = next
}

// --- "command": a program on this machine -----------------------------------------------------------

/** The little of the assistant's own environment the program is given. Keys and tokens stay behind. */
const PASSED_ON = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR']
const OUTPUT_MAX = 200_000

/** Where a program is, looked up the way a shell would, without running it. */
function findProgram(command: string): string | undefined {
  const runnable = (path: string) => {
    try {
      accessSync(path, constants.X_OK)
      return true
    } catch {
      return false
    }
  }
  if (command.includes(sep) || command.includes('/')) return runnable(command) ? command : undefined
  return (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, command))
    .find(runnable)
}

registerTranscriber('command', {
  available(settings) {
    if (!settings.command) return { ok: false, detail: 'settings.voice.command is empty. Name the program that turns an audio file into text.' }
    const found = findProgram(settings.command)
    return found ? { ok: true, detail: `the program ${found}, on this machine` } : { ok: false, detail: `the program "${settings.command}" was not found on this machine` }
  },
  async transcribe(file, { settings, signal, run }) {
    if (!settings.command) throw Error('settings.voice.command is empty')
    // The arguments are the settings' own words. The only thing put into them is the path of the audio file, as one argument.
    const args = settings.args.map((arg) => arg.split('{file}').join(file.path))
    if (!settings.args.some((arg) => arg.includes('{file}'))) args.push(file.path)
    const env: Record<string, string> = {}
    for (const name of PASSED_ON) if (process.env[name] !== undefined) env[name] = process.env[name]!
    const result = await run(settings.command, args, { cwd: tmpdir(), env, maxBytes: OUTPUT_MAX, signal })
    if (signal.aborted) throw Error(`the program did not finish within ${settings.timeoutSeconds} seconds`)
    if (result.code !== 0 && !result.truncated) {
      const said = result.stderr.trim().split('\n').pop()?.split(file.path).join('the file').slice(0, 200)
      throw Error(`the program ended with ${result.code === null ? 'a signal' : `code ${result.code}`}${said ? `: ${said}` : ''}`)
    }
    return result.stdout
  },
})

// --- "http": an OpenAI-style transcription server ---------------------------------------------------

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i

/** The address to post to, and what is wrong with the settings if anything is. */
function endpoint(settings: VoiceSettings): { url?: URL; problem?: string } {
  if (!settings.url) return { problem: 'settings.voice.url is empty. Give the address of the transcription server.' }
  let url: URL
  try {
    url = new URL(/\/audio\/transcriptions\/?$/.test(settings.url) ? settings.url : `${settings.url.replace(/\/+$/, '')}/audio/transcriptions`)
  } catch {
    return { problem: 'settings.voice.url is not a full address (it should start with https:// or http://)' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { problem: 'settings.voice.url must start with https:// or http://' }
  if (url.username || url.password) return { problem: 'settings.voice.url must not hold a name or password. Use keyEnv for the key.' }
  if (settings.keyEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(settings.keyEnv)) return { problem: 'settings.voice.keyEnv is the name of an environment variable, never the key itself' }
  if (settings.keyEnv && !process.env[settings.keyEnv]) return { problem: `the environment variable ${settings.keyEnv} is not set` }
  // A key sent without encryption can be read by anyone on the way. Only this machine itself is exempt.
  if (settings.keyEnv && url.protocol === 'http:' && !LOCAL_HOST.test(url.hostname)) return { problem: 'settings.voice.url is not encrypted (http), so the key would be sent in the open. Use https, or leave keyEnv empty for a server that needs no key.' }
  return { url }
}

/** A file name the server can tell the format from. Some refuse ".oga" and ".opus", which are Ogg files. */
function uploadName(file: VoiceFile): string {
  const ext = extname(file.name).toLowerCase().replace(/^\.(oga|opus)$/, '.ogg') || (/ogg|opus/.test(file.mimeType) ? '.ogg' : /wav/.test(file.mimeType) ? '.wav' : /mp4|m4a/.test(file.mimeType) ? '.m4a' : /webm/.test(file.mimeType) ? '.webm' : '.mp3')
  return `voice${ext.replace(/[^.a-z0-9]/g, '')}`
}

/** A multipart/form-data body, put together by hand. Field values are short plain texts, and the file's bytes go in as they are. */
export function formBody(fields: Record<string, string>, file: { name: string; type: string; data: Uint8Array }): { body: Buffer; contentType: string } {
  const boundary = `----assistant${randomBytes(12).toString('hex')}`
  const plain = (text: string) => text.replace(/[\r\n"]/g, ' ')
  const parts: Buffer[] = []
  for (const [name, value] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${plain(name)}"\r\n\r\n${value.replace(/\r?\n/g, ' ')}\r\n`))
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${plain(file.name)}"\r\nContent-Type: ${plain(file.type) || 'application/octet-stream'}\r\n\r\n`), Buffer.from(file.data), Buffer.from(`\r\n--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` }
}

registerTranscriber('http', {
  available(settings) {
    const { url, problem } = endpoint(settings)
    if (!url) return { ok: false, detail: problem! }
    if (!settings.model) return { ok: false, detail: 'settings.voice.model is empty. Name the model the server should use.' }
    return { ok: true, detail: `the server at ${url.host}, model ${settings.model}${LOCAL_HOST.test(url.hostname) ? ', on this machine' : ': the audio is sent there'}` }
  },
  async transcribe(file, { settings, signal, fetch: post }) {
    const { url, problem } = endpoint(settings)
    if (!url) throw Error(problem)
    if (!settings.model) throw Error('settings.voice.model is empty')
    const key = settings.keyEnv ? process.env[settings.keyEnv]! : ''
    const { body, contentType } = formBody({ model: settings.model, response_format: 'json', ...(settings.language ? { language: settings.language } : {}) }, { name: uploadName(file), type: file.mimeType, data: file.data })
    let response
    try {
      // A redirect is an error: the key must not follow the request to another server.
      response = await post(url.href, { method: 'POST', headers: { 'content-type': contentType, ...(key ? { authorization: `Bearer ${key}` } : {}) }, body, signal, redirect: 'error' })
    } catch (e) {
      // What fetch throws may name the address. Only its error code is kept.
      const code = (e as { cause?: { code?: unknown } } | null)?.cause?.code
      throw Error(signal.aborted ? `the transcription server did not answer within ${settings.timeoutSeconds} seconds` : `the transcription server could not be reached${typeof code === 'string' ? ` (${code})` : ''}`)
    }
    if (!response.ok) throw Error(`the transcription server answered HTTP ${response.status}`)
    const text = (await response.text()).slice(0, OUTPUT_MAX)
    try {
      const data = JSON.parse(text) as { text?: unknown }
      if (typeof data?.text === 'string') return data.text
      if (typeof data === 'string') return data
    } catch {
      // Not JSON: a server asked for plain text answers with the words themselves.
      if (!/^\s*[<{[]/.test(text)) return text
    }
    throw Error('the transcription server answered with something that holds no text')
  },
})

// --- which files are voice notes, and how long they are ----------------------------------------------

const AUDIO_TYPES = /^audio\/(ogg|opus|mpeg|mp3|mp4|m4a|x-m4a|aac|wav|x-wav|wave|vnd\.wave|webm|flac|x-flac)\b/i
const AUDIO_NAMES = /\.(ogg|oga|opus|mp3|m4a|wav|webm|flac)$/i

/** An audio file by its type, or by its name when the type says nothing (a browser often sends "application/octet-stream"). A video is not one. */
export function isVoice(file: Pick<Attachment, 'name' | 'mimeType'>): boolean {
  if (AUDIO_TYPES.test(file.mimeType)) return true
  return AUDIO_NAMES.test(file.name) && !/^(video|image|text)\//i.test(file.mimeType)
}

/** How long an Ogg (Opus or Vorbis) or WAV recording is, in seconds. undefined for any other format, or when the file cannot be read. */
export function audioSeconds(data: Buffer): number | undefined {
  if (data.length > 44 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WAVE') {
    const bytesPerSecond = data.readUInt32LE(28)
    const at = data.indexOf('data', 12, 'latin1')
    return bytesPerSecond && at > 0 ? Math.min(data.readUInt32LE(at + 4), data.length - at - 8) / bytesPerSecond : undefined
  }
  if (data.length > 64 && data.toString('latin1', 0, 4) === 'OggS') {
    // The last page says how many samples the whole recording has.
    const last = data.lastIndexOf('OggS', undefined, 'latin1')
    if (last < 0 || last + 14 > data.length) return undefined
    const samples = Number(data.readBigUInt64LE(last + 6))
    const opus = data.indexOf('OpusHead', 0, 'latin1')
    const vorbis = data.indexOf(`${String.fromCharCode(1)}vorbis`, 0, 'latin1')
    // Opus always counts 48,000 samples a second. Vorbis says its rate in its first header.
    const rate = opus >= 0 && opus < 100 ? 48_000 : vorbis >= 0 && vorbis < 100 ? data.readUInt32LE(vorbis + 12) : 0
    return rate && Number.isFinite(samples) && samples < 2 ** 52 ? samples / rate : undefined
  }
  return undefined
}

// --- reading a message as it comes in ----------------------------------------------------------------

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

/** Printed by a speech program when it heard nothing. */
const SILENCE = /^[\s[(]*(blank[_ ]audio|silence|no speech|inaudible)[\s\])]*$/i

/** The words of one audio file, or why there are none. Never throws. */
export async function transcribe(assistant: Assistant, file: Pick<Attachment, 'name' | 'mimeType' | 'data'>): Promise<{ text: string } | { problem: string }> {
  const settings = voiceSettings(assistant)
  if (settings.provider === 'none') return { problem: 'transcription is switched off (/voice says how to switch it on)' }
  const transcriber = transcribers.get(settings.provider)
  if (!transcriber) return { problem: `there is no transcriber called "${settings.provider}". Known: ${transcriberNames().join(', ')}` }
  const data = typeof file.data === 'string' ? Buffer.from(file.data, 'base64') : file.data
  if (data.length > settings.maxBytes) return { problem: `it is ${megabytes(data.length)}, over the limit of ${megabytes(settings.maxBytes)}` }
  const seconds = audioSeconds(data)
  if (seconds !== undefined && seconds > settings.maxSeconds) return { problem: `it is ${Math.round(seconds)} seconds long, over the limit of ${settings.maxSeconds}` }

  // The audio is kept in a folder only this user can read, for as long as the transcriber runs.
  const dir = mkdtempSync(join(tmpdir(), 'assistant-voice-'))
  // This timer is what ends a transcriber that hangs, so it must be able to fire: it is not unref'd.
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), settings.timeoutSeconds * 1000)
  try {
    const path = join(dir, `voice${extname(file.name).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.ogg'}`)
    writeFileSync(path, data, { mode: 0o600 })
    const work = transcriber.transcribe({ name: file.name, mimeType: file.mimeType, data, path }, { settings, signal: abort.signal, fetch: fetcher ?? (fetch as unknown as VoiceFetch), run: runner ?? spawnRunner })
    const late = new Promise<never>((_resolve, reject) => abort.signal.addEventListener('abort', () => reject(Error(`it did not finish within ${settings.timeoutSeconds} seconds`)), { once: true }))
    work.catch(() => {})
    late.catch(() => {})
    const heard = String(await Promise.race([work, late]))
      .replace(/\s+/g, ' ')
      .trim()
    if (!heard || SILENCE.test(heard)) return { problem: 'nothing could be heard in it' }
    return { text: heard.length > settings.maxChars ? `${heard.slice(0, settings.maxChars)} … (cut: the voice note goes on)` : heard }
  } catch (e) {
    // A key must not reach the conversation, whatever a transcriber put in its error.
    const key = settings.keyEnv ? process.env[settings.keyEnv] : undefined
    const said = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 300)
    return { problem: key ? said.split(key).join('[key]') : said }
  } finally {
    clearTimeout(timer)
    rmSync(dir, { recursive: true, force: true })
  }
}

registerIncoming(async (assistant, message) => {
  const notes = message.files.filter(isVoice)
  if (!notes.length) return
  const lines: string[] = []
  for (const file of notes) {
    const which = notes.length > 1 ? ` ${file.name}` : ''
    const result = await transcribe(assistant, file)
    if ('text' in result) lines.push(`(voice note${which}) ${result.text}`)
    else {
      lines.push(`(voice note${which}: not turned into text, so what was said is not known. Reason: ${result.problem}.)`)
      // Switched off is a choice, not a failure worth a line each time.
      if (voiceSettings(assistant).provider !== 'none') assistant.store.log('error', `A voice note could not be transcribed: ${result.problem}.`)
    }
  }
  return { ...message, text: [message.text, ...lines].filter(Boolean).join('\n\n') }
})

// --- status: GET /api/voice and /voice ---------------------------------------------------------------

// What the dashboard and "/voice" say about voice notes. A words.json changes any of it.
registerWords('voice', {
  off: 'Voice notes are not transcribed. Set settings.voice.provider to "command" or "http". docs/voice.md has a full example of each.',
  unknown: { text: 'There is no transcriber called "{{provider}}". Known: {{known}}.', note: '{{provider}} is what the settings name, {{known}} the transcribers there are.' },
  ready: { text: 'Voice notes are transcribed by {{detail}}.', note: '{{detail}} is what the transcriber says it uses, such as a program or an address.' },
  'not-ready': { text: 'Voice notes cannot be transcribed yet: {{detail}}.', note: '{{detail}} is what is missing, as the transcriber says it.' },
  limits: 'Limits: {{size}}, {{seconds}} seconds of audio (where the length can be told), {{timeout}} seconds to finish.',
})

export function voiceStatus(assistant: Assistant): { provider: string; available: boolean; detail: string } {
  const settings = voiceSettings(assistant)
  const word = (short: string, values?: Record<string, string | number>) => say(assistant.paths, `voice.${short}`, values)
  if (settings.provider === 'none') return { provider: 'none', available: false, detail: word('off') }
  const transcriber = transcribers.get(settings.provider)
  if (!transcriber) return { provider: settings.provider, available: false, detail: word('unknown', { provider: settings.provider, known: transcriberNames().join(', ') }) }
  let state: { ok: boolean; detail: string }
  try {
    state = transcriber.available(settings)
  } catch (e) {
    state = { ok: false, detail: e instanceof Error ? e.message : String(e) }
  }
  return { provider: settings.provider, available: state.ok, detail: word(state.ok ? 'ready' : 'not-ready', { detail: state.detail }) }
}

registerRoute('GET', '/api/voice', ({ assistant }) => voiceStatus(assistant))

registerCommand({
  name: 'voice',
  description: 'Whether voice notes are turned into text, and by what.',
  run(assistant) {
    const status = voiceStatus(assistant)
    const settings = voiceSettings(assistant)
    if (status.provider === 'none') return status.detail
    return `${status.detail}\n${say(assistant.paths, 'voice.limits', { size: megabytes(settings.maxBytes), seconds: settings.maxSeconds, timeout: settings.timeoutSeconds })}`
  },
})
