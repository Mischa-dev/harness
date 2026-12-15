// The readable copy of the life model: Markdown files under the state folder (state/life/ unless
// settings.life.folder says otherwise), kept in step with the tables both ways.
//
//   people/<name>.md, projects/<name>.md, places/<name>.md
//                     one file per thing: "# Name", then one "- field: value" line per fact
//   preferences.md, facts.md
//                     one file per kind: a "## Name" section per thing, one "- text" line each
//   commitments.md    "## You promised", "## Waiting on", "## Done lately", one checkbox line per
//                     promise: "- [ ] what; to: person; due: 2026-12-16 18:00 <!-- id 3 -->"
//
// From the tables to the files: flush() writes what changed (model.ts keeps the list). From the
// files to the tables: syncIn() reads a file whose size or time changed since it was written,
// and applies the difference as the owner's own edit (the highest source): a new line is a new
// fact, a removed line forgets one, a ticked box closes a promise, a removed open promise drops
// it, a deleted person, project or place file forgets that thing. A deleted list file, or the
// whole folder, is written again from the tables. A file the owner edited is not rewritten in
// their format until something about it changes again.
//
// To change the layout of a file: render*() and parse*() below, in pairs; a parse must read back
// what its render writes (test/life.test.ts holds them to that).

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Assistant } from '../assistant.ts'
import { fromZoned, localDay, localTime } from '../clock.ts'
import { writeAtomic } from '../home.ts'
import {
  addContact,
  commitmentById,
  dirty,
  dropFact,
  dropThing,
  editCommitment,
  ensureThing,
  factsOf,
  fieldsOf,
  findThing,
  isSingle,
  keyOf,
  putCommitment,
  putFact,
  renameThing,
  sameText,
  setCommitmentStatus,
  tables,
  thingById,
  type CommitmentRow,
  type Direction,
  type FactRow,
  type Kind,
  type Provenance,
  type ThingRow,
} from './model.ts'
import { lifeSettings } from './settings.ts'

export type Host = Pick<Assistant, 'store' | 'clock' | 'config' | 'paths'>

/** Kinds with one file per thing, and their folder. */
export const FOLDERS: Partial<Record<Kind, string>> = { person: 'people', project: 'projects', place: 'places' }
/** Kinds that share one file, and its name. */
export const LISTS: Partial<Record<Kind, { file: string; title: string }>> = { preference: { file: 'preferences.md', title: 'Preferences' }, fact: { file: 'facts.md', title: 'Facts' } }
export const COMMITMENTS = 'commitments.md'
export const OUTSIDE_MARK = ' (from outside text)'
const FOOTER = '<!-- Edit freely: add, change or delete lines and the assistant reads your changes. Where each line came from is on the dashboard, under People & projects. -->'
const COMMITMENT_FOOTER = '<!-- Tick a box when it is done, delete a line to drop it, add "- [ ] what; to: name; due: YYYY-MM-DD HH:MM" for a promise of yours or "- [ ] what; from: name; due: ..." for one you wait on. -->'

export const lifeDir = (host: Host) => join(host.paths.state, lifeSettings(host.config).folder)

// --- times in the files --------------------------------------------------------------------------

/** "2026-12-16 18:00", or "2026-12-16" when the time is the one a bare date stands for. */
export function dueText(due: number, tz: string, dateOnlyTime: string): string {
  const time = localTime(due, tz)
  return time === dateOnlyTime ? localDay(due, tz) : `${localDay(due, tz)} ${time}`
}
/** A due time as written in a file, a tool call or the reading model's answer. Undefined when it cannot be read. */
export function parseDue(text: string, tz: string, dateOnlyTime: string): number | undefined {
  const m = /^\s*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?\s*$/.exec(text)
  if (!m) return undefined
  const [h, mi] = m[4] !== undefined ? [+m[4], +m[5]!] : dateOnlyTime.split(':').map(Number)
  if (+m[2]! < 1 || +m[2]! > 12 || +m[3]! < 1 || +m[3]! > 31 || h! > 23 || mi! > 59) return undefined
  return fromZoned({ y: +m[1]!, mo: +m[2]!, d: +m[3]!, h: h!, mi: mi! }, tz)
}

