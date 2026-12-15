// Handoffs: the one deliberate way something crosses from one person's assistant to another's.
// Every person in a household has their own home folder, database and assistant. Nothing is
// shared between them, except what this file sends, and it sends only words the owner approved.
//
// The flow, with A the person passing something on and B the person receiving it:
//   1. A's model calls the handoff tool    -> propose(): a row "proposed" and a card for A. Nothing leaves.
//   2. A presses "Share this"               -> share(): the exact message is put in the outbox and sent.
//   3. B's door takes the signed message    -> receive(): a row "waiting" and a card for B. No model sees it.
//   4. B presses Accept or Decline          -> answer(): a turn of B's own on Accept; a status goes back to A.
//   5. B's assistant or B marks it done     -> finish(): a status goes back to A.
// Only statuses go back (seen, accepted, declined, done), with at most one line B approved.
//
// Rules this file keeps, so a change does not break them by accident:
//   - What is sent is built once, when the owner approves, and stored as text. It is never rebuilt.
//   - A message that arrives is another person's words: it is shown to the owner on a card and
//     reaches the model only after the owner accepts, in a turn marked as outside content.
//   - Activity lines name people and statuses, never the words of a request: the activity log
//     is shown to the model in later turns.
//   - Nothing here is kept per process. State is in each home's database, and what must live in
//     memory (a send in flight) hangs off the Assistant it belongs to.
//
// To change the words on a card: the *Card functions below. To change what the model is told
// after Accept: prompts/handoff-accepted.md. To add a way to deliver: transport.ts.

import { randomBytes } from 'node:crypto'
import type { Assistant } from '../assistant.ts'
import { HOUR, MINUTE } from '../clock.ts'
import type { Config } from '../config.ts'
import { settingsOf, type PartCardInput } from '../registry.ts'
import type { Store } from '../store.ts'
import { hookFor, sameName as same } from './names.ts'
import { fresh, HEADERS, secretFrom, verify } from './sign.ts'
import { outbox, rowById, rowByN, rowOf, rows, rowsWith, tables, type HandoffRow, type OutboxRow } from './store.ts'
import { handoffTransport, handoffTransportNames, type SendResult } from './transport.ts'

// --- settings ---------------------------------------------------------------------------------------

export type Peer = { url: string; secretEnv: string; transport?: string }
export type HandoffSettings = {
  enabled: boolean
  me: string
  peers: Record<string, Peer>
  maxOpen: number
  maxActionChars: number
  maxContextChars: number
  windowSeconds: number
  retryMinutes: number
  giveUpHours: number
  timeoutSeconds: number
  lane: string
}
export const handoffSettings = (config: Config) => settingsOf<HandoffSettings>(config, 'handoff')

/** What this person is called on the wire: settings.handoff.me, or the owner's name when that is empty. */
export const meOf = (config: Config) => handoffSettings(config).me.trim() || config.owner

/** A peer by name, however it is capitalised, with the name as the settings spell it. */
export function peerOf(config: Config, name: string): { name: string; peer: Peer } | undefined {
  const entry = Object.entries(handoffSettings(config).peers ?? {}).find(([key]) => same(key, name))
  return entry && !same(entry[0], meOf(config)) ? { name: entry[0], peer: entry[1] } : undefined
}

/** What in the settings would stop handoffs from working, in words the owner can act on. Names only, never a secret. */
export function handoffProblems(config: Config, env: Record<string, string | undefined> = process.env): string[] {
  const s = handoffSettings(config)
  if (!s.enabled) return []
  const found: string[] = []
  const me = meOf(config)
  if (!Object.keys(s.peers).length) found.push('Handoffs are on, but settings.handoff.peers names nobody to pass things to.')
  for (const [name, peer] of Object.entries(s.peers)) {
    if (same(name, me)) found.push(`settings.handoff.peers has an entry for "${name}", which is this person's own name. A peer is someone else.`)
    if (!peer.secretEnv) found.push(`The peer "${name}" has no secretEnv, so nothing can be sent to or accepted from them.`)
    else if (!secretFrom(env, peer.secretEnv)) found.push(`The secret for "${name}" is not set: ${peer.secretEnv} is empty or shorter than a real secret. Nothing is sent to or accepted from them until it is.`)
    if (peer.transport && !handoffTransport(peer.transport)) found.push(`The peer "${name}" names the transport "${peer.transport}", which does not exist. Known: ${handoffTransportNames().join(', ')}.`)
  }
  return found
}

// --- the words -----------------------------------------------------------------------------------------

/**
 * Text as it is shown and sent: no invisible characters (zero-width, direction marks, control
 * codes), because what the owner approves on the card must be everything that leaves. Line
 * breaks stay. Cleaning text twice changes nothing more, so both sides can apply it.
 */
export function clean(text: unknown): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\p{Zl}\p{Zp}]/gu, '\n')
    .replace(/[^\P{C}\n]/gu, '')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
