// The life model's operations: what the tools, the routes, the chat commands and the learning
// call. Each one reads the owner's unread file edits first, makes its change under the trust
// rule (model.ts), then brings the loops and the readable files up to date and tells the
// dashboard. The answers are plain sentences, because the model and the owner read them.
//
// To add an operation: write it here on the same pattern (begin, change, finish), then offer it
// from src/parts/life.ts as a tool, a route or a command.

import type { Assistant } from '../assistant.ts'
import { localDay, localStamp } from '../clock.ts'
import { flush, parseDue, syncIn } from './mirror.ts'
import {
  addContact,
  clean,
  commitmentById,
  dropFact,
  dropThing,
  editCommitment,
  ensureThing,
  factById,
  factsOf,
  fieldsOf,
  findThing,
  hasField,
  isKind,
  KINDS,
  putCommitment,
  putFact,
  RANK,
  rememberWrong,
  renameThing,
  search,
  setCommitmentStatus,
  tables,
  thingById,
  type CommitmentRow,
  type Direction,
  type FactRow,
  type Provenance,
  type Source,
  type ThingRow,
} from './model.ts'
import { syncLoops } from './follow.ts'
import { lifeSettings } from './settings.ts'

/** Read the owner's edits to the files before a change, so the change is made on what they see. */
export function begin(a: Assistant) {
  tables(a.store)
  // An edit of theirs reaches the loops and the screens at once; their file stays as they wrote it.
  if (syncIn(a)) {
    if (syncLoops(a)) a.changed('loops')
    a.changed('life')
  }
}
/** After a change: the loops, the files, and the screens. */
export function finish(a: Assistant) {
  const loops = syncLoops(a)
  flush(a)
  a.changed('life')
  if (loops) a.changed('loops')
}

export const ownerProvenance = (a: Assistant, origin = 'you, on the dashboard'): Provenance => ({ source: 'owner', origin, at: a.clock.now(), confidence: 1 })

// --- noting -----------------------------------------------------------------------------------------

export type NoteInput = {
  kind: string
  name: string
  facts?: { field: string; value: string }[]
  /** "now", or a date or time: when the owner was last in touch with this person. */
  lastContact?: string
  /** For a commitment. */
  direction?: string
  what?: string
  due?: string
  status?: string
  id?: number
}

const OUTSIDE_OFF = 'Facts from outside text are switched off (settings.life.outsideFacts), so nothing was noted. Tell the owner what you read instead, if it matters.'

/** Add or update a thing or a commitment. Returns what happened, in words for the model. */
export function note(a: Assistant, input: NoteInput, p: Provenance): string {
  const s = lifeSettings(a.config)
  if (p.source === 'outside' && !s.outsideFacts) return OUTSIDE_OFF
  begin(a)
  try {
    return input.kind === 'commitment' ? noteCommitment(a, input, p) : noteThing(a, input, p)
  } finally {
    finish(a)
  }
}

function noteThing(a: Assistant, input: NoteInput, p: Provenance): string {
  const { store, config } = a
  const now = a.clock.now()
  if (!isKind(input.kind)) throw Error(`kind is one of: ${[...KINDS, 'commitment'].join(', ')}.`)
  const kind = input.kind
  const name = clean(input.name, 120)
  if (!name) throw Error('Give the name of the person, project, place, preference or fact.')
  const bad = (input.facts ?? []).filter((f) => !hasField(kind, f.field)).map((f) => f.field)
  if (bad.length) throw Error(`A ${kind} has no field ${bad.map((f) => `"${f}"`).join(', ')}. Its fields: ${fieldsOf(kind).join(', ')}.`)
  const existed = !!findThing(store, name, kind)
  const thing = ensureThing(store, now, kind, name, p)
  const said: string[] = [`${existed ? 'Updated' : 'Added'} ${kind} "${thing.name}" (#${thing.id}).`]
  for (const fact of input.facts ?? []) {
    const outcome = putFact(store, now, thingById(store, thing.id)!, fact.field, fact.value, p)
    if (outcome === 'kept') said.push(`Kept the ${fact.field} as it was: what is there came from ${config.owner} or a more trusted source than this.`)
    else if (outcome === 'wrong') said.push(`Did not note "${clean(fact.value, 80)}" as ${fact.field}: ${config.owner} marked it wrong before.`)
    else if (outcome === 'refused') said.push(`Skipped an empty ${fact.field}.`)
  }
  if (input.lastContact) {
    const at = input.lastContact.trim().toLowerCase() === 'now' ? now : parseDue(input.lastContact, config.timezone, lifeSettings(config).dateOnlyTime)
    if (at === undefined) said.push(`Could not read "${input.lastContact}" as a date (use "now" or YYYY-MM-DD), so the last contact is unchanged.`)
    else addContact(store, thingById(store, thing.id)!, Math.min(at, now), '', p)
  }
  return said.join(' ')
}

