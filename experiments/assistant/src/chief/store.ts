// The chief of staff's own tables, made on first use so nothing depends on a start hook:
//   chief_plans   one row per day: the ranked list, time blocks, what it does itself, and when it was sent
//   chief_notes   one row per day: the note for tomorrow (what rolls forward)
//   chief_mail    one row per mail it sorted: the verdict, why, and what became of the draft
//   chief_prefs   what it learnt from the owner's actions on drafts, per sender and per topic
// The weekly reviews are files under state/ (see review.ts). To add a column, add it to ADDED
// below: a database made earlier gets it on first use.

import type { Store } from '../store.ts'

const schema = `
CREATE TABLE IF NOT EXISTS chief_plans(
  day TEXT PRIMARY KEY, made INTEGER NOT NULL, items TEXT NOT NULL DEFAULT '[]', blocks TEXT NOT NULL DEFAULT '[]',
  mine TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '', sent INTEGER, event INTEGER, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS chief_notes(
  day TEXT PRIMARY KEY, made INTEGER NOT NULL, carry TEXT NOT NULL DEFAULT '[]', first TEXT NOT NULL DEFAULT '', sent INTEGER, event INTEGER);
CREATE TABLE IF NOT EXISTS chief_mail(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, source TEXT NOT NULL, sender TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '', verdict TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', key TEXT, urgent INTEGER NOT NULL DEFAULT 0,
  changed TEXT NOT NULL DEFAULT '', planned TEXT, learned INTEGER, event INTEGER);
CREATE INDEX IF NOT EXISTS chief_mail_at ON chief_mail(at);
CREATE TABLE IF NOT EXISTS chief_prefs(
  kind TEXT NOT NULL, value TEXT NOT NULL, drafts INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
  dismissed INTEGER NOT NULL DEFAULT 0, less INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, PRIMARY KEY(kind, value));
`
const ADDED: [table: string, column: string, type: string][] = []

const ready = new WeakSet<Store>()
export function tables(store: Store): Store {
  if (ready.has(store)) return store
  store.db.exec(schema)
  for (const [table, column, type] of ADDED) {
    const have = new Set(store.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name))
    if (!have.has(column)) store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
  ready.add(store)
  return store
}

export type PlanItem = { title: string; why: string; at?: string; ref?: string; done?: boolean }
export type Block = { from: string; to?: string; what: string }
export type PlanRow = { day: string; made: number; items: string; blocks: string; mine: string; note: string; sent: number | null; event: number | null; revision: number }
export type Plan = { day: string; made: number; items: PlanItem[]; blocks: Block[]; mine: string[]; note: string; sent: number | null; event: number | null; revision: number }
export type NoteRow = { day: string; made: number; carry: string; first: string; sent: number | null; event: number | null }
export type Carry = { title: string; why?: string }
export type Note = { day: string; made: number; carry: Carry[]; first: string; sent: number | null }
export type Verdict = 'you' | 'reply' | 'fyi' | 'ignore'
export type MailRow = {
  id: number
  at: number
  source: string
  sender: string
  subject: string
  topic: string
  verdict: Verdict
  why: string
  key: string | null
  urgent: number
  /** Set when a learnt preference changed the verdict: what it was before, and why. */
  changed: string
  /** The day of the plan that summarised or listed it. */
  planned: string | null
  /** When what became of its draft was read into the preferences. */
  learned: number | null
  event: number | null
}
export type PrefRow = { kind: 'sender' | 'topic'; value: string; drafts: number; done: number; dismissed: number; less: number; updated: number }

const parse = <T>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export function planOf(store: Store, day: string): Plan | undefined {
  const row = tables(store).get<PlanRow>('SELECT * FROM chief_plans WHERE day=?', day)
  return row ? { ...row, items: parse(row.items, []), blocks: parse(row.blocks, []), mine: parse(row.mine, []) } : undefined
}

export function recentPlans(store: Store, days: number): Plan[] {
  return tables(store)
    .all<PlanRow>('SELECT * FROM chief_plans ORDER BY day DESC LIMIT ?', days)
    .map((row) => ({ ...row, items: parse(row.items, []), blocks: parse(row.blocks, []), mine: parse(row.mine, []) }))
}

export function savePlan(store: Store, plan: Omit<Plan, 'revision'>) {
  tables(store).run(
    `INSERT INTO chief_plans(day,made,items,blocks,mine,note,sent,event) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(day) DO UPDATE SET made=excluded.made, items=excluded.items, blocks=excluded.blocks, mine=excluded.mine, note=excluded.note,
       sent=COALESCE(chief_plans.sent, excluded.sent), event=excluded.event, revision=chief_plans.revision+1`,
    plan.day,
    plan.made,
    JSON.stringify(plan.items),
    JSON.stringify(plan.blocks),
    JSON.stringify(plan.mine),
    plan.note,
    plan.sent,
    plan.event,
  )
}

/**
 * An item that names an open loop ("loop 3") counts as done once that loop is closed, so ticking
 * the loop off anywhere ticks the plan too, and the note for tomorrow does not carry it on.
 */
export function settled(store: Store, items: PlanItem[]): PlanItem[] {
  return items.map((item) => {
    const loop = /^loop (\d+)$/i.exec(item.ref ?? '')?.[1]
    if (item.done || !loop) return item
    const row = store.get<{ status: string }>('SELECT status FROM loops WHERE id=?', +loop)
    return row && row.status !== 'open' ? { ...item, done: true } : item
  })
}

export function setItems(store: Store, day: string, items: PlanItem[]) {
  tables(store).run('UPDATE chief_plans SET items=? WHERE day=?', JSON.stringify(items), day)
}

export function noteOf(store: Store, day: string): Note | undefined {
  const row = tables(store).get<NoteRow>('SELECT * FROM chief_notes WHERE day=?', day)
  return row ? { day: row.day, made: row.made, carry: parse(row.carry, []), first: row.first, sent: row.sent } : undefined
}

export function saveNote(store: Store, note: Note, event: number | null) {
  tables(store).run(
    `INSERT INTO chief_notes(day,made,carry,first,sent,event) VALUES(?,?,?,?,?,?)
     ON CONFLICT(day) DO UPDATE SET made=excluded.made, carry=excluded.carry, first=excluded.first, sent=COALESCE(chief_notes.sent, excluded.sent), event=excluded.event`,
    note.day,
    note.made,
    JSON.stringify(note.carry),
    note.first,
    note.sent,
    event,
  )
}
