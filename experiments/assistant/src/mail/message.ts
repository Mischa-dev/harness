// Writing one mail message as the bytes an SMTP server takes: the headers (with words outside
// ASCII encoded so any server carries them), a plain text body, an optional simple HTML copy
// of it, and attached files. Nothing here touches the network or the assistant: it takes
// values and returns bytes, so each piece can be tested alone. The SMTP conversation is
// src/mail/smtp.ts; what may be sent, to whom, and the record of what was, is src/mail/send.ts.
//
// To change what a sent mail looks like, change buildMessage. To let more HTML through, add a
// tag to ALLOWED_TAGS below; every attribute except a link's address is always taken out.

import { randomBytes } from 'node:crypto'
import { extname } from 'node:path'

/** Every header value goes through here: a line break in a value would start a header of its own. */
function headerSafe(value: string, what: string): string {
  if (/[\r\n\0]/.test(value)) throw Error(`${what} cannot hold a line break.`)
  return value
}

/** An address as it goes into a header and an SMTP command: one plain ASCII address, nothing around it. */
export function checkAddress(address: string): string {
  const a = address.trim().toLowerCase()
  if (!/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(a)) throw Error(`"${address.slice(0, 120)}" is not an address mail can be sent to. Give a plain address such as dana@example.com.`)
  if (a.length > 254) throw Error('That address is longer than any real address.')
  return a
}

/** A message id as it goes into In-Reply-To and References: "<left@right>", nothing else. */
export function checkMessageId(id: string): string {
  const trimmed = id.trim()
  const wrapped = trimmed.startsWith('<') ? trimmed : `<${trimmed}>`
  if (!/^<[\x21-\x3b\x3d\x3f-\x7e]+@[\x21-\x3b\x3d\x3f-\x7e]+>$/.test(wrapped) || wrapped.length > 250) throw Error(`"${id.slice(0, 120)}" is not a message id. It looks like <something@host>, as the mail's Message-ID line shows it.`)
  return wrapped
}

const ascii = (text: string) => /^[\x20-\x7e]*$/.test(text)

/**
 * Text for a header as "encoded words" (RFC 2047) when it is not plain ASCII. Each word holds
 * at most 45 bytes, cut only between whole characters, so a word never splits a letter.
 */
export function encodeWords(text: string): string {
  if (ascii(text)) return text
  const words: string[] = []
  let bytes: Buffer[] = []
  let size = 0
  for (const char of text) {
    const b = Buffer.from(char, 'utf8')
    if (size + b.length > 45) {
      words.push(`=?UTF-8?B?${Buffer.concat(bytes).toString('base64')}?=`)
      bytes = []
      size = 0
    }
    bytes.push(b)
    size += b.length
  }
  if (bytes.length) words.push(`=?UTF-8?B?${Buffer.concat(bytes).toString('base64')}?=`)
  return words.join('\r\n ')
}

/** A display name and address as a header writes them: "Dana Whitlock" <dana@example.com>. */
export function mailbox(name: string, address: string): string {
  const shown = headerSafe(name, 'A name').replace(/\s+/g, ' ').trim()
  if (!shown) return address
  if (!ascii(shown)) return `${encodeWords(shown)} <${address}>`
  return `"${shown.replace(/[\\"]/g, '\\$&')}" <${address}>`
}

/**
 * Text as quoted-printable (RFC 2045): readable where it is ASCII, every other byte as =XX,
 * lines at most 76 characters with "=" at the end of a line that carries on. Line ends become CRLF.
 */
export function encodeQuotedPrintable(text: string): string {
  const out: string[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    let encoded = ''
    const bytes = Buffer.from(line, 'utf8')
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!
      const last = i === bytes.length - 1
      // A space or tab at the end of a line would be lost on the way, so it is written as a code.
      const plain = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last)
      encoded += plain ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, '0')}`
    }
    // Cut into pieces of at most 75 characters plus the "=" that says the line carries on, never inside a code.
    while (encoded.length > 76) {
      let cut = 75
      const code = encoded.lastIndexOf('=', cut - 1)
      if (code > cut - 3) cut = code
      out.push(`${encoded.slice(0, cut)}=`)
      encoded = encoded.slice(cut)
    }
    out.push(encoded)
  }
  return out.join('\r\n')
}

const base64Lines = (bytes: Buffer) => (bytes.toString('base64').match(/.{1,76}/g) ?? ['']).join('\r\n')

// --- simple HTML -----------------------------------------------------------------------------------

/** The tags a sent mail's HTML may hold. Anything else is taken out and its text kept. */
const ALLOWED_TAGS = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'a', 'h1', 'h2', 'h3', 'h4', 'pre', 'code', 'hr', 'div', 'span'])
const VOID_TAGS = new Set(['br', 'hr'])

/**
 * HTML cut down to simple formatting: paragraphs, emphasis, lists, quotes, headings and links.
 * Scripts, styles, forms, pictures, comments and every attribute except a link's http, https or
 * mailto address are taken out. The model writes this, sometimes after reading outside content,
 * and the mail goes out under the owner's name, so nothing in it may run or load anything.
 */
export function simpleHtml(html: string): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<(script|style|head|title|iframe|object|svg|math|template|noscript|textarea|select)\b[\s\S]*?(<\/\1\s*>|$)/gi, '')
  return cleaned.replace(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|<|>/g, (all, close: string | undefined, name: string | undefined, rest: string | undefined) => {
    if (!name) return all === '<' ? '&lt;' : '&gt;'
    const tag = name.toLowerCase()
    if (!ALLOWED_TAGS.has(tag)) return ''
    if (close) return VOID_TAGS.has(tag) ? '' : `</${tag}>`
    if (tag === 'a') {
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(rest ?? '')
      const url = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim()
      return /^(https?:|mailto:)/i.test(url) ? `<a href="${url.replace(/["<>]/g, (c) => `&#${c.charCodeAt(0)};`)}">` : '<a>'
    }
    return `<${tag}>`
  })
}

