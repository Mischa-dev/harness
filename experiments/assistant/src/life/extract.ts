// Learning the life model from the conversation. A question to a model with no tools
// (assistant.ask) reads the messages since the last time, numbered, and answers with proposed
// updates in one strict JSON shape (prompts/life-extract.md says the shape). Code then checks
// every item and applies the ones that pass, under the same trust rule as everything else:
//
//   - Each item must cite the number of a message it was given ("from"). That message decides
//     the source: the owner's own words are "said"; the assistant's are "assistant"; anything
//     from a turn that read outside text (mail, web, a webhook) is "outside", which may add
//     facts marked as such and never replaces or removes what the owner said. An item without
//     a valid citation is dropped, so outside text cannot pass itself off as the owner's.
//   - Anything less sure than settings.life.minConfidence is dropped.
//   - Anything the owner marked wrong is dropped (and the reading model is shown that list).
//   - An answer that is not JSON, or an item of the wrong shape, is reported and dropped; it
//     never stops the rest, and never throws.
//
// It runs after the evening reflection (settings.life.afterReflection) and, when switched on,
// after every chat turn (settings.life.afterChat). The store remembers the last message read
// ("life:read-through"), so a message is read once.

import type { Assistant } from '../assistant.ts'
import { localDay, localStamp } from '../clock.ts'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import type { MessageRow } from '../store.ts'
import { begin, finish } from './book.ts'
import { parseDue } from './mirror.ts'
import { addContact, activeThings, clean, ensureThing, FIELDS, putCommitment, putFact, tables, thingById, wrongList, type Kind, type Provenance } from './model.ts'
import { lifeSettings } from './settings.ts'

export const READ_THROUGH = 'life:read-through'

// --- the shape -------------------------------------------------------------------------------------

const LISTS: Record<string, Kind> = { people: 'person', projects: 'project', places: 'place', preferences: 'preference', facts: 'fact' }
const MAX_ITEMS = 100

export type ThingItem = { kind: Kind; name: string; fields: { field: string; value: string }[]; talked: boolean; from: number; confidence: number }
export type PromiseItem = { direction: 'mine' | 'theirs'; person: string; what: string; due?: string; done: boolean; from: number; confidence: number }
export type Proposal = { things: ThingItem[]; commitments: PromiseItem[] }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isText = (v: unknown, max = 400): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const DUE = /^\d{4}-\d{2}-\d{2}( \d{1,2}:\d{2})?$/

/**
 * Read the model's answer. Anything other than one JSON object (alone, or alone in a ```json
 * block) is refused whole. Inside it, each item is checked on its own: one of the wrong shape is
 * listed in problems and left out.
 */
export function readProposal(text: string, owner: string): { ok: boolean; proposal: Proposal; problems: string[] } {
  const proposal: Proposal = { things: [], commitments: [] }
  const problems: string[] = []
  const trimmed = text.trim()
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed)
  let data: unknown
  try {
    data = JSON.parse(fenced ? fenced[1]! : trimmed)
  } catch {
    return { ok: false, proposal, problems: ['The answer is not JSON.'] }
  }
  if (!isObject(data)) return { ok: false, proposal, problems: ['The answer is not a JSON object.'] }
  let count = 0
  for (const [key, list] of Object.entries(data)) {
    if (key !== 'commitments' && !LISTS[key]) {
      problems.push(`Unknown list "${key}".`)
      continue
    }
    if (!Array.isArray(list)) {
      problems.push(`"${key}" is not a list.`)
      continue
    }
    for (const [i, item] of list.entries()) {
      if (++count > MAX_ITEMS) {
        problems.push(`More than ${MAX_ITEMS} items: the rest are left out.`)
        break
      }
      const where = `${key}[${i}]`
      const read = key === 'commitments' ? readPromise(item, owner) : readThing(item, LISTS[key]!)
      if (typeof read === 'string') problems.push(`${where}: ${read}`)
      else if ('direction' in read) proposal.commitments.push(read)
      else proposal.things.push(read)
    }
  }
  return { ok: true, proposal, problems }
}

function common(item: Record<string, unknown>): { from: number; confidence: number } | string {
  if (!Number.isInteger(item.from)) return 'has no "from" (the number of the message it comes from).'
  const confidence = item.confidence ?? 0.8
  if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) return '"confidence" must be a number from 0 to 1.'
  return { from: item.from as number, confidence }
}

function readThing(item: unknown, kind: Kind): ThingItem | string {
  if (!isObject(item)) return 'is not an object.'
  const allowed = new Set(['name', 'from', 'confidence', ...FIELDS[kind].single, ...FIELDS[kind].many, ...(kind === 'person' ? ['talked'] : [])])
  const unknown = Object.keys(item).filter((k) => !allowed.has(k))
  if (unknown.length) return `unknown key${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')}.`
  if (!isText(item.name, 120)) return '"name" must be a short text.'
  const base = common(item)
  if (typeof base === 'string') return base
  const fields: ThingItem['fields'] = []
  for (const field of FIELDS[kind].single) {
    if (item[field] === undefined) continue
    if (!isText(item[field])) return `"${field}" must be a text.`
    fields.push({ field, value: item[field] as string })
  }
  for (const field of FIELDS[kind].many) {
    if (item[field] === undefined) continue
    const values = item[field]
    if (!Array.isArray(values) || !values.every((v) => isText(v))) return `"${field}" must be a list of texts.`
    for (const value of values as string[]) fields.push({ field, value })
  }
  if (item.talked !== undefined && typeof item.talked !== 'boolean') return '"talked" must be true or false.'
  return { kind, name: (item.name as string).trim(), fields, talked: item.talked === true, ...base }
}