/** A note for the other person: one line, short. */
export const oneLine = (text: unknown, max = 200) => clean(text).replace(/\s+/g, ' ').slice(0, max)
const quote = (text: string, max = 120) => {
  const flat = text.replace(/\s+/g, ' ')
  return `"${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}"`
}

const ID = /^[A-Za-z0-9_-]{8,64}$/
const newId = () => `h${randomBytes(12).toString('base64url')}`

// --- what travels ---------------------------------------------------------------------------------------

export type Offer = { v: 1; kind: 'offer'; id: string; from: string; to: string; action: string; context: string; at: number }
export type BackStatus = 'seen' | 'accepted' | 'declined' | 'done'
export type StatusNews = { v: 1; kind: 'status'; id: string; from: string; to: string; status: BackStatus; note: string; at: number }

/** How far along a sent handoff is. A status from the other side only ever moves it forward. */
const RANK: Record<string, number> = { sending: 1, failed: 1, sent: 2, seen: 3, accepted: 4, declined: 4, done: 5 }

export type Result = { ok: boolean; text: string }

/** Both writes happen or neither does, so a crash never leaves an approved handoff with nothing to send. */
function together<T>(store: Store, work: () => T): T {
  store.db.exec('BEGIN IMMEDIATE')
  try {
    const out = work()
    store.db.exec('COMMIT')
    return out
  } catch (e) {
    store.db.exec('ROLLBACK')
    throw e
  }
}

function queue(assistant: Assistant, peer: string, id: string, kind: OutboxRow['kind'], message: Offer | StatusNews) {
  const now = assistant.clock.now()
  tables(assistant.store).run('INSERT INTO handoff_outbox(peer,id,kind,body,due,created) VALUES(?,?,?,?,?,?)', peer, id, kind, JSON.stringify(message), now, now)
}

const sendStatus = (assistant: Assistant, row: HandoffRow, status: BackStatus, note = '') =>
  queue(assistant, row.peer, row.id, 'status', { v: 1, kind: 'status', id: row.id, from: meOf(assistant.config), to: row.peer, status, note, at: assistant.clock.now() })

// --- A's side: proposing, and the owner's answer ----------------------------------------------------------

/** The model asks to pass something on. This only writes a row for a card: nothing leaves. Throws with words for the model. */
export function propose(assistant: Assistant, input: { to?: unknown; action?: unknown; context?: unknown }, turn: { event: number | null; tainted: boolean }): HandoffRow {
  const { store, clock, config } = assistant
  const s = handoffSettings(config)
  if (!s.enabled) throw Error('Handoffs are switched off in the settings.')
  const names = Object.keys(s.peers).filter((name) => !same(name, meOf(config)))
  const found = peerOf(config, String(input.to ?? ''))
  if (!found) throw Error(names.length ? `There is nobody called "${String(input.to ?? '')}" to pass this to. You can pass to: ${names.join(', ')}.` : 'Nobody is set up to pass things to yet.')
  const action = clean(input.action)
  const context = clean(input.context)
  if (!action) throw Error('Say what you are asking for in "action".')
  if (action.length > s.maxActionChars) throw Error(`Keep "action" to ${s.maxActionChars} characters: a few sentences the other person can read on their own. This one has ${action.length}.`)
  if (context.length > s.maxContextChars) throw Error(`Keep "context" to ${s.maxContextChars} characters. This one has ${context.length}.`)
  const open = rowsWith(store, 'out', 'proposed')
  if (open.some((r) => r.peer === found.name && r.action === action)) throw Error(`That is already waiting for ${config.owner}'s answer. Nothing was added.`)
  if (open.length >= s.maxOpen) throw Error(`${open.length} handoffs are already waiting for ${config.owner}'s answer. Wait for those before proposing more.`)
  const now = clock.now()
  const n = Number(
    store.run('INSERT INTO handoffs(id,dir,peer,action,context,status,at,created,updated,event,tainted) VALUES(?,?,?,?,?,?,?,?,?,?,?)', newId(), 'out', found.name, action, context, 'proposed', now, now, now, turn.event, turn.tainted ? 1 : 0)
      .lastInsertRowid,
  )
  store.log('handoff', `Proposed passing a request to ${found.name}. It waits for your answer and has not been shared.`, turn.event)
  assistant.changed('cards')
  return rowByN(store, n)!
}

const offerOf = (row: HandoffRow, me: string): Offer => ({ v: 1, kind: 'offer', id: row.id, from: me, to: row.peer, action: row.action, context: row.context, at: row.at })

const settled = (row: HandoffRow): Result => ({ ok: false, text: row.status === 'dropped' ? 'You already said not to share this.' : row.status === 'proposed' ? 'This has not been shared yet.' : 'This was already shared.' })

