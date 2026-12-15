// A small IMAP client that can only read. It speaks just enough of the protocol to see what
// is new in a mailbox: connect over TLS, LOGIN, EXAMINE (which opens a mailbox read-only),
// UID SEARCH, UID FETCH and LOGOUT. Those are the only commands it can send, and a fetch
// that would mark a message as read is refused before it is sent, so nothing in the mailbox
// can change through this file whatever the caller asks for.
//
// How it is put together, top to bottom: the commands and their quoting; reading the
// server's answers (lines, with "{n}" announcing n raw bytes); turning an answer into
// values; and openImap, the session itself. Every step has a time limit and the whole
// session has a size limit.
//
// To use another transport (a test, a tunnel) pass `connect`, or set one for every session
// with setImapConnect. The password is sent only over a TLS connection whose certificate
// was checked. Reading a message out of what this returns is src/sources/mail.ts.

import { isIP } from 'node:net'
import type { Duplex } from 'node:stream'
import { connect as tlsOpen, TLSSocket, type ConnectionOptions } from 'node:tls'

// --- connecting -------------------------------------------------------------------------------------

export type ImapTarget = { host: string; port: number; signal: AbortSignal }
/** Opens the connection. The real one is tlsConnect. */
export type ImapConnect = (target: ImapTarget) => Promise<Duplex>

const errorCode = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'network error'
}

/** TLS from the first byte, as on port 993. The server's certificate must be valid for the host name. */
export const tlsConnect = (target: ImapTarget, extra: ConnectionOptions = {}): Promise<TLSSocket> =>
  new Promise((resolve, reject) => {
    if (target.signal.aborted) return reject(Error('stopped before it connected'))
    const socket = tlsOpen({ host: target.host, port: target.port, ...(isIP(target.host) ? {} : { servername: target.host }), ...extra })
    const stop = () => socket.destroy()
    const fail = (e: unknown) => {
      socket.destroy()
      const code = errorCode(e)
      const hint = code === 'ERR_SSL_WRONG_VERSION_NUMBER' ? ': that port does not speak TLS. Use the TLS port, usually 993' : ''
      reject(Error(`could not connect to ${target.host} on port ${target.port} (${code})${hint}`))
    }
    socket.setNoDelay(true)
    socket.once('error', fail)
    socket.once('secureConnect', () => {
      socket.off('error', fail)
      resolve(socket)
    })
    target.signal.addEventListener('abort', stop, { once: true })
  })

let connector: ImapConnect | undefined
/** Use this to connect for every session (tests pass a stand-in). undefined puts the real one back. Returns what was set before. */
export function setImapConnect(next?: ImapConnect): ImapConnect | undefined {
  const before = connector
  connector = next
  return before
}

// --- what is sent -----------------------------------------------------------------------------------

/** The only commands this client can send. None of them changes a mailbox. */
const COMMANDS = ['LOGIN', 'EXAMINE', 'UID SEARCH', 'UID FETCH', 'LOGOUT'] as const
type CommandName = (typeof COMMANDS)[number]
type Literal = { literal: Buffer }

/**
 * A value as the protocol wants it: in quotes when it is plain printable ASCII, else as a
 * "literal" (its length, then its bytes), which can carry anything.
 */
export function imapString(value: string): string | Literal {
  if (/[\r\n\0]/.test(value)) throw Error('a value with a line break or a zero byte cannot be sent to a mail server')
  if (/^[\x20-\x7e]*$/.test(value)) return `"${value.replace(/[\\"]/g, '\\$&')}"`
  return { literal: Buffer.from(value, 'utf8') }
}

/** A mailbox name in the encoding IMAP uses for anything but ASCII ("modified UTF-7"): "Entwürfe" is sent as "Entw&APw-rfe". */
export function encodeMailbox(name: string): string {
  return name.replace(/&/g, '&-').replace(/[^\x20-\x7e]+/g, (run) => `&${Buffer.from(run, 'utf16le').swap16().toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`)
}

// --- what comes back --------------------------------------------------------------------------------

/** A value in a server answer: a word or a quoted text, raw bytes, NIL (null), or a list in brackets. */
export type ImapValue = string | Buffer | null | ImapValue[]
/** One answer from the server: its tag ("*" when nobody asked, "+" for "go on"), and its pieces: text, and the raw bytes that stood between. */
export type ImapResponse = { tag: string; text: string; parts: (string | Buffer)[] }

const MAX_DEPTH = 50

/** Text that arrived one character per byte, as UTF-8 when it is that. */
function readable(text: string): string {
  if (/^[\x00-\x7f]*$/.test(text)) return text
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(text, 'latin1'))
  } catch {
    return text
  }
}

