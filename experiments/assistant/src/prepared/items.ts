// Prepared work, the machinery: one table, and every change an item can go through.
//
// A prepared item is something the assistant got ready before the owner asked: a draft reply,
// a document it found, an action ready to run. The owner sees the open ones as "Ready for you".
// This file holds the rules that keep such an item honest over time, all in plain code:
//
//   - one item per matter: the key is unique, and a duplicate delivery changes nothing
//   - the owner's edits win: once they have edited a draft, a newer version from the assistant
//     waits beside it and never replaces it
//   - never resurrect: a closed item stays in the table as a tombstone, and only a newer event
//     plus an explicit "reopen" with a reason brings the matter back
//   - nothing here sends anything: "do it" only queues an ordinary turn, under the usual rules
//
// The model's tools are in tools.ts, the owner's side (routes, /ready, the command line) in
// owner.ts, what the model is told in prompt.ts, and src/parts/prepared.ts registers it all.
// docs/prepared.md is the owner's guide.
//
// To change it:
//   - a new column: add it to the schema below AND to `added`, so an older database gets it
//   - a new way to close an item: call close() with a status and a reason
//   - another part closing an item by code: withdrawPrepared(assistant, key, reason)

import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { loadAreas } from '../areas.ts'
import type { Assistant } from '../assistant.ts'
import { DAY, localStamp } from '../clock.ts'
import { appendLine } from '../home.ts'
import type { Store } from '../store.ts'
import { registerWords, say } from '../words.ts'
import { preparedSettings } from './settings.ts'

// What the owner is told by this part's own code: the message when an item arrives or changes
// (with notify "each"), and the answer to a button or a "/ready" command. A words.json changes
// any of them. What the model's tools answer is for the model and stays as written below.
registerWords('prepared', {
  new: { text: 'Ready for you: "{{title}}"', note: 'The message about a new item, with notify "each".' },
  again: 'Ready for you again: "{{title}}"',
  'newer-waiting': 'A newer version is waiting in Ready for you: "{{title}}"',
  updated: 'Updated in Ready for you: "{{title}}"',
  'no-item': 'No such item.',
  closed: { text: 'That item is already {{status}}.', note: '{{status}} is done, dismissed or withdrawn.' },
  empty: 'The draft is empty. To drop the item, dismiss it.',
  'too-long': 'That is {{length}} characters, and {{most}} is the most.',
  saved: 'Saved your version. The assistant will not change it from now on.',
  'saved-crossed': 'Saved your version. The assistant wrote a newer one while you were editing: it is set aside for you to look at.',
  noted: 'Noted.',
  handled: 'Marked as handled.',
  dismissed: 'Dismissed.',
  'dismissed-less': 'Dismissed. Noted: fewer like this.',
  'no-update': 'No newer version is waiting for this item.',
  'kept-mine': 'Kept your version. The newer one was dropped.',
  'took-update': 'Took the newer version. It replaced your edit.',
  'on-it': 'On it (#{{event}}). It runs under your usual rules, so what needs your yes still asks.',
})
const word = (assistant: Assistant, short: string, values?: Record<string, string | number>) => say(assistant.paths, `prepared.${short}`, values)

export const KINDS = ['reply', 'document', 'action', 'note'] as const
export type Kind = (typeof KINDS)[number]
export type Status = 'ready' | 'done' | 'withdrawn' | 'dismissed'
/** "The right flyer is flyers/saturday.pdf, because ...". The path is optional: a suggestion may be words only. */
export type Suggestion = { label: string; path?: string; reason: string }
/** A newer version from the assistant that waits because the owner edited the draft. */
export type PendingUpdate = { draft: string; suggestion: Suggestion | null; note: string; at: number; title: string; why: string }