/** The owner pressed "Share this": the words on the card, exactly, go to the other person's assistant. */
export async function share(assistant: Assistant, n: number): Promise<Result> {
  const { store, clock, config } = assistant
  const row = rowByN(store, n)
  if (!row || row.dir !== 'out') return { ok: false, text: 'No such handoff.' }
  if (row.status !== 'proposed') return settled(row)
  if (!handoffSettings(config).enabled) return { ok: false, text: 'Handoffs are switched off in the settings. Nothing was shared.' }
  if (!peerOf(config, row.peer)) return { ok: false, text: `${row.peer} is no longer in the settings, so there is nowhere to send this. Nothing was shared.` }
  const now = clock.now()
  const taken = together(store, () => {
    const done = store.run("UPDATE handoffs SET status='sending', at=?, updated=? WHERE n=? AND status='proposed'", now, now, n)
    if (done.changes) queue(assistant, row.peer, row.id, 'offer', offerOf({ ...row, at: now }, meOf(config)))
    return done.changes > 0
  })
  if (!taken) return settled(rowByN(store, n) ?? row)
  store.log('handoff', `You approved passing a request to ${row.peer}.`)
  await flush(assistant)
  const after = rowByN(store, n)
  if (after?.status === 'failed') return { ok: false, text: `Not delivered: ${after.reason}.` }
  return after?.status === 'sending' ? { ok: true, text: `Approved. ${row.peer}'s assistant could not be reached just now, so I will keep trying.` } : { ok: true, text: `Shared with ${row.peer}.` }
}

/**
 * The owner changed the words before sharing. The text given replaces the request. A line of
 * three dashes splits it: what follows replaces the added context, and nothing after the
 * dashes removes the context. The card stays open, so what is shared is what the card then shows.
 */
export function edit(assistant: Assistant, n: number, text: string): Result {
  const { store, clock, config } = assistant
  const s = handoffSettings(config)
  const row = rowByN(store, n)
  if (!row || row.dir !== 'out') return { ok: false, text: 'No such handoff.' }
  if (row.status !== 'proposed') return settled(row)
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const split = lines.findIndex((line) => line.trim() === '---')
  const action = clean(lines.slice(0, split < 0 ? undefined : split).join('\n'))
  const context = split < 0 ? row.context : clean(lines.slice(split + 1).join('\n'))
  if (!action) return { ok: false, text: 'To change the words, send the new text as the note. Nothing was changed or shared.' }
  if (action.length > s.maxActionChars) return { ok: false, text: `That is ${action.length} characters and the most is ${s.maxActionChars}. Nothing was changed or shared.` }
  if (context.length > s.maxContextChars) return { ok: false, text: `The added context is ${context.length} characters and the most is ${s.maxContextChars}. Nothing was changed or shared.` }
  const done = store.run("UPDATE handoffs SET action=?, context=?, updated=? WHERE n=? AND status='proposed'", action, context, clock.now(), n)
  if (!done.changes) return settled(rowByN(store, n) ?? row)
  return { ok: true, text: 'Changed. Nothing has been shared yet. Press "Share this" to send the words now on the card.' }
}

/** The owner pressed "Don't share", or gave up on one that could not be delivered. */
export function drop(assistant: Assistant, n: number): Result {
  const { store, clock } = assistant
  const done = tables(store).run("UPDATE handoffs SET status='dropped', updated=? WHERE n=? AND dir='out' AND status IN ('proposed','failed')", clock.now(), n)
  if (!done.changes) {
    const row = rowByN(store, n)
    return row && row.dir === 'out' ? settled(row) : { ok: false, text: 'No such handoff.' }
  }
  store.log('handoff', 'You said not to share a proposed handoff.')
  return { ok: true, text: 'Not shared.' }
}

/** The owner asked to try again after delivery was given up. The same message goes out, under the same id. */
export async function retry(assistant: Assistant, n: number): Promise<Result> {
  const { store, clock, config } = assistant
  const row = rowByN(store, n)
  if (!row || row.dir !== 'out') return { ok: false, text: 'No such handoff.' }
  if (row.status !== 'failed') return settled(row)
  const taken = together(store, () => {
    const done = store.run("UPDATE handoffs SET status='sending', reason='', updated=? WHERE n=? AND status='failed'", clock.now(), n)
    if (done.changes) queue(assistant, row.peer, row.id, 'offer', offerOf(row, meOf(config)))
    return done.changes > 0
  })
  if (!taken) return settled(rowByN(store, n) ?? row)
  await flush(assistant)
  const after = rowByN(store, n)
  if (after?.status === 'failed') return { ok: false, text: `Not delivered: ${after.reason}.` }
  return after?.status === 'sending' ? { ok: true, text: `Still no answer from ${row.peer}'s assistant. I will keep trying.` } : { ok: true, text: `Shared with ${row.peer}.` }
}

// --- sending: the outbox ----------------------------------------------------------------------------------

// A send in flight belongs to one assistant. Hanging it off the Assistant (and not off a name
// or a path in a shared map) is what keeps two homes in one process from touching each other.
type Flight = { chain: Promise<void>; queued: boolean; stop: AbortController }
const flights = new WeakMap<Assistant, Flight>()
const flightOf = (assistant: Assistant): Flight => {
  let flight = flights.get(assistant)
  if (!flight) flights.set(assistant, (flight = { chain: Promise.resolve(), queued: false, stop: new AbortController() }))
  return flight
}

