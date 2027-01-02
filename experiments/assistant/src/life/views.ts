// What the dashboard's People & projects view reads (GET /api/life and GET /api/life/:kind/:id).
// Plain data with times in milliseconds; src/web/life.js groups, sorts and words it.
// To show something more on a card or a page, add it here and draw it in src/web/view-life.js.

import type { Assistant } from '../assistant.ts'
import { begin } from './book.ts'
import { fileOf, lifeDir } from './mirror.ts'
import {
  activeThings,
  commitmentById,
  contactsOf,
  FIELD_LABELS,
  FIELDS,
  factsOf,
  KINDS,
  RANK,
  search,
  SOURCE_WORDS,
  tables,
  thingById,
  type CommitmentRow,
  type FactRow,
  type ThingRow,
} from './model.ts'
import { lifeSettings } from './settings.ts'

export type CommitmentView = {
  id: number
  direction: 'mine' | 'theirs'
  person: string
  personId: number | null
  what: string
  due: number | null
  status: CommitmentRow['status']
  source: string
  sourceWords: string
  origin: string
  at: number
  confidence: number
  followed: number | null
  created: number
  closed: number | null
}
export type FactView = { id: number; field: string; label: string; value: string; source: string; sourceWords: string; origin: string; at: number; confidence: number; status: FactRow['status']; created: number; updated: number }
export type Card = { id: number; kind: string; name: string; summary: string[]; lastContact: number | null; updated: number; mine: number; theirs: number; late: number; outside: boolean }

const commitmentView = (row: CommitmentRow): CommitmentView => ({
  id: row.id,
  direction: row.direction,
  person: row.person,
  personId: row.thing,
  what: row.what,
  due: row.due,
  status: row.status,
  source: row.source,
  sourceWords: SOURCE_WORDS[row.source] ?? row.source,
  origin: row.origin,
  at: row.at,
  confidence: row.confidence,
  followed: row.followed,
  created: row.created,
  closed: row.closed,
})

const factView = (f: FactRow): FactView => ({
  id: f.id,
  field: f.field,
  label: FIELD_LABELS[f.field] ?? f.field,
  value: f.value,
  source: f.source,
  sourceWords: SOURCE_WORDS[f.source] ?? f.source,
  origin: f.origin,
  at: f.at,
  confidence: f.confidence,
  status: f.status,
  created: f.created,
  updated: f.updated,
})

const promisesOf = (a: Assistant, thing: ThingRow, statuses: string[]) =>
  a.store.all<CommitmentRow>(`SELECT * FROM life_commitments WHERE (thing=? OR lower(person)=lower(?)) AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY COALESCE(due, 9e18), id`, thing.id, thing.name, ...statuses)

function card(a: Assistant, thing: ThingRow): Card {
  const now = a.clock.now()
  const facts = factsOf(a.store, thing.id).sort((x, y) => RANK[y.source] - RANK[x.source] || y.updated - x.updated)
  const preferred = ['knows', 'goal', 'status', 'next', 'matters', 'address', 'note']
  const summary = preferred.flatMap((field) => facts.filter((f) => f.field === field).map((f) => f.value)).slice(0, 2)
  const open = promisesOf(a, thing, ['open'])
  return {
    id: thing.id,
    kind: thing.kind,
    name: thing.name,
    summary,
    lastContact: thing.last_contact,
    updated: thing.updated,
    mine: open.filter((c) => c.direction === 'mine').length,
    theirs: open.filter((c) => c.direction === 'theirs').length,
    late: open.filter((c) => c.due !== null && c.due < now).length,
    outside: facts.length > 0 && facts.every((f) => f.source === 'outside'),
  }
}