// --- files -----------------------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ics': 'text/calendar',
  '.zip': 'application/zip',
  '.json': 'application/json',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
}
export const fileType = (name: string) => TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream'

/** A file name as a Content-Disposition parameter: quoted when plain, RFC 2231 encoded when not. */
function filenameParam(name: string): string {
  const clean = name.replace(/[\r\n\0"\\/]/g, '_').slice(0, 200) || 'file'
  if (ascii(clean)) return `filename="${clean}"`
  return `filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

// --- the whole message -----------------------------------------------------------------------------

export type OutgoingFile = { name: string; bytes: Buffer }

export type Outgoing = {
  from: { name: string; address: string }
  to: string[]
  cc: string[]
  subject: string
  /** The plain text. Always sent. */
  text: string
  /** A simple HTML copy of the text, sent beside it. Cut down by simpleHtml. */
  html?: string
  inReplyTo?: string
  references: string[]
  files: OutgoingFile[]
  /** When it was written, for the Date line. */
  at: number
}

const boundary = () => `=_${randomBytes(12).toString('hex')}`

/** "Mon, 14 Dec 2026 16:42:00 +0000": the date the way mail writes it, in UTC. */
export function mailDate(at: number): string {
  const d = new Date(at)
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  const two = (n: number) => String(n).padStart(2, '0')
  return `${day}, ${d.getUTCDate()} ${month} ${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} +0000`
}

/** A long header such as References, folded over several lines so none is too long. */
const fold = (name: string, items: string[]) => `${name}: ${items.join('\r\n ')}`

/**
 * The message as bytes, with CRLF line ends, ready for DATA, and its Message-ID. Bcc is never
 * written into the message: those addresses are only given to the server.
 */
export function buildMessage(mail: Outgoing): { bytes: Buffer; messageId: string } {
  const domain = mail.from.address.slice(mail.from.address.lastIndexOf('@') + 1)
  const messageId = `<${randomBytes(16).toString('hex')}@${domain}>`
  const headers = [
    `From: ${mailbox(mail.from.name, mail.from.address)}`,
    ...(mail.to.length ? [`To: ${mail.to.join(', ')}`] : []),
    ...(mail.cc.length ? [`Cc: ${mail.cc.join(', ')}`] : []),
    `Subject: ${encodeWords(headerSafe(mail.subject.replace(/\s+/g, ' ').trim(), 'The subject'))}`,
    `Date: ${mailDate(mail.at)}`,
    `Message-ID: ${messageId}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${mail.inReplyTo}`] : []),
    ...(mail.references.length ? [fold('References', mail.references)] : []),
    'MIME-Version: 1.0',
  ]

  const textPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', encodeQuotedPrintable(mail.text)]
  let body: string[] = textPart
  if (mail.html !== undefined) {
    const b = boundary()
    const html = `<!DOCTYPE html>\n<html><body>\n${simpleHtml(mail.html)}\n</body></html>`
    body = [
      `Content-Type: multipart/alternative; boundary="${b}"`,
      '',
      `--${b}`,
      ...textPart,
      `--${b}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      encodeQuotedPrintable(html),
      `--${b}--`,
    ]
  }
  if (mail.files.length) {
    const b = boundary()
    const files = mail.files.flatMap((file) => [
      `--${b}`,
      `Content-Type: ${fileType(file.name)}`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; ${filenameParam(file.name)}`,
      '',
      base64Lines(file.bytes),
    ])
    body = [`Content-Type: multipart/mixed; boundary="${b}"`, '', `--${b}`, ...body, ...files, `--${b}--`]
  }
  // The first line of `body` is the Content-Type header of the whole message: it joins the headers.
  const [type, ...rest] = body
  return { bytes: Buffer.from([...headers, type!, ...rest].join('\r\n') + '\r\n', 'utf8'), messageId }
}
