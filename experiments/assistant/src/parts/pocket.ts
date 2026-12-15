// The assistant in your pocket: the dashboard as an app you install on a phone or a computer,
// and talking with it by voice. docs/phone-and-voice.md is the owner's guide.
//
// What this part serves (each behind the owner's key, like every route):
//   GET /manifest.webmanifest   what a browser needs to install the dashboard as an app: its
//                               name (the assistant's), colours, icons and shortcuts
//   GET /sw.js                  the service worker (src/pocket/sw.js): the offline shell and
//                               notifications. At the top of the site, so it covers every view.
//   GET /icons/<name>.png       the icon in the sizes phones want, drawn from src/web/icon.svg
//                               when first asked for (src/pocket/icons.ts)
//   POST /api/talk              a message said aloud in the dashboard's voice chat. It arrives
//                               on the channel "voice", so its answer gets the voice style.
//
// The voice style: answers to a turn that came in by voice are short and written to be heard
// (settings.style.channels.voice lies over it; the words are "## channel: voice" and
// "## format: spoken" in prompts/style.md). Speech is turned into text and back in the browser
// itself (src/web/voice-chat.js), so voice chat costs nothing and needs no key.
//
// The page links the manifest and starts the worker from src/web/pocket.js. The sentences the
// worker and the manifest show are registered here as "pocket.*", so a words.json can reword them.

import { readFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import type { Assistant } from '../assistant.ts'
import { iconColour, iconPng, type Look } from '../pocket/icons.ts'
import { refuse, registerRoute } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { registerChannelStyle } from './style.ts'

registerWords('pocket', {
  description: { text: 'Your assistant: what it did, what needs you, and the conversation.', note: 'The app description a phone shows when the dashboard is installed.' },
  'shortcut-talk': { text: 'Talk', note: 'A shortcut on the installed app icon that opens voice chat.' },
  'shortcut-chat': { text: 'Chat', note: 'A shortcut on the installed app icon.' },
  'shortcut-now': { text: 'Now', note: 'A shortcut on the installed app icon.' },
  'offline-title': { text: 'No connection', note: 'The heading of the page shown when the installed app opens without a connection and has nothing kept.' },
  'offline-text': 'The assistant cannot be reached from here right now. It keeps working on its own; open this again when you are back online.',
})

/** The channel name a voice turn arrives on. settings.style.channels.voice changes its style. */
export const VOICE_CHANNEL = 'voice'

// Short and spoken, unless the owner's settings for "voice" say otherwise (they win, one setting at a time).
registerChannelStyle(VOICE_CHANNEL, { length: 'brief', format: 'spoken', emoji: 'never' })

// --- the app: manifest, worker, icons ---------------------------------------------------------------

/** The icons, by the name they are served under. */
export const ICONS: Record<string, { size: number; look: Look }> = {
  'icon-192.png': { size: 192, look: 'plain' },
  'icon-512.png': { size: 512, look: 'plain' },
  'maskable-512.png': { size: 512, look: 'maskable' },
  // The iPhone rounds the corners itself and shows black where a picture is see-through.
  'apple-touch-icon.png': { size: 180, look: 'maskable' },
  'badge-96.png': { size: 96, look: 'badge' },
}

/** The light background of the dashboard, which a phone shows while the app opens. */
const BACKGROUND = '#f6f5f2'

export function manifest(assistant: Assistant): Record<string, unknown> {
  const name = assistant.config.name
  const word = (key: string) => say(assistant.paths, `pocket.${key}`)
  const drawn = iconPng(192) !== undefined
  const pngs = drawn
    ? [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ]
    : []
  return {
    id: '/',
    name,
    // A home screen shows about 12 characters under an icon.
    short_name: name.length > 12 ? name.slice(0, 12).trim() : name,
    description: word('description'),
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: BACKGROUND,
    theme_color: iconColour() ?? '#2b6a5e',
    icons: [...pngs, { src: '/web/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    shortcuts: [
      { name: word('shortcut-talk'), url: '/#/chat/talk' },
      { name: word('shortcut-chat'), url: '/#/chat' },
      { name: word('shortcut-now'), url: '/#/now' },
    ],
  }
}

/** The worker's code, with the sentences in force for this home in place of its defaults. */
export function workerSource(assistant: Assistant): string {
  const source = readFileSync(new URL('../pocket/sw.js', import.meta.url), 'utf8')
  const words = { name: assistant.config.name, 'offline-title': say(assistant.paths, 'pocket.offline-title'), 'offline-text': say(assistant.paths, 'pocket.offline-text') }
  // JSON is a valid script value; "<" is escaped so nothing in a sentence can end a script anywhere.
  return source.replace(/^const WORDS = \/\* words \*\/ .*$/m, () => `const WORDS = /* words */ ${JSON.stringify(words).replace(/</g, '\\u003c')}`)
}

const send = (res: ServerResponse, type: string, body: string | Buffer, more: Record<string, string> = {}) => {
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...more })
  res.end(body)
  return undefined
}

registerRoute('GET', '/manifest.webmanifest', ({ assistant, res }) => send(res, 'application/manifest+json; charset=utf-8', JSON.stringify(manifest(assistant), null, 2)))

// "service-worker-allowed" lets the worker cover the whole site; its own policy lets it reach this server only.
registerRoute('GET', '/sw.js', ({ assistant, res }) => send(res, 'text/javascript; charset=utf-8', workerSource(assistant), { 'service-worker-allowed': '/', 'content-security-policy': "default-src 'self'" }))

registerRoute('GET', '/icons/:file', ({ res, params }) => {
  const icon = ICONS[params.file!]
  const png = icon ? iconPng(icon.size, icon.look) : undefined
  if (!png) throw refuse(404, 'No such icon.')
  return send(res, 'image/png', png)
})

// --- voice chat --------------------------------------------------------------------------------------

/** A message said aloud in the dashboard. Answered like any message, in the voice style. */
registerRoute('POST', '/api/talk', async ({ assistant, body }) => {
  const input = await body(40_000)
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (!text) throw refuse(400, 'Nothing was heard.')
  return assistant.take(text.slice(0, 20_000), VOICE_CHANNEL, [])
})
