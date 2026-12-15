// Reading one mail message without a mail library: its headers (unfolded, with encoded words
// such as "=?utf-8?B?...?=" turned back into text), the addresses in them, the parts the
// server says the message has, the text of one part (base64 or quoted-printable, in whatever
// charset), what the receiving server said about the sender, and which thread it belongs to.
//
// Nothing here touches the network or the assistant: every function takes bytes or text and
// returns text, so each can be tested alone. The IMAP conversation is in src/sources/imap.ts
// and the source kind that puts the two together is src/parts/source-imap.ts.
//
// To change what a mail looks like to the model, edit mailText in src/parts/source-imap.ts.
// To change which part of a message is read, edit pickText here.

import type { ImapValue } from './imap.ts'
import { excerpt, htmlToText, sha } from './text.ts'

// --- text and charsets ------------------------------------------------------------------------------

/** Characters nobody can see and a model still reads: controls, zero-width marks, direction overrides. Built from numbers so no invisible character is ever written in this file. */
const INVISIBLE = new RegExp(
  `[${[[0, 8], [0xb, 0xc], [0xe, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0xfeff, 0xfeff]].map(([a, b]) => `\\u{${a!.toString(16)}}-\\u{${b!.toString(16)}}`).join('')}]`,
  'gu',
)
/** What a decoder writes in place of bytes that are not a character. */
const BROKEN = String.fromCharCode(0xfffd)
export const visible = (text: string) => text.replace(/\r\n?/g, '\n').replace(INVISIBLE, '')
const oneLine = (text: string, max: number) => visible(text).replace(/\s+/g, ' ').trim().slice(0, max)

/** Bytes as text in the charset the mail names. A charset this machine does not know is read as UTF-8 when it is valid UTF-8, else as Windows-1252. */
export function decodeBytes(bytes: Uint8Array, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset.trim().toLowerCase() || 'utf-8').decode(bytes)
  } catch {
    // Not a charset TextDecoder knows.
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** Text that may be UTF-8 or an older one-byte charset, with nothing saying which (a raw header). */
const guessText = (bytes: Uint8Array) => decodeBytes(bytes, 'no-such-charset')

/** Quoted-printable back into bytes. `text` holds one character per byte. */
export function qpBytes(text: string, underscoreIsSpace = false): Buffer {
  const plain = text.replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '')
  const out = Buffer.alloc(plain.length)
  let n = 0
  for (let i = 0; i < plain.length; i++) {
    const c = plain.charCodeAt(i)
    const hex = c === 61 ? plain.slice(i + 1, i + 3) : ''
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      out[n++] = parseInt(hex, 16)
      i += 2
    } else out[n++] = underscoreIsSpace && c === 95 ? 32 : c & 0xff
  }
  return out.subarray(0, n)
}

const WORD = /=\?([^?\s]+)\?([bq])\?([^?\s]*)\?=/gi

/**
 * "=?utf-8?Q?J=C3=BCrgen?=" as "Jürgen" (RFC 2047). Space between two encoded words is not
 * part of the text, and words in the same charset are decoded together, because some
 * programs cut a character in half between two words.
 */
export function decodeWords(text: string): string {
  if (!text.includes('=?')) return text
  const joined = text.replace(/\?=\s+=\?/g, '?==?')
  let out = ''
  let at = 0
  let run: { charset: string; bytes: Buffer[] } | undefined
  const flush = () => {
    if (run) out += decodeBytes(Buffer.concat(run.bytes), run.charset)
    run = undefined
  }
  for (const m of joined.matchAll(WORD)) {
    if (m.index > at) {
      flush()
      out += joined.slice(at, m.index)
    }
    const charset = m[1]!.split('*')[0]!.toLowerCase() // "utf-8*en" also names a language
    if (run && run.charset !== charset) flush()
    run ??= { charset, bytes: [] }
    run.bytes.push(m[2]!.toLowerCase() === 'b' ? Buffer.from(m[3]!, 'base64') : qpBytes(m[3]!, true))
    at = m.index + m[0].length
  }
  flush()
  return out + joined.slice(at)
}

// --- headers ----------------------------------------------------------------------------------------

/** A message's headers by lowercase name. A header that appears more than once keeps every value, in order from the top. */
export type MailHeaders = Map<string, string[]>

export function parseHeaders(raw: Uint8Array): MailHeaders {
  const headers: MailHeaders = new Map()
  // A long header is folded over several lines, each starting with a space: put it back on one.
  const lines = guessText(raw).replace(/\r\n?/g, '\n').replace(/\n[ \t]+/g, ' ').split('\n')
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const name = line.slice(0, colon).trim().toLowerCase()
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()])
  }
  return headers
}

