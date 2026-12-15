// Ways to reach the owner that only carry things out: push notifications through ntfy, a
// webhook of the owner's own, Discord, Slack, and notifications on this machine's desktop.
// Each is a channel kind, picked in config.channels by "kind" (docs/channels.md has every
// setting and a full example of each).
//
// They are called by the assistant and by nothing else: a message reaches them only after
// the notify rules (quiet hours, the daily limit) let it out, and a card only when the
// assistant announces it. None of them can take an answer, so a card says to answer in the
// dashboard, with a link when the settings give the dashboard's address.
//
// To add a kind: write a function that sends one Notice, wrap it in outlet(), and register
// it with registerChannelKind. The five below are each that and little more.
//
// What can be changed without touching this file: the sentences these channels add ("Answer
// in the dashboard.", a card's title) are registered below and reworded in a words.json as
// "channels.<key>". Which things a channel sends ("only"), how much of a card's longer text
// it is given ("cardDetail") and how long a text may be ("maxChars", "maxPosts") are settings
// of each channel.
//
// Addresses and tokens here are secrets (a webhook address is its own password), so they
// come from environment variables and a failure is reported by status or error code only.

import { execFile } from 'node:child_process'
import { createHmac } from 'node:crypto'
import type { Assistant, Card, Channel, PartCard } from '../assistant.ts'
import { registerChannelKind } from '../registry.ts'
import type { MessageRow } from '../store.ts'
import { splitMessage } from '../telegram.ts'
import { registerWords, say } from '../words.ts'

// --- what every kind shares ------------------------------------------------------------------------

/** One thing to tell the owner, already put into words. */
export type Notice = {
  /** "urgent" is a notification that came through during quiet hours, which only urgent ones do. */
  kind: 'message' | 'urgent' | 'error' | 'approval' | 'question' | 'idea' | 'card'
  title: string
  text: string
  /** The dashboard's address, when the channel's settings give one. Never holds the key. */
  link?: string
  /** When, by the assistant's clock. */
  at: number
  message?: MessageRow
  /** The card, with as much of its longer text as this channel's "cardDetail" setting allows. */
  card?: Card | PartCard
  /** The part of the card's longer text this channel may have, already cut. Absent when it may have none. */
  detail?: string
}
export type Send = (notice: Notice, assistant: Assistant) => Promise<void>
const NOTICE_KINDS: Notice['kind'][] = ['message', 'urgent', 'error', 'approval', 'question', 'idea', 'card']

// The sentences these channels add around what the assistant wrote. A words.json changes any of them.
registerWords('channels', {
  answer: { text: 'Answer in the dashboard.', note: 'The last line of a card on a channel that cannot take an answer.' },
  look: { text: 'It is in the dashboard.', note: 'The last line of a card that has nothing to press.' },
  'approval-title': '{{name}} needs your yes',
  'question-title': '{{name}} has a question',
  'idea-title': '{{name}} has an idea',
  'error-title': '{{name}}: something failed',
  outside: { text: 'It was written after reading outside content.', note: 'On a question or an idea that a turn wrote after it had read outside content.' },
  'approval-outside': 'It read outside content earlier in this turn.',
  cut: { text: '(Cut here. The whole text is in the dashboard.)', note: 'Ends the last post when a long text was cut on Discord or Slack.' },
  open: { text: 'Open the dashboard', note: 'The button on an ntfy notification about a card.' },
  'desktop-title': { text: 'Assistant', note: 'The title of a desktop notification that has none of its own.' },
})

/**
 * How much of a card's longer text a channel is given: none of it (false or 0), all of it
 * (true), or its first so many characters. The longer text is an approval's command or diff
 * and a part card's `detail`: a draft, the exact words that would be shared.
 */
export type DetailRule = boolean | number
export type DetailRules = { approval: DetailRule; part: DetailRule }
const isDetailRule = (value: unknown): value is DetailRule => typeof value === 'boolean' || (typeof value === 'number' && Number.isInteger(value) && value >= 0)