// --- rendering and parsing -----------------------------------------------------------------------

const factLine = (f: FactRow, field = true) => `- ${field ? `${f.field}: ` : ''}${f.value}${f.source === 'outside' ? OUTSIDE_MARK : ''}`

export function renderThing(thing: ThingRow, facts: FactRow[], tz: string): string {
  const lines = [`# ${thing.name}`, '']
  for (const field of fieldsOf(thing.kind)) for (const fact of facts.filter((f) => f.field === field)) lines.push(factLine(fact))
  if (thing.last_contact) lines.push(`- last contact: ${localDay(thing.last_contact, tz)}`)
  return `${lines.join('\n').trimEnd()}\n\n${FOOTER}\n`
}

export function renderList(title: string, things: { thing: ThingRow; facts: FactRow[] }[]): string {
  const parts = [`# ${title}`]
  for (const { thing, facts } of things) parts.push([`## ${thing.name}`, ...facts.map((f) => factLine(f, f.field !== 'note'))].join('\n'))
  return `${parts.join('\n\n')}\n\n${FOOTER}\n`
}

export type ParsedThing = { name: string; facts: { field: string; value: string }[]; lastContact?: string }

const stripComments = (text: string) => text.replace(/<!--[\s\S]*?-->/g, '')
const stripMark = (value: string) => (value.endsWith(OUTSIDE_MARK) ? value.slice(0, -OUTSIDE_MARK.length) : value).trim()

/** One line of a thing's file: a known field ("- goal: ..."), the last contact, or a note (any other text). */
function readLine(kind: Kind, line: string, into: ParsedThing) {
  const text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim()
  if (!text) return
  const m = /^([A-Za-z][A-Za-z ]{0,20}?)\s*:\s*(.+)$/.exec(text)
  const field = m?.[1]!.toLowerCase()
  if (m && field === 'last contact') into.lastContact = m[2]!.trim()
  else if (m && field && fieldsOf(kind).includes(field)) into.facts.push({ field, value: stripMark(m[2]!) })
  else if (fieldsOf(kind).includes('note')) into.facts.push({ field: 'note', value: stripMark(text) })
}

/** A file with one thing. Without a heading, the name comes from the file name. Undefined for an empty file. */
export function parseThing(text: string, kind: Kind, fallbackName: string): ParsedThing | undefined {
  const into: ParsedThing = { name: '', facts: [] }
  let any = false
  for (const line of stripComments(text).split('\n')) {
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) {
      if (!into.name) into.name = heading[1]!.trim()
      any = true
      continue
    }
    if (line.trim()) any = true
    readLine(kind, line, into)
  }
  if (!any) return undefined
  into.name ||= fallbackName
  return into
}