/** The first value of a header, as readable text on one line. */
export const headerText = (headers: MailHeaders, name: string, max = 500) => oneLine(decodeWords(headers.get(name)?.[0] ?? ''), max)

export type MailAddress = { name: string; address: string }

/**
 * The addresses in a From, To or Cc line. Handles "Name" <a@b>, a@b (Name), several split
 * by commas, and groups. The structure is read first and names are decoded after, so an
 * encoded name cannot smuggle in a comma or a second address.
 */
export function parseAddresses(value: string): MailAddress[] {
  const out: MailAddress[] = []
  let name = ''
  let angle = ''
  let comment = ''
  let quoted = false
  let inAngle = false
  let sawAngle = false
  let depth = 0
  const push = () => {
    const address = (sawAngle ? angle : name).trim().toLowerCase()
    const shown = sawAngle ? name : comment
    if (/^[^\s@<>"]+@[^\s@<>"]+$/.test(address)) out.push({ name: oneLine(decodeWords(shown), 80), address })
    name = angle = comment = ''
    sawAngle = false
  }
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!
    if (quoted) {
      if (c === '\\' && i + 1 < value.length) name += value[++i]
      else if (c === '"') quoted = false
      else name += c
    } else if (depth) {
      if (c === '(') depth++
      else if (c === ')') depth--
      if (depth) comment += c
    } else if (inAngle) {
      if (c === '>') inAngle = false
      else angle += c
    } else if (c === '"') quoted = true
    else if (c === '(') depth = 1
    else if (c === '<') {
      inAngle = sawAngle = true
      angle = ''
    } else if (c === ',' || c === ';') push()
    else if (c === ':') name = '' // "Team: a@b, c@d;" is a group, and its name is not an address
    else name += c
  }
  push()
  return out
}

export const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase()

/** Every "<id@host>" in a Message-ID, In-Reply-To or References line. */
export const messageIds = (value: string | undefined): string[] => (value ?? '').match(/<[^<>\s]+>/g) ?? []

const REPLY_MARK = /^\s*(?:(?:re|aw|sv|vs|antw|odp|fwd?|wg|tr|rv|enc)(?:\[\d+\])?\s*:\s*)+/i

/** A subject without "Re:", "Fwd:" and their cousins in other languages, in lowercase. reply says whether it had one. */
export function normalSubject(subject: string): { base: string; reply: boolean } {
  const rest = subject.replace(REPLY_MARK, '')
  return { base: rest.replace(/\s+/g, ' ').trim().toLowerCase(), reply: rest.length !== subject.length }
}

/** An IMAP date such as "14-Dec-2026 09:30:00 -0700", in milliseconds. */
export function imapDate(value: string): number | undefined {
  const m = /^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})/.exec(value)
  const month = m ? ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2]!.toLowerCase()) : -1
  if (!m || month < 0) return undefined
  const offset = (m[7] === '-' ? -1 : 1) * (+m[8]! * 60 + +m[9]!) * 60_000
  return Date.UTC(+m[3]!, month, +m[1]!, +m[4]!, +m[5]!, +m[6]!) - offset
}

// --- the parts of a message, as the server describes them (BODYSTRUCTURE) --------------------------

export type MailPart = {
  /** The number to ask the server for this part by, such as "1" or "2.1". Empty for a container of other parts. */
  section: string
  /** "text/plain", "multipart/alternative", "application/pdf". */
  type: string
  params: Record<string, string>
  /** "base64", "quoted-printable", "7bit" or "8bit". */
  encoding: string
  /** Bytes as stored, before the transfer encoding is undone. */
  size: number
  /** "attachment" or "inline", when the message says. */
  disposition?: string
  filename?: string
  /** True for a picture that the HTML of the message shows in place. */
  embedded?: boolean
  parts?: MailPart[]
}

const str = (value: ImapValue | undefined): string => (typeof value === 'string' ? value : Buffer.isBuffer(value) ? guessText(value) : '')

/** A list of name, value, name, value as an object with lowercase names. */
function pairs(value: ImapValue | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (Array.isArray(value)) for (let i = 0; i + 1 < value.length; i += 2) out[str(value[i]).toLowerCase()] = str(value[i + 1])
  return out
}

/**
 * A parameter that may be written three ways: plainly, as an encoded word, or by RFC 2231
 * ("filename*=utf-8''na%C3%AFve.pdf", possibly cut into filename*0*, filename*1*).
 */
