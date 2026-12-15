// Mail as a source: the kind "imap" watches a mailbox and wakes the assistant when a new
// message arrives that passes the owner's filters. It only ever reads. The mailbox is opened
// read-only, messages are fetched in a way that leaves them unread, and there is no code
// here or in src/sources/imap.ts that could send, move, flag or delete anything.
// docs/mail.md is the owner's guide.
//
// A check is plain code, with no model call: sign in, ask for messages newer than the last
// one seen, read their headers, drop what the filters drop, read the start of the text of
// the rest, sign out. Each message that is left becomes one source item, and the ordinary
// "source" wake shows it to the model as outside content.
//
// It also notices when the owner has answered a thread themselves (a new message in the
// sent mailbox that replies to a watched thread). Then work prepared for that thread is
// withdrawn through the prepared part, again with no model call. The key both parts use is
// "source:<source name>:<thread key>". Every item says its key once, on its own line above the
// mail's text, and the same words anywhere a sender could write them are changed (defang).
//
// To change it:
//   - what the model reads about a mail: mailText below
//   - which settings there are: OPTIONS and readOptions (they live under the source's "options")
//   - the line on a prepared item when its thread was answered: "mail.answered" in a words.json
//   - how a thread is recognised: threadOf in src/sources/mail.ts
//
// State, in the source's own memory (store kv, "source:<name>:data:<key>"):
//   validity, uid            the mailbox's numbering and the last message seen
//   sent:validity, sent:uid  the same for the sent mailbox
//   threads                  which message ids and subjects belong to which thread, as hashes
//   answered                 threads the owner answered, waiting to be handed to the prepared part

import { existsSync } from 'node:fs'
import type { Assistant } from '../assistant.ts'
import * as registry from '../registry.ts'
import { registerHook } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { registerSourceKind, type Source, type SourceContext, type SourceItem } from '../sources/core.ts'
import { openImap, sectionBytes, type ImapMessage, type ImapSession } from '../sources/imap.ts'
import {
  decodeBody,
  domainOf,
  fileSize,
  headerText,
  imapDate,
  knownThreads,
  messageIds,
  ownThread,
  parseAddresses,
  parseHeaders,
  parseStructure,
  pickText,
  rememberThread,
  senderVouched,
  threadOf,
  tidyBody,
  visible,
  type MailAddress,
  type MailFile,
  type MailHeaders,
  type ThreadMail,
  type ThreadMemory,
} from '../sources/mail.ts'

// --- settings: the source's "options" ---------------------------------------------------------------

export type MailOptions = {
  host: string
  port: number
  user: string
  passwordEnv: string
  mailbox: string
  sent?: string
  from: string[]
  requireAuth: boolean
  authServer?: string
  ignore: string[]
  maxBody: number
  threads: boolean
  perCheck: number
}

/** Every key a mail source understands, with what it must be. Anything else under "options" is reported as a mistake. */
const OPTIONS: Record<keyof MailOptions, string> = {
  host: 'the mail server, such as "imap.fastmail.com"',
  port: 'a port number (left out: 993)',
  user: 'the name you sign in with, usually your address',
  passwordEnv: 'the name of the environment variable that holds the password',
  mailbox: 'the mailbox to watch (left out: "INBOX")',
  sent: 'the mailbox your own replies are saved in, such as "Sent"',
  from: 'a list of at most 50 addresses or "@domain" entries',
  requireAuth: 'true or false',
  authServer: 'the name your mail server signs its Authentication-Results headers with',
  ignore: 'a list of at most 100 short patterns',
  maxBody: 'a number of characters from 200 to 3000',
  threads: 'true or false',
  perCheck: 'a whole number of messages from 1 to 200 (left out: 30)',
}

const FROM_MAX = 50
const IGNORE_MAX = 100