const DIRECTIONS: Direction[] = ['mine', 'theirs']

function noteCommitment(a: Assistant, input: NoteInput, p: Provenance): string {
  const { store, config } = a
  const now = a.clock.now()
  const s = lifeSettings(config)
  let due: number | null | undefined
  if (input.due !== undefined && input.due !== '') {
    due = parseDue(input.due, config.timezone, s.dateOnlyTime)
    if (due === undefined) throw Error(`Can't read "${input.due}" as a due time. Use YYYY-MM-DD HH:MM, or YYYY-MM-DD.`)
  }
  const status = input.status ?? 'open'
  if (!['open', 'done', 'dropped'].includes(status)) throw Error('status is one of: open, done, dropped.')
  if (input.id !== undefined) {
    const row = commitmentById(store, input.id)
    if (!row || row.status === 'wrong') throw Error(`There is no commitment #${input.id}.`)
    if (RANK[row.source] > RANK[p.source]) return `Commitment #${row.id} came from ${config.owner} or a more trusted source than this turn, so it was left as it is.`
    if (input.what || input.name || due !== undefined) editCommitment(store, now, row, { ...(input.what ? { what: input.what } : {}), ...(input.name ? { person: input.name } : {}), ...(due !== undefined ? { due } : {}) }, p)
    if (status !== row.status) setCommitmentStatus(store, now, commitmentById(store, row.id)!, status as CommitmentRow['status'], p.source)
    return `Commitment #${row.id} is ${status}.`
  }
  const direction = input.direction as Direction
  if (!DIRECTIONS.includes(direction)) throw Error(`direction is "mine" (${config.owner} promised it) or "theirs" (someone promised it to ${config.owner}).`)
  if (!input.what?.trim()) throw Error('Give "what": the thing promised, in a few words.')
  if (status === 'dropped') throw Error('To drop a commitment, give its id.')
  const made = putCommitment(store, now, { direction, person: input.name ?? '', what: input.what, due: due ?? null, done: status === 'done' }, p)
  switch (made.outcome) {
    case 'added':
      return `Commitment #${made.row!.id} noted.`
    case 'changed':
      return `Commitment #${made.row!.id} updated.`
    case 'same':
      return made.row ? `Commitment #${made.row.id} already says that.` : 'Nothing to note: there was no open commitment like it.'
    case 'kept':
      return `Commitment #${made.row!.id} came from ${config.owner} or a more trusted source than this turn, so it was left as it is.`
    case 'wrong':
      return `Not noted: ${config.owner} marked this commitment wrong before.`
    default:
      return 'Nothing noted.'
  }
}

// --- forgetting ---------------------------------------------------------------------------------------

export type ForgetInput = { kind: string; name?: string; field?: string; value?: string; id?: number; wrong?: boolean }

