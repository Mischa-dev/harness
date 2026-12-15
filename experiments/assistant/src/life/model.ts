// The life model's tables and the rules every change follows. Nothing here reads files or
// calls a model: the readable copy is mirror.ts, the operations the tools and routes use are
// book.ts, the learning is extract.ts.
//
// What is kept, in the assistant's own database (tables named life_*):
//   life_things       a person, project, place, preference or recurring fact, by kind and name
//   life_facts        one line about a thing ("knows: Sam's sister-in-law"), each with where it
//                     came from (source, origin, at) and how sure it is (confidence)
//   life_commitments  a promise: the owner's to someone ("mine") or someone's to the owner
//                     ("theirs", the waiting-on list), with a due time
//   life_contacts     when the owner was last in touch with a person, with what about
//   life_wrong        what the owner marked wrong, so the learning never proposes it again
//   life_files        the readable files as last written, to see the owner's edits
//   life_fts          a trigram index of names and facts, for fuzzy search
//
// The trust rule lives in RANK: a change from a lower source never replaces or removes what a
// higher one said. The owner's own edits rank highest, what they said in conversation and what
// the assistant worked out in a clean turn next, text from outside (mail, web) lowest. Nothing
// is ever deleted: a fact that goes away is marked replaced, forgotten or wrong.
//
// To add a field: add it to FIELDS (single: one value, a new one replaces it; many: a list) and
// a label in FIELD_LABELS. To add a kind: KINDS, FIELDS, and a place for it in mirror.ts.

import type { Store } from '../store.ts'

export const KINDS = ['person', 'project', 'place', 'preference', 'fact'] as const
export type Kind = (typeof KINDS)[number]
export const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value)

export const FIELDS: Record<Kind, { single: readonly string[]; many: readonly string[] }> = {
  person: { single: ['knows'], many: ['alias', 'contact', 'matters', 'note'] },
  project: { single: ['goal', 'status', 'next'], many: ['alias', 'people', 'note'] },
  place: { single: ['address'], many: ['alias', 'note'] },
  preference: { single: [], many: ['note'] },
  fact: { single: [], many: ['note'] },
}
export const FIELD_LABELS: Record<string, string> = {
  knows: 'How you know them',
  alias: 'Also called',
  contact: 'Contact',
  matters: 'What matters to them',
  note: 'Note',
  goal: 'Goal',
  status: 'Status',
  next: 'Next step',
  people: 'People',
  address: 'Address',
}
export const fieldsOf = (kind: Kind) => [...FIELDS[kind].single, ...FIELDS[kind].many]
export const isSingle = (kind: Kind, field: string) => FIELDS[kind].single.includes(field)
export const hasField = (kind: Kind, field: string) => fieldsOf(kind).includes(field)

export const SOURCES = ['owner', 'said', 'assistant', 'outside'] as const
export type Source = (typeof SOURCES)[number]
/** Who outranks whom. Equal ranks may replace each other; a lower one never touches a higher one. */
export const RANK: Record<Source, number> = { owner: 3, said: 2, assistant: 2, outside: 1 }
export const SOURCE_WORDS: Record<Source, string> = { owner: 'you wrote it', said: 'you said it', assistant: 'it worked it out', outside: 'from outside text' }

/** Where a change comes from. origin says it in words ("message #12", "your edit to people/ana.md"); at is when that happened. */
export type Provenance = { source: Source; origin: string; at: number; confidence: number }

export type ThingRow = {
  id: number
  kind: Kind
  name: string
  key: string
  source: Source
  created: number
  updated: number
  last_contact: number | null
  status: 'active' | 'forgotten'
  /** Its readable file, relative to the life folder, once it has one. A list kind (preferences, facts) shares one file and has none. */
  file: string | null
}
export type FactRow = {
  id: number
  thing: number
  field: string
  value: string
  source: Source
  origin: string
  at: number
  confidence: number
  status: 'active' | 'replaced' | 'forgotten' | 'wrong'
  created: number
  updated: number
}
export type Direction = 'mine' | 'theirs'
export type CommitmentRow = {
  id: number
  direction: Direction
  person: string
  thing: number | null
  what: string
  due: number | null
  status: 'open' | 'done' | 'dropped' | 'wrong'
  source: Source
  origin: string
  at: number
  confidence: number
  loop: number | null
  followed: number | null
  created: number
  updated: number
  closed: number | null
}
export type ContactRow = { id: number; thing: number; at: number; note: string; source: Source; origin: string }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS life_things(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'assistant',
  created INTEGER NOT NULL, updated INTEGER NOT NULL, last_contact INTEGER, status TEXT NOT NULL DEFAULT 'active', file TEXT);