/** Stop sending for this assistant: it is shutting down and its database is about to close. */
export const stopSending = (assistant: Assistant) => flights.get(assistant)?.stop.abort()

/**
 * Deliver what is due. One pass runs at a time per assistant; a call during a pass queues one
 * more behind it, so a row added meanwhile is not missed. Resolves when that pass is over.
 */
export function flush(assistant: Assistant): Promise<void> {
  const flight = flightOf(assistant)
  if (flight.queued) return flight.chain
  flight.queued = true
  flight.chain = flight.chain
    .then(() => {
      flight.queued = false
      return pass(assistant, flight.stop.signal)
    })
    // The database may have closed under a send that was in flight. What was not delivered is still in the outbox.
    .catch(() => undefined)
  return flight.chain
}

async function pass(assistant: Assistant, signal: AbortSignal) {
  const { store, clock } = assistant
  // Messages to one person go in the order they were approved: when one cannot be delivered, the ones behind it wait.
  const waiting = new Set<string>()
  for (const item of outbox(store)) {
    if (signal.aborted) return
    if (waiting.has(item.peer)) continue
    if (item.due > clock.now()) {
      waiting.add(item.peer)
      continue
    }
    const config = assistant.config
    const s = handoffSettings(config)
    const found = s.enabled ? peerOf(config, item.peer) : undefined
    const transport = found ? handoffTransport(found.peer.transport ?? 'http') : undefined
    let result: SendResult
    if (!s.enabled) result = { ok: false, retry: true, why: 'handoffs are switched off in the settings' }
    else if (!found) result = { ok: false, retry: true, why: `${item.peer} is no longer in settings.handoff.peers` }
    else if (!transport) result = { ok: false, retry: true, why: `there is no transport called "${found.peer.transport}"` }
    else {
      try {
        result = await transport({ assistant, peer: { name: found.name, url: found.peer.url, secretEnv: found.peer.secretEnv }, from: meOf(config), body: item.body, now: clock.now(), timeoutMs: s.timeoutSeconds * 1000, signal })
      } catch {
        result = { ok: false, retry: true, why: `${item.peer}'s assistant could not be reached` }
      }
    }
    if (signal.aborted) return
    const now = clock.now()
    if (result.ok) {
      store.run('DELETE FROM handoff_outbox WHERE n=?', item.n)
      if (item.kind === 'offer' && store.run("UPDATE handoffs SET status='sent', updated=? WHERE dir='out' AND peer=? AND id=? AND status='sending'", now, item.peer, item.id).changes) assistant.changed('handoffs')
      continue
    }
    const tries = item.tries + 1
    const givenUp = !result.retry || now - item.created >= s.giveUpHours * HOUR
    if (!givenUp) {
      // Wait longer after each failure, up to an hour, so an assistant that is off for the night is not knocked on all night.
      const wait = Math.min(s.retryMinutes * MINUTE * 2 ** Math.min(tries - 1, 10), HOUR)
      store.run('UPDATE handoff_outbox SET tries=?, due=? WHERE n=?', tries, now + wait, item.n)
      waiting.add(item.peer)
      continue
    }
    store.run('DELETE FROM handoff_outbox WHERE n=?', item.n)
    if (item.kind === 'offer') {
      store.run("UPDATE handoffs SET status='failed', reason=?, updated=? WHERE dir='out' AND peer=? AND id=? AND status='sending'", result.why.slice(0, 300), now, item.peer, item.id)
      store.log('handoff', `A request for ${item.peer} could not be delivered: ${result.why.slice(0, 300)}.`)
      assistant.changed('cards')
    } else store.log('handoff', `Could not tell ${item.peer} how their request stands: ${result.why.slice(0, 300)}.`)
  }
}

// --- the door: a signed message from another person's assistant --------------------------------------------

export type DoorAnswer = { status: number; body: Record<string, unknown> }

// Refusals are counted per assistant and written to its activity at most once a minute, so
// someone knocking on the door cannot fill the database with log lines.
const refusals = new WeakMap<Assistant, { at: number; count: number }>()
function refused(assistant: Assistant, why: string): DoorAnswer {
  const now = assistant.clock.now()
  const seen = refusals.get(assistant) ?? { at: -Infinity, count: 0 }
  seen.count++
  if (now - seen.at >= MINUTE) {
    assistant.store.log('handoff', `Refused ${seen.count === 1 ? 'a handoff message' : `${seen.count} handoff messages`}: ${why}.`)
    seen.at = now
    seen.count = 0
  }
  refusals.set(assistant, seen)
  // The same answer for every reason: someone without the secret learns nothing about who the peers are.
  return { status: 401, body: { error: 'Not accepted.' } }
}