function readPromise(item: unknown, owner: string): PromiseItem | string {
  if (!isObject(item)) return 'is not an object.'
  const unknown = Object.keys(item).filter((k) => !['by', 'to', 'what', 'due', 'done', 'from', 'confidence'].includes(k))
  if (unknown.length) return `unknown key${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')}.`
  if (!isText(item.by, 120) || !isText(item.to, 120)) return '"by" and "to" must be texts: "owner", or a name.'
  if (!isText(item.what, 300)) return '"what" must be a short text.'
  if (item.due !== undefined && (typeof item.due !== 'string' || !DUE.test(item.due))) return '"due" must be YYYY-MM-DD or YYYY-MM-DD HH:MM.'
  if (item.done !== undefined && typeof item.done !== 'boolean') return '"done" must be true or false.'
  const base = common(item)
  if (typeof base === 'string') return base
  const isOwner = (who: string) => ['owner', owner.toLowerCase()].includes(who.trim().toLowerCase())
  const by = item.by as string
  const to = item.to as string
  if (isOwner(by) === isOwner(to)) return 'one of "by" and "to" must be the owner, and the other someone else.'
  return { direction: isOwner(by) ? 'mine' : 'theirs', person: (isOwner(by) ? to : by).trim(), what: (item.what as string).trim(), ...(item.due ? { due: item.due as string } : {}), done: item.done === true, ...base }
}

// --- applying ----------------------------------------------------------------------------------------

export type Applied = { applied: number; unchanged: number; dropped: string[] }

/**
 * Apply a checked proposal. `cites` says, for each message number the model was given, where that
 * message came from; an item citing any other number is dropped.
 */
export function applyProposal(a: Assistant, proposal: Proposal, cites: Map<number, Provenance>): Applied {
  const { store, config } = a
  const s = lifeSettings(config)
  const now = a.clock.now()
  const out: Applied = { applied: 0, unchanged: 0, dropped: [] }
  const source = (item: { from: number; confidence: number }, what: string): Provenance | undefined => {
    const cited = cites.get(item.from)
    if (!cited) return void out.dropped.push(`${what}: cites message ${item.from}, which it was not given.`)
    if (item.confidence < s.minConfidence) return void out.dropped.push(`${what}: only ${item.confidence} sure.`)
    if (cited.source === 'outside' && !s.outsideFacts) return void out.dropped.push(`${what}: from outside text, which is switched off.`)
    return { ...cited, confidence: item.confidence }
  }
  begin(a)
  try {
    store.tx(() => {
      for (const item of proposal.things) {
        const p = source(item, `${item.kind} "${clean(item.name, 60)}"`)
        if (!p) continue
        const thing = ensureThing(store, now, item.kind, item.name, p)
        for (const { field, value } of item.fields) {
          const outcome = putFact(store, now, thingById(store, thing.id)!, field, value, p)
          if (outcome === 'added' || outcome === 'replaced' || outcome === 'raised') out.applied++
          else if (outcome === 'same') out.unchanged++
          else out.dropped.push(`${thing.name} ${field} "${clean(value, 60)}": ${outcome === 'wrong' ? 'marked wrong before' : outcome === 'kept' ? 'a more trusted source said otherwise' : 'empty'}.`)
        }
        if (item.talked && item.kind === 'person' && addContact(store, thingById(store, thing.id)!, p.at, '', p)) out.applied++
      }
      for (const item of proposal.commitments) {
        const p = source(item, `promise "${clean(item.what, 60)}"`)
        if (!p) continue
        const due = item.due ? parseDue(item.due, config.timezone, s.dateOnlyTime) : undefined
        const made = putCommitment(store, now, { direction: item.direction, person: item.person, what: item.what, due: due ?? null, done: item.done }, p)
        if (made.outcome === 'added' || made.outcome === 'changed') out.applied++
        else if (made.outcome === 'same') out.unchanged++
        else out.dropped.push(`promise "${clean(item.what, 60)}": ${made.outcome === 'wrong' ? 'marked wrong before' : made.outcome === 'kept' ? 'a more trusted source said otherwise' : 'empty'}.`)
      }
    })
  } finally {
    finish(a)
  }
  return out
}

// --- the reading ---------------------------------------------------------------------------------------

export type Ask = (profile: string, system: string, prompt: string) => Promise<string>