/** A file with a "## Name" section per thing. Text before the first section is the title, and is ignored. */
export function parseList(text: string, kind: Kind): ParsedThing[] {
  const out: ParsedThing[] = []
  for (const line of stripComments(text).split('\n')) {
    const heading = /^##\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) out.push({ name: heading[1]!.trim(), facts: [] })
    else if (out.length && !/^#\s/.test(line)) readLine(kind, line, out[out.length - 1]!)
  }
  return out
}

export function renderCommitments(rows: CommitmentRow[], tz: string, dateOnlyTime: string, doneSince: number): string {
  const line = (r: CommitmentRow) => {
    const bits = [r.what + (r.source === 'outside' ? OUTSIDE_MARK : '')]
    if (r.person) bits.push(`${r.direction === 'mine' ? 'to' : 'from'}: ${r.person}`)
    if (r.due) bits.push(`due: ${dueText(r.due, tz, dateOnlyTime)}`)
    return `- [${r.status === 'done' ? 'x' : ' '}] ${bits.join('; ')} <!-- id ${r.id} -->`
  }
  const open = rows.filter((r) => r.status === 'open')
  const section = (title: string, list: CommitmentRow[], none: string) => [`## ${title}`, ...(list.length ? list.map(line) : [none])].join('\n')
  const done = rows.filter((r) => r.status === 'done' && (r.closed ?? 0) >= doneSince)
  const parts = ['# Commitments', section('You promised', open.filter((r) => r.direction === 'mine'), 'Nothing open.'), section('Waiting on', open.filter((r) => r.direction === 'theirs'), 'Nothing open.')]
  if (done.length) parts.push(section('Done lately', done, ''))
  return `${parts.join('\n\n')}\n\n${COMMITMENT_FOOTER}\n`
}

export type ParsedCommitment = { id?: number; done: boolean; what: string; person?: string; direction?: Direction; due?: string }

export function parseCommitments(text: string): ParsedCommitment[] {
  const out: ParsedCommitment[] = []
  let section: Direction | undefined
  for (const line of text.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const title = heading[1]!.toLowerCase()
      section = /promised|mine|you owe/.test(title) ? 'mine' : /waiting|theirs|owed/.test(title) ? 'theirs' : undefined
      continue
    }
    const m = /^\s*[-*]\s+\[( |x|X)\]\s+(.*?)\s*(?:<!--\s*id\s+(\d+)\s*-->)?\s*$/.exec(line)
    if (!m) continue
    const pieces = stripComments(m[2]!).split(/;\s+/)
    const item: ParsedCommitment = { done: m[1] !== ' ', what: stripMark(pieces[0] ?? ''), ...(m[3] ? { id: +m[3] } : {}), ...(section ? { direction: section } : {}) }
    for (const piece of pieces.slice(1)) {
      const kv = /^(to|from|due)\s*:\s*(.*)$/i.exec(piece.trim())
      if (!kv) {
        item.what += `; ${piece}`
        continue
      }
      const key = kv[1]!.toLowerCase()
      if (key === 'due') item.due = kv[2]!.trim()
      else {
        item.person = kv[2]!.trim()
        item.direction = key === 'to' ? 'mine' : 'theirs'
      }
    }
    if (item.what) out.push(item)
  }
  return out
}

// --- bookkeeping of what was written ---------------------------------------------------------------

type FileRecord = { path: string; hash: string; mtime: number; size: number; things: string }
const hashOf = (text: string) => createHash('sha1').update(text).digest('hex')

function remember(host: Host, rel: string, text: string, ids: number[]) {
  const st = statSync(join(lifeDir(host), rel))
  host.store.run(
    'INSERT INTO life_files(path,hash,mtime,size,things) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET hash=excluded.hash, mtime=excluded.mtime, size=excluded.size, things=excluded.things',
    rel,
    hashOf(text),
    st.mtimeMs,
    st.size,
    JSON.stringify(ids),
  )
}
const recordOf = (host: Host, rel: string) => host.store.get<FileRecord>('SELECT * FROM life_files WHERE path=?', rel)
const idsOf = (record: FileRecord | undefined): number[] => {
  try {
    const ids = JSON.parse(record?.things ?? '[]') as unknown
    return Array.isArray(ids) ? ids.filter((n): n is number => typeof n === 'number') : []
  } catch {
    return []
  }
}

function write(host: Host, rel: string, text: string, ids: number[]) {
  const file = join(lifeDir(host), rel)
  mkdirSync(dirname(file), { recursive: true })
  writeAtomic(file, text)
  remember(host, rel, text, ids)
}

// --- from the files to the tables -----------------------------------------------------------------

const ownerEdit = (host: Host, rel: string): Provenance => ({ source: 'owner', origin: `your edit to ${rel}`, at: host.clock.now(), confidence: 1 })