/** The "cardDetail" setting of a channel: one rule for every card, or one each for "approval" and "part". Unset: what the kind does by itself. */
export function detailRules(setting: unknown, fallback: DetailRules): DetailRules {
  if (setting === undefined) return fallback
  if (isDetailRule(setting)) return { approval: setting, part: setting }
  const each = setting as { approval?: unknown; part?: unknown } | null
  if (each && typeof each === 'object' && !Array.isArray(each) && Object.keys(each).every((key) => key === 'approval' || key === 'part') && Object.values(each).every(isDetailRule)) return { ...fallback, ...(each as Partial<DetailRules>) }
  throw Error('"cardDetail" says how much of a card\'s longer text this channel gets: false (none), true (all), a number of characters, or { "approval": ..., "part": ... } with one of those each')
}

/** A whole number from the settings of a channel, checked: a wrong one would otherwise be used in silence. */
function numberOf(settings: Record<string, unknown>, key: string, fallback: number, least: number, most: number): number {
  const value = settings[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) throw Error(`"${key}" is a whole number from ${least} to ${most}`)
  return value
}

type Words = (short: string, values?: Record<string, string | number>) => string

/**
 * A card in words, and what to do about it. These channels pass the words through someone
 * else's service, so a card's longer text is part of them only when the channel's
 * "cardDetail" setting says so: `detail` is that part, absent by default.
 */
function cardWords(card: Card | PartCard, who: string, word: Words, detail?: string): Pick<Notice, 'kind' | 'title' | 'text'> {
  const answer = word('answer')
  const more = detail ? `\n\n${detail}` : ''
  if (card.type === 'approval') return { kind: 'approval', title: word('approval-title', { name: who }), text: `${card.summary}${more}\n\n${card.reason}${card.outside ? ` ${word('approval-outside')}` : ''}\n\n${answer}` }
  if (card.type === 'question')
    return { kind: 'question', title: word('question-title', { name: who }), text: `${card.question}${card.options.length ? `\n\n${card.options.map((option, i) => `${i + 1}. ${option}`).join('\n')}` : ''}${card.outside ? `\n\n${word('outside')}` : ''}\n\n${answer}` }
  if (card.type === 'part') {
    // A part's card: its title and its text. One with nothing to press is only something to look at.
    const title = card.title.trim() || who
    const text = `${card.text.trim()}${more}`.trim()
    return { kind: 'card', title, text: `${text ? `${text}\n\n` : ''}${card.actions.length ? answer : word('look')}` }
  }
  return { kind: 'idea', title: word('idea-title', { name: who }), text: `${card.title}\n\n${card.why}${card.outside ? `\n\n${word('outside')}` : ''}\n\n${answer}` }
}

/** What a kind tells outlet() about itself. */
export type OutletOptions = {
  /** What this kind gets of a card's longer text when its settings do not say. Nothing, unless given here. */
  detail?: Partial<DetailRules>
  /** False keeps the longer text out of `notice.text`: the kind passes `notice.detail` or `notice.card` on in its own way. */
  detailInText?: boolean
}

/**
 * A channel that only sends. It takes care of what all of them have in common: only
 * unprompted messages go out (an answer in the chat is already where the owner is looking),
 * cards are put into words, and the settings every kind understands are applied:
 *   "messages": false   no messages, cards only
 *   "cards": false      no cards, messages only
 *   "only": [...]       only these kinds of thing: message, urgent, error, approval, question, idea, card
 *   "cardDetail"        how much of a card's longer text goes out (see DetailRule). Default: none.
 *   "dashboardUrl"      where the owner opens the dashboard from their phone, added as a link
 */