export type PreparedRow = {
  id: number
  /** The stable identity of the matter, such as "source:mail:<thread id>". Unique. */
  key: string
  kind: Kind
  title: string
  why: string
  /** A short label of what it responds to. */
  about: string
  /** JSON, private to this home: where the events behind it came from (see Trail). */
  source: string
  /** What the assistant last wrote. */
  draft: string
  /** The owner's edited text. Null until they edit. */
  owner_draft: string | null
  /** JSON Suggestion, or null. */
  suggestion: string | null
  status: Status
  /** Counts the versions the assistant has written, from 1. */
  revision: number
  /** What changed in the last revision, in the assistant's words. */
  change_note: string | null
  /** JSON PendingUpdate, or null. */
  pending_update: string | null
  /** 1 when any turn that wrote it had read outside content. It never goes back to 0. */
  tainted: number
  /** The time of the newest outside event the item reflects. */
  event_at: number
  created: number
  /** The last time the assistant or the owner changed it. Expiry counts from here. */
  updated: number
  closed: number | null
  closed_reason: string | null
  /** The revision the owner last looked at. */
  seen: number
  /** The revision the owner was last told about in a message. */
  told: number
}

const schema = `
CREATE TABLE IF NOT EXISTS prepared(
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '{}', draft TEXT NOT NULL, owner_draft TEXT, suggestion TEXT,
  status TEXT NOT NULL DEFAULT 'ready', revision INTEGER NOT NULL DEFAULT 1, change_note TEXT, pending_update TEXT,
  tainted INTEGER NOT NULL DEFAULT 0, event_at INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
  closed INTEGER, closed_reason TEXT, seen INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS prepared_status ON prepared(status, updated);
`
/** Columns added after the first version, as [name, type]. A database made earlier gets them on first use. */
const added: [string, string][] = []

const ready = new WeakSet<Store>()
/** Make the table on first use. Every function below goes through here, so nothing depends on a start hook having run. */
function table(store: Store): Store {
  if (ready.has(store)) return store
  store.db.exec(schema)
  const have = new Set(store.all<{ name: string }>('PRAGMA table_info(prepared)').map((c) => c.name))
  for (const [name, type] of added) if (!have.has(name)) store.db.exec(`ALTER TABLE prepared ADD COLUMN ${name} ${type}`)
  ready.add(store)
  return store
}

// --- text the model wrote, made safe to keep --------------------------------------------------------
// Most of it was written in a turn that had read outside content, and all of it is shown to
// the owner and (the short fields) to later turns. So: short fields are one line with no
// invisible characters, and every field has a size.

const DRAFT_MAX = 20_000
const oneLine = (text: unknown, max: number) => String(text ?? '').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, max)
/** A longer text: line ends made plain, control characters other than line ends and tabs taken out. */
const bodyText = (text: unknown) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim()

/**
 * A key as it is stored. The model derives the key from what an event gives, and two turns may
 * write the same id a little differently (case, brackets around a message id, a stray space),
 * so the differences that carry no meaning are taken out here.
 */
export function normalKey(text: unknown): string {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}:._@/+=-]/gu, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 200)
}