/** A source's options with the defaults filled in, and what is wrong with them. */
export function readOptions(source: Source): { options: MailOptions; problems: string[] } {
  const given = (source.options ?? {}) as Record<string, unknown>
  const problems: string[] = []
  const bad = (key: keyof MailOptions) => void problems.push(`options.${key} must be ${OPTIONS[key]}.`)
  const text = (key: keyof MailOptions, needed: boolean, fallback = ''): string => {
    const value = given[key]
    if (value === undefined && !needed) return fallback
    if (typeof value === 'string' && value.trim() && !/[\r\n\0]/.test(value)) return value.trim()
    bad(key)
    return fallback
  }
  const flag = (key: keyof MailOptions, fallback: boolean): boolean => {
    if (given[key] === undefined || typeof given[key] === 'boolean') return (given[key] as boolean | undefined) ?? fallback
    bad(key)
    return fallback
  }
  const list = (key: keyof MailOptions, most: number, fits: (entry: string) => boolean): string[] => {
    const value = given[key]
    if (value === undefined) return []
    if (Array.isArray(value) && value.length <= most && value.every((entry) => typeof entry === 'string' && fits(entry.trim()))) return (value as string[]).map((entry) => entry.trim().toLowerCase())
    bad(key)
    return []
  }
  for (const key of Object.keys(given)) if (!(key in OPTIONS)) problems.push(`options.${key} is not a setting of a mail source. Known: ${Object.keys(OPTIONS).join(', ')}.`)
  const host = text('host', true)
  if (host && !/^[A-Za-z0-9.:-]+$/.test(host)) bad('host')
  const port = given.port ?? 993
  if (!(typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535)) bad('port')
  const passwordEnv = text('passwordEnv', true)
  if (passwordEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(passwordEnv)) problems.push('options.passwordEnv is the name of an environment variable, never the password itself.')
  else if (passwordEnv && !process.env[passwordEnv]) problems.push(`the environment variable ${passwordEnv} is not set.`)
  const maxBody = given.maxBody ?? 1500
  if (!(typeof maxBody === 'number' && Number.isInteger(maxBody) && maxBody >= 200 && maxBody <= 3000)) bad('maxBody')
  const perCheck = given.perCheck ?? 30
  if (!(typeof perCheck === 'number' && Number.isInteger(perCheck) && perCheck >= 1 && perCheck <= 200)) bad('perCheck')
  const sent = text('sent', false)
  const authServer = text('authServer', false).toLowerCase()
  const options: MailOptions = {
    host,
    port: typeof port === 'number' ? port : 993,
    user: text('user', true),
    passwordEnv,
    mailbox: text('mailbox', false, 'INBOX'),
    ...(sent ? { sent } : {}),
    from: list('from', FROM_MAX, (entry) => /^[^\s@]*@[^\s@]+$/.test(entry)),
    requireAuth: flag('requireAuth', true),
    ...(authServer ? { authServer } : {}),
    ignore: list('ignore', IGNORE_MAX, (entry) => entry.length >= 2 && entry.length <= 200),
    maxBody: typeof maxBody === 'number' ? maxBody : 1500,
    threads: flag('threads', true),
    perCheck: typeof perCheck === 'number' && Number.isInteger(perCheck) && perCheck >= 1 ? Math.min(200, perCheck) : 30,
  }
  return { options, problems }
}

// --- the filters ------------------------------------------------------------------------------------

/** An entry is a whole address, or "@domain" for everyone at exactly that domain. */
const onList = (list: string[], address: string) => list.some((entry) => (entry.startsWith('@') ? domainOf(address) === entry.slice(1) : address === entry))