function param(params: Record<string, string>, name: string): string {
  const pieces = Object.keys(params)
    .map((key) => new RegExp(`^${name}\\*(\\d+)?(\\*)?$`).exec(key))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => +(a[1] ?? 0) - +(b[1] ?? 0))
  if (!pieces.length) return decodeWords(params[name] ?? '')
  let charset = 'utf-8'
  const bytes = pieces.map((m, i) => {
    let value = params[m[0]]!
    // "name*" and "name*0*" are percent-encoded. "name*0" is a plain piece.
    const coded = m[1] === undefined || m[2] === '*'
    const opening = i === 0 && coded ? /^([^']*)'[^']*'(.*)$/s.exec(value) : null
    if (opening) {
      charset = opening[1] || 'utf-8'
      value = opening[2]!
    }
    return coded ? qpBytes(value.replace(/%(?=[0-9A-Fa-f]{2})/g, '=')) : Buffer.from(value, 'latin1')
  })
  return decodeBytes(Buffer.concat(bytes), charset)
}

/** The tree of parts from a BODYSTRUCTURE answer. Throws when it is not one. */
export function parseStructure(value: ImapValue | undefined, section = ''): MailPart {
  if (!Array.isArray(value) || !value.length) throw Error('the server described the message in a way that cannot be read')
  if (Array.isArray(value[0])) {
    // A container: its parts come first, then the kind of container.
    const count = value.findIndex((v) => !Array.isArray(v))
    const children = value.slice(0, count < 0 ? value.length : count)
    const parts = children.map((child, i) => parseStructure(child, section ? `${section}.${i + 1}` : String(i + 1)))
    return { section: '', type: `multipart/${(count < 0 ? '' : str(value[count]).toLowerCase()) || 'mixed'}`, params: count < 0 ? {} : pairs(value[count + 1]), encoding: '', size: 0, parts }
  }
  const type = `${str(value[0]).toLowerCase()}/${str(value[1]).toLowerCase()}`
  const params = pairs(value[2])
  // After the fixed fields come optional ones in an order that depends on the type. The disposition is the one shaped ("attachment" (...)).
  const found = value.slice(7).find((v): v is ImapValue[] => Array.isArray(v) && typeof v[0] === 'string' && /^(attachment|inline)$/i.test(v[0]) && (v[1] === null || Array.isArray(v[1]) || v[1] === undefined))
  const disposition = found ? str(found[0]).toLowerCase() : undefined
  const filename = oneLine(param(pairs(found?.[1]), 'filename') || param(params, 'name'), 120)
  return {
    section: section || '1',
    type,
    params,
    encoding: str(value[5]).toLowerCase() || '7bit',
    size: +str(value[6]) || 0,
    ...(disposition ? { disposition } : {}),
    ...(filename ? { filename } : {}),
    ...(value[3] !== null && value[3] !== undefined && type.startsWith('image/') && disposition !== 'attachment' ? { embedded: true } : {}),
  }
}

export type MailFile = { name: string; type: string; bytes: number; embedded: boolean }

/**
 * Which part to read as the message's text, and which parts are files. Plain text wins
 * over HTML wherever both are offered. A text part with a file name is a file, not the
 * message. Files are only listed: nothing here ever asks the server for one.
 */
export function pickText(root: MailPart): { text?: MailPart; files: MailFile[] } {
  const leaves: MailPart[] = []
  const walk = (part: MailPart) => (part.parts ? part.parts.forEach(walk) : void leaves.push(part))
  walk(root)
  const isFile = (part: MailPart) => part.disposition === 'attachment' || !!part.filename || !/^text\/(plain|html)$/.test(part.type)
  const body = leaves.filter((part) => !isFile(part))
  const text = body.find((part) => part.type === 'text/plain' && part.size > 0) ?? body.find((part) => part.type === 'text/html') ?? body[0]
  const files = leaves.filter(isFile).map((part) => ({
    name: part.filename || `(unnamed ${part.type})`,
    type: part.type,
    // Base64 stores three bytes as four characters.
    bytes: part.encoding === 'base64' ? Math.round(part.size * 0.75) : part.size,
    embedded: !!part.embedded,
  }))
  return { ...(text ? { text } : {}), files }
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} kB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

// --- the text of one part ---------------------------------------------------------------------------

/**
 * The bytes of a text part as readable text. `partial` says the bytes are only the start
 * of the part, so the end may be cut mid-character or mid-tag and is tidied.
 */
export function decodeBody(bytes: Uint8Array, part: Pick<MailPart, 'type' | 'params' | 'encoding'>, partial = false): string {
  let raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (part.encoding === 'base64') {
    const clean = raw.toString('latin1').replace(/[^A-Za-z0-9+/]/g, '')
    // One character left over cannot be a byte. Two or three can, with or without their padding.
    raw = Buffer.from(clean.length % 4 === 1 ? clean.slice(0, -1) : clean, 'base64')
  } else if (part.encoding === 'quoted-printable') {
    const text = raw.toString('latin1')
    raw = qpBytes(partial ? text.replace(/=[0-9A-Fa-f]?$/, '') : text)
  }
  let text = decodeBytes(raw, part.params.charset || 'utf-8')
  // A cut in the middle of a character leaves one broken one at the very end.
  if (partial) while (text.endsWith(BROKEN)) text = text.slice(0, -1)
  if (part.type === 'text/html') {
    // A cut inside a style block or a tag would otherwise show up as text.
    if (partial) text = text.replace(/<(script|style)\b(?![\s\S]*<\/\1\s*>)[\s\S]*$/i, '').replace(/<[^>]*$/, '')
    return htmlToText(text)
  }
  // "format=flowed": a line that ends in a space carries on in the next one.
  if (/^flowed$/i.test(part.params.format ?? '')) {
    const delsp = /^yes$/i.test(part.params.delsp ?? '')
    text = text.replace(/\r\n?/g, '\n').replace(/^(?!-- $)(.*) \n(?!>|\n|$)/gm, (_all, line: string) => (delsp ? line : `${line} `))
  }
  return text
}

/** A mail's text made fit to show: nothing invisible, long quoted history folded, blank runs closed, and cut to `max` characters. */
export function tidyBody(text: string, max: number): string {
  const lines = visible(text).split('\n').map((line) => line.trimEnd())
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    let end = i
    while (end < lines.length && /^\s*>/.test(lines[end]!)) end++
    // The start of a quoted stretch says what is being answered. The rest is history the thread already has.
    if (end - i > 4) {
      out.push(lines[i]!, lines[i + 1]!, `> (${end - i - 2} more quoted lines left out)`)
      i = end - 1
    } else out.push(lines[i]!)
  }
  return excerpt(out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), max)
}

