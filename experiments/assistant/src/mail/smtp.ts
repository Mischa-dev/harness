// A small SMTP client that sends one message and signs off. It speaks what a mail provider's
// submission server needs: EHLO, STARTTLS when the connection starts plain, AUTH PLAIN or
// AUTH LOGIN, MAIL FROM, RCPT TO, DATA and QUIT. Built on node:net and node:tls only.
//
// The password is only ever sent over TLS whose certificate was checked: implicit TLS (port
// 465) from the first byte, or STARTTLS (port 587) before anything else is said. A server that
// does not offer STARTTLS on a plain connection is left before sign-in. Every step has a time
// limit, and an error never repeats what was sent, so a password cannot end up in one.
//
// To use another transport (a test), pass `tls` options (a test's own certificate as `ca`) or
// set them for every session with setSmtpTls. Writing the message itself is src/mail/message.ts.

import { connect as netConnect, isIP, type Socket } from 'node:net'
import { connect as tlsOpen, TLSSocket, type ConnectionOptions } from 'node:tls'

export type SmtpSecurity = 'tls' | 'starttls'

export type SmtpTarget = {
  host: string
  port: number
  security: SmtpSecurity
  user: string
  password: string
  /** Stops the session. */
  signal: AbortSignal
  /** How long one step may take. Default 30 seconds. */
  stepMs?: number
  /** Extra TLS options: a test passes the certificate it made as `ca`. */
  tls?: ConnectionOptions
}

export type Envelope = { from: string; to: string[]; bytes: Buffer }
/** What the server said when it took the message: its own id for it, as it wrote it. */
export type Sent = { accepted: string[]; reply: string }

let tlsExtra: ConnectionOptions | undefined
/** Extra TLS options for every session (tests). undefined puts the default back. Returns what was set before. */
export function setSmtpTls(next?: ConnectionOptions): ConnectionOptions | undefined {
  const before = tlsExtra
  tlsExtra = next
  return before
}

/** A reply: its three-digit code and its lines without the code. */
type Reply = { code: number; lines: string[] }

/**
 * Reads replies off a socket. A reply is one or more lines "250-text" ending with "250 text".
 * Bytes are kept until a whole reply is there, so a reply cut across packets reads the same.
 */
class Replies {
  private buffer = ''
  private waiting: ((r: Reply | Error) => void) | undefined
  private ready: (Reply | Error)[] = []
  private socket: Socket | TLSSocket
  constructor(socket: Socket | TLSSocket) {
    this.socket = socket
    socket.on('data', this.onData)
    socket.on('error', this.onError)
    socket.on('close', this.onClose)
  }
  private onData = (chunk: Buffer | string) => {
    this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('latin1')
    // A server that never ends a line is not a mail server. 64 kB is far more than any real reply.
    if (this.buffer.length > 65_536) return this.push(Error('the server sent a reply far too long to be one'))
    for (;;) {
      const lines = this.buffer.split('\r\n')
      let end = -1
      for (let i = 0; i < lines.length - 1; i++) if (/^\d{3}(?: |$)/.test(lines[i]!)) {
        end = i
        break
      }
      if (end < 0) return
      const taken = lines.slice(0, end + 1)
      this.buffer = lines.slice(end + 1).join('\r\n')
      this.push({ code: Number(taken[end]!.slice(0, 3)), lines: taken.map((l) => l.slice(4)) })
    }
  }
  private onError = (e: Error) => this.push(Error(`the connection failed (${(e as { code?: string }).code ?? 'network error'})`))
  private onClose = () => this.push(Error('the server closed the connection'))
  private push(item: Reply | Error) {
    const take = this.waiting
    if (take) {
      this.waiting = undefined
      take(item)
    } else this.ready.push(item)
  }
  /** Stop listening, so the socket can be handed to TLS. */
  detach() {
    this.socket.off('data', this.onData)
    this.socket.off('error', this.onError)
    this.socket.off('close', this.onClose)
  }
  next(ms: number, signal: AbortSignal, step: string): Promise<Reply> {
    const early = this.ready.shift()
    if (early) return early instanceof Error ? Promise.reject(Error(`${step}: ${early.message}`)) : Promise.resolve(early)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(Error(`${step}: the server did not answer in time`)), ms)
      timer.unref()
      const onAbort = () => finish(Error(`${step}: stopped`))
      signal.addEventListener('abort', onAbort, { once: true })
      const finish = (item: Reply | Error) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        this.waiting = undefined
        if (item instanceof Error) reject(item.message.startsWith(step) ? item : Error(`${step}: ${item.message}`))
        else resolve(item)
      }
      this.waiting = finish
    })
  }
}

/** The server's own words, on one line and short. Never what was sent. */
const said = (reply: Reply) => `${reply.code} ${reply.lines.join(' ').replace(/[^\x20-\x7e]/g, '').slice(0, 200)}`

function openSocket(target: SmtpTarget, extra: ConnectionOptions): Promise<Socket | TLSSocket> {
  return new Promise((resolve, reject) => {
    if (target.signal.aborted) return reject(Error('stopped before it connected'))
    const servername = isIP(target.host) ? {} : { servername: target.host }
    const socket = target.security === 'tls' ? tlsOpen({ host: target.host, port: target.port, ...servername, ...extra }) : netConnect({ host: target.host, port: target.port })
    const fail = (e: unknown) => {
      socket.destroy()
      const code = (e as { code?: string })?.code ?? 'network error'
      const hint = code === 'ERR_SSL_WRONG_VERSION_NUMBER' ? ': that port does not start with TLS. For port 587 set "security": "starttls"' : ''
      reject(Error(`could not connect to ${target.host} on port ${target.port} (${code})${hint}`))
    }
    socket.once('error', fail)
    socket.once(target.security === 'tls' ? 'secureConnect' : 'connect', () => {
      socket.off('error', fail)
      resolve(socket)
    })
    target.signal.addEventListener('abort', () => socket.destroy(), { once: true })
  })
}