/** Make the thing's facts what the file says. Lines that did not change keep where they came from. */
function applyFacts(host: Host, thing: ThingRow, parsed: ParsedThing, p: Provenance) {
  const { store } = host
  const now = host.clock.now()
  const current = factsOf(store, thing.id)
  const wanted = parsed.facts.filter((f) => fieldsOf(thing.kind).includes(f.field))
  const has = (list: { field: string; value: string }[], f: { field: string; value: string }) => list.some((x) => x.field === f.field && sameText(x.value) === sameText(f.value))
  for (const fact of current) if (!has(wanted, fact)) dropFact(store, now, fact, 'owner')
  // A single field written twice: the last line wins, as it would on reading the file top to bottom.
  const seen = new Set<string>()
  for (const fact of [...wanted].reverse()) {
    if (isSingle(thing.kind, fact.field)) {
      if (seen.has(fact.field)) continue
      seen.add(fact.field)
    }
    if (!has(current, fact)) putFact(store, now, thingById(store, thing.id)!, fact.field, fact.value, p)
  }
  if (parsed.lastContact) {
    const at = parseDue(parsed.lastContact, host.config.timezone, lifeSettings(host.config).dateOnlyTime)
    const had = thing.last_contact ? localDay(thing.last_contact, host.config.timezone) : ''
    if (at !== undefined && localDay(at, host.config.timezone) !== had) addContact(store, thingById(store, thing.id)!, at, '', { ...p, origin: `${p.origin} (last contact)` })
  }
}

function ingestThing(host: Host, rel: string, kind: Kind, text: string, record: FileRecord | undefined): number[] {
  const { store } = host
  const now = host.clock.now()
  const p = ownerEdit(host, rel)
  const fallback = rel.split('/').pop()!.replace(/\.md$/i, '').replace(/[-_]+/g, ' ')
  const parsed = parseThing(text, kind, fallback)
  const known = idsOf(record)
    .map((id) => thingById(store, id))
    .find((t): t is ThingRow => !!t && t.kind === kind)
  if (!parsed) {
    // Emptied: as good as deleted.
    if (known) dropThing(store, now, known, 'owner')
    return known ? [known.id] : []
  }
  let thing = known ?? findThing(store, parsed.name, kind) ?? ensureThing(store, now, kind, parsed.name, p)
  if (thing.status !== 'active') thing = ensureThing(store, now, kind, thing.name, p)
  if (keyOf(parsed.name) !== keyOf(thing.name) || parsed.name !== thing.name) renameThing(store, now, thing, parsed.name)
  store.run('UPDATE life_things SET file=? WHERE id=?', rel, thing.id)
  applyFacts(host, thingById(store, thing.id)!, parsed, p)
  return [thing.id]
}

function ingestList(host: Host, rel: string, kind: Kind, text: string, record: FileRecord | undefined): number[] {
  const { store } = host
  const now = host.clock.now()
  const p = ownerEdit(host, rel)
  const ids: number[] = []
  for (const section of parseList(text, kind)) {
    const thing = ensureThing(store, now, kind, section.name, p)
    applyFacts(host, thing, section, p)
    ids.push(thing.id)
  }
  for (const id of idsOf(record)) {
    const thing = thingById(store, id)
    if (thing && !ids.includes(id)) dropThing(store, now, thing, 'owner')
  }
  return ids
}