/** A pattern matches anywhere in the sender or the subject, whatever the case. "*" stands for any run of characters. */
function ignored(patterns: string[], sender: MailAddress | undefined, subject: string): boolean {
  const who = sender ? `${sender.name} <${sender.address}>`.toLowerCase() : ''
  const what = subject.toLowerCase()
  return patterns.some((pattern) => {
    const re = new RegExp(pattern.split('*').map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'))
    return re.test(who) || re.test(what)
  })
}

// --- one message as the model reads it --------------------------------------------------------------

/** The key the prepared part files work for this thread under, and withdraws it by. */
export const preparedKey = (source: string, thread: string) => `source:${source}:${thread}`

const people = (list: MailAddress[], most = 5) => `${list.slice(0, most).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`

/** A display name that is itself an address other than the real one is a trick to look like someone else, so the real address is shown instead. */
const shownName = (sender: MailAddress) => (sender.name && !(sender.name.includes('@') && !sender.name.toLowerCase().includes(sender.address)) ? sender.name : sender.address)

/**
 * The key for prepared work is said once, by this code, above the mail. Text anyone can write
 * (the subject, a name, the body) could carry a line that looks like it and points the work at
 * another thread's key, so in those the words are changed and can no longer pass for it.
 */
export const KEY_LINE = 'Key for prepared work:'
export const defang = (text: string) => text.replace(/key\s+for\s+prepared\s+work\s*:/gi, 'key (as written in the mail, not the real one):')

type Mail = {
  uid: number
  id: string
  sender: MailAddress
  headers: MailHeaders
  subject: string
  at: number
  vouched: string | undefined
  thread: string
  files: MailFile[]
  body: string
}

function mailText(source: string, mail: Mail): string {
  const { headers } = mail
  const to = parseAddresses(headers.get('to')?.join(', ') ?? '')
  const cc = parseAddresses(headers.get('cc')?.join(', ') ?? '')
  const bulk = headers.has('list-id') || headers.has('list-unsubscribe') || /bulk|list|junk/i.test(headers.get('precedence')?.[0] ?? '') || /^auto-/i.test(headers.get('auto-submitted')?.[0] ?? '')
  // What an answer needs to land in the same thread: the id of this mail, and the chain before it (the first and the newest few).
  const refs = messageIds(headers.get('references')?.join(' '))
  const chain = refs.length > 6 ? [refs[0]!, ...refs.slice(-5)] : refs
  const lines = [
    defang(`From: ${people([mail.sender])}`),
    ...(to.length ? [defang(`To: ${people(to)}`)] : []),
    ...(cc.length ? [defang(`Cc: ${people(cc)}`)] : []),
    mail.vouched ? `Sender check: passed (${mail.vouched}).` : 'Sender check: not done, so the From line may be forged.',
    ...(bulk ? ['This went to a mailing list or was sent in bulk.'] : []),
    `${KEY_LINE} ${preparedKey(source, mail.thread)}`,
    ...(headers.has('message-id') ? [`Message-ID: ${mail.id}`] : []),
    ...(chain.length ? [`References: ${chain.join(' ')}`] : []),
    ...(mail.files.length
      ? [defang(`Attachments (listed only, not read): ${mail.files.slice(0, 10).map((f) => `${f.name} (${f.type}, about ${fileSize(f.bytes)}${f.embedded ? ', a picture shown in the mail' : ''})`).join('; ')}${mail.files.length > 10 ? `; and ${mail.files.length - 10} more` : ''}`)]
      : []),
    '',
    mail.body ? defang(mail.body) : '(The message has no text.)',
  ]
  return lines.join('\n')
}

// --- a check ----------------------------------------------------------------------------------------

/** The headers a check asks for. Never the whole header block: that can be long, and nothing else in it is used. */
const FIELDS = 'FROM SENDER TO CC SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES AUTHENTICATION-RESULTS LIST-ID LIST-UNSUBSCRIBE PRECEDENCE AUTO-SUBMITTED'
const SENT_FIELDS = 'SUBJECT MESSAGE-ID IN-REPLY-TO REFERENCES'
/** A mailbox check reads headers and a slice of text per message, and needs at least this much room whatever the general limit says. */
const LEAST_BYTES = 256_000
const HTML_SLICE = 48_000

/** What a check can be given in place of its defaults (tests). */
export type MailCheckOptions = { stepMs?: number }
let checkOptions: MailCheckOptions = {}
export function setMailCheckOptions(next: MailCheckOptions = {}) {
  checkOptions = next
}

type Answered = { thread: string; subject: string; at: number }

/**
 * Messages with a UID above the last one seen, oldest first. undefined on a first look at
 * the mailbox (or when the server has renumbered it): then the newest message is noted as
 * the place to start, and nothing counts as new.
 */
async function newUids(session: ImapSession, ctx: SourceContext, mailbox: string, prefix: string): Promise<{ uids: number[]; last: number; exists: number } | { first: 'new' | 'renumbered'; exists: number }> {
  const box = await session.examine(mailbox)
  const known = ctx.kv.get(`${prefix}validity`)
  const last = +(ctx.kv.get(`${prefix}uid`) ?? 0)
  if (known !== String(box.uidValidity)) {
    const top = box.uidNext !== undefined ? box.uidNext - 1 : box.exists ? Math.max(0, ...(await session.search('*'))) : 0
    ctx.kv.set(`${prefix}validity`, String(box.uidValidity))
    ctx.kv.set(`${prefix}uid`, String(top))
    return { first: known === undefined ? 'new' : 'renumbered', exists: box.exists }
  }
  if (!box.exists || (box.uidNext !== undefined && box.uidNext <= last + 1)) return { uids: [], last, exists: box.exists }
  // "n:*" always names at least the newest message, even when it is older than n.
  const uids = (await session.search(`UID ${last + 1}:*`)).filter((uid) => uid > last).sort((a, b) => a - b)
  return { uids, last, exists: box.exists }
}

const threadMail = (headers: MailHeaders, id: string, from: string, at: number): ThreadMail => ({
  id,
  // The thread's first message leads References, and In-Reply-To names the one being answered.
  refs: [...new Set([...messageIds(headers.get('references')?.join(' ')), ...messageIds(headers.get('in-reply-to')?.join(' '))])],
  subject: headerText(headers, 'subject'),
  from,
  at,
})

async function check(source: Source, ctx: SourceContext): Promise<SourceItem[]> {
  const { options, problems } = readOptions(source)
  if (problems.length) throw Error(problems.join(' '))
  const password = process.env[options.passwordEnv]!
  // The scheduler takes these out of any error. The quoted form is what is sent when the password holds a quote or a backslash.
  ctx.secret(password)
  ctx.secret(password.replace(/[\\"]/g, '\\$&'))
  const maxBytes = Math.max(ctx.maxBytes, LEAST_BYTES)
  const notes: string[] = []
  const memory: ThreadMemory = { ids: {}, subjects: {}, ...(JSON.parse(ctx.kv.get('threads') ?? '{}') as Partial<ThreadMemory>) }
  let memoryChanged = false
  const now = ctx.clock.now()
  const mails: Mail[] = []
  const answered: Answered[] = []

  const session = await openImap({ host: options.host, port: options.port, signal: ctx.signal, maxBytes, ...(checkOptions.stepMs ? { stepMs: checkOptions.stepMs } : {}) })
  try {
    await session.login(options.user, password)

    // --- the watched mailbox ---
    const inbox = await newUids(session, ctx, options.mailbox, '')
    if ('first' in inbox) notes.push(inbox.first === 'new' ? `first look at ${options.mailbox}: ${inbox.exists} messages are there already, and mail that arrives from now on counts` : `the server renumbered ${options.mailbox}, so it starts again from the newest message`)
    else if (inbox.uids.length) {
      const batch = inbox.uids.slice(0, options.perCheck)
      const found = await session.fetch(batch, `(UID INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (${FIELDS})])`)
      const skipped = { 'not on the from list': 0, 'matched an ignore pattern': 0, 'failed the sender check': 0, 'had no sender that can be read': 0 }
      let reached = inbox.last
      let waiting = inbox.uids.length - batch.length
      for (const [index, uid] of batch.entries()) {
        const message = found.get(uid)
        reached = uid
        if (!message) continue // deleted between the search and the fetch
        const headers = parseHeaders(sectionBytes(message, 'HEADER') ?? Buffer.alloc(0))
        const senders = parseAddresses(headers.get('from')?.join(', ') ?? '')
        const sender = senders.length === 1 ? senders[0] : undefined
        const subject = headerText(headers, 'subject', 200)
        // A mail with no sender, or several, cannot be held to a list or checked, so it only passes when neither is asked for.
        if (options.from.length && !(sender && onList(options.from, sender.address))) {
          skipped['not on the from list']++
          continue
        }
        if (ignored(options.ignore, senders[0], subject)) {
          skipped['matched an ignore pattern']++
          continue
        }
        const vouch = sender && options.requireAuth ? senderVouched(headers, domainOf(sender.address), options.authServer) : undefined
        if (options.requireAuth && !vouch?.ok) {
          skipped['failed the sender check']++
          continue
        }
        if (!senders[0]) {
          skipped['had no sender that can be read']++
          continue
        }

        // The text: the start of one part, and never a file.
        const at = imapDate(String(message.get('INTERNALDATE') ?? '')) ?? now
        const unreadable = '(The text of this message could not be read.)'
        let picked: ReturnType<typeof pickText> = { files: [] }
        let body = ''
        try {
          picked = pickText(parseStructure(message.get('BODYSTRUCTURE')))
        } catch {
          body = unreadable
        }
        if (picked.text) {
          const html = picked.text.type === 'text/html'
          // Encodings make the stored text longer than what is shown, and HTML carries far more markup than words.
          const slice = Math.min(picked.text.size || HTML_SLICE, html ? HTML_SLICE : options.maxBody * 4 + 2000)
          if (session.bytes() + slice + 4000 > maxBytes) {
            // Out of room for this check. This message and the ones after it are read next time.
            reached = index ? batch[index - 1]! : inbox.last
            waiting += batch.length - index
            break
          }
          const part = await session.fetch([uid], `(UID BODY.PEEK[${picked.text.section}]<0.${slice}>)`)
          const bytes = sectionBytes(part.get(uid) ?? new Map(), picked.text.section)
          try {
            if (bytes) body = tidyBody(decodeBody(bytes, picked.text, picked.text.size > slice), options.maxBody)
          } catch {
            body = unreadable
          }
        }

        const id = messageIds(headers.get('message-id')?.[0])[0] ?? `<uid-${ctx.kv.get('validity')}-${uid}@${options.host}>`
        const about = threadMail(headers, id, senders[0].address, at)
        const thread = options.threads ? threadOf(memory, about) : ownThread(id)
        rememberThread(memory, about, thread)
        memoryChanged = true
        mails.push({ uid, id, sender: senders[0], headers, subject, at, vouched: vouch?.ok ? vouch.how : undefined, thread, files: picked.files, body })
      }
      ctx.kv.set('uid', String(reached))
      const dropped = Object.entries(skipped).filter(([, n]) => n > 0).map(([why, n]) => `${n} ${why}`)
      if (dropped.length) notes.push(`skipped: ${dropped.join(', ')}`)
      if (waiting > 0) notes.push(`${waiting} more wait for the next check`)
    }

    // --- the sent mailbox: has the owner answered a watched thread? ---
    if (options.sent) {
      const sent = await newUids(session, ctx, options.sent, 'sent:')
      if (!('first' in sent) && sent.uids.length) {
        const batch = sent.uids.slice(0, options.perCheck)
        const found = await session.fetch(batch, `(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (${SENT_FIELDS})])`)
        for (const uid of batch) {
          const message = found.get(uid)
          if (!message) continue
          const headers = parseHeaders(sectionBytes(message, 'HEADER') ?? Buffer.alloc(0))
          const at = imapDate(String(message.get('INTERNALDATE') ?? '')) ?? now
          const reply = threadMail(headers, messageIds(headers.get('message-id')?.[0])[0] ?? `<sent-${uid}@${options.host}>`, options.user.toLowerCase(), at)
          // Only a reply to something this source brought counts. A new mail of the owner's own closes nothing.
          for (const thread of knownThreads(memory, reply, { own: true })) answered.push({ thread, subject: reply.subject.slice(0, 120), at })
        }
        ctx.kv.set('sent:uid', String(batch[batch.length - 1]!))
      }
    }
    await session.logout()
  } finally {
    session.close()
  }

  if (memoryChanged) ctx.kv.set('threads', JSON.stringify(memory))
  if (answered.length) {
    // Kept in the source's memory, which is only saved when the check is (a test check leaves no trace).
    // The timer below hands them to the prepared part, where the assistant is at hand.
    const waiting = JSON.parse(ctx.kv.get('answered') ?? '[]') as Answered[]
    ctx.kv.set('answered', JSON.stringify([...waiting, ...answered].slice(-200)))
    notes.push(`you answered ${answered.length === 1 ? 'a watched thread' : `${answered.length} watched threads`} yourself`)
  }
  // A mail the owner has already answered needs nobody's attention.
  const open = mails.filter((mail) => !answered.some((reply) => reply.thread === mail.thread && reply.at >= mail.at))
  if (open.length < mails.length) notes.push(`${mails.length - open.length} already answered by you`)
  if (notes.length) ctx.note(notes.join('; '))

  const items = open.map((mail) => ({
    // The Message-ID, so the same mail delivered twice is one item.
    id: mail.id,
    title: defang(visible(`From ${shownName(mail.sender)}: ${mail.subject || '(no subject)'}`)),
    text: mailText(ctx.name, mail),
    at: mail.at,
  }))
  return ctx.unseen(items)
}

registerSourceKind('imap', {
  problems: (source) => readOptions(source).problems,
  check,
})

// --- when the owner answered a thread themselves ----------------------------------------------------

/** Withdraws what was prepared under a key. The prepared part exports this as withdrawPrepared. */
export type Withdraw = (assistant: Assistant, key: string, reason: string) => unknown
let withdrawWith: Withdraw | undefined
/** Use this in place of the prepared part (tests). undefined puts the real one back. */
export function setMailWithdraw(next?: Withdraw) {
  withdrawWith = next
}

/**
 * The prepared part's withdraw function, found loosely so this file works with or without
 * that part: a function another part provided under the name "withdrawPrepared" when the
 * registry has such a shelf, else the export of src/parts/prepared.ts when that file is
 * there and not switched off.
 */
async function withdrawer(assistant: Assistant): Promise<Withdraw | undefined> {
  if (withdrawWith) return withdrawWith
  const shelf = (registry as unknown as { use?: (name: string) => unknown }).use
  const provided = typeof shelf === 'function' ? shelf('withdrawPrepared') : undefined
  if (typeof provided === 'function') return provided as Withdraw
  if (assistant.config.parts.without.includes('prepared')) return undefined
  const file = new URL('./prepared.ts', import.meta.url)
  if (!existsSync(file)) return undefined
  const part = (await import(file.href).catch(() => null)) as { withdrawPrepared?: unknown } | null
  return typeof part?.withdrawPrepared === 'function' ? (part.withdrawPrepared as Withdraw) : undefined
}

// Why work prepared for a thread was withdrawn, as the owner sees it on the prepared item.
registerWords('mail', {
  answered: 'You answered this thread yourself.',
  'answered-subject': 'You answered this thread yourself ("{{subject}}").',
})

const closing = new WeakMap<Assistant, Promise<void>>()

/** Hand the threads the owner answered to the prepared part. Called by the timer; resolves when all are handed over. */
export function closeAnswered(assistant: Assistant): Promise<void> {
  const run = (closing.get(assistant) ?? Promise.resolve()).then(async () => {
    for (const [name, source] of Object.entries(assistant.config.sources)) {
      if (source.kind !== 'imap') continue
      const key = `source:${name}:data:answered`
      const raw = assistant.store.kv(key)
      if (!raw) continue
      // Taken off the list first: a thread is closed once, even if closing it fails.
      assistant.store.delKv(key)
      const withdraw = await withdrawer(assistant)
      if (!withdraw) continue
      for (const reply of JSON.parse(raw) as Answered[]) {
        try {
          await withdraw(assistant, preparedKey(name, reply.thread), reply.subject ? say(assistant.paths, 'mail.answered-subject', { subject: reply.subject }) : say(assistant.paths, 'mail.answered'))
        } catch (e) {
          assistant.store.log('error', `Mail source "${name}": prepared work for an answered thread could not be withdrawn: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
  })
  const tail = run.catch(() => {})
  closing.set(assistant, tail)
  return tail
}

registerHook('tick', (assistant) => {
  if (Object.values(assistant.config.sources).some((source) => source.kind === 'imap')) void closeAnswered(assistant)
})
