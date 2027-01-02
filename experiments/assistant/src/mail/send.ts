// Sending mail as the owner: the settings (config.settings.mail), who it may write to, the
// record of every mail sent, and sendMail, which checks a request, writes the message and
// hands it to the owner's SMTP server. The model's tool is in src/parts/mail-send.ts and
// ends here; docs/mail.md is the owner's guide.
//
// What is decided here, in code:
//   - an address on neverSendTo is never written to, whoever asks
//   - a file is attached only when the rules let the assistant read it, and never one of its own rules or keys
//   - a prepared item is sent once per revision: a second "do it" or a turn run again after a crash sends nothing
//   - every mail sent is recorded (who, subject, when, which prepared item) and put in the activity
// What is decided elsewhere: whether a send asks first after outside content is the tool's
// outsideAsks (src/parts/mail-send.ts), which the gate consults.
//
// To add a setting: add it to the schema and the defaults below, and read it with mailSettings(config).

import { readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { decide } from '../policy.ts'
import { settingsOf, use, type SettingsPart } from '../registry.ts'
import type { Store } from '../store.ts'
import { parseAddresses } from '../sources/mail.ts'
import { buildMessage, checkAddress, checkMessageId, type OutgoingFile } from './message.ts'
import { sendSmtp, type Sent, type SmtpSecurity } from './smtp.ts'

// --- settings --------------------------------------------------------------------------------------

export type MailSettings = {
  host: string
  port: number
  security: SmtpSecurity
  user: string
  passwordSecret: string
  from: string
  name: string
  sendWithoutAsking: string[]
  neverSendTo: string[]
  maxAttachMB: number
  timeoutSeconds: number
}

const ADDRESS_OR_DOMAIN = '^[^\\s@]*@[^\\s@]+$'

export const mailSettingsPart: SettingsPart = {
  description: 'Sending mail as you, over your own mail provider\'s SMTP server. Left without a host, the assistant has no way to send mail.',
  schema: Type.Object(
    {
      host: Type.String({ description: 'Your provider\'s server for sending mail, such as "smtp.fastmail.com". Empty: sending is off.' }),
      port: Type.Integer({ minimum: 1, maximum: 65535, description: '465 for TLS from the start, 587 for STARTTLS.' }),
      security: Type.Union([Type.Literal('tls'), Type.Literal('starttls')], { description: 'tls: encrypted from the first byte (port 465). starttls: starts plain and switches to TLS before signing in (port 587). The password is never sent unencrypted either way.' }),
      user: Type.String({ description: 'The name you sign in with, usually your address.' }),
      passwordSecret: Type.String({ pattern: '^$|^[A-Za-z_][A-Za-z0-9_]*$', description: 'The name of the secret that holds the password: one named under settings.secrets, or else an environment variable. Never the password itself.' }),
      from: Type.String({ description: 'The address mail is sent from, such as "sam@example.com".' }),
      name: Type.String({ description: 'The name shown beside the address. Empty: the owner\'s name from the settings.' }),
      sendWithoutAsking: Type.Array(Type.String({ pattern: ADDRESS_OR_DOMAIN }), {
        maxItems: 200,
        description: 'Addresses ("dana@example.com") or domains ("@example.com") it may send to without asking even in a turn that read outside content. Everyone else asks first in such a turn.',
      }),
      neverSendTo: Type.Array(Type.String({ pattern: ADDRESS_OR_DOMAIN }), { maxItems: 500, description: 'Addresses or "@domain" entries it never sends to, whoever asks and however the turn started.' }),
      maxAttachMB: Type.Number({ minimum: 0, maximum: 100, description: 'The most all attached files of one mail may add up to, in megabytes. 0: no attachments.' }),
      timeoutSeconds: Type.Integer({ minimum: 5, maximum: 600, description: 'How long one step of talking to the server may take before the send is given up.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { host: '', port: 465, security: 'tls', user: '', passwordSecret: '', from: '', name: '', sendWithoutAsking: [], neverSendTo: [], maxAttachMB: 20, timeoutSeconds: 60 },
}

export const mailSettings = (config: Config) => settingsOf<MailSettings>(config, 'mail')
/** Sending is on when there is somewhere to send from and something to sign in with. */
export const canSend = (s: MailSettings) => !!(s.host && s.user && s.passwordSecret && s.from)

/** Problems with the settings that their shape alone does not show. */
export function mailProblems(config: Config, paths?: Paths): string[] {
  const s = mailSettings(config)
  const problems: string[] = []
  const given = [s.host, s.user, s.passwordSecret, s.from].filter(Boolean).length
  if (given && given < 4) problems.push('settings.mail: to send mail, give all of host, user, passwordSecret and from.')
  if (s.host && !/^[A-Za-z0-9.:-]+$/.test(s.host)) problems.push('settings.mail.host: a server name such as smtp.example.com.')
  if (s.from) {
    try {
      checkAddress(s.from)
    } catch {
      problems.push('settings.mail.from: a plain address such as sam@example.com.')
    }
  }
  if (s.passwordSecret && readSecret(s.passwordSecret, config, paths) === undefined) problems.push(`settings.mail.passwordSecret: the secret ${s.passwordSecret} is not set where the assistant runs.`)
  return problems
}

/** What the secrets part (src/parts/secrets.ts) offers on the shelf, as far as this file needs it. */
type SecretsShelf = { values(config: Config, paths?: Paths): { name: string; value: string }[] }

/**
 * The value of a secret by its name: a secret named in settings.secrets (the secrets part,
 * docs/secrets.md), or else an environment variable of that name. The value is used for one
 * sign-in and never stored, logged or shown.
 */
export function readSecret(name: string, config?: Config, paths?: Paths): string | undefined {
  const shelf = use<SecretsShelf>('secrets')
  const kept = config && typeof shelf?.values === 'function' ? shelf.values(config, paths).find((secret) => secret.name === name)?.value : undefined
  const value = kept ?? process.env[name]
  return value ? value : undefined
}

/** An entry is a whole address, or "@domain" for everyone at exactly that domain. */
export const onList = (list: string[], address: string) =>
  list.some((entry) => {
    const e = entry.trim().toLowerCase()
    return e.startsWith('@') ? address.slice(address.lastIndexOf('@')) === e : address === e
  })

// --- the record of what was sent ---------------------------------------------------------------------

export type SentRow = {
  id: number
  at: number
  message_id: string
  /** JSON lists of addresses. */
  to_list: string
  cc_list: string
  bcc_list: string
  subject: string
  /** JSON list of file names (no paths). */
  files: string
  bytes: number
  in_reply_to: string | null
  /** The prepared item this carried out, and its revision. */
  prepared: number | null
  revision: number | null
  event: number | null
  /** The turn that sent it had read outside content. */
  tainted: number
}

const schema = `
CREATE TABLE IF NOT EXISTS mail_sent(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, message_id TEXT NOT NULL, to_list TEXT NOT NULL, cc_list TEXT NOT NULL, bcc_list TEXT NOT NULL,
  subject TEXT NOT NULL, files TEXT NOT NULL, bytes INTEGER NOT NULL, in_reply_to TEXT, prepared INTEGER, revision INTEGER, event INTEGER,
  tainted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS mail_sent_prepared ON mail_sent(prepared, revision);
`
const made = new WeakSet<Store>()
function table(store: Store): Store {
  if (!made.has(store)) {
    store.db.exec(schema)
    made.add(store)
  }
  return store
}

/** What was sent, newest first. */
export function sentMail(assistant: Assistant, limit = 100): SentRow[] {
  return table(assistant.store).all<SentRow>('SELECT * FROM mail_sent ORDER BY id DESC LIMIT ?', limit)
}

/** The mail that carried out this revision of a prepared item, if one did. */
export function sentFor(assistant: Assistant, prepared: number, revision: number): SentRow | undefined {
  return table(assistant.store).get<SentRow>('SELECT * FROM mail_sent WHERE prepared=? AND revision=? ORDER BY id LIMIT 1', prepared, revision)
}

/** A sent mail as the dashboard shows it. */
export const sentView = (row: SentRow) => ({
  id: row.id,
  at: row.at,
  messageId: row.message_id,
  to: JSON.parse(row.to_list) as string[],
  cc: JSON.parse(row.cc_list) as string[],
  bcc: JSON.parse(row.bcc_list) as string[],
  subject: row.subject,
  files: JSON.parse(row.files) as string[],
  bytes: row.bytes,
  inReplyTo: row.in_reply_to,
  prepared: row.prepared,
  outside: !!row.tainted,
})

// --- sending ----------------------------------------------------------------------------------------

export type MailRequest = {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  text: string
  html?: string
  inReplyTo?: string
  references?: string[]
  /** Paths of files to attach. */
  attach?: string[]
  /** The prepared item this carries out. A revision is sent once. */
  prepared?: { id: number; revision: number }
}

export type SendContext = { event: number | null; tainted: boolean }

const TEXT_MAX = 100_000
const RECIPIENTS_MAX = 50
const REFERENCES_MAX = 20

/** "Dana <dana@x>", "dana@x" or a list of them, as plain addresses. Throws on anything that is not one. */
export function addresses(given: unknown, what: string): string[] {
  const list = given === undefined || given === null ? [] : Array.isArray(given) ? given : [given]
  const out: string[] = []
  for (const entry of list) {
    if (typeof entry !== 'string') throw Error(`${what} is a list of addresses.`)
    // A line break or a group ("Team: a@b, c@d;") in an entry is how a header or a hidden
    // address is smuggled in, so an entry is one address, with or without a name, and nothing else.
    if (/[\p{Cc}\p{Cf}]/u.test(entry) || /[:;]/.test(entry.replace(/"[^"]*"/g, ''))) checkAddress(entry.replace(/[\p{Cc}\p{Cf}]/gu, ' '))
    const found = parseAddresses(entry)
    if (found.length !== 1) checkAddress(entry) // throws with a sentence that names it
    out.push(checkAddress(found[0]!.address))
  }
  return [...new Set(out)]
}

/** The thread a reply belongs to: what it answers, and the chain before it (RFC 5322 3.6.4). */
export function threading(inReplyTo: string | undefined, references: unknown): { inReplyTo?: string; references: string[] } {
  const parent = inReplyTo ? checkMessageId(inReplyTo) : undefined
  const given = Array.isArray(references) ? references : typeof references === 'string' ? references.split(/\s+/).filter(Boolean) : []
  const chain = [...new Set([...given.map((id) => checkMessageId(String(id))), ...(parent ? [parent] : [])])]
  // A very long chain keeps the first message (the thread's start) and the newest ones.
  const kept = chain.length > REFERENCES_MAX ? [chain[0]!, ...chain.slice(-(REFERENCES_MAX - 1))] : chain
  return { ...(parent ? { inReplyTo: parent } : {}), references: kept }
}

const expandHome = (path: string) => (path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep)
const real = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/**
 * The files to attach, read. Each must exist, be a file, be readable under the rules in force
 * (as the assistant's own Read would be judged), and not be one of its own rules or keys.
 */
export function readAttachments(assistant: Assistant, paths: unknown, tainted: boolean): { files: OutgoingFile[]; resolved: string[] } {
  const list = paths === undefined || paths === null ? [] : Array.isArray(paths) ? paths : [paths]
  if (!list.length) return { files: [], resolved: [] }
  const most = mailSettings(assistant.config).maxAttachMB * 1_000_000
  if (most <= 0) throw Error('Attachments are switched off in the settings (mail.maxAttachMB is 0).')
  const context = assistant.policyContext()
  const files: OutgoingFile[] = []
  const resolved: string[] = []
  let total = 0
  for (const entry of list) {
    if (typeof entry !== 'string' || !entry.trim()) throw Error('attach is a list of file paths.')
    const path = resolve(assistant.paths.workspace, expandHome(entry.trim()))
    const actual = real(path)
    if (!actual || !statSync(actual).isFile()) throw Error(`There is no file at ${entry}. Look first, and attach only a file you have seen.`)
    if (context.protected.some((p) => inside(actual, real(p) ?? p))) throw Error(`${entry} is one of your own rules or keys, and is never attached.`)
    const verdict = decide({ tool: 'Read', kind: 'read', path: actual, input: { path: actual } }, { ...context, policy: assistant.policy(), tainted })
    if (verdict.action !== 'allow') throw Error(`${entry} cannot be attached: ${verdict.reason}`)
    const size = statSync(actual).size
    total += size
    if (total > most) throw Error(`The files add up to more than ${mailSettings(assistant.config).maxAttachMB} MB, the most one mail may carry. Send fewer, or share a link instead.`)
    files.push({ name: basename(actual), bytes: readFileSync(actual) })
    resolved.push(actual)
  }
  return { files, resolved }
}

/** What a request asks for, checked: the addresses, the thread, the text. Throws with a sentence the model can act on. */
export function checkRequest(assistant: Assistant, request: MailRequest) {
  const settings = mailSettings(assistant.config)
  const to = addresses(request.to, 'to')
  const cc = addresses(request.cc, 'cc').filter((a) => !to.includes(a))
  const bcc = addresses(request.bcc, 'bcc').filter((a) => !to.includes(a) && !cc.includes(a))
  const everyone = [...to, ...cc, ...bcc]
  if (!to.length) throw Error('Give at least one address in "to".')
  if (everyone.length > RECIPIENTS_MAX) throw Error(`That is ${everyone.length} addresses, and one mail goes to at most ${RECIPIENTS_MAX}.`)
  const barred = everyone.filter((a) => onList(settings.neverSendTo, a))
  if (barred.length) throw Error(`${barred.join(', ')} ${barred.length === 1 ? 'is' : 'are'} on ${assistant.config.owner}'s list of addresses never to send to. This is a hard rule: do not look for another way to reach ${barred.length === 1 ? 'it' : 'them'}.`)
  const subject = String(request.subject ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!subject) throw Error('Give a subject.')
  const text = String(request.text ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim()
  if (!text) throw Error('Give the text of the mail.')
  if (text.length > TEXT_MAX) throw Error(`The text is ${text.length} characters, and ${TEXT_MAX} is the most. Attach a file for anything longer.`)
  const thread = threading(request.inReplyTo, request.references)
  return { settings, to, cc, bcc, everyone, subject, text, thread }
}

let pending = new WeakMap<Store, Set<string>>()
/** For tests: forget sends in flight. */
export const resetSendState = () => void (pending = new WeakMap())

/**
 * Send one mail as the owner. Checks the request, refuses a prepared revision that was already
 * sent, reads the files, signs in to the owner's server, sends, and records it. Returns a
 * sentence for the model and the record. Throws with a sentence when it did not send.
 */
export async function sendMail(assistant: Assistant, request: MailRequest, ctx: SendContext, signal?: AbortSignal): Promise<{ text: string; row: SentRow }> {
  const { settings, to, cc, bcc, everyone, subject, text, thread } = checkRequest(assistant, request)
  if (!canSend(settings)) throw Error(`Sending mail is not set up: ${assistant.config.owner} has not given a server in settings.mail. Tell them what is ready, and that they can send it themselves.`)
  const store = table(assistant.store)
  const prepared = request.prepared
  const flight = prepared ? `${prepared.id}:${prepared.revision}` : undefined
  const inFlight = pending.get(store) ?? new Set<string>()
  pending.set(store, inFlight)
  if (prepared) {
    const before = sentFor(assistant, prepared.id, prepared.revision)
    if (before || inFlight.has(flight!))
      throw Error(`Prepared item #${prepared.id} (revision ${prepared.revision}) was already sent${before ? ` on ${new Date(before.at).toISOString()} to ${JSON.parse(before.to_list).join(', ')}` : ''}. It is not sent twice. Tell ${assistant.config.owner} it went out.`)
    inFlight.add(flight!)
  }
  try {
    const { files } = readAttachments(assistant, request.attach, ctx.tainted)
    const password = readSecret(settings.passwordSecret, assistant.config, assistant.paths)
    if (!password) throw Error(`The password for sending mail is missing: the secret ${settings.passwordSecret} is not set where the assistant runs. Tell ${assistant.config.owner}.`)
    const from = checkAddress(settings.from)
    const message = buildMessage({
      from: { name: settings.name || assistant.config.owner, address: from },
      to,
      cc,
      subject,
      text,
      ...(request.html !== undefined && String(request.html).trim() ? { html: String(request.html) } : {}),
      ...thread,
      files,
      at: assistant.clock.now(),
    })
    const stop = new AbortController()
    const onAbort = () => stop.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let sent: Sent
    try {
      sent = await sendSmtp(
        { host: settings.host, port: settings.port, security: settings.security, user: settings.user, password, signal: stop.signal, stepMs: settings.timeoutSeconds * 1000 },
        { from, to: everyone, bytes: message.bytes },
      )
    } catch (e) {
      // The client never repeats what it sent, but a server could echo a sign-in back. Take the password out, in every form it was sent.
      let why = e instanceof Error ? e.message : String(e)
      for (const form of [password, Buffer.from(password).toString('base64'), Buffer.from(`\0${settings.user}\0${password}`).toString('base64')]) why = why.split(form).join('[secret]')
      assistant.store.log('error', `Mail to ${everyone.join(', ')} was not sent: ${why}`, ctx.event)
      throw Error(`The mail was not sent: ${why}`)
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
    const at = assistant.clock.now()
    const id = Number(
      store.run(
        'INSERT INTO mail_sent(at,message_id,to_list,cc_list,bcc_list,subject,files,bytes,in_reply_to,prepared,revision,event,tainted) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        at,
        message.messageId,
        JSON.stringify(to),
        JSON.stringify(cc),
        JSON.stringify(bcc),
        subject,
        JSON.stringify(files.map((f) => f.name)),
        message.bytes.length,
        thread.inReplyTo ?? null,
        prepared?.id ?? null,
        prepared?.revision ?? null,
        ctx.event,
        ctx.tainted ? 1 : 0,
      ).lastInsertRowid,
    )
    const row = store.get<SentRow>('SELECT * FROM mail_sent WHERE id=?', id)!
    const who = [...to, ...cc.map((a) => `${a} (cc)`), ...bcc.map((a) => `${a} (bcc)`)].join(', ')
    assistant.store.log('mail', `Sent mail to ${who}: "${subject}"${files.length ? ` with ${files.length === 1 ? 'a file' : `${files.length} files`}` : ''}${prepared ? ` (prepared #${prepared.id})` : ''}`, ctx.event)
    assistant.changed('mail')
    return { text: `Sent as ${from} to ${who}: "${subject}"${files.length ? `, with ${files.map((f) => f.name).join(', ')}` : ''}. The server answered: ${sent.reply}.`, row }
  } finally {
    if (flight) inFlight.delete(flight)
  }
}