function ingestCommitments(host: Host, rel: string, text: string, record: FileRecord | undefined): number[] {
  const { store, config } = host
  const now = host.clock.now()
  const p = ownerEdit(host, rel)
  const s = lifeSettings(config)
  const ids: number[] = []
  for (const item of parseCommitments(text)) {
    // No due part: no due time. One that cannot be read leaves the due time as it was.
    const due = item.due === undefined || item.due === '' ? null : parseDue(item.due, config.timezone, s.dateOnlyTime)
    const row = item.id ? commitmentById(store, item.id) : undefined
    if (row && row.status !== 'wrong') {
      ids.push(row.id)
      editCommitment(store, now, row, { what: item.what, person: item.person ?? '', due }, p)
      if (item.done && row.status !== 'done') setCommitmentStatus(store, now, commitmentById(store, row.id)!, 'done', 'owner')
      if (!item.done && row.status !== 'open') setCommitmentStatus(store, now, commitmentById(store, row.id)!, 'open', 'owner')
      continue
    }
    const made = putCommitment(store, now, { direction: item.direction ?? 'mine', person: item.person ?? '', what: item.what, due: due ?? null, done: item.done }, p)
    if (made.row) ids.push(made.row.id)
  }
  // An open promise that was in the file and is not any more was deleted by the owner: it is dropped.
  for (const id of idsOf(record)) {
    const row = commitmentById(store, id)
    if (row && row.status === 'open' && !ids.includes(id)) setCommitmentStatus(store, now, row, 'dropped', 'owner')
  }
  return ids
}

/** Every file of the life folder that the tables know about or that is there now, by path relative to the folder. */
function filesOnDisk(host: Host): string[] {
  const dir = lifeDir(host)
  const out: string[] = []
  for (const folder of Object.values(FOLDERS)) {
    try {
      for (const name of readdirSync(join(dir, folder!))) if (name.endsWith('.md') && !name.startsWith('.')) out.push(`${folder}/${name}`)
    } catch {
      // No such folder yet.
    }
  }
  for (const name of [...Object.values(LISTS).map((l) => l!.file), COMMITMENTS]) if (existsSync(join(dir, name))) out.push(name)
  return out
}

const activeThingsOf = (store: Host['store'], kind: Kind) => store.all<{ id: number }>("SELECT id FROM life_things WHERE kind=? AND status='active'", kind).map((r) => r.id)

const kindOfFile = (rel: string): { kind?: Kind; list?: boolean; commitments?: boolean } => {
  if (rel === COMMITMENTS) return { commitments: true }
  for (const [kind, list] of Object.entries(LISTS)) if (list!.file === rel) return { kind: kind as Kind, list: true }
  for (const [kind, folder] of Object.entries(FOLDERS)) if (rel.startsWith(`${folder}/`)) return { kind: kind as Kind }
  return {}
}

/**
 * Read back what the owner changed in the files. Cheap when nothing changed: a file is only read
 * when its size or time differs from when it was written. Returns true when anything was applied.
 */
export function syncIn(host: Host): boolean {
  const { store } = host
  tables(store)
  const dir = lifeDir(host)
  if (!existsSync(dir)) {
    // Never written, or the whole folder was deleted: it is written again from the tables, and nothing is forgotten.
    const known = store.get('SELECT 1 FROM life_files LIMIT 1')
    store.run('DELETE FROM life_files')
    if (known || store.get("SELECT 1 FROM life_things WHERE status='active' UNION ALL SELECT 1 FROM life_commitments WHERE status='open' LIMIT 1")) {
      const d = dirty(store)
      for (const thing of store.all<{ id: number }>("SELECT id FROM life_things WHERE status='active'")) d.things.add(thing.id)
      d.commitments = true
      writeDirty(host)
    }
    return false
  }
  let changed = false
  const present = new Set(filesOnDisk(host))
  for (const rel of present) {
    const record = recordOf(host, rel)
    let st
    try {
      st = statSync(join(dir, rel))
    } catch {
      continue
    }
    if (record && record.mtime === st.mtimeMs && record.size === st.size) continue
    const text = readFileSync(join(dir, rel), 'utf8')
    if (record && record.hash === hashOf(text)) {
      store.run('UPDATE life_files SET mtime=?, size=? WHERE path=?', st.mtimeMs, st.size, rel)
      continue
    }
    const what = kindOfFile(rel)
    // The owner's own text is kept as they wrote it: what it changed is applied, and only a later change rewrites the file.
    const d = dirty(store)
    const were = new Set(d.things)
    const wereCommitments = d.commitments
    const ids = store.tx(() =>
      what.commitments ? ingestCommitments(host, rel, text, record) : what.list ? ingestList(host, rel, what.kind!, text, record) : what.kind ? ingestThing(host, rel, what.kind, text, record) : [],
    )
    for (const id of [...d.things]) if (!were.has(id) && (what.list ? thingById(store, id)?.kind === what.kind : ids.includes(id))) d.things.delete(id)
    if (what.commitments) d.commitments = wereCommitments
    remember(host, rel, text, ids)
    changed = true
  }
  // A person, project or place file the owner deleted forgets that thing. Anything else that went missing is written again.
  let rewrite = false
  for (const record of store.all<FileRecord>('SELECT * FROM life_files')) {
    if (present.has(record.path)) continue
    const what = kindOfFile(record.path)
    if (what.kind && !what.list) {
      for (const id of idsOf(record)) {
        const thing = thingById(store, id)
        if (thing) dropThing(store, host.clock.now(), thing, 'owner')
      }
    } else {
      if (what.list) for (const thing of activeThingsOf(store, what.kind!)) dirty(store).things.add(thing)
      else dirty(store).commitments = true
      rewrite = true
    }
    store.run('DELETE FROM life_files WHERE path=?', record.path)
    changed = true
  }
  if (rewrite) writeDirty(host)
  return changed
}