CREATE INDEX IF NOT EXISTS life_things_key ON life_things(kind, key);
CREATE TABLE IF NOT EXISTS life_facts(
  id INTEGER PRIMARY KEY, thing INTEGER NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, source TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, confidence REAL NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'active',
  created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS life_facts_thing ON life_facts(thing, status);
CREATE TABLE IF NOT EXISTS life_commitments(
  id INTEGER PRIMARY KEY, direction TEXT NOT NULL, person TEXT NOT NULL DEFAULT '', thing INTEGER, what TEXT NOT NULL, due INTEGER,
  status TEXT NOT NULL DEFAULT 'open', source TEXT NOT NULL, origin TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL,
  confidence REAL NOT NULL DEFAULT 1, loop INTEGER, followed INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL, closed INTEGER);
CREATE INDEX IF NOT EXISTS life_commitments_open ON life_commitments(status, direction, due);
CREATE TABLE IF NOT EXISTS life_contacts(id INTEGER PRIMARY KEY, thing INTEGER NOT NULL, at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL, origin TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS life_contacts_thing ON life_contacts(thing, at);
CREATE TABLE IF NOT EXISTS life_wrong(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL,
  shown TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS life_files(path TEXT PRIMARY KEY, hash TEXT NOT NULL, mtime REAL NOT NULL, size INTEGER NOT NULL, things TEXT NOT NULL DEFAULT '[]');
CREATE VIRTUAL TABLE IF NOT EXISTS life_fts USING fts5(ref UNINDEXED, name, body, tokenize='trigram');
`

const ready = new WeakSet<Store>()
/** The tables, made on first use. Every function here calls it, so a part that only reads still works on a new database. */
export function tables(store: Store): Store {
  if (!ready.has(store)) {
    store.db.exec(SCHEMA)
    ready.add(store)
  }
  return store
}

// --- words and names -------------------------------------------------------------------------

/** One line, trimmed, at most max characters. */
export function clean(text: unknown, max = 400): string {
  const line = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line
}
/** A name as a file name and a lookup key: "Ana Ruíz" is "ana-ruiz". */
export function keyOf(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'unnamed'
  )
}
/** Two values that say the same thing compare equal: case, spacing and a closing full stop do not count. */
export const sameText = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.;,!]+$/, '')
    .trim()

// --- what changed, for the readable copy -------------------------------------------------------

/** Things and lists changed since the files were last written. mirror.ts writes them and empties this. */
export type Dirty = { things: Set<number>; commitments: boolean }
const dirtyOf = new WeakMap<Store, Dirty>()
export function dirty(store: Store): Dirty {
  let d = dirtyOf.get(store)
  if (!d) dirtyOf.set(store, (d = { things: new Set(), commitments: false }))
  return d
}

// --- reading ---------------------------------------------------------------------------------

export const thingById = (store: Store, id: number) => tables(store).get<ThingRow>('SELECT * FROM life_things WHERE id=?', id)
export const factById = (store: Store, id: number) => tables(store).get<FactRow>('SELECT * FROM life_facts WHERE id=?', id)
export const commitmentById = (store: Store, id: number) => tables(store).get<CommitmentRow>('SELECT * FROM life_commitments WHERE id=?', id)
export const activeThings = (store: Store, kind?: Kind) =>
  kind ? tables(store).all<ThingRow>("SELECT * FROM life_things WHERE status='active' AND kind=? ORDER BY name COLLATE NOCASE", kind) : tables(store).all<ThingRow>("SELECT * FROM life_things WHERE status='active' ORDER BY name COLLATE NOCASE")
export const factsOf = (store: Store, thing: number, all = false) =>
  tables(store).all<FactRow>(`SELECT * FROM life_facts WHERE thing=? ${all ? '' : "AND status='active'"} ORDER BY id`, thing)
export const contactsOf = (store: Store, thing: number) => tables(store).all<ContactRow>('SELECT * FROM life_contacts WHERE thing=? ORDER BY at DESC, id DESC', thing)
export const openCommitments = (store: Store) => tables(store).all<CommitmentRow>("SELECT * FROM life_commitments WHERE status='open' ORDER BY COALESCE(due, 9e18), id")

/** A thing by its name or one of its other names, active or not. With no kind, any kind; people first. */
export function findThing(store: Store, name: string, kind?: Kind): ThingRow | undefined {
  tables(store)
  const key = keyOf(name)
  const kinds = kind ? [kind] : [...KINDS]
  for (const k of kinds) {
    const row = store.get<ThingRow>("SELECT * FROM life_things WHERE kind=? AND key=? ORDER BY status='active' DESC, id LIMIT 1", k, key)
    if (row) return row
  }
  const wanted = sameText(name)
  for (const k of kinds) {
    const aliases = store.all<{ thing: number; value: string }>("SELECT f.thing, f.value FROM life_facts f JOIN life_things t ON t.id=f.thing WHERE f.field='alias' AND f.status='active' AND t.kind=? ORDER BY t.status='active' DESC, t.id", k)
    const hit = aliases.find((a) => sameText(a.value) === wanted)
    if (hit) return thingById(store, hit.thing)
  }
  return undefined
}

/** The person a commitment is with, when there is one by that name. */
export const personOf = (store: Store, name: string) => (name.trim() ? findThing(store, name, 'person') : undefined)

// --- the index for search ----------------------------------------------------------------------

export function indexThing(store: Store, id: number) {
  tables(store)
  const ref = `t:${id}`
  store.run('DELETE FROM life_fts WHERE ref=?', ref)
  const thing = thingById(store, id)
  if (!thing || thing.status !== 'active') return
  const facts = factsOf(store, id)
  const aliases = facts.filter((f) => f.field === 'alias').map((f) => f.value)
  store.run('INSERT INTO life_fts(ref,name,body) VALUES(?,?,?)', ref, [thing.name, ...aliases].join(' '), facts.filter((f) => f.field !== 'alias').map((f) => f.value).join('\n'))
}
export function indexCommitment(store: Store, id: number) {
  tables(store)
  const ref = `c:${id}`
  store.run('DELETE FROM life_fts WHERE ref=?', ref)
  const row = commitmentById(store, id)
  if (!row || row.status === 'wrong' || row.status === 'dropped') return
  store.run('INSERT INTO life_fts(ref,name,body) VALUES(?,?,?)', ref, row.person, row.what)
}

/** Letters a typo may differ by, for a word of this length. */
const slack = (n: number) => (n >= 8 ? 2 : n >= 4 ? 1 : 0)
/** Edit distance, stopping early once it is past max. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, row[j]!)
    }
    if (best > max) return max + 1
    prev = row
  }
  return prev[b.length]!
}

export const wordsIn = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1)

export type Hit = { ref: string; score: number }
/**
 * Fuzzy search over names, facts and commitments. Three ways to match, added up: the trigram
 * index (a piece of a word anywhere: "ruiz" finds "Ana Ruiz", "dent" finds "dentist"), a name
 * that starts with a word of the query, and a name one or two letters off ("Anna" finds "Ana",
 * for words of four letters or more).
 */
export function search(store: Store, query: string, max = 10): Hit[] {
  tables(store)
  const terms = [...new Set(wordsIn(query))].slice(0, 12)
  if (!terms.length) return []
  const scores = new Map<string, number>()
  const add = (ref: string, n: number) => scores.set(ref, (scores.get(ref) ?? 0) + n)
  const long = terms.filter((t) => t.length >= 3)
  if (long.length) {
    const match = long.map((t) => `"${t}"`).join(' OR ')
    const rows = store.all<{ ref: string; rank: number }>('SELECT ref, bm25(life_fts, 0, 4, 1) rank FROM life_fts WHERE life_fts MATCH ? ORDER BY rank LIMIT 100', match)
    // bm25 is negative, and more negative is better.
    for (const row of rows) add(row.ref, Math.min(10, -row.rank) + 2)
  }
  const names = store.all<{ ref: string; name: string }>('SELECT ref, name FROM life_fts')
  for (const { ref, name } of names) {
    const words = wordsIn(name)
    for (const term of terms) {
      if (words.some((w) => w === term)) add(ref, 6)
      else if (words.some((w) => w.startsWith(term))) add(ref, 4)
      else if (term.length >= 4 && words.some((w) => distance(w, term, slack(term.length)) <= slack(term.length))) add(ref, 3)
    }
  }
  return [...scores.entries()]
    // A promise matches on the name of the person it is with: the person comes first.
    .map(([ref, score]) => ({ ref, score: ref.startsWith('c:') ? score * 0.9 : score }))
    .sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref))
    .slice(0, max)
}

// --- what the owner marked wrong ---------------------------------------------------------------

/** The key a wrong fact is remembered by: the thing's kind and name key, the field, and the value as compared. */
export function isWrong(store: Store, kind: string, nameKey: string, field: string, value: string): boolean {
  return !!tables(store).get('SELECT id FROM life_wrong WHERE kind=? AND name=? AND field=? AND value=?', kind, nameKey, field, sameText(value))
}
export function rememberWrong(store: Store, kind: string, nameKey: string, field: string, value: string, shown: string, at: number) {
  if (isWrong(store, kind, nameKey, field, value)) return
  store.run('INSERT INTO life_wrong(kind,name,field,value,shown,at) VALUES(?,?,?,?,?,?)', kind, nameKey, field, sameText(value), shown, at)
}
export function unmarkWrong(store: Store, kind: string, nameKey: string, field: string, value: string) {
  tables(store).run('DELETE FROM life_wrong WHERE kind=? AND name=? AND field=? AND value=?', kind, nameKey, field, sameText(value))
}
/** The latest things marked wrong, in words, for the reading model: it must not propose them again. */
export const wrongList = (store: Store, max = 40) => tables(store).all<{ shown: string }>('SELECT shown FROM life_wrong ORDER BY id DESC LIMIT ?', max).map((r) => r.shown)

// --- writing -----------------------------------------------------------------------------------

export type FactOutcome = 'added' | 'same' | 'raised' | 'replaced' | 'kept' | 'wrong' | 'refused'

/** A thing by name, made when there is none. A forgotten one comes back when it is noted again. */
export function ensureThing(store: Store, now: number, kind: Kind, name: string, p: Provenance): ThingRow {
  tables(store)
  const found = findThing(store, name, kind)
  if (found) {
    if (found.status !== 'active') {
      store.run("UPDATE life_things SET status='active', updated=? WHERE id=?", now, found.id)
      dirty(store).things.add(found.id)
    }
    return thingById(store, found.id)!
  }
  const shown = clean(name, 120) || 'Unnamed'
  const id = Number(store.run('INSERT INTO life_things(kind,name,key,source,created,updated) VALUES(?,?,?,?,?,?)', kind, shown, keyOf(shown), p.source, now, now).lastInsertRowid)
  dirty(store).things.add(id)
  indexThing(store, id)
  return thingById(store, id)!
}

const touch = (store: Store, thing: number, now: number) => {
  store.run('UPDATE life_things SET updated=? WHERE id=?', now, thing)
  dirty(store).things.add(thing)
  indexThing(store, thing)
}

/**
 * Add or change one fact about a thing, following the trust rule. A value already there is
 * kept as it is (its source raised when this one ranks higher). For a single field, a new value
 * replaces the old one only when this source ranks at least as high. A value the owner marked
 * wrong is not taken again from anyone but the owner.
 */
export function putFact(store: Store, now: number, thing: ThingRow, field: string, value: string, p: Provenance): FactOutcome {
  tables(store)
  const text = clean(value)
  if (!text || !hasField(thing.kind, field)) return 'refused'
  if (isWrong(store, thing.kind, thing.key, field, text)) {
    if (p.source !== 'owner') return 'wrong'
    unmarkWrong(store, thing.kind, thing.key, field, text)
  }
  const active = store.all<FactRow>("SELECT * FROM life_facts WHERE thing=? AND field=? AND status='active' ORDER BY id", thing.id, field)
  const match = active.find((f) => sameText(f.value) === sameText(text))
  if (match) {
    if (RANK[p.source] > RANK[match.source]) {
      store.run('UPDATE life_facts SET source=?, origin=?, at=?, confidence=?, updated=? WHERE id=?', p.source, p.origin, p.at, Math.max(p.confidence, match.confidence), now, match.id)
      touch(store, thing.id, now)
      return 'raised'
    }
    if (p.confidence > match.confidence && RANK[p.source] === RANK[match.source]) store.run('UPDATE life_facts SET confidence=?, updated=? WHERE id=?', p.confidence, now, match.id)
    return 'same'
  }
  let outcome: FactOutcome = 'added'
  if (isSingle(thing.kind, field) && active.length) {
    if (active.some((f) => RANK[f.source] > RANK[p.source])) return 'kept'
    store.run(`UPDATE life_facts SET status='replaced', updated=? WHERE id IN (${active.map((f) => f.id).join(',')})`, now)
    outcome = 'replaced'
  }
  store.run('INSERT INTO life_facts(thing,field,value,source,origin,at,confidence,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', thing.id, field, text, p.source, p.origin, p.at, p.confidence, 'active', now, now)
  touch(store, thing.id, now)
  return outcome
}

/** Take a fact away. Refused when what said it ranks higher than who asks. */
export function dropFact(store: Store, now: number, fact: FactRow, by: Source, status: 'forgotten' | 'wrong' = 'forgotten'): boolean {
  if (fact.status !== 'active' && !(status === 'wrong' && fact.status !== 'wrong')) return fact.status === status
  if (RANK[fact.source] > RANK[by]) return false
  store.run('UPDATE life_facts SET status=?, updated=? WHERE id=?', status, now, fact.id)
  touch(store, fact.thing, now)
  return true
}

/** Forget a whole thing. Refused when anything about it came from a higher source than who asks. */
export function dropThing(store: Store, now: number, thing: ThingRow, by: Source): boolean {
  if (thing.status !== 'active') return true
  const higher = RANK[thing.source] > RANK[by] || factsOf(store, thing.id).some((f) => RANK[f.source] > RANK[by])
  if (higher) return false
  store.run("UPDATE life_things SET status='forgotten', updated=? WHERE id=?", now, thing.id)
  dirty(store).things.add(thing.id)
  indexThing(store, thing.id)
  return true
}

export function renameThing(store: Store, now: number, thing: ThingRow, name: string) {
  const shown = clean(name, 120)
  if (!shown || shown === thing.name) return
  // The key follows the name, so the new name finds it. Its file keeps its path (mirror.ts records it on first write).
  store.run('UPDATE life_things SET name=?, key=?, updated=? WHERE id=?', shown, keyOf(shown), now, thing.id)
  touch(store, thing.id, now)
}

/** Record being in touch with a person. One entry per origin, or per half day when the origin is not known. */
export function addContact(store: Store, thing: ThingRow, at: number, note: string, p: Provenance): boolean {
  tables(store)
  const seen = p.origin
    ? store.get('SELECT id FROM life_contacts WHERE thing=? AND origin=?', thing.id, p.origin)
    : store.get('SELECT id FROM life_contacts WHERE thing=? AND ABS(at-?)<?', thing.id, at, 12 * 3600_000)
  if (seen) return false
  store.run('INSERT INTO life_contacts(thing,at,note,source,origin) VALUES(?,?,?,?,?)', thing.id, at, clean(note, 300), p.source, p.origin)
  store.run('UPDATE life_things SET last_contact=MAX(COALESCE(last_contact,0),?) WHERE id=?', at, thing.id)
  dirty(store).things.add(thing.id)
  return true
}

export type CommitmentInput = { direction: Direction; person: string; what: string; due?: number | null; done?: boolean }
export type CommitmentOutcome = 'added' | 'same' | 'changed' | 'kept' | 'wrong' | 'refused'

const wrongKey = (input: { direction: string; person: string }) => ({ kind: 'commitment', name: keyOf(input.person || 'nobody'), field: input.direction })

/** The open (or recently closed) commitment this one is about: same direction, same person, the same thing promised. */
function matchCommitment(store: Store, input: CommitmentInput): CommitmentRow | undefined {
  const what = sameText(input.what)
  const rows = store.all<CommitmentRow>("SELECT * FROM life_commitments WHERE direction=? AND status IN ('open','done') ORDER BY status='open' DESC, id DESC", input.direction)
  return rows.find((row) => {
    if (keyOf(row.person || 'nobody') !== keyOf(input.person || 'nobody')) return false
    const other = sameText(row.what)
    return other === what || (other.length >= 12 && what.length >= 12 && (other.includes(what) || what.includes(other)))
  })
}

/**
 * Add a commitment or change the one it matches. A lower source never changes the due time or
 * closes one a higher source wrote. One the owner marked wrong is not taken again.
 */
export function putCommitment(store: Store, now: number, input: CommitmentInput, p: Provenance): { outcome: CommitmentOutcome; row?: CommitmentRow } {
  tables(store)
  const what = clean(input.what, 300)
  const person = clean(input.person, 120)
  if (!what) return { outcome: 'refused' }
  const w = wrongKey({ direction: input.direction, person })
  if (isWrong(store, w.kind, w.name, w.field, what)) {
    if (p.source !== 'owner') return { outcome: 'wrong' }
    unmarkWrong(store, w.kind, w.name, w.field, what)
  }
  const thing = personOf(store, person)?.id ?? null
  const row = matchCommitment(store, { ...input, what, person })
  if (!row) {
    if (input.done && p.source !== 'owner') return { outcome: 'same' }
    const id = Number(
      store.run(
        'INSERT INTO life_commitments(direction,person,thing,what,due,status,source,origin,at,confidence,created,updated,closed) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        input.direction,
        person,
        thing,
        what,
        input.due ?? null,
        input.done ? 'done' : 'open',
        p.source,
        p.origin,
        p.at,
        p.confidence,
        now,
        now,
        input.done ? now : null,
      ).lastInsertRowid,
    )
    dirty(store).commitments = true
    indexCommitment(store, id)
    return { outcome: 'added', row: commitmentById(store, id) }
  }
  const lower = RANK[p.source] < RANK[row.source]
  const changes: string[] = []
  const args: (string | number | null)[] = []
  if (input.due !== undefined && input.due !== null && input.due !== row.due) {
    if (lower) return { outcome: 'kept', row }
    changes.push('due=?')
    args.push(input.due)
  }
  if (input.done && row.status === 'open') {
    if (lower) return { outcome: 'kept', row }
    changes.push("status='done'", 'closed=?')
    args.push(now)
  }
  if (thing !== row.thing && thing !== null) {
    changes.push('thing=?')
    args.push(thing)
  }
  if (RANK[p.source] > RANK[row.source]) {
    changes.push('source=?', 'origin=?', 'at=?')
    args.push(p.source, p.origin, p.at)
  }
  if (!changes.length) return { outcome: 'same', row }
  store.run(`UPDATE life_commitments SET ${changes.join(', ')}, updated=? WHERE id=?`, ...args, now, row.id)
  dirty(store).commitments = true
  indexCommitment(store, row.id)
  return { outcome: 'changed', row: commitmentById(store, row.id) }
}

/** Close, reopen or mark wrong. Refused when the commitment came from a higher source than who asks. */
export function setCommitmentStatus(store: Store, now: number, row: CommitmentRow, status: CommitmentRow['status'], by: Source): boolean {
  if (row.status === status) return true
  if (RANK[row.source] > RANK[by]) return false
  store.run('UPDATE life_commitments SET status=?, closed=?, updated=? WHERE id=?', status, status === 'open' ? null : now, now, row.id)
  if (status === 'wrong') {
    const w = wrongKey(row)
    rememberWrong(store, w.kind, w.name, w.field, row.what, `${row.direction === 'mine' ? `a promise to ${row.person || 'someone'}` : `a promise from ${row.person || 'someone'}`}: ${row.what}`, now)
  }
  dirty(store).commitments = true
  indexCommitment(store, row.id)
  return true
}

/** The owner's own change to a commitment's words, person or due time (an edit on the page or in the file). */
export function editCommitment(store: Store, now: number, row: CommitmentRow, change: { what?: string; person?: string; due?: number | null }, p: Provenance) {
  const what = change.what === undefined ? row.what : clean(change.what, 300) || row.what
  const person = change.person === undefined ? row.person : clean(change.person, 120)
  const due = change.due === undefined ? row.due : change.due
  if (what === row.what && person === row.person && due === row.due) return
  const thing = personOf(store, person)?.id ?? null
  store.run('UPDATE life_commitments SET what=?, person=?, thing=?, due=?, followed=CASE WHEN ? THEN NULL ELSE followed END, source=?, origin=?, at=?, confidence=1, updated=? WHERE id=?', what, person, thing, due, due !== row.due ? 1 : 0, p.source, p.origin, p.at, now, row.id)
  dirty(store).commitments = true
  indexCommitment(store, row.id)
}