/**
 * The pieces of an answer as values. Words and quoted texts are strings, NIL is null,
 * brackets make lists, and each run of raw bytes is one Buffer. A section name such as
 * BODY[HEADER.FIELDS (FROM TO)] stays one word, spaces and all.
 */
export function parseImap(parts: (string | Buffer)[]): ImapValue[] {
  const root: ImapValue[] = []
  const stack: ImapValue[][] = [root]
  const top = () => stack[stack.length - 1]!
  for (const part of parts) {
    if (typeof part !== 'string') {
      top().push(part)
      continue
    }
    let i = 0
    while (i < part.length) {
      const c = part[i]!
      if (c === ' ') i++
      else if (c === '(') {
        if (stack.length > MAX_DEPTH) throw Error('the mail server sent an answer nested too deep to read')
        const list: ImapValue[] = []
        top().push(list)
        stack.push(list)
        i++
      } else if (c === ')') {
        if (stack.length > 1) stack.pop()
        i++
      } else if (c === '"') {
        let text = ''
        for (i++; i < part.length && part[i] !== '"'; i++) {
          if (part[i] === '\\' && i + 1 < part.length) i++
          text += part[i]
        }
        i++
        top().push(readable(text))
      } else {
        const start = i
        let square = 0
        for (; i < part.length; i++) {
          const ch = part[i]!
          if (ch === '[') square++
          else if (ch === ']') square = Math.max(0, square - 1)
          else if (!square && (ch === ' ' || ch === '(' || ch === ')')) break
        }
        const word = part.slice(start, i)
        top().push(word.toUpperCase() === 'NIL' ? null : word)
      }
    }
  }
  return root
}

/** What one message's FETCH answer holds, by item name in capitals: UID, INTERNALDATE, BODYSTRUCTURE, BODY[...]. */
export type ImapMessage = Map<string, ImapValue>

/** The bytes of a fetched section, whether the server sent them raw or in quotes. Undefined when it sent NIL or nothing. */
export function sectionBytes(message: ImapMessage, section: string): Buffer | undefined {
  const want = `BODY[${section.toUpperCase()}`
  for (const [key, value] of message) {
    if (!key.startsWith(want)) continue
    if (Buffer.isBuffer(value)) return value
    if (typeof value === 'string') return Buffer.from(value, 'utf8')
  }
  return undefined
}

// --- the session ------------------------------------------------------------------------------------

export type ImapMailbox = { exists: number; uidValidity: number; uidNext?: number }

export type ImapSession = {
  /** Sign in. Refused, before anything is sent, when the connection is not TLS with a checked certificate. */
  login(user: string, password: string): Promise<void>
  /** Open a mailbox read-only. */
  examine(mailbox: string): Promise<ImapMailbox>
  /** UIDs that match, such as search('UID 120:*'). */
  search(criteria: string): Promise<number[]>
  /** Fetch items of messages by UID. Only items that leave a message unread are accepted. The answers come back by UID. */
  fetch(uids: number[], items: string): Promise<Map<number, ImapMessage>>
  logout(): Promise<void>
  /** Drop the connection. Safe to call twice. */
  close(): void
  /** Bytes read from the server so far. */
  bytes(): number
}

export type ImapOptions = {
  host: string
  port: number
  /** Aborting ends the session at once. */
  signal: AbortSignal
  /** The most bytes to read from the server in the whole session. */
  maxBytes: number
  /** How long the server gets for each step: connecting, and each command. */
  stepMs?: number
  connect?: ImapConnect
}

const clip = (text: string, max = 200) => (text.length > max ? `${text.slice(0, max)}…` : text)