function parse<T>(json: string | null): T | null {
  if (!json) return null
  try {
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

// --- where an item came from: private, and how a replay is recognised --------------------------------

/** What is known about the event a turn is handling. */
export type Origin = {
  /** The kind of wake: hook, source, chat, routine ... Empty when there is no event (code calling directly). */
  wake: string
  /** The hook's or source's name. */
  name: string
  event: number | null
  /** A fingerprint of the outside event's own content, when it has one: the same event delivered again has the same one. */
  hash: string | null
  /** The ids of the source items the event carried. */
  items: string[]
  /** When the event happened, as far as code can tell. */
  at: number | null
}

/** What an item remembers of the events behind it. Never shown outside this home. */
type Trail = { wake: string; name: string; event: number | null; items: string[]; /** fingerprint -> the event that brought it */ seen: Record<string, number | null> }

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

/** Read what code can know about the event a turn is handling, with no help from the model. */
export function originOf(assistant: Assistant, eventId: number | null): Origin {
  const none: Origin = { wake: '', name: '', event: eventId, hash: null, items: [], at: null }
  const event = eventId === null ? undefined : assistant.store.event(eventId)
  if (!event) return none
  const body = parse<{ name?: unknown; title?: unknown; text?: unknown; items?: { id?: unknown; at?: unknown }[] }>(event.body) ?? {}
  const name = typeof body.name === 'string' ? body.name : typeof body.title === 'string' ? body.title : ''
  const list = Array.isArray(body.items) ? body.items : []
  const items = list.map((item) => String(item?.id ?? '')).filter(Boolean).slice(0, 50)
  const times = list.map((item) => item?.at).filter((at): at is number => typeof at === 'number' && Number.isFinite(at))
  let hash: string | null = null
  if (event.kind === 'hook' && typeof body.text === 'string') hash = sha(`hook\n${name}\n${body.text}`)
  else if (event.kind === 'source' && items.length) hash = sha(`source\n${name}\n${[...items].sort().join('\n')}`)
  return { wake: event.kind, name, event: event.id, hash, items, at: times.length ? Math.max(...times) : event.created }
}

function trailWith(row: PreparedRow | undefined, origin: Origin): string {
  const before = (row && parse<Trail>(row.source)) ?? { wake: '', name: '', event: null, items: [], seen: {} }
  const seen = { ...(before.seen ?? {}) }
  if (origin.hash) seen[origin.hash] = origin.event
  // The newest thirty fingerprints are plenty: a replay comes soon after the event, or never.
  const kept = Object.fromEntries(Object.entries(seen).slice(-30))
  const trail: Trail = origin.wake ? { wake: origin.wake, name: origin.name, event: origin.event, items: origin.items, seen: kept } : { ...before, seen: kept }
  return JSON.stringify(trail)
}

/** True when this exact outside event was already applied to the item by an earlier wake. A retry of the same wake is not a replay. */
function replayed(row: PreparedRow, origin: Origin): boolean {
  if (!origin.hash) return false
  const seen = parse<Trail>(row.source)?.seen ?? {}
  return origin.hash in seen && seen[origin.hash] !== origin.event
}

/** Items that an earlier delivery of this same event led to. */
function fromSameEvent(store: Store, origin: Origin): PreparedRow[] {
  if (!origin.hash) return []
  return store.all<PreparedRow>('SELECT * FROM prepared WHERE instr(source, ?) > 0 ORDER BY id', origin.hash).filter((row) => replayed(row, origin))
}

// --- which files may be suggested ---------------------------------------------------------------------

const expandHome = (path: string) => (path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
const real = (path: string): string | undefined => {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep)

/** The folders a suggested file may come from: the workspace, the folders the owner's areas name, and any the settings add. */
export function suggestionFolders(assistant: Assistant): string[] {
  const { paths, config } = assistant
  return [paths.workspace, ...loadAreas(paths).flatMap((area) => area.paths), ...preparedSettings(config).folders.map((f) => resolve(expandHome(f)))]
}

/**
 * A suggestion as it is stored, or an error that tells the model what to do instead. A path
 * must name something that exists (a model can misremember a path), and must lie in a folder
 * the owner opened to the assistant: two files with the same name can sit in different places,
 * and only the one in an opened folder is a candidate. Links are followed first, so a link
 * inside the workspace cannot point the suggestion somewhere else.
 */
function checkSuggestion(assistant: Assistant, raw: unknown): Suggestion | null {
  if (raw === undefined || raw === null) return null
  const given = raw as { label?: unknown; path?: unknown; reason?: unknown }
  const label = oneLine(given.label, 200)
  const reason = oneLine(given.reason, 600)
  if (!label || !reason) throw Error('A suggestion needs a label and a reason: say what you suggest and why it is the right one.')
  if (given.path === undefined || given.path === null || given.path === '') return { label, reason }
  const named = oneLine(given.path, 1000)
  const path = resolve(assistant.paths.workspace, expandHome(named))
  const actual = real(path)
  if (!actual) throw Error(`There is nothing at ${named}. Look first, and suggest only a file you have seen.`)
  const context = assistant.policyContext()
  if (context.protected.some((p) => inside(actual, real(p) ?? p))) throw Error(`${named} is one of your own rules or keys, and cannot be suggested.`)
  const folders = suggestionFolders(assistant)
  if (!folders.some((folder) => inside(actual, real(folder) ?? folder)))
    throw Error(`${named} is outside the folders ${assistant.config.owner} opened to you, so it cannot be suggested. A suggested file must be in one of: ${folders.join(', ')}. If the same file exists there, suggest that one.`)
  return { label, path, reason }
}

// --- reading -----------------------------------------------------------------------------------------

const byId = (store: Store, id: number) => table(store).get<PreparedRow>('SELECT * FROM prepared WHERE id=?', id)
const byKey = (store: Store, key: string) => table(store).get<PreparedRow>('SELECT * FROM prepared WHERE key=?', key)

/** The item for a matter, open or closed, or undefined. For another part that wants to know what stands under a key. */
export function preparedFor(assistant: Assistant, key: string): PreparedRow | undefined {
  return byKey(assistant.store, normalKey(key))
}

export function preparedById(assistant: Assistant, id: number): PreparedRow | undefined {
  return Number.isInteger(id) ? byId(assistant.store, id) : undefined
}

/** "open": what waits for the owner, newest change first. "all": those, then the closed ones. Or one status. */
export function listPrepared(assistant: Assistant, which: 'open' | 'all' | Status = 'open'): PreparedRow[] {
  const store = table(assistant.store)
  if (which === 'all') return store.all<PreparedRow>("SELECT * FROM prepared ORDER BY (status='ready') DESC, updated DESC, id DESC LIMIT 300")
  return store.all<PreparedRow>('SELECT * FROM prepared WHERE status=? ORDER BY updated DESC, id DESC LIMIT 300', which === 'open' ? 'ready' : which)
}

/** For the badge: how many wait, and how many of those have a newer version the owner has not looked at. */
export function preparedCounts(assistant: Assistant): { open: number; updated: number } {
  const row = table(assistant.store).get<{ open: number; updated: number }>(
    "SELECT COUNT(*) open, COALESCE(SUM(pending_update IS NOT NULL OR (revision > 1 AND revision > seen)), 0) updated FROM prepared WHERE status='ready'",
  )
  return { open: row?.open ?? 0, updated: row?.updated ?? 0 }
}

/** What the owner's screens are given. The private trail (`source`) is deliberately not in it. */
export type PreparedView = {
  id: number
  key: string
  kind: Kind
  title: string
  why: string
  about: string
  /** The text to show: the owner's when they edited, else the assistant's. */
  draft: string
  suggestion: Suggestion | null
  status: Status
  revision: number
  /** The owner has edited the draft, so the assistant no longer changes it. */
  edited: boolean
  /** A newer version from the assistant, waiting for "take the update" or "keep mine". */
  update: { draft: string; suggestion: Suggestion | null; note: string; at: number } | null
  /** What changed in the version shown, when it is not the first. */
  changeNote: string | null
  /** A turn that wrote it had read outside content. */
  outside: boolean
  /** The owner has looked at this revision. */
  seen: boolean
  created: number
  updated: number
  eventAt: number
  closedReason: string | null
}

export function viewOf(row: PreparedRow): PreparedView {
  const pending = parse<PendingUpdate>(row.pending_update)
  return {
    id: row.id,
    key: row.key,
    kind: row.kind,
    title: row.title,
    why: row.why,
    about: row.about,
    draft: row.owner_draft ?? row.draft,
    suggestion: parse<Suggestion>(row.suggestion),
    status: row.status,
    revision: row.revision,
    edited: row.owner_draft !== null,
    update: pending ? { draft: pending.draft, suggestion: pending.suggestion ?? null, note: pending.note, at: pending.at } : null,
    changeNote: row.change_note,
    outside: !!row.tainted,
    seen: row.seen >= row.revision,
    created: row.created,
    updated: row.updated,
    eventAt: row.event_at,
    closedReason: row.closed_reason,
  }
}

// --- the assistant's side: create, update, withdraw ---------------------------------------------------

export type PrepareInput = {
  key: string
  kind: string
  title: string
  why: string
  about?: string
  draft: string
  suggestion?: unknown
  /** What changed, for an update. One plain sentence for the owner. */
  change?: string
  /** When the outside event happened, when the caller knows. Left out: the time of the wake. */
  eventAt?: number
  /** Bring a closed matter back. Only honoured for an event newer than the closing, and with `change` as the reason. */
  reopen?: boolean
}
export type PrepareContext = {
  /** The turn had read outside content. */
  tainted?: boolean
  /** The event the turn is handling. Left out: nothing is known about where this came from. */
  origin?: Origin
  lane?: string
}
export type Outcome = {
  what: 'created' | 'updated' | 'waiting' | 'reopened' | 'unchanged' | 'handled' | 'older' | 'seen'
  /** What happened, in words for the model. */
  text: string
  item?: PreparedRow
}

const closedHow = (row: PreparedRow, tz: string) => `${row.status}${row.closed_reason ? ` (${row.closed_reason})` : ''}${row.closed ? ` on ${localStamp(row.closed, tz)}` : ''}`

/**
 * Create the item for a matter, or update the one that exists. Returns what happened in words.
 * Throws, with a sentence the model can act on, when the input is not usable or the list is full.
 * Everything that decides between "new", "update", "leave alone" and "already handled" is here.
 */
export function prepare(assistant: Assistant, input: PrepareInput, ctx: PrepareContext = {}): Outcome {
  const { clock, config } = assistant
  const store = table(assistant.store)
  const settings = preparedSettings(config)
  const owner = config.owner
  const tz = config.timezone
  if (!settings.enabled) throw Error('Prepared work is switched off in the settings.')
  const now = clock.now()

  const key = normalKey(input.key)
  if (!key) throw Error('Give a key: a stable name for the matter, such as source:mail:<thread id>.')
  if (!(KINDS as readonly string[]).includes(input.kind)) throw Error(`kind is one of: ${KINDS.join(', ')}.`)
  const kind = input.kind as Kind
  const title = oneLine(input.title, 160)
  const why = oneLine(input.why, 600)
  const about = oneLine(input.about, 200)
  const draft = bodyText(input.draft)
  if (!title || !why) throw Error(`Give a title, and say why this is worth ${owner}'s time.`)
  if (!draft) throw Error('Give the draft: the text you prepared.')
  if (draft.length > DRAFT_MAX) throw Error(`The draft is ${draft.length} characters and ${DRAFT_MAX} is the most. Shorten it, or write the long version to a file in your workspace and suggest that file.`)
  const suggestion = checkSuggestion(assistant, input.suggestion)
  const suggestionJson = suggestion ? JSON.stringify(suggestion) : null
  const change = oneLine(input.change, 400)
  const origin = ctx.origin ?? originOf(assistant, null)
  // An event cannot be from the future. Without this cap, a date in outside text could outrank everything after it.
  const eventAt = Math.min(input.eventAt !== undefined && Number.isFinite(input.eventAt) ? input.eventAt : (origin.at ?? now), now)
  const tainted = ctx.tainted ? 1 : 0
  const full = () => {
    const open = store.get<{ n: number }>("SELECT COUNT(*) n FROM prepared WHERE status='ready'")!.n
    if (open >= settings.maxOpen) throw Error(`${open} items are already waiting for ${owner}, and ${settings.maxOpen} is the most. Withdraw one that no longer matters (prepared_withdraw) before you add another.`)
  }

  const row = byKey(store, key)

  // --- a matter with no item yet ---
  if (!row) {
    // The same event delivered a second time, with the key derived differently, must not become a second item.
    const earlier = fromSameEvent(store, origin)
    if (earlier.length)
      return {
        what: 'seen',
        text: `already seen, nothing done: this same event arrived before and led to ${earlier.map((r) => `#${r.id} (key ${r.key}, ${r.status})`).join(', ')}. If something about it really changed, call prepare with that key.`,
        item: earlier[0],
      }
    full()
    const made = store.run(
      'INSERT INTO prepared(key,kind,title,why,about,source,draft,suggestion,tainted,event_at,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO NOTHING',
      key,
      kind,
      title,
      why,
      about,
      trailWith(undefined, origin),
      draft,
      suggestionJson,
      tainted,
      eventAt,
      now,
      now,
    )
    const item = byKey(store, key)!
    if (made.changes) {
      store.log('prepared', `Ready for you: "${title}"`, origin.event)
      announce(assistant, item, word(assistant, 'new', { title }), ctx.lane, origin.event)
      assistant.changed('prepared')
    }
    return { what: 'created', text: `created: #${item.id} is in Ready for ${owner}. Nothing was sent, and ${owner} was not interrupted.`, item }
  }

  // --- a matter that was closed: never resurrect ---
  if (row.status !== 'ready') {
    const handled = (more: string): Outcome => ({ what: 'handled', text: `already handled, nothing done: #${row.id} was ${closedHow(row, tz)}. ${more}`, item: row })
    if (replayed(row, origin)) return handled('This is the same event again, so there is nothing new to prepare.')
    if (!input.reopen || !change) return handled('Leave it, unless a new request has arrived on the same matter since then: in that case call prepare again with reopen: true and the reason in change.')
    if (eventAt <= (row.closed ?? row.updated)) return handled(`It can only be reopened for something that happened after that, and this is from ${localStamp(eventAt, tz)}.`)
    full()
    store.run(
      "UPDATE prepared SET status='ready', kind=?, title=?, why=?, about=?, source=?, draft=?, owner_draft=NULL, suggestion=?, revision=revision+1, change_note=?, pending_update=NULL, tainted=MAX(tainted,?), event_at=?, updated=?, closed=NULL, closed_reason=NULL WHERE id=?",
      kind,
      title,
      why,
      about,
      trailWith(row, origin),
      draft,
      suggestionJson,
      change,
      tainted,
      eventAt,
      now,
      row.id,
    )
    store.log('prepared', `Ready for you again: "${title}"`, origin.event)
    const item = byId(store, row.id)!
    announce(assistant, item, word(assistant, 'again', { title }), ctx.lane, origin.event)
    assistant.changed('prepared')
    return { what: 'reopened', text: `reopened: #${row.id} is in Ready for ${owner} again, with your reason. Nothing was sent.`, item }
  }

  // --- an open item ---
  if (replayed(row, origin)) return { what: 'seen', text: `ignored: this same event was already applied to #${row.id}. Nothing changed.`, item: row }
  if (eventAt < row.event_at) return { what: 'older', text: `ignored: older than what is there. #${row.id} already reflects an event from ${localStamp(row.event_at, tz)}, and this one is from ${localStamp(eventAt, tz)}.`, item: row }

  // The newest version the assistant has written is the one waiting for the owner, when there is one.
  const pending = parse<PendingUpdate>(row.pending_update)
  const latest = pending ? { draft: pending.draft, suggestion: pending.suggestion ? JSON.stringify(pending.suggestion) : null, title: pending.title, why: pending.why } : { draft: row.draft, suggestion: row.suggestion, title: row.title, why: row.why }
  if (latest.draft === draft && latest.suggestion === suggestionJson && latest.title === title && latest.why === why) {
    // Nothing new to show. The event is still remembered, so a later replay of it is recognised.
    store.run('UPDATE prepared SET source=?, event_at=?, tainted=MAX(tainted,?) WHERE id=?', trailWith(row, origin), eventAt, tainted, row.id)
    return { what: 'unchanged', text: `nothing changed: #${row.id} already says this.`, item: byId(store, row.id) }
  }
  if (!change) throw Error(`#${row.id} already exists for this matter, and this would change it. Say what changed in "change", in one plain sentence for ${owner}, and call prepare again.`)

  if (row.owner_draft !== null) {
    // The owner's text is theirs. The new version waits beside it until they choose.
    const waiting: PendingUpdate = { draft, suggestion, note: change, at: now, title, why }
    store.run('UPDATE prepared SET pending_update=?, source=?, revision=revision+1, tainted=MAX(tainted,?), event_at=?, updated=? WHERE id=?', JSON.stringify(waiting), trailWith(row, origin), tainted, eventAt, now, row.id)
    store.log('prepared', `A newer version is waiting: "${row.title}"`, origin.event)
    const item = byId(store, row.id)!
    announce(assistant, item, word(assistant, 'newer-waiting', { title: row.title }), ctx.lane, origin.event)
    assistant.changed('prepared')
    return { what: 'waiting', text: `kept the owner's edits; your version is waiting for them. ${owner} chooses whether to take it. Their text was not touched.`, item }
  }

  store.run(
    'UPDATE prepared SET kind=?, title=?, why=?, about=?, source=?, draft=?, suggestion=?, revision=revision+1, change_note=?, tainted=MAX(tainted,?), event_at=?, updated=? WHERE id=?',
    kind,
    title,
    why,
    about,
    trailWith(row, origin),
    draft,
    suggestionJson,
    change,
    tainted,
    eventAt,
    now,
    row.id,
  )
  store.log('prepared', `Updated in Ready for you: "${title}"`, origin.event)
  const item = byId(store, row.id)!
  announce(assistant, item, word(assistant, 'updated', { title }), ctx.lane, origin.event)
  assistant.changed('prepared')
  return { what: 'updated', text: `updated: draft refreshed (#${row.id}, revision ${item.revision}). The item now says what changed. Nothing was sent.`, item }
}

/**
 * With notify "each", a new or changed item is announced through the assistant's ordinary
 * notify path, so quiet hours and the daily limit apply. The message carries the title and
 * nothing else. In chat the owner is present and the model's own reply tells them.
 */
function announce(assistant: Assistant, item: PreparedRow, text: string, lane = 'background', event: number | null = null) {
  if (preparedSettings(assistant.config).notify !== 'each' || lane === 'chat') return
  assistant.deliver(text, 'low', event, lane)
  assistant.store.run('UPDATE prepared SET told=revision WHERE id=?', item.id)
}

export type Result = { ok: boolean; text: string; item?: PreparedRow }

function close(assistant: Assistant, row: PreparedRow, status: Exclude<Status, 'ready'>, reason: string): PreparedRow {
  const now = assistant.clock.now()
  assistant.store.run('UPDATE prepared SET status=?, closed=?, closed_reason=?, updated=? WHERE id=?', status, now, reason, now, row.id)
  assistant.changed('prepared')
  return byId(assistant.store, row.id)!
}

/**
 * Close an item because the matter is handled or no longer applies. Plain code, no model call:
 * the model's tool ends here, and so can a source or another part (a mail source that sees the
 * owner's own reply in the thread, say). The item stays as a tombstone, so the same event
 * arriving again does not bring it back.
 */
export function withdrawPrepared(assistant: Assistant, key: string, reason: string): Result {
  const row = byKey(assistant.store, normalKey(key))
  if (!row) return { ok: false, text: `Nothing is prepared under the key "${normalKey(key)}".` }
  if (row.status !== 'ready') return { ok: false, text: `#${row.id} was already ${closedHow(row, assistant.config.timezone)}.`, item: row }
  const item = close(assistant, row, 'withdrawn', oneLine(reason, 300) || 'no longer applies')
  assistant.store.log('prepared', `Withdrawn from Ready for you: "${row.title}"`)
  return { ok: true, text: `Withdrawn: #${row.id} no longer waits for ${assistant.config.owner}.`, item }
}

/** Withdraw what nobody touched for the configured number of days. Quiet: no message, one activity line each. */
export function expirePrepared(assistant: Assistant, now = assistant.clock.now()): number {
  const days = preparedSettings(assistant.config).expireDays
  if (!days) return 0
  const stale = table(assistant.store).all<PreparedRow>("SELECT * FROM prepared WHERE status='ready' AND updated<?", now - days * DAY)
  for (const row of stale) {
    close(assistant, row, 'withdrawn', `untouched for ${days} days`)
    assistant.store.log('prepared', `Withdrawn after ${days} days untouched: "${row.title}"`)
  }
  return stale.length
}

/** After a message that mentioned what is waiting: those revisions count as told. */
export function markTold(assistant: Assistant) {
  table(assistant.store).run("UPDATE prepared SET told=revision WHERE status='ready'")
}

// --- the owner's side ---------------------------------------------------------------------------------

/**
 * The owner saves their own text for a draft. From then on the assistant never changes it.
 * `revision` is the version they were editing from: if the assistant wrote a newer one in
 * between, the owner's text is kept and the assistant's newer version is set aside as an
 * update to look at, so neither is lost.
 */
export function editPrepared(assistant: Assistant, id: number, text: unknown, revision?: number): Result {
  const { store, clock } = assistant
  const row = preparedById(assistant, id)
  if (!row) return { ok: false, text: word(assistant, 'no-item') }
  if (row.status !== 'ready') return { ok: false, text: word(assistant, 'closed', { status: row.status }), item: row }
  const draft = bodyText(text)
  if (!draft) return { ok: false, text: word(assistant, 'empty'), item: row }
  if (draft.length > DRAFT_MAX) return { ok: false, text: word(assistant, 'too-long', { length: draft.length, most: DRAFT_MAX }), item: row }
  const now = clock.now()
  const crossed = row.owner_draft === null && row.pending_update === null && revision !== undefined && Number.isFinite(revision) && revision < row.revision
  const aside: PendingUpdate | null = crossed ? { draft: row.draft, suggestion: parse<Suggestion>(row.suggestion), note: row.change_note ?? 'The assistant updated its draft while you were editing.', at: now, title: row.title, why: row.why } : null
  if (aside) store.run('UPDATE prepared SET owner_draft=?, pending_update=?, seen=revision, updated=? WHERE id=?', draft, JSON.stringify(aside), now, row.id)
  else store.run('UPDATE prepared SET owner_draft=?, seen=revision, updated=? WHERE id=?', draft, now, row.id)
  assistant.changed('prepared')
  return {
    ok: true,
    text: word(assistant, aside ? 'saved-crossed' : 'saved'),
    item: byId(store, row.id),
  }
}

export const ACTIONS = ['done', 'dismiss', 'take-update', 'keep-mine', 'do', 'seen'] as const
export type Action = (typeof ACTIONS)[number]

/** The owner's verdict goes where the verdicts on ideas go, so the evening reflection and the sweep learn from both. Title only. */
function taste(assistant: Assistant, row: PreparedRow, verdict: 'do it' | 'no' | 'less like this', note: string) {
  appendLine(join(assistant.paths.state, 'taste', 'pitches.jsonl'), {
    kind: 'verdict',
    at: new Date(assistant.clock.now()).toISOString(),
    from: 'prepared',
    prepared: row.id,
    title: `Prepared work: ${row.title}`,
    verdict,
    note: note || undefined,
  })
}

/** The owner presses a button on an item. */
export function actOnPrepared(assistant: Assistant, id: number, action: Action, more: { note?: string; less?: boolean } = {}): Result {
  const { store, clock, config } = assistant
  const row = preparedById(assistant, id)
  if (!row) return { ok: false, text: word(assistant, 'no-item') }
  if (row.status !== 'ready') return { ok: false, text: word(assistant, 'closed', { status: row.status }), item: row }
  const note = oneLine(more.note, 500)
  const now = clock.now()

  if (action === 'seen') {
    // Looking is not touching: the expiry clock is left alone.
    if (row.seen < row.revision) {
      store.run('UPDATE prepared SET seen=revision WHERE id=?', row.id)
      assistant.changed('prepared')
    }
    return { ok: true, text: word(assistant, 'noted'), item: byId(store, row.id) }
  }
  if (action === 'done') {
    const item = close(assistant, row, 'done', note ? `you handled it: ${note}` : 'you handled it')
    store.log('prepared', `Handled by you: "${row.title}"`)
    return { ok: true, text: word(assistant, 'handled'), item }
  }
  if (action === 'dismiss') {
    const item = close(assistant, row, 'dismissed', `${more.less ? 'less like this' : 'not useful'}${note ? `: ${note}` : ''}`)
    taste(assistant, row, more.less ? 'less like this' : 'no', note)
    store.log('prepared', `Dismissed: "${row.title}"${more.less ? ' (less like this)' : ''}`)
    return { ok: true, text: word(assistant, more.less ? 'dismissed-less' : 'dismissed'), item }
  }
  if (action === 'take-update' || action === 'keep-mine') {
    const pending = parse<PendingUpdate>(row.pending_update)
    if (!pending) return { ok: false, text: word(assistant, 'no-update'), item: row }
    if (action === 'keep-mine') {
      store.run('UPDATE prepared SET pending_update=NULL, seen=revision, updated=? WHERE id=?', now, row.id)
      assistant.changed('prepared')
      return { ok: true, text: word(assistant, 'kept-mine'), item: byId(store, row.id) }
    }
    store.run(
      'UPDATE prepared SET draft=?, owner_draft=NULL, suggestion=?, title=?, why=?, change_note=?, pending_update=NULL, seen=revision, updated=? WHERE id=?',
      pending.draft,
      pending.suggestion ? JSON.stringify(pending.suggestion) : null,
      pending.title || row.title,
      pending.why || row.why,
      pending.note,
      now,
      row.id,
    )
    assistant.changed('prepared')
    return { ok: true, text: word(assistant, 'took-update'), item: byId(store, row.id) }
  }
  // "do": hand the item to an ordinary turn. This part sends nothing itself: the turn runs under
  // the usual rules, and starts out distrusting when the item was prepared from outside content.
  taste(assistant, row, 'do it', note)
  const event = assistant.enqueue('prepared', preparedSettings(config).lane, { item: row.id, title: row.title, note })
  const item = close(assistant, row, 'done', `you said do it (#${event})`)
  store.log('prepared', `You said do it: "${row.title}"`, event)
  return { ok: true, text: word(assistant, 'on-it', { event }), item }
}