/** The profile that reads: the setting, else "cheap" when there is one, else the background lane's. */
export function readerProfile(a: Assistant): string {
  const s = lifeSettings(a.config)
  if (s.profile && a.config.profiles[s.profile]) return s.profile
  if (a.config.profiles.cheap) return 'cheap'
  return a.config.lanes.background?.profile ?? 'main'
}

type Bodied = { id: number; body: string; tainted: number }

/** The messages to read, numbered, and where each came from. */
export function messagesToRead(a: Assistant, since: number): { lines: string[]; cites: Map<number, Provenance>; last: number; fromOwner: boolean } {
  const { store, config } = a
  const s = lifeSettings(config)
  const through = +(store.kv(READ_THROUGH) ?? 0)
  const rows = store.all<MessageRow>("SELECT * FROM messages WHERE id>? AND created>=? AND role!='note' ORDER BY id", through, since)
  const events = new Map<number, Bodied>()
  const eventOf = (id: number | null) => {
    if (id === null) return undefined
    if (!events.has(id)) {
      const row = store.get<Bodied>('SELECT id, body, tainted FROM events WHERE id=?', id)
      if (row) events.set(id, row)
    }
    return events.get(id)
  }
  const cites = new Map<number, Provenance>()
  const lines: string[] = []
  for (const m of rows) {
    const event = eventOf(m.event)
    let arrivedOutside = false
    try {
      arrivedOutside = !!event && (JSON.parse(event.body) as { tainted?: boolean }).tainted === true
    } catch {
      // Not JSON: nothing says it came from outside.
    }
    // The owner's words are theirs even in a turn that later read a web page; a message that itself arrived from outside is not.
    const outside = m.role === 'user' ? arrivedOutside : !!event?.tainted
    const source = outside ? 'outside' : m.role === 'user' ? 'said' : 'assistant'
    cites.set(m.id, { source, origin: `${m.role === 'user' ? `${config.owner}'s message` : 'its message'} #${m.id}, ${localStamp(m.created, config.timezone)}`, at: m.created, confidence: 1 })
    const who = m.role === 'user' ? config.owner : config.name
    lines.push(`[#${m.id} ${localStamp(m.created, config.timezone)}] ${outside ? '[outside text] ' : ''}${who}: ${m.text.replace(/\s*\n\s*/g, ' / ')}`)
  }
  // The newest are kept when it is too long.
  let total = 0
  let start = lines.length
  while (start > 0 && total + lines[start - 1]!.length + 1 <= s.inputChars) total += lines[--start]!.length + 1
  return { lines: lines.slice(start), cites, last: rows.at(-1)?.id ?? through, fromOwner: rows.some((m) => m.role === 'user') }
}

/**
 * Read the messages since the last reading and apply what the model proposes. Never throws: a
 * failed call or an unusable answer is written to the activity record, and the messages count as
 * read, so a broken answer is not paid for twice.
 */
export async function learnFromMessages(a: Assistant, why: 'reflection' | 'chat', ask: Ask = (profile, system, prompt) => a.ask(profile, system, prompt)): Promise<Applied & { ok: boolean; problems: string[] }> {
  const { store, config, clock, paths } = a
  tables(store)
  const none = { ok: true, applied: 0, unchanged: 0, dropped: [], problems: [] }
  // The reflection reads the day; a chat turn reads the last day at most.
  const since = clock.now() - 26 * 3600_000
  const { lines, cites, last, fromOwner } = messagesToRead(a, since)
  // Nothing the owner said since the last reading: nothing worth a model call.
  if (!fromOwner || !lines.length) {
    store.setKv(READ_THROUGH, String(last))
    return none
  }
  const names = activeThings(store)
    .slice(0, 150)
    .map((t) => `${t.name} (${t.kind})`)
    .join(', ')
  const system = fill(readPrompt(paths, 'life-extract.md'), {
    ...promptValues(config, paths),
    today: localDay(clock.now(), config.timezone),
    known: names || '(nobody yet)',
    wrong: wrongList(store).map((w) => `- ${w}`).join('\n') || '(nothing)',
  })
  let answer: string
  try {
    answer = await ask(readerProfile(a), system, lines.join('\n'))
  } catch (e) {
    store.log('life', `Could not read the ${why === 'reflection' ? 'day' : 'conversation'} for people and promises: ${e instanceof Error ? e.message : String(e)}`)
    return { ...none, ok: false, problems: ['The model call failed.'] }
  }
  store.setKv(READ_THROUGH, String(last))
  const read = readProposal(answer, config.owner)
  if (!read.ok) {
    store.log('life', `Reading the ${why === 'reflection' ? 'day' : 'conversation'} for people and promises gave an answer that could not be used: ${read.problems.join(' ')}`)
    return { ...none, ok: false, problems: read.problems }
  }
  const applied = applyProposal(a, read.proposal, cites)
  const dropped = [...read.problems, ...applied.dropped]
  if (applied.applied || dropped.length)
    store.log('life', `Learned ${applied.applied} thing${applied.applied === 1 ? '' : 's'} about people, projects and promises${dropped.length ? `; left out ${dropped.length}: ${dropped.slice(0, 5).join(' ')}` : ''}.`)
  return { ok: true, ...applied, problems: read.problems }
}