// --- who really sent it -----------------------------------------------------------------------------

type AuthResult = { method: string; result: string; props: Record<string, string> }

/** One Authentication-Results header (RFC 8601): the server that wrote it, and each check with its result. */
export function parseAuthResults(value: string): { server: string; results: AuthResult[] } {
  // Comments in brackets are for people. They can nest and can hold a semicolon, so they go first.
  let plain = ''
  let depth = 0
  let quoted = false
  for (const c of value) {
    if (quoted) {
      plain += c
      if (c === '"') quoted = false
    } else if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (!depth) {
      plain += c
      if (c === '"') quoted = true
    }
  }
  const segments = plain.split(';').map((s) => s.trim()).filter(Boolean)
  // Most servers start with their own name. Some start straight with the first check.
  const named = segments.length > 0 && !/^[\w-]+\s*=/.test(segments[0]!)
  const server = named ? (segments[0]!.split(/\s+/)[0] ?? '').toLowerCase() : ''
  const results: AuthResult[] = []
  for (const segment of named ? segments.slice(1) : segments) {
    const head = /^([\w-]+)\s*=\s*([\w-]+)/.exec(segment)
    if (!head) continue
    const props: Record<string, string> = {}
    for (const m of segment.slice(head[0].length).matchAll(/([\w.-]+)\s*=\s*("[^"]*"|[^\s;]+)/g)) props[m[1]!.toLowerCase()] = m[2]!.replace(/^"|"$/g, '').toLowerCase()
    results.push({ method: head[1]!.toLowerCase(), result: head[2]!.toLowerCase(), props })
  }
  return { server, results }
}

/** Two domains belong together when they are the same or one is under the other ("mail.example.com" and "example.com"). */
function aligned(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return short.includes('.') && long.endsWith(`.${short}`)
}

/**
 * Did the receiving server vouch for the From address? It did when one of its
 * Authentication-Results headers says DKIM passed for a signature of the From domain, SPF
 * passed for an envelope sender of the From domain, or DMARC (which means one of those two)
 * passed for the From domain.
 *
 * Whose headers count: those of `server` when the settings name it, else those carrying the
 * same server name as the topmost such header, which is the one the last server added. This
 * trusts the receiving server to add the header and to strip forged copies of its own, as
 * RFC 8601 requires of it.
 */
export function senderVouched(headers: MailHeaders, fromDomain: string, server?: string): { ok: boolean; how: string } {
  const all = (headers.get('authentication-results') ?? []).map(parseAuthResults)
  if (!all.length) return { ok: false, how: 'the receiving server added no Authentication-Results header' }
  const trusted = (server ?? all[0]!.server).toLowerCase()
  const mine = all.filter((entry) => entry.server === trusted)
  if (!mine.length) return { ok: false, how: `no Authentication-Results header from ${trusted}` }
  for (const { method, result, props } of mine.flatMap((entry) => entry.results)) {
    if (result !== 'pass') continue
    if (method === 'dkim') {
      const signer = props['header.d'] ?? (props['header.i'] ? domainOf(props['header.i']) : '')
      if (aligned(signer, fromDomain)) return { ok: true, how: `DKIM passed for ${signer}` }
    } else if (method === 'spf') {
      const sender = props['smtp.mailfrom'] ? domainOf(props['smtp.mailfrom']) : ''
      if (aligned(sender, fromDomain)) return { ok: true, how: `SPF passed for ${sender}` }
    } else if (method === 'dmarc') {
      const from = props['header.from']
      if (from === undefined || from === fromDomain) return { ok: true, how: `DMARC passed for ${fromDomain}` }
    }
  }
  return { ok: false, how: `neither DKIM nor SPF passed for ${fromDomain}` }
}

// --- threads ----------------------------------------------------------------------------------------

/**
 * What is remembered to tell which thread a message belongs to: the thread of every message
 * id seen (a message's own, and the ones it says it answers), and the thread last seen
 * under each subject. Ids, subjects and senders are kept as short hashes, never as text.
 */
export type ThreadMemory = { ids: Record<string, string>; subjects: Record<string, { thread: string; at: number; from: string[] }> }
export type ThreadMail = { id: string; refs: string[]; subject: string; from: string; at: number }

const IDS_KEPT = 1500
const SUBJECTS_KEPT = 300
const DAY = 86_400_000
const short = (text: string) => sha(text).slice(0, 16)
const ownThread = (id: string) => sha(id).slice(0, 12)

/**
 * The threads this message answers, among those already known. Usually one. `own` is for the
 * owner's own mail from the sent mailbox, which nobody else can write to.
 */
export function knownThreads(memory: ThreadMemory, mail: ThreadMail, how: { own?: boolean } = {}): string[] {
  const found = new Set<string>()
  // Its own id counts too: an answer to it may have arrived first.
  for (const ref of [...mail.refs, mail.id]) {
    const thread = memory.ids[short(ref)]
    if (thread) found.add(thread)
  }
  if (found.size) return [...found]
  // Reply headers that name nothing known say this answers some other conversation, whatever
  // its subject. The subject is only a stand-in for a message that has no reply headers at all.
  if (mail.refs.length) return []
  // Some programs drop the reply headers. Then the subject has to do, with care.
  const { base, reply } = normalSubject(mail.subject)
  const same = base ? memory.subjects[short(base)] : undefined
  if (!same || Math.abs(mail.at - same.at) >= 30 * DAY) return []
  // The owner's own reply: a reply mark on a subject seen in the last month is enough.
  if (how.own) return reply ? [same.thread] : []
  // Anyone else must be one of the thread's own senders, so a stranger cannot join someone
  // else's conversation by copying its subject: with a reply mark within a month, without one
  // within a week.
  const sender = !!mail.from && same.from.includes(short(mail.from))
  return sender && (reply || Math.abs(mail.at - same.at) < 7 * DAY) ? [same.thread] : []
}

/** The thread of a new message: one it continues, or a new one named after the message the thread started with. */
export function threadOf(memory: ThreadMemory, mail: ThreadMail): string {
  return knownThreads(memory, mail)[0] ?? ownThread(mail.refs[0] ?? mail.id)
}

/** Remember that this message, and everything it says it answers, belongs to `thread`. */
export function rememberThread(memory: ThreadMemory, mail: ThreadMail, thread: string) {
  for (const id of [mail.id, ...mail.refs]) memory.ids[short(id)] ??= thread
  const { base } = normalSubject(mail.subject)
  if (base) {
    const before = memory.subjects[short(base)]
    // Everyone who wrote in the thread under this subject, so any of them writing again is recognised.
    const from = [...new Set([...(before?.thread === thread ? before.from : []), ...(mail.from ? [short(mail.from)] : [])])].slice(-8)
    delete memory.subjects[short(base)] // so the newest use of a subject is also the last to be forgotten
    memory.subjects[short(base)] = { thread, at: mail.at, from }
  }
  // The oldest go first: an object lists its keys in the order they were added.
  for (const [map, most] of [[memory.ids, IDS_KEPT], [memory.subjects, SUBJECTS_KEPT]] as const) {
    const keys = Object.keys(map)
    for (const key of keys.slice(0, Math.max(0, keys.length - most))) delete (map as Record<string, unknown>)[key]
  }
}

export { ownThread }