/** Forget a thing, some of its facts, or a commitment. A turn that read outside text may only remove what outside text added. */
export function forget(a: Assistant, input: ForgetInput, by: Source): string {
  const { store, config } = a
  const now = a.clock.now()
  begin(a)
  try {
    if (input.kind === 'commitment') {
      const row = input.id === undefined ? undefined : commitmentById(store, input.id)
      if (!row) throw Error('Give the id of the commitment (life_find shows it).')
      if (!setCommitmentStatus(store, now, row, input.wrong ? 'wrong' : 'dropped', by)) return `Commitment #${row.id} came from ${config.owner} or a more trusted source than this turn, so it was left as it is.`
      return input.wrong ? `Commitment #${row.id} is marked wrong, and will not be learned again.` : `Commitment #${row.id} is dropped.`
    }
    if (!isKind(input.kind)) throw Error(`kind is one of: ${[...KINDS, 'commitment'].join(', ')}.`)
    const thing = input.id !== undefined ? thingById(store, input.id) : findThing(store, input.name ?? '', input.kind)
    if (!thing || thing.status !== 'active') return `There is no ${input.kind} called "${clean(input.name ?? '', 80)}".`
    if (!input.field) {
      if (!dropThing(store, now, thing, by)) return `"${thing.name}" has facts from ${config.owner} or a more trusted source than this turn, so it was kept.`
      return `Forgot ${thing.kind} "${thing.name}".`
    }
    const facts = factsOf(store, thing.id).filter((f) => f.field === input.field && (!input.value || f.value.toLowerCase().includes(input.value.toLowerCase())))
    if (!facts.length) return `"${thing.name}" has no ${input.field}${input.value ? ` like "${clean(input.value, 80)}"` : ''}.`
    let done = 0
    let kept = 0
    for (const fact of facts) {
      if (!dropFact(store, now, fact, by, input.wrong ? 'wrong' : 'forgotten')) {
        kept++
        continue
      }
      done++
      if (input.wrong) rememberWrong(store, thing.kind, thing.key, fact.field, fact.value, `${thing.name}: ${fact.field} "${fact.value}"`, now)
    }
    return `${input.wrong ? 'Marked wrong' : 'Forgot'} ${done} ${input.field} line${done === 1 ? '' : 's'} of "${thing.name}".${kept ? ` Kept ${kept}: they came from ${config.owner} or a more trusted source than this turn.` : ''}`
  } finally {
    finish(a)
  }
}

// --- the owner's corrections, from the dashboard ------------------------------------------------------

export type Result = { ok: boolean; text: string }

/** Change a fact's words. The new words are the owner's; the old line stays in the history as replaced. */
export function editFact(a: Assistant, id: number, value: string): Result {
  begin(a)
  try {
    const fact = factById(a.store, id)
    const thing = fact && thingById(a.store, fact.thing)
    if (!fact || !thing || fact.status !== 'active') return { ok: false, text: 'That line is gone. Load the page again.' }
    const text = clean(value)
    if (!text) return { ok: false, text: 'Give the new words, or delete the line.' }
    const now = a.clock.now()
    a.store.tx(() => {
      a.store.run("UPDATE life_facts SET status='replaced', updated=? WHERE id=?", now, fact.id)
      putFact(a.store, now, thing, fact.field, text, ownerProvenance(a))
    })
    return { ok: true, text: 'Changed.' }
  } finally {
    finish(a)
  }
}

/** Delete a fact, or mark it wrong: then the learning never proposes it again. */
export function dropFactAs(a: Assistant, id: number, wrong: boolean): Result {
  begin(a)
  try {
    const fact = factById(a.store, id)
    const thing = fact && thingById(a.store, fact.thing)
    if (!fact || !thing) return { ok: false, text: 'That line is gone. Load the page again.' }
    const now = a.clock.now()
    dropFact(a.store, now, fact, 'owner', wrong ? 'wrong' : 'forgotten')
    if (wrong) rememberWrong(a.store, thing.kind, thing.key, fact.field, fact.value, `${thing.name}: ${fact.field} "${fact.value}"`, now)
    return { ok: true, text: wrong ? 'Marked wrong. It will not be learned again.' : 'Deleted.' }
  } finally {
    finish(a)
  }
}