/** Everything for the list: cards by kind, open promises both ways, the fields each kind has. With q, only what matches. */
export function overview(a: Assistant, q = '') {
  begin(a)
  tables(a.store)
  let things = activeThings(a.store)
  let commitments = a.store.all<CommitmentRow>("SELECT * FROM life_commitments WHERE status='open' ORDER BY COALESCE(due, 9e18), id")
  if (q.trim()) {
    const hits = search(a.store, q, 60)
    const thingIds = new Set(hits.filter((h) => h.ref.startsWith('t:')).map((h) => +h.ref.slice(2)))
    const promiseIds = new Set(hits.filter((h) => h.ref.startsWith('c:')).map((h) => +h.ref.slice(2)))
    const order = new Map(hits.map((h, i) => [h.ref, i]))
    things = things.filter((t) => thingIds.has(t.id)).sort((x, y) => order.get(`t:${x.id}`)! - order.get(`t:${y.id}`)!)
    commitments = commitments.filter((c) => promiseIds.has(c.id) || (c.thing !== null && thingIds.has(c.thing)))
  }
  const cards = things.map((t) => card(a, t))
  const byKind = Object.fromEntries(KINDS.map((k) => [k, cards.filter((c) => c.kind === k)]))
  return {
    now: a.clock.now(),
    query: q,
    things: byKind,
    promised: commitments.filter((c) => c.direction === 'mine').map(commitmentView),
    waiting: commitments.filter((c) => c.direction === 'theirs').map(commitmentView),
    fields: FIELDS,
    labels: FIELD_LABELS,
    folder: lifeDir(a),
    soonHours: lifeSettings(a.config).soonHours,
  }
}

type Moment = { at: number; kind: 'contact' | 'learned' | 'promise' | 'kept'; text: string; source: string }

/** One entry's page: every fact with where it came from (old ones too), promises both ways, a timeline. */
export function page(a: Assistant, kind: string, id: number) {
  begin(a)
  if (kind === 'commitment') {
    const row = commitmentById(a.store, id)
    return row ? { commitment: commitmentView(row) } : undefined
  }
  const thing = thingById(a.store, id)
  if (!thing || (kind !== 'thing' && kind !== thing.kind)) return undefined
  const facts = factsOf(a.store, thing.id, true)
  const promises = promisesOf(a, thing, ['open', 'done', 'dropped'])
  const contacts = contactsOf(a.store, thing.id)
  const timeline: Moment[] = [
    ...contacts.map((c) => ({ at: c.at, kind: 'contact' as const, text: c.note, source: c.source })),
    ...facts.filter((f) => f.status !== 'wrong').map((f) => ({ at: f.created, kind: 'learned' as const, text: `${FIELD_LABELS[f.field] ?? f.field}: ${f.value}`, source: f.source })),
    ...promises.map((c) => ({ at: c.created, kind: 'promise' as const, text: c.direction === 'mine' ? `You promised: ${c.what}` : `Promised you: ${c.what}`, source: c.source })),
    ...promises.filter((c) => c.status === 'done' && c.closed).map((c) => ({ at: c.closed!, kind: 'kept' as const, text: `Kept: ${c.what}`, source: c.source })),
  ]
    .sort((x, y) => y.at - x.at)
    .slice(0, 80)
  // Projects that name this person, and the people a project names.
  const names = new Set([thing.name.toLowerCase()])
  const related = activeThings(a.store)
    .filter((t) => t.id !== thing.id)
    .filter((t) => {
      if (t.kind === 'project' && thing.kind === 'person') return factsOf(a.store, t.id).some((f) => f.field === 'people' && names.has(f.value.toLowerCase()))
      if (thing.kind === 'project' && t.kind === 'person') return facts.some((f) => f.status === 'active' && f.field === 'people' && f.value.toLowerCase() === t.name.toLowerCase())
      return false
    })
    .map((t) => card(a, t))
  return {
    now: a.clock.now(),
    thing: { id: thing.id, kind: thing.kind, name: thing.name, created: thing.created, updated: thing.updated, lastContact: thing.last_contact, status: thing.status, file: fileOf(thing) ?? null, source: thing.source },
    fields: FIELDS[thing.kind],
    labels: FIELD_LABELS,
    facts: facts.map(factView),
    promised: promises.filter((c) => c.direction === 'mine').map(commitmentView),
    waiting: promises.filter((c) => c.direction === 'theirs').map(commitmentView),
    timeline,
    related,
  }
}