const header = (headers: Record<string, string | string[] | undefined>, name: string) => {
  const value = headers[name]
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

/**
 * Check a message that arrived on a sender's hook and take it in. `raw` is the body exactly as
 * it came: the signature is over those bytes. Whatever let the request reach this point is not
 * trusted: the sender, the secret, the time and the signature are all checked here. Nothing in
 * here calls a model or starts a turn.
 */
export function receive(assistant: Assistant, hook: string, raw: Buffer, headers: Record<string, string | string[] | undefined>): DoorAnswer {
  const { config, clock } = assistant
  const s = handoffSettings(config)
  if (!s.enabled) return { status: 404, body: { error: 'Not found.' } }
  let from = ''
  try {
    from = decodeURIComponent(header(headers, HEADERS.from))
  } catch {
    return refused(assistant, 'the sender name could not be read')
  }
  const found = from ? peerOf(config, from) : undefined
  if (!found) return refused(assistant, 'it names a sender that is not in settings.handoff.peers')
  // Each sender has a hook of their own. A message signed by one person does not come in through another's.
  if (hookFor(found.name) !== hook) return refused(assistant, `one signed as ${found.name} arrived on a hook that is not theirs`)
  const secret = secretFrom(process.env, found.peer.secretEnv)
  if (!secret) return refused(assistant, `the shared secret for ${found.name} is not set here (${found.peer.secretEnv || 'no secretEnv'})`)
  const time = Number(header(headers, HEADERS.time))
  if (!fresh(time, clock.now(), s.windowSeconds * 1000)) return refused(assistant, `one signed as ${found.name} carries a time too far from this clock`)
  if (!verify(secret, time, raw, header(headers, HEADERS.signature))) return refused(assistant, `one signed as ${found.name} has a signature that does not match`)

  let message: Record<string, unknown>
  try {
    message = JSON.parse(raw.toString('utf8')) as Record<string, unknown>
  } catch {
    return { status: 400, body: { error: 'The body is not JSON.' } }
  }
  if (!message || typeof message !== 'object' || message.v !== 1) return { status: 400, body: { error: 'This version of the message is not understood.' } }
  // The name inside the signed body must be the one the secret belongs to, and the message must be meant for this person.
  if (typeof message.from !== 'string' || !same(message.from, found.name)) return { status: 400, body: { error: 'The sender in the message is not the one who signed it.' } }
  if (typeof message.to !== 'string' || !same(message.to, meOf(config))) return { status: 400, body: { error: 'This message is for someone else.' } }
  if (typeof message.id !== 'string' || !ID.test(message.id)) return { status: 400, body: { error: 'The id is missing or malformed.' } }
  if (message.kind === 'offer') return takeOffer(assistant, found.name, message as unknown as Offer)
  if (message.kind === 'status') return takeStatus(assistant, found.name, message as unknown as StatusNews)
  return { status: 400, body: { error: 'This kind of message is not understood.' } }
}

/**
 * A message whose sender is already proven, for a transport of your own: it authenticates in
 * its own way and then hands the message here. `from` must be a name in settings.handoff.peers.
 */
export function accept(assistant: Assistant, from: string, message: Offer | StatusNews): DoorAnswer {
  const found = handoffSettings(assistant.config).enabled ? peerOf(assistant.config, from) : undefined
  if (!found) return { status: 404, body: { error: 'Not found.' } }
  if (!message || message.v !== 1 || typeof message.id !== 'string' || !ID.test(message.id)) return { status: 400, body: { error: 'The message is malformed.' } }
  if (message.kind === 'offer') return takeOffer(assistant, found.name, message)
  if (message.kind === 'status') return takeStatus(assistant, found.name, message)
  return { status: 400, body: { error: 'This kind of message is not understood.' } }
}

function takeOffer(assistant: Assistant, peer: string, offer: Offer): DoorAnswer {
  const { store, clock, config } = assistant
  const s = handoffSettings(config)
  if (typeof offer.action !== 'string' || (offer.context !== undefined && typeof offer.context !== 'string')) return { status: 400, body: { error: 'action and context are text.' } }
  const action = clean(offer.action)
  const context = clean(offer.context)
  if (!action) return { status: 400, body: { error: 'There is nothing in action.' } }
  if (action.length > s.maxActionChars || context.length > s.maxContextChars) return { status: 413, body: { error: 'Too long.' } }
  // Exactly once: the same offer arriving again (a retry, a restart on the other side) finds its row and adds nothing.
  if (rowOf(store, 'in', peer, offer.id)) return { status: 200, body: { ok: true, duplicate: true } }
  if (rowsWith(store, 'in', 'waiting').length >= s.maxOpen) return { status: 429, body: { error: 'Too many requests are waiting for an answer here.' } }
  const now = clock.now()
  const at = Number.isFinite(offer.at) ? Number(offer.at) : now
  const done = store.run('INSERT OR IGNORE INTO handoffs(id,dir,peer,action,context,status,at,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', offer.id, 'in', peer, action, context, 'waiting', at, now, now)
  if (done.changes) {
    store.log('handoff', `${peer} passed a request over through their assistant. It waits for your answer.`)
    assistant.changed('cards')
  }
  return { status: 200, body: { ok: true } }
}

function takeStatus(assistant: Assistant, peer: string, news: StatusNews): DoorAnswer {
  const { store, clock } = assistant
  if (!['seen', 'accepted', 'declined', 'done'].includes(news.status)) return { status: 400, body: { error: 'That status is not understood.' } }
  // Only the person it was sent to can report on it: the row is looked up under the name the signature proved.
  const row = rowOf(store, 'out', peer, news.id)
  if (!row || RANK[row.status] === undefined) return { status: 404, body: { error: 'No such handoff.' } }
  const note = oneLine(news.note)
  const now = clock.now()
  const forward = RANK[news.status]! > RANK[row.status]! && !(row.status === 'declined')
  // A second "done" may bring the line the other person approved after the first one went out.
  const lateNote = news.status === 'done' && row.status === 'done' && !!note && note !== row.note
  if (forward || lateNote) {
    store.run('UPDATE handoffs SET status=?, note=?, updated=? WHERE n=?', news.status, note || row.note, now, row.n)
    // It has plainly arrived, so the offer need not be sent again.
    store.run("DELETE FROM handoff_outbox WHERE peer=? AND id=? AND kind='offer'", peer, row.id)
    assistant.changed('handoffs')
    if (news.status !== 'seen') {
      const what = news.status === 'accepted' ? 'accepted' : news.status === 'declined' ? 'declined' : lateNote ? 'added a note to' : 'finished'
      store.log('handoff', `${peer} ${what} a request you passed over.`)
      // A note is the other person's own words, so it is shown in quotes as theirs. It goes out as a "note"
      // message, which is kept out of what the model is shown at the start of a turn.
      assistant.post('note', `${peer} ${what} what you passed over: ${quote(row.action)}.${note ? ` ${peer}'s note: ${quote(note, 200)}` : ''}`, null, 'handoff', !assistant.quiet())
    }
  }
  return { status: 200, body: { ok: true } }
}

// --- B's side: the owner's answer, and done ------------------------------------------------------------------

/** The owner pressed Accept or Decline on a request from someone else. Their note is one line for that person. */
export function answer(assistant: Assistant, n: number, decision: 'accept' | 'decline', note = ''): Result {
  const { store, clock, config } = assistant
  const row = rowByN(store, n)
  if (!row || row.dir !== 'in') return { ok: false, text: 'No such request.' }
  if (row.status !== 'waiting') return { ok: false, text: `You already ${row.status === 'declined' ? 'declined' : 'accepted'} this.` }
  const line = oneLine(note)
  const now = clock.now()
  const taken = together(store, () => {
    // Only a request still waiting can be answered, so two presses, or a press after a restart, answer it once.
    const done = store.run("UPDATE handoffs SET status=?, note=?, updated=? WHERE n=? AND status='waiting'", decision === 'accept' ? 'accepted' : 'declined', line, now, n)
    if (done.changes) sendStatus(assistant, row, decision === 'accept' ? 'accepted' : 'declined', line)
    return done.changes > 0
  })
  if (!taken) return { ok: false, text: 'This was already answered.' }
  store.log('handoff', `You ${decision === 'accept' ? 'accepted' : 'declined'} a request from ${row.peer}.`)
  if (decision === 'accept') {
    // From here it is the owner's own wish: an ordinary turn, started by their yes. The wake marks it as outside content.
    const event = assistant.enqueue('handoff-accepted', handoffSettings(config).lane, { n, title: `Request from ${row.peer}` })
    store.run('UPDATE handoffs SET event=? WHERE n=?', event, n)
  }
  void flush(assistant)
  return { ok: true, text: decision === 'accept' ? `Accepted. ${row.peer} is told you said yes, and I am on it.` : `Declined. ${row.peer} is told you said no.` }
}

/**
 * A request this owner accepted is finished. From the owner, a note goes straight to the other
 * person. From the assistant, "done" goes at once but a note waits on a card: words the model
 * wrote do not cross to another person until the owner has read them.
 */
export function finish(assistant: Assistant, row: HandoffRow | undefined, by: 'owner' | 'assistant', note = ''): Result {
  const { store, clock } = assistant
  if (!row || row.dir !== 'in') return { ok: false, text: 'There is no accepted request with that id.' }
  if (row.status === 'done') return { ok: false, text: 'That one is already marked done.' }
  if (row.status !== 'accepted') return { ok: false, text: row.status === 'waiting' ? 'That request has not been accepted yet, so there is nothing to mark done.' : 'That request was declined.' }
  const line = oneLine(note)
  const mine = by === 'owner' ? line : ''
  const taken = together(store, () => {
    const done = store.run("UPDATE handoffs SET status='done', note=?, pending_note=?, updated=? WHERE n=? AND status='accepted'", mine || row.note, by === 'assistant' ? line : '', clock.now(), row.n)
    if (done.changes) sendStatus(assistant, row, 'done', mine)
    return done.changes > 0
  })
  if (!taken) return { ok: false, text: 'That one is already marked done.' }
  store.log('handoff', `A request from ${row.peer} was marked done${by === 'owner' ? ' by you' : ''}.`)
  assistant.changed('cards')
  void flush(assistant)
  if (by === 'assistant' && line) return { ok: true, text: `Marked done, and ${row.peer} is told so. Your note is not sent yet: ${assistant.config.owner} sees it on a card and decides.` }
  return { ok: true, text: `Marked done. ${row.peer} is told it is done${mine ? ', with your note' : ''}.` }
}

/** The owner's answer to a note the assistant wrote for the other person: send it, change it, or leave it out. */
export function decideNote(assistant: Assistant, n: number, action: 'send' | 'edit' | 'skip', text = ''): Result {
  const { store, clock } = assistant
  const row = rowByN(store, n)
  if (!row || row.dir !== 'in' || !row.pending_note) return { ok: false, text: 'There is no note waiting.' }
  const now = clock.now()
  if (action === 'edit') {
    const line = oneLine(text)
    if (!line) return { ok: false, text: 'To change the note, send the new line as the note. Nothing was sent.' }
    store.run('UPDATE handoffs SET pending_note=?, updated=? WHERE n=?', line, now, n)
    return { ok: true, text: 'Changed. Nothing has been sent yet. Press "Send this note" to send the line now on the card.' }
  }
  if (action === 'skip') {
    store.run("UPDATE handoffs SET pending_note='', updated=? WHERE n=?", now, n)
    return { ok: true, text: 'The note was not sent.' }
  }
  const taken = together(store, () => {
    const done = store.run("UPDATE handoffs SET note=pending_note, pending_note='', updated=? WHERE n=? AND pending_note<>''", now, n)
    if (done.changes) sendStatus(assistant, row, 'done', row.pending_note)
    return done.changes > 0
  })
  if (!taken) return { ok: false, text: 'There is no note waiting.' }
  void flush(assistant)
  return { ok: true, text: `Sent to ${row.peer}.` }
}

/**
 * The owner's screens loaded while requests were waiting: tell each sender it was seen, once.
 * A push to a phone does not count, because nothing says it was looked at.
 */
export function markSeen(assistant: Assistant) {
  const { store } = assistant
  if (!handoffSettings(assistant.config).enabled) return
  const unseen = tables(store).all<HandoffRow>("SELECT * FROM handoffs WHERE dir='in' AND status='waiting' AND seen=0")
  if (!unseen.length) return
  together(store, () => {
    for (const row of unseen) if (store.run('UPDATE handoffs SET seen=1 WHERE n=? AND seen=0', row.n).changes) sendStatus(assistant, row, 'seen')
  })
  void flush(assistant)
}

// --- cards -----------------------------------------------------------------------------------------------------

/** The sentence every card that shares something must carry. */
export const ONLY_THESE_WORDS = 'Only the words above are shared. Your messages, memory and files are not.'

const withContext = (row: HandoffRow, who: string) => (row.context ? `${row.action}\n\n${who}:\n${row.context}` : row.action)

function shareCard(config: Config, row: HandoffRow): PartCardInput {
  const careful = row.tainted ? '\n\nI wrote this in a turn that had read content from outside, so read it with care.' : ''
  return {
    id: `out-${row.n}`,
    title: `Pass this to ${row.peer}?`,
    text: `${withContext(row, `Added for ${row.peer}'s assistant`)}\n\n${ONLY_THESE_WORDS} ${row.peer} sees them as coming from ${meOf(config)}.${careful}`,
    actions: [
      { id: 'share', label: 'Share this', primary: true },
      { id: 'edit', label: 'Edit' },
      { id: 'drop', label: "Don't share" },
    ],
    created: row.created,
  }
}

const failedCard = (row: HandoffRow): PartCardInput => ({
  id: `failed-${row.n}`,
  title: `Not delivered to ${row.peer}`,
  text: `${row.action}\n\nThis was approved but could not be delivered: ${row.reason || 'no answer'}.`,
  actions: [
    { id: 'retry', label: 'Try again', primary: true },
    { id: 'drop', label: 'Drop it' },
  ],
  created: row.updated,
})

const askCard = (row: HandoffRow): PartCardInput => ({
  id: `in-${row.n}`,
  title: `${row.peer} asks`,
  text: `${withContext(row, `${row.peer}'s assistant adds`)}\n\nThis came from ${row.peer} through their assistant. Nothing happens unless you accept. A note you add goes back to ${row.peer} with your answer.`,
  actions: [
    { id: 'accept', label: 'Accept', primary: true },
    { id: 'decline', label: 'Decline' },
  ],
  created: row.created,
})

const noteCard = (row: HandoffRow): PartCardInput => ({
  id: `note-${row.n}`,
  title: `A note for ${row.peer}?`,
  text: `${row.pending_note}\n\nI finished what ${row.peer} asked (${quote(row.action, 80)}) and would add the line above. ${row.peer} already sees it as done. Only this line would be added.`,
  actions: [
    { id: 'send', label: 'Send this note', primary: true },
    { id: 'edit', label: 'Edit' },
    { id: 'skip', label: "Don't send" },
  ],
  created: row.updated,
})

/** Everything in this part that waits on the owner, as cards. */
export function handoffCards(assistant: Assistant): PartCardInput[] {
  const { store, config } = assistant
  if (!handoffSettings(config).enabled) return []
  return [
    ...rowsWith(store, 'in', 'waiting').map(askCard),
    ...rowsWith(store, 'out', 'proposed').map((row) => shareCard(config, row)),
    ...rowsWith(store, 'out', 'failed').map(failedCard),
    ...tables(store).all<HandoffRow>("SELECT * FROM handoffs WHERE dir='in' AND pending_note<>'' ORDER BY n").map(noteCard),
  ]
}

/** The owner pressed a button on one of those cards. */
export async function pressCard(assistant: Assistant, id: string, action: string, note: string): Promise<Result> {
  const m = /^(out|failed|in|note)-(\d+)$/.exec(id)
  if (!m) return { ok: false, text: 'No such card.' }
  const [, kind, digits] = m
  const n = Number(digits)
  if (kind === 'out') {
    // A note with "Share this" would be ambiguous (new words, or a remark?), so the words only change through Edit.
    if (action === 'share') return note.trim() ? { ok: false, text: 'To change the words, press Edit and send the new text. Nothing was shared.' } : share(assistant, n)
    if (action === 'edit') return edit(assistant, n, note)
    if (action === 'drop') return drop(assistant, n)
  } else if (kind === 'failed') {
    if (action === 'retry') return retry(assistant, n)
    if (action === 'drop') return drop(assistant, n)
  } else if (kind === 'in') {
    if (action === 'accept' || action === 'decline') return answer(assistant, n, action, note)
  } else if (action === 'send' || action === 'edit' || action === 'skip') return decideNote(assistant, n, action, note)
  return { ok: false, text: `This card has no "${action}" button.` }
}

// --- lists, for the dashboard, the chat command and the model's state ----------------------------------------------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** "Tuesday" for the last week, "15 Dec" before that, in the owner's timezone. */
function day(at: number, now: number, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'short' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return now - at < 6 * 24 * HOUR && DAYS.includes(part('weekday')) ? part('weekday') : `${part('day')} ${part('month')}`
}

/** One line a person can read: "Accepted by Dana, Tuesday". */
export function statusLine(row: HandoffRow, now: number, tz: string): string {
  const when = day(row.updated, now, tz)
  if (row.dir === 'out') {
    if (row.status === 'proposed') return 'Waiting for your yes. Not shared'
    if (row.status === 'dropped') return `Not shared, ${when}`
    if (row.status === 'sending') return `Approved ${when}. Not delivered to ${row.peer} yet`
    if (row.status === 'failed') return `Not delivered to ${row.peer}`
    if (row.status === 'sent') return `Sent to ${row.peer}, ${when}`
    if (row.status === 'done') return `Done, says ${row.peer}, ${when}`
    return `${row.status[0]!.toUpperCase()}${row.status.slice(1)} by ${row.peer}, ${when}`
  }
  if (row.status === 'waiting') return `From ${row.peer}, ${when}. Waiting for your answer`
  return `From ${row.peer}. ${row.status[0]!.toUpperCase()}${row.status.slice(1)} ${when}`
}

/** What GET /api/handoffs returns. Each side sees its own rows only: this is one home's database. */
export function listing(assistant: Assistant) {
  const { store, config, clock } = assistant
  const s = handoffSettings(config)
  const now = clock.now()
  const tz = config.timezone
  return {
    enabled: s.enabled,
    me: meOf(config),
    peers: Object.keys(s.peers).filter((name) => !same(name, meOf(config))),
    problems: handoffProblems(config),
    sent: rows(store, 'out')
      .filter((r) => r.status !== 'dropped')
      .map((r) => ({ id: r.id, to: r.peer, action: r.action, context: r.context, status: r.status, at: r.at, updated: r.updated, note: r.note, line: statusLine(r, now, tz) })),
    received: rows(store, 'in').map((r) => ({ id: r.id, from: r.peer, action: r.action, context: r.context, status: r.status, at: r.at, updated: r.updated, note: r.note, line: statusLine(r, now, tz) })),
  }
}

/** How many things in this part wait on the owner. */
export const waitingCount = (assistant: Assistant) => handoffCards(assistant).length

/** A received request by the id both sides know, for "done". */
export const received = (assistant: Assistant, id: string) => rowById(assistant.store, 'in', id.trim())
export { rowByN }