export function outlet(name: string, settings: Record<string, unknown>, send: Send, started?: (assistant: Assistant) => void, options: OutletOptions = {}): Channel {
  const link = settings.dashboardUrl
  if (link !== undefined && !(typeof link === 'string' && /^https?:\/\/[^\s@]+$/.test(link) && !/[?&#]key=/i.test(link)))
    throw Error('"dashboardUrl" is the plain address of the dashboard, such as https://assistant.example.net/, without the key in it')
  const only = settings.only
  if (only !== undefined && !(Array.isArray(only) && only.every((kind) => NOTICE_KINDS.includes(kind as Notice['kind'])))) throw Error(`"only" is a list of the kinds of thing this channel sends: ${NOTICE_KINDS.join(', ')}`)
  const wanted = (kind: Notice['kind']) => only === undefined || (only as string[]).includes(kind)
  const rules = detailRules(settings.cardDetail, { approval: false, part: false, ...options.detail })
  /** The card's longer text as far as this channel may have it. */
  const detailOf = (card: Card | PartCard): string | undefined => {
    const rule = card.type === 'approval' ? rules.approval : card.type === 'part' ? rules.part : false
    const text = card.type === 'approval' || card.type === 'part' ? card.detail?.trim() : undefined
    if (!rule || !text) return undefined
    return rule === true ? text : cutText(text, rule)
  }
  /** The card as it may leave: its longer text is replaced by the part this channel may have. */
  const cardOf = (card: Card | PartCard, detail: string | undefined): Card | PartCard => {
    if (card.type === 'approval') return rules.approval === true ? card : { ...card, detail: detail ?? '' }
    if (card.type !== 'part') return card
    const { detail: _all, ...rest } = card
    return detail === undefined ? rest : { ...rest, detail }
  }
  let assistant: Assistant | undefined
  return {
    name,
    start(a) {
      assistant = a
      started?.(a)
    },
    async message(row: MessageRow, push: boolean) {
      if (!assistant || !push || row.role === 'user' || settings.messages === false) return
      const kind = row.channel === 'error' ? 'error' : assistant.quiet() ? 'urgent' : 'message'
      if (!wanted(kind)) return
      await send({ kind, title: kind === 'error' ? say(assistant.paths, 'channels.error-title', { name: assistant.config.name }) : assistant.config.name, text: row.text, link, at: assistant.clock.now(), message: row }, assistant)
    },
    async card(card: Card | PartCard) {
      if (!assistant || settings.cards === false) return
      const paths = assistant.paths
      const detail = detailOf(card)
      const words = cardWords(card, assistant.config.name, (short, values) => say(paths, `channels.${short}`, values), options.detailInText === false ? undefined : detail)
      if (!wanted(words.kind)) return
      await send({ ...words, link, at: assistant.clock.now(), card: cardOf(card, detail), ...(detail !== undefined ? { detail } : {}) }, assistant)
    },
  }
}

/** The start of a long text, cut at a paragraph, line or sentence where there is one. */
export function cutText(text: string, max: number): string {
  return text.length <= max ? text : `${splitMessage(text, Math.max(200, max - 2))[0]} …`
}
/** A long text as a few pieces. Past `most` pieces the rest is left out, and the last piece says so. */
function pieces(text: string, limit: number, most: number, cut: string): string[] {
  const all = splitMessage(text, limit)
  return all.length <= most ? all : [...all.slice(0, most - 1), `${all[most - 1]}\n\n${cut}`]
}

/** A value from the environment variable a setting names. Undefined when the setting is absent. */
function fromEnv(settings: Record<string, unknown>, key: string): string | undefined {
  const variable = settings[key]
  if (variable === undefined) return undefined
  if (typeof variable !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) throw Error(`"${key}" is the name of an environment variable, not the value itself`)
  const value = process.env[variable]
  if (!value) throw Error(`the environment variable ${variable} is not set`)
  return value
}

export type HttpPost = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>
const realPost: HttpPost = async (url, init) => {
  const response = await fetch(url, init)
  void response.body?.cancel() // the answer's text is not needed
  return response
}

/** POST, and report a failure without the address: for most of these the address is the secret. */
async function post(http: HttpPost, what: string, url: string, headers: Record<string, string>, body: string): Promise<void> {
  let response
  try {
    response = await http(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(15_000) })
  } catch (e) {
    const error = e as { name?: string; cause?: { code?: unknown } } | null
    throw Error(`${what} could not be reached${error?.name === 'TimeoutError' ? ' in time' : typeof error?.cause?.code === 'string' ? ` (${error.cause.code})` : ''}.`)
  }
  if (!response.ok) throw Error(`${what} answered HTTP ${response.status}.`)
}

// --- ntfy: push notifications to a phone ----------------------------------------------------------

const NTFY_PRIORITY: Record<Notice['kind'], number> = { message: 3, urgent: 5, error: 3, approval: 4, question: 4, idea: 2, card: 3 }
const NTFY_TAGS: Partial<Record<Notice['kind'], string>> = { urgent: 'rotating_light', error: 'warning', approval: 'lock', question: 'question', idea: 'bulb' }

/**
 * A card gets a button that opens the dashboard, and nothing that approves from the
 * notification itself. Such a button would have to carry a credential for the assistant
 * through the ntfy server, where anyone who can read the topic could use it.
 */
export function ntfyChannel(name: string, settings: Record<string, unknown>, http: HttpPost = realPost): Channel {
  const server = String(settings.server ?? 'https://ntfy.sh').replace(/\/+$/, '')
  if (!/^https?:\/\/[^\s@]+$/.test(server)) throw Error('"server" of an ntfy channel is its address, such as https://ntfy.sh')
  const topic = settings.topicEnv !== undefined ? fromEnv(settings, 'topicEnv') : settings.topic
  if (typeof topic !== 'string' || !/^[-_A-Za-z0-9]{1,64}$/.test(topic)) throw Error('an ntfy channel needs "topic" (letters, digits, - and _), or "topicEnv": the environment variable that holds it')
  const token = fromEnv(settings, 'tokenEnv')
  const priority = { ...NTFY_PRIORITY, ...((settings.priority as Record<string, number> | undefined) ?? {}) }
  for (const [kind, value] of Object.entries(priority)) if (!(kind in NTFY_PRIORITY) || !Number.isInteger(value) || value < 1 || value > 5) throw Error(`"priority" of an ntfy channel maps ${Object.keys(NTFY_PRIORITY).join(', ')} to a number from 1 to 5`)
  // The small picture ntfy shows beside each kind of thing. An empty name shows none.
  const tags: Record<string, unknown> = { ...NTFY_TAGS, ...((settings.tags as Record<string, unknown> | undefined) ?? {}) }
  for (const [kind, value] of Object.entries(tags)) if (!(kind in NTFY_PRIORITY) || typeof value !== 'string' || !/^[\w+-]{0,40}$/.test(value)) throw Error(`"tags" of an ntfy channel maps ${Object.keys(NTFY_PRIORITY).join(', ')} to the name of an ntfy tag, such as "bell", or to "" for none`)
  // ntfy turns a message over 4096 bytes into an attached file, so it is cut well before that, however high the setting.
  const maxChars = numberOf(settings, 'maxChars', 3500, 200, 3500)
  return outlet(name, settings, async (notice, assistant) => {
    let message = cutText(notice.text, maxChars)
    while (Buffer.byteLength(message) > 3800) message = cutText(message, Math.floor(message.length * 0.8))
    const tag = tags[notice.kind] as string | undefined
    const body = {
      topic,
      title: notice.title.slice(0, 200),
      message,
      markdown: true,
      priority: priority[notice.kind],
      ...(tag ? { tags: [tag] } : {}),
      ...(notice.link ? { click: notice.link } : {}),
      ...(notice.link && notice.card ? { actions: [{ action: 'view', label: say(assistant.paths, 'channels.open'), url: notice.link }] } : {}),
    }
    await post(http, 'ntfy', `${server}/`, token ? { authorization: `Bearer ${token}` } : {}, JSON.stringify(body))
  })
}

// --- webhook: a JSON body to an address of the owner's ---------------------------------------------

/** What a webhook is given of a part's card: enough to tell which card it is, with its title and text. Its longer text only when "cardDetail" allows it, and never its buttons. */
const partFields = (card: PartCard) => ({ type: card.type, part: card.part, id: card.id, title: card.title, text: card.text, ...(card.detail !== undefined ? { detail: card.detail } : {}), created: card.created })

export function webhookChannel(name: string, settings: Record<string, unknown>, http: HttpPost = realPost): Channel {
  const url = settings.urlEnv !== undefined ? fromEnv(settings, 'urlEnv') : settings.url
  if (typeof url !== 'string' || !/^https?:\/\/\S+$/.test(url)) throw Error('a webhook channel needs "url", or "urlEnv": the environment variable that holds the address')
  const secret = fromEnv(settings, 'secretEnv')
  const signatureHeader = typeof settings.signatureHeader === 'string' && settings.signatureHeader ? settings.signatureHeader.toLowerCase() : 'x-assistant-signature'
  // A header value may name an environment variable as ${NAME}, so no secret is written in the settings.
  const headers = Object.fromEntries(Object.entries((settings.headers as Record<string, unknown> | undefined) ?? {}).map(([key, value]) => [key.toLowerCase(), String(value).replace(/\$\{(\w+)\}/g, (_all, variable: string) => process.env[variable] ?? '')]))
  const maxChars = numberOf(settings, 'maxChars', 20_000, 200, 1_000_000)
  const send: Send = async (notice) => {
    const body = JSON.stringify({
      channel: name,
      kind: notice.kind,
      title: notice.title,
      text: cutText(notice.text, maxChars),
      at: new Date(notice.at).toISOString(),
      ...(notice.link ? { link: notice.link } : {}),
      ...(notice.message ? { message: { id: notice.message.id, role: notice.message.role, event: notice.message.event } } : {}),
      ...(notice.card ? { card: notice.card.type === 'part' ? partFields(notice.card) : notice.card } : {}),
    })
    // The signature covers the exact bytes sent. "at" is inside them, so the receiver can refuse an old one played again.
    const signature = secret ? { [signatureHeader]: `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } : {}
    await post(http, `Webhook "${name}"`, url, { ...headers, ...signature }, body)
  }
  // The address is the owner's own, so an approval arrives whole unless "cardDetail" says otherwise. The longer
  // text travels in the card object, not in the words. A part's card keeps its longer text here, as everywhere.
  return outlet(name, settings, send, undefined, { detail: { approval: true, part: false }, detailInText: false })
}

// --- Discord and Slack: a webhook address made in the app -------------------------------------------

export function discordChannel(name: string, settings: Record<string, unknown>, http: HttpPost = realPost): Channel {
  const url = fromEnv(settings, 'urlEnv')
  if (!url || !/^https:\/\/\S+$/.test(url)) throw Error('a discord channel needs "urlEnv": the environment variable that holds the webhook address')
  const username = typeof settings.username === 'string' && settings.username ? { username: settings.username.slice(0, 80) } : {}
  const maxPosts = numberOf(settings, 'maxPosts', 5, 1, 20)
  return outlet(name, settings, async (notice, assistant) => {
    const head = notice.card || notice.kind === 'error' ? `**${notice.title}**\n` : ''
    // Discord reads Markdown as it is. A link in <> shows no preview box. Nobody is pinged, whatever the text says.
    const content = `${head}${notice.text}${notice.link ? `\n<${notice.link}>` : ''}`
    for (const piece of pieces(content, 1900, maxPosts, say(assistant.paths, 'channels.cut'))) await post(http, 'Discord', url, {}, JSON.stringify({ content: piece, allowed_mentions: { parse: [] }, ...username }))
  })
}

const escapeSlack = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Markdown as Slack writes it: *bold*, _italic_, ~strike~, <address|text>. Slack's own special characters are escaped. */
export function slackText(markdown: string): string {
  const mark = String.fromCharCode(0xe000)
  const kept: string[] = []
  const keep = (text: string) => `${mark}${kept.push(text) - 1}${mark}`
  let text = markdown.split(mark).join('')
  // Code is kept as it is, without the language name Slack would show as a line of code.
  text = text.replace(/```[\w+#.-]*\n([\s\S]*?)(?:```|$)/g, (_all, code: string) => keep(`\`\`\`\n${escapeSlack(code.replace(/\n[ \t]*$/, ''))}\n\`\`\``))
  text = text.replace(/`[^`\n]+`/g, (code) => keep(escapeSlack(code)))
  text = escapeSlack(text)
  text = text.replace(/\[([^\]\n|]+)\]\((https?:\/\/[^()\s|]+)\)/g, (_all, label: string, url: string) => keep(`<${url}|${label}>`))
  text = text.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
  text = text.replace(/(?<![\w*])\*(?![\s*])([^*\n]+?)(?<![\s*])\*(?![\w*])/g, '_$1_')
  text = text.replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, '*$1*').replace(/\*\*(?!\s)([^\n]+?)(?<!\s)\*\*/g, '*$1*')
  text = text.replace(/~~(?!\s)([^\n]+?)(?<!\s)~~/g, '~$1~')
  return text.replace(new RegExp(`${mark}(\\d+)${mark}`, 'g'), (_all, index: string) => kept[+index]!)
}

export function slackChannel(name: string, settings: Record<string, unknown>, http: HttpPost = realPost): Channel {
  const url = fromEnv(settings, 'urlEnv')
  if (!url || !/^https:\/\/\S+$/.test(url)) throw Error('a slack channel needs "urlEnv": the environment variable that holds the incoming-webhook address')
  const maxPosts = numberOf(settings, 'maxPosts', 5, 1, 20)
  return outlet(name, settings, async (notice, assistant) => {
    const head = notice.card || notice.kind === 'error' ? `**${notice.title}**\n` : ''
    const content = `${head}${notice.text}${notice.link ? `\n${notice.link}` : ''}`
    for (const piece of pieces(content, 3000, maxPosts, say(assistant.paths, 'channels.cut'))) await post(http, 'Slack', url, {}, JSON.stringify({ text: slackText(piece) }))
  })
}

// --- desktop: a notification on the machine the assistant runs on ----------------------------------

export type Runner = (file: string, args: string[]) => Promise<void>
const realRunner: Runner = (file, args) => new Promise((resolve, reject) => execFile(file, args, { timeout: 10_000 }, (error) => (error ? reject(error) : resolve())))

/**
 * notify-send on Linux, osascript on macOS, nothing anywhere else. The text is handed over
 * as arguments, never as part of a command or a script, so nothing in it can run.
 */
export function desktopChannel(name: string, settings: Record<string, unknown>, run: Runner = realRunner, platform: string = process.platform): Channel {
  const program = platform === 'linux' ? 'notify-send' : platform === 'darwin' ? 'osascript' : undefined
  let off = !program
  const maxChars = numberOf(settings, 'maxChars', 400, 200, 5000)
  // How pressing each kind of thing is, in notify-send's three steps. macOS has no such steps.
  const urgencies: Record<string, unknown> = { urgent: 'critical', idea: 'low', ...((settings.urgency as Record<string, unknown> | undefined) ?? {}) }
  for (const [kind, value] of Object.entries(urgencies)) if (!NOTICE_KINDS.includes(kind as Notice['kind']) || !['low', 'normal', 'critical'].includes(value as string)) throw Error(`"urgency" of a desktop channel maps ${NOTICE_KINDS.join(', ')} to "low", "normal" or "critical"`)
  return outlet(
    name,
    settings,
    async (notice, assistant) => {
      if (off) return
      // The title is the first plain argument, so it must not look like an option.
      const title = notice.title.replace(/^[-\s]+/, '').slice(0, 100) || say(assistant.paths, 'channels.desktop-title')
      const body = cutText(notice.text, maxChars)
      const urgency = (urgencies[notice.kind] as string | undefined) ?? 'normal'
      try {
        if (platform === 'linux') await run('notify-send', ['--app-name', assistant.config.name, '--urgency', urgency, '--', title, body])
        else await run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, body])
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code
        if (code === 'ENOENT') {
          // The program is not installed: say so once and stay quiet from then on.
          if (!off) assistant.store.log('channel', `Channel "${name}": ${program} is not installed on this machine, so there are no desktop notifications.`)
          off = true
          return
        }
        throw Error(`The desktop notification could not be shown${typeof code === 'string' || typeof code === 'number' ? ` (${code})` : ''}.`)
      }
    },
    (assistant) => {
      if (off) assistant.store.log('channel', `Channel "${name}": desktop notifications work on Linux and macOS only, so this channel stays quiet here.`)
    },
  )
}

registerChannelKind('ntfy', (settings, name) => ntfyChannel(name, settings))
registerChannelKind('webhook', (settings, name) => webhookChannel(name, settings))
registerChannelKind('discord', (settings, name) => discordChannel(name, settings))
registerChannelKind('slack', (settings, name) => slackChannel(name, settings))
registerChannelKind('desktop', (settings, name) => desktopChannel(name, settings))