// --- from the tables to the files -----------------------------------------------------------------

function writeList(host: Host, kind: Kind) {
  const list = LISTS[kind]!
  const things = host.store.all<ThingRow>("SELECT * FROM life_things WHERE kind=? AND status='active' ORDER BY name COLLATE NOCASE", kind)
  write(host, list.file, renderList(list.title, things.map((thing) => ({ thing, facts: factsOf(host.store, thing.id) }))), things.map((t) => t.id))
}

export function writeCommitments(host: Host) {
  const { store, config, clock } = host
  const s = lifeSettings(config)
  const since = clock.now() - s.doneShownDays * 86_400_000
  const rows = store.all<CommitmentRow>("SELECT * FROM life_commitments WHERE status IN ('open','done') ORDER BY COALESCE(due, 9e18), id")
  const shown = rows.filter((r) => r.status === 'open' || (r.closed ?? 0) >= since)
  write(host, COMMITMENTS, renderCommitments(shown, config.timezone, s.dateOnlyTime, since), shown.filter((r) => r.status === 'open').map((r) => r.id))
}

/** Where a thing's own file is, or would be. */
export function fileOf(thing: ThingRow): string | undefined {
  const folder = FOLDERS[thing.kind]
  if (!folder) return LISTS[thing.kind]?.file
  return thing.file ?? `${folder}/${thing.key}.md`
}

/**
 * Write every file whose content changed in the tables. The owner's unread edits are read first,
 * so a write never loses one. A forgotten thing's file is removed; the tables still have it.
 */
export function flush(host: Host) {
  tables(host.store)
  syncIn(host)
  writeDirty(host)
}

function writeDirty(host: Host) {
  const { store, config } = host
  const d = dirty(store)
  const things = [...d.things]
  const commitments = d.commitments
  d.things.clear()
  d.commitments = false
  const lists = new Set<Kind>()
  for (const id of things) {
    const thing = thingById(store, id)
    if (!thing) continue
    if (LISTS[thing.kind]) {
      lists.add(thing.kind)
      continue
    }
    const rel = fileOf(thing)!
    if (thing.status !== 'active') {
      rmSync(join(lifeDir(host), rel), { force: true })
      store.run('DELETE FROM life_files WHERE path=?', rel)
      continue
    }
    if (!thing.file) store.run('UPDATE life_things SET file=? WHERE id=?', rel, thing.id)
    write(host, rel, renderThing(thing, factsOf(store, thing.id), config.timezone), [thing.id])
  }
  for (const kind of lists) writeList(host, kind)
  if (commitments) writeCommitments(host)
}