export function addFact(a: Assistant, thingId: number, field: string, value: string): Result {
  begin(a)
  try {
    const thing = thingById(a.store, thingId)
    if (!thing || thing.status !== 'active') return { ok: false, text: 'That entry is gone. Load the page again.' }
    if (!hasField(thing.kind, field)) return { ok: false, text: `A ${thing.kind} has no field "${field}".` }
    const outcome = putFact(a.store, a.clock.now(), thing, field, value, ownerProvenance(a))
    return outcome === 'refused' ? { ok: false, text: 'Give some words.' } : { ok: true, text: outcome === 'same' ? 'It already says that.' : 'Added.' }
  } finally {
    finish(a)
  }
}

export function createThing(a: Assistant, kind: string, name: string): Result & { id?: number } {
  if (!isKind(kind)) return { ok: false, text: `kind is one of: ${KINDS.join(', ')}.` }
  if (!clean(name)) return { ok: false, text: 'Give a name.' }
  begin(a)
  try {
    const thing = ensureThing(a.store, a.clock.now(), kind, name, ownerProvenance(a))
    return { ok: true, text: 'Added.', id: thing.id }
  } finally {
    finish(a)
  }
}

export function renameOrForgetThing(a: Assistant, id: number, action: 'rename' | 'forget' | 'contact', value = ''): Result {
  begin(a)
  try {
    const thing = thingById(a.store, id)
    if (!thing) return { ok: false, text: 'That entry is gone. Load the page again.' }
    const now = a.clock.now()
    if (action === 'forget') {
      dropThing(a.store, now, thing, 'owner')
      return { ok: true, text: `Forgot "${thing.name}".` }
    }
    if (action === 'contact') {
      addContact(a.store, thing, now, value, ownerProvenance(a))
      return { ok: true, text: 'Noted that you were in touch today.' }
    }
    if (!clean(value)) return { ok: false, text: 'Give the new name.' }
    renameThing(a.store, now, thing, value)
    return { ok: true, text: 'Renamed.' }
  } finally {
    finish(a)
  }
}

export function actOnCommitment(a: Assistant, id: number, action: string, change: { what?: string; person?: string; due?: string } = {}): Result {
  begin(a)
  try {
    const row = commitmentById(a.store, id)
    if (!row) return { ok: false, text: 'That promise is gone. Load the page again.' }
    const now = a.clock.now()
    if (action === 'edit') {
      let due: number | null | undefined
      if (change.due !== undefined) {
        due = change.due.trim() ? parseDue(change.due, a.config.timezone, lifeSettings(a.config).dateOnlyTime) : null
        if (due === undefined) return { ok: false, text: 'Write the due time as YYYY-MM-DD HH:MM, or YYYY-MM-DD.' }
      }
      editCommitment(a.store, now, row, { ...(change.what !== undefined ? { what: change.what } : {}), ...(change.person !== undefined ? { person: change.person } : {}), ...(due !== undefined ? { due } : {}) }, ownerProvenance(a))
      return { ok: true, text: 'Changed.' }
    }
    const status = ({ done: 'done', drop: 'dropped', wrong: 'wrong', reopen: 'open' } as const)[action as 'done' | 'drop' | 'wrong' | 'reopen']
    if (!status) return { ok: false, text: 'The action is one of: done, drop, wrong, reopen, edit.' }
    setCommitmentStatus(a.store, now, row, status, 'owner')
    return { ok: true, text: status === 'wrong' ? 'Marked wrong. It will not be learned again.' : status === 'open' ? 'Open again.' : status === 'done' ? 'Done.' : 'Dropped.' }
  } finally {
    finish(a)
  }
}

export function createCommitment(a: Assistant, input: { direction: string; person: string; what: string; due?: string }): Result & { id?: number } {
  try {
    const text = note(a, { kind: 'commitment', direction: input.direction, name: input.person, what: input.what, due: input.due }, ownerProvenance(a))
    const id = /#(\d+)/.exec(text)?.[1]
    return { ok: true, text, ...(id ? { id: +id } : {}) }
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e) }
  }
}