/** Turn a plain connection into TLS after STARTTLS. The certificate is checked as for implicit TLS. */
function upgrade(socket: Socket, target: SmtpTarget, extra: ConnectionOptions): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const secure = tlsOpen({ socket, ...(isIP(target.host) ? {} : { servername: target.host }), ...extra })
    const fail = (e: unknown) => {
      secure.destroy()
      reject(Error(`STARTTLS: the secure connection could not be made (${(e as { code?: string })?.code ?? 'error'})`))
    }
    secure.once('error', fail)
    secure.once('secureConnect', () => {
      secure.off('error', fail)
      resolve(secure)
    })
  })
}

/** EHLO's answer as a set of what the server offers, in upper case: "STARTTLS", "AUTH PLAIN LOGIN", "SIZE 35882577". */
const offers = (reply: Reply) => reply.lines.slice(1).map((line) => line.trim().toUpperCase())

/** Lines that start with "." get one more, so the message cannot end the DATA early (RFC 5321 4.5.2). */
export function dotStuff(bytes: Buffer): Buffer {
  const text = bytes.toString('latin1').replace(/\r?\n/g, '\r\n')
  const stuffed = text.replace(/^\./gm, '..')
  return Buffer.from(stuffed.endsWith('\r\n') ? stuffed : `${stuffed}\r\n`, 'latin1')
}

/**
 * Connect, sign in, hand over one message and sign off. Resolves with the addresses the server
 * took. Rejects with a sentence that names the step and what the server said, and never with
 * anything this client sent.
 */
export async function sendSmtp(target: SmtpTarget, envelope: Envelope): Promise<Sent> {
  const ms = target.stepMs ?? 30_000
  const extra = { ...(tlsExtra ?? {}), ...(target.tls ?? {}) }
  let socket = await openSocket(target, extra)
  let replies = new Replies(socket)
  const { signal } = target
  const write = (line: string) => void socket.write(`${line}\r\n`, 'latin1')
  const expect = async (step: string, ok: (code: number) => boolean) => {
    const reply = await replies.next(ms, signal, step)
    if (!ok(reply.code)) throw Error(`${step}: the server said ${said(reply)}`)
    return reply
  }
  // A name for this machine in EHLO. An address literal is always valid, and says nothing about the owner.
  const ehlo = async () => {
    write('EHLO [127.0.0.1]')
    return offers(await expect('EHLO', (c) => c === 250))
  }
  try {
    await expect('greeting', (c) => c === 220)
    let caps = await ehlo()
    if (target.security === 'starttls') {
      if (!caps.includes('STARTTLS')) throw Error('STARTTLS: the server does not offer it, so the password would go unencrypted. Nothing was sent.')
      write('STARTTLS')
      await expect('STARTTLS', (c) => c === 220)
      replies.detach()
      socket = await upgrade(socket as Socket, target, extra)
      replies = new Replies(socket)
      caps = await ehlo()
    }
    // Belt and braces: never sign in over a connection that is not TLS with a checked certificate.
    if (!(socket instanceof TLSSocket) || !socket.authorized) throw Error('sign-in: the connection is not encrypted with a checked certificate. Nothing was sent.')

    const auth = caps.find((line) => line.startsWith('AUTH '))?.split(/\s+/).slice(1) ?? []
    if (auth.includes('PLAIN')) {
      write(`AUTH PLAIN ${Buffer.from(`\0${target.user}\0${target.password}`, 'utf8').toString('base64')}`)
      await expect('sign-in', (c) => c === 235)
    } else if (auth.includes('LOGIN')) {
      write('AUTH LOGIN')
      await expect('sign-in', (c) => c === 334)
      write(Buffer.from(target.user, 'utf8').toString('base64'))
      await expect('sign-in', (c) => c === 334)
      write(Buffer.from(target.password, 'utf8').toString('base64'))
      await expect('sign-in', (c) => c === 235)
    } else throw Error(`sign-in: the server offers no way to sign in with a password that this client knows (it offers: ${auth.join(' ') || 'none'})`)

    const size = caps.find((line) => line.startsWith('SIZE '))
    const most = size ? Number(size.split(/\s+/)[1]) : 0
    if (most > 0 && envelope.bytes.length > most) throw Error(`the message is ${envelope.bytes.length} bytes and the server takes at most ${most}. Nothing was sent.`)
    write(`MAIL FROM:<${envelope.from}>${size ? ` SIZE=${envelope.bytes.length}` : ''}`)
    await expect('MAIL FROM', (c) => c === 250)
    const accepted: string[] = []
    const refused: string[] = []
    for (const rcpt of envelope.to) {
      write(`RCPT TO:<${rcpt}>`)
      const reply = await replies.next(ms, signal, 'RCPT TO')
      if (reply.code === 250 || reply.code === 251) accepted.push(rcpt)
      else refused.push(`${rcpt} (${said(reply)})`)
    }
    // All or nothing: a mail that reaches only some of the people it names is worse than none.
    if (refused.length) {
      write('RSET')
      throw Error(`the server refused ${refused.join(', ')}. Nothing was sent.`)
    }
    write('DATA')
    await expect('DATA', (c) => c === 354)
    socket.write(dotStuff(envelope.bytes))
    socket.write('.\r\n', 'latin1')
    const done = await expect('sending', (c) => c === 250)
    write('QUIT')
    await replies.next(Math.min(ms, 5000), signal, 'QUIT').catch(() => undefined)
    return { accepted, reply: said(done) }
  } finally {
    socket.destroy()
  }
}