export async function openImap(options: ImapOptions): Promise<ImapSession> {
  const stepMs = options.stepMs ?? 20_000
  const { maxBytes, signal } = options

  /** Run one step with its time limit. When it runs out, `late` cleans up. */
  const timed = async <T>(what: string, work: Promise<T>, late: () => void): Promise<T> => {
    let timer: NodeJS.Timeout | undefined
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        late()
        reject(Error(`the mail server did not answer ${what} within ${Math.round(stepMs / 100) / 10} seconds`))
      }, stepMs)
    })
    work.catch(() => {}) // when the limit wins, nobody is left to hear this one fail
    try {
      return await Promise.race([work, limit])
    } finally {
      clearTimeout(timer)
    }
  }

  const connecting = (options.connect ?? connector ?? tlsConnect)({ host: options.host, port: options.port, signal })
  const socket = await timed('the connection', connecting, () => void connecting.then((s) => s.destroy()).catch(() => {}))

  // --- reading: bytes come in whenever they come, and are handed out as lines and as runs of raw bytes ---

  let buffer: Buffer = Buffer.alloc(0)
  let total = 0
  let failure: Error | undefined
  let wake: (() => void) | undefined
  const fail = (e: Error) => {
    failure ??= e
    wake?.()
  }
  socket.on('data', (chunk: Buffer) => {
    total += chunk.length
    if (total > maxBytes) {
      fail(Error(`the mail server sent more than ${maxBytes} bytes in one check`))
      return void socket.destroy()
    }
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    wake?.()
  })
  socket.on('error', (e) => fail(Error(`the connection to the mail server broke (${errorCode(e)})`)))
  socket.on('close', () => fail(Error('the mail server closed the connection')))
  const stop = () => {
    fail(Error('the check was stopped'))
    socket.destroy()
  }
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()

  const more = () =>
    new Promise<void>((resolve) => {
      wake = () => {
        wake = undefined
        resolve()
      }
    })
  const readLine = async (): Promise<string> => {
    for (;;) {
      const at = buffer.indexOf(10)
      if (at >= 0) {
        const line = buffer.subarray(0, at > 0 && buffer[at - 1] === 13 ? at - 1 : at)
        buffer = buffer.subarray(at + 1)
        return line.toString('latin1')
      }
      if (failure) throw failure
      await more()
    }
  }
  const readBytes = async (count: number): Promise<Buffer> => {
    if (count > maxBytes) throw Error(`the mail server announced ${count} bytes, more than the ${maxBytes} a check may read`)
    for (;;) {
      if (buffer.length >= count) {
        const bytes = buffer.subarray(0, count)
        buffer = buffer.subarray(count)
        return bytes
      }
      if (failure) throw failure
      await more()
    }
  }
  /** One whole answer. A line that ends in "{n}" is followed by n raw bytes and then carries on. */
  const readResponse = async (): Promise<ImapResponse> => {
    const parts: (string | Buffer)[] = []
    for (;;) {
      const line = await readLine()
      const announced = /\{(\d+)\+?\}$/.exec(line)
      if (!announced) {
        parts.push(line)
        break
      }
      parts.push(line.slice(0, announced.index), await readBytes(+announced[1]!))
    }
    const first = parts[0] as string
    const space = first.indexOf(' ')
    const tag = space < 0 ? first : first.slice(0, space)
    parts[0] = space < 0 ? '' : first.slice(space + 1)
    return { tag, text: parts[0], parts }
  }

  // --- writing: one command at a time, each with its own tag ---

  let sent = 0
  let closed = false
  const write = (data: string | Buffer) =>
    new Promise<void>((resolve, reject) => {
      if (failure) return reject(failure)
      socket.write(data, (e) => (e ? reject(Error(`the connection to the mail server broke (${errorCode(e)})`)) : resolve()))
    })

  /**
   * Send a command and collect what the server says until it is done with it. `args` are
   * already in protocol form. An error names the command and what the server said, and
   * never the arguments, because for LOGIN they are the password.
   */
  const command = (name: CommandName, args: (string | Literal)[] = []): Promise<{ untagged: ImapResponse[]; text: string }> => {
    if (!COMMANDS.includes(name)) throw Error(`this mail client does not send ${name}`)
    const tag = `A${++sent}`
    const untagged: ImapResponse[] = []
    const work = (async () => {
      // What is ready to go out. It is written in as few pieces as the protocol allows: many small
      // writes in a row make the network wait between them.
      let out = `${tag} ${name}`
      let bytes: Buffer | undefined
      const flush = (text: string) => {
        const data = bytes ? Buffer.concat([bytes, Buffer.from(text, 'latin1')]) : text
        bytes = undefined
        out = ''
        return write(data)
      }
      /** Read until the server finishes the command (returns its last words) or says "go on" (returns undefined). */
      const answer = async (): Promise<string | undefined> => {
        for (;;) {
          const response = await readResponse()
          if (response.tag === '+') return undefined
          if (response.tag === '*') {
            if (/^BYE\b/i.test(response.text) && name !== 'LOGOUT') throw Error(`the mail server ended the session: ${clip(response.text.replace(/^BYE\s*/i, ''))}`)
            untagged.push(response)
            continue
          }
          if (response.tag !== tag) continue
          const done = /^(OK|NO|BAD)\b\s*(.*)$/i.exec(response.text)
          if (done?.[1]!.toUpperCase() === 'OK') return done[2]!
          throw Error(`the mail server refused ${name}: ${clip(done?.[2] || response.text || 'no reason given')}`)
        }
      }
      for (const arg of args) {
        if (typeof arg === 'string') {
          out += ` ${arg}`
          continue
        }
        // Raw bytes are announced by their length, and sent only once the server says "go on".
        await flush(`${out} {${arg.literal.length}}\r\n`)
        const early = await answer()
        if (early !== undefined) throw Error(`the mail server ended ${name} before it was all sent`)
        bytes = arg.literal
      }
      await flush(`${out}\r\n`)
      const text = await answer()
      if (text === undefined) throw Error(`the mail server asked for more after ${name} was complete`)
      return { untagged, text }
    })()
    return timed(name, work, () => socket.destroy())
  }

  const close = () => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', stop)
    socket.destroy()
  }

  // The server speaks first.
  try {
    const greeting = await timed('with a greeting', readResponse(), () => socket.destroy())
    if (greeting.tag !== '*' || !/^(OK|PREAUTH)\b/i.test(greeting.text)) throw Error(`the mail server did not welcome the connection: ${clip(greeting.text || greeting.tag)}`)
    if (/\bLOGINDISABLED\b/i.test(greeting.text)) throw Error('the mail server does not take a password on this port')
  } catch (e) {
    close()
    throw e
  }

  const number = (text: string, pattern: RegExp) => {
    const found = pattern.exec(text)
    return found ? +found[1]! : undefined
  }

  return {
    async login(user, password) {
      // A password goes out only where nobody on the way can read it, to a server that proved who it is.
      if (!(socket instanceof TLSSocket) || !socket.encrypted || !socket.authorized) throw Error('refusing to send the password: the connection is not encrypted with a certificate that was checked')
      await command('LOGIN', [imapString(user), imapString(password)])
    },
    async examine(mailbox) {
      if (/[\x00-\x1f\x7f]/.test(mailbox)) throw Error('a mailbox name cannot hold a line break or another control character')
      const { untagged, text } = await command('EXAMINE', [imapString(encodeMailbox(mailbox))])
      // EXAMINE must come back read-only. A server that says otherwise is not one to carry on with.
      if (/\[READ-WRITE\]/i.test(text)) throw Error('the mail server opened the mailbox for writing although it was asked to open it read-only')
      const texts = untagged.map((r) => r.text)
      const first = <T>(read: (text: string) => T | undefined) => texts.map(read).find((v) => v !== undefined)
      const uidValidity = first((t) => number(t, /^OK \[UIDVALIDITY (\d+)\]/i))
      if (uidValidity === undefined) throw Error('the mail server did not say which numbering the mailbox uses (no UIDVALIDITY)')
      const uidNext = first((t) => number(t, /^OK \[UIDNEXT (\d+)\]/i))
      return { exists: first((t) => number(t, /^(\d+) EXISTS$/i)) ?? 0, uidValidity, ...(uidNext === undefined ? {} : { uidNext }) }
    },
    async search(criteria) {
      if (!/^[A-Za-z0-9 :*,.-]+$/.test(criteria)) throw Error('this mail client searches by plain criteria only')
      const { untagged } = await command('UID SEARCH', [criteria])
      return untagged.flatMap((r) => (/^SEARCH\b/i.test(r.text) ? r.text.split(/\s+/).slice(1).map(Number).filter((n) => Number.isInteger(n) && n > 0) : []))
    },
    async fetch(uids, items) {
      // BODY[...] without PEEK, and the old RFC822 items, mark a message as read. They are never sent.
      if (/\bBODY\[/i.test(items) || /\bRFC822(?!\.SIZE\b)/i.test(items) || !/^\([A-Za-z0-9 .()[\]<>-]+\)$/.test(items)) throw Error('this mail client only fetches in ways that leave a message unread')
      const found = new Map<number, ImapMessage>()
      if (!uids.length) return found
      const { untagged } = await command('UID FETCH', [uids.join(','), items])
      for (const response of untagged) {
        const values = parseImap(response.parts)
        const list = values[2]
        if (typeof values[1] !== 'string' || values[1].toUpperCase() !== 'FETCH' || !Array.isArray(list)) continue
        const message: ImapMessage = new Map()
        for (let i = 0; i + 1 < list.length; i += 2) if (typeof list[i] === 'string') message.set((list[i] as string).toUpperCase(), list[i + 1]!)
        // The server may also mention messages nobody asked about (another program changed a flag). Those carry no UID we asked for.
        const uid = +String(message.get('UID') ?? '')
        if (uids.includes(uid)) found.set(uid, new Map([...(found.get(uid) ?? []), ...message]))
      }
      return found
    },
    async logout() {
      await command('LOGOUT').catch(() => {})
      close()
    },
    close,
    bytes: () => total,
  }
}