// --- reading, in words --------------------------------------------------------------------------------

const factOrder = (a: FactRow, b: FactRow) => RANK[b.source] - RANK[a.source] || b.confidence - a.confidence || b.updated - a.updated

/** A fact as the model reads it: marked when it came from outside text, or when the assistant is unsure of it. */
export const factWords = (f: FactRow) => `${f.value}${f.source === 'outside' ? ' (from outside text)' : f.confidence < 0.7 ? ' (unsure)' : ''}`

/** A thing in a few lines: its facts by field, its last contact, its open promises both ways. max limits the facts. */
export function describeThing(a: Assistant, thing: ThingRow, max = 50): string {
  const { store, config } = a
  const tz = config.timezone
  const facts = factsOf(store, thing.id).sort(factOrder).slice(0, max)
  const byField = fieldsOf(thing.kind)
    .map((field) => {
      const values = facts.filter((f) => f.field === field).map(factWords)
      return values.length ? `${field}: ${values.join('; ')}` : ''
    })
    .filter(Boolean)
  const lines = [`${thing.name} (${thing.kind} #${thing.id})${thing.last_contact ? `, last in touch ${localDay(thing.last_contact, tz)}` : ''}`]
  if (byField.length) lines.push(...byField.map((l) => `  ${l}`))
  const promises = store.all<CommitmentRow>("SELECT * FROM life_commitments WHERE status='open' AND (thing=? OR lower(person)=lower(?)) ORDER BY COALESCE(due, 9e18)", thing.id, thing.name)
  for (const row of promises) lines.push(`  ${commitmentWords(a, row)}`)
  return lines.join('\n')
}

/** "#3 you promised Ana Ruiz: send the photos, due 2026-12-16 18:00 (late)". */
export function commitmentWords(a: Assistant, row: CommitmentRow): string {
  const owner = a.config.owner
  const now = a.clock.now()
  const who = row.direction === 'mine' ? `${owner} promised${row.person ? ` ${row.person}` : ''}` : `${row.person || 'someone'} promised ${owner}`
  const due = row.due ? `, due ${localStamp(row.due, a.config.timezone)}${row.due < now && row.status === 'open' ? ' (late)' : ''}` : ''
  return `#${row.id} ${who}: ${row.what}${due}${row.source === 'outside' ? ' (from outside text)' : ''}${row.status !== 'open' ? ` [${row.status}]` : ''}`
}

export type Found = { ref: string; text: string; thing?: ThingRow; commitment?: CommitmentRow }

/** Search, best first, each result in words. */
export function find(a: Assistant, query: string, max = 8): Found[] {
  begin(a)
  const out: Found[] = []
  for (const hit of search(a.store, query, max * 2)) {
    const [kind, id] = hit.ref.split(':')
    if (kind === 't') {
      const thing = thingById(a.store, +id!)
      if (thing?.status === 'active') out.push({ ref: hit.ref, text: describeThing(a, thing, lifeSettings(a.config).factsShown * 3), thing })
    } else {
      const row = commitmentById(a.store, +id!)
      if (row && row.status !== 'wrong' && row.status !== 'dropped') out.push({ ref: hit.ref, text: commitmentWords(a, row), commitment: row })
    }
    if (out.length >= max) break
  }
  return out
}

/** The best match for a name, for /who: a person first. */
export function whoIs(a: Assistant, name: string): ThingRow | undefined {
  begin(a)
  const exact = findThing(a.store, name)
  if (exact?.status === 'active') return exact
  return find(a, name, 5).find((f) => f.thing)?.thing
}

/** The waiting-on list, late ones first. */
export function waitingOn(a: Assistant): CommitmentRow[] {
  begin(a)
  return a.store.all<CommitmentRow>("SELECT * FROM life_commitments WHERE direction='theirs' AND status='open' ORDER BY COALESCE(due, 9e18), id")
}

