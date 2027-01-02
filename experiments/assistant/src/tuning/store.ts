// Tuning's two tables in the assistant's database, and the rows as the rest of the part sees them.
//
//   tuning_proposals   every proposal ever made: open, applied, "not now", "never", withdrawn.
//                      "Never" lives here, so it is remembered across restarts.
//   tuning_changes     every change applied to the setup: from a proposal the owner applied,
//                      one the assistant made by itself (settings.tuning.apply "auto", and the
//                      self part's files and code), an undo, or the owner's own edit of
//                      config.json or policy.json. Each keeps what it changed from and to, so
//                      it can be undone. `notice` is 1 while the one-line notice of a change
//                      made by itself is up, with its Undo button.
//
// The tables are made on first use, so nothing depends on a start hook having run. To add a
// column: add it to the schema and to `added` below, so an older database gets it too.

import type { Store } from '../store.ts'
import type { Change, ProposalInput } from './changes.ts'

export type ProposalStatus = 'open' | 'applied' | 'later' | 'never' | 'withdrawn'

export type ProposalRow = {
  id: number
  kind: string
  title: string
  why: string
  /** ProposalInput as JSON: what was asked for, so Apply can check it again against the setup as it is then. */
  input: string
  /** Change as JSON: what the owner was shown. */
  change: string
  /** The same change, written so two proposals of it compare equal ("never" and "not now" are kept by this). */
  fingerprint: string
  origin: 'assistant' | 'signal'
  /** The signal's name, for a suggestion from one. */
  signal: string | null
  outside: number
  status: ProposalStatus
  note: string | null
  created: number
  decided: number | null
  event: number | null
}

export type ChangeRow = {
  id: number
  at: number
  title: string
  /** you: the owner by hand (or an undo). proposal: a proposal the owner applied. assistant: made by itself, at once. */
  by: 'you' | 'proposal' | 'assistant'
  proposal: number | null
  notice: number
  /** Why it was made, for a change the assistant made by itself: shown on its notice. */
  why: string | null
  change: string
  undone: number
  undone_at: number | null
}

const schema = `
CREATE TABLE IF NOT EXISTS tuning_proposals(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, input TEXT NOT NULL, change TEXT NOT NULL,
  fingerprint TEXT NOT NULL, origin TEXT NOT NULL, signal TEXT, outside INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open',
  note TEXT, created INTEGER NOT NULL, decided INTEGER, event INTEGER);
CREATE INDEX IF NOT EXISTS tuning_proposals_status ON tuning_proposals(status, created);
CREATE INDEX IF NOT EXISTS tuning_proposals_fingerprint ON tuning_proposals(fingerprint);
CREATE TABLE IF NOT EXISTS tuning_changes(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, title TEXT NOT NULL, by TEXT NOT NULL, proposal INTEGER, change TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0, undone_at INTEGER);
`
/** Columns added after the first version, as [table, name, type]. */
const added: [string, string, string][] = [
  ['tuning_changes', 'notice', 'INTEGER NOT NULL DEFAULT 0'],
  ['tuning_changes', 'why', 'TEXT'],
]

const ready = new WeakSet<Store>()
export function tables(store: Store): Store {
  if (ready.has(store)) return store
  store.db.exec(schema)
  for (const [table, name, type] of added) {
    const has = store.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === name)
    if (!has) store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  }
  ready.add(store)
  return store
}

export const proposalById = (store: Store, id: number) => tables(store).get<ProposalRow>('SELECT * FROM tuning_proposals WHERE id=?', id)
export const changeById = (store: Store, id: number) => tables(store).get<ChangeRow>('SELECT * FROM tuning_changes WHERE id=?', id)
export const openProposals = (store: Store) => tables(store).all<ProposalRow>("SELECT * FROM tuning_proposals WHERE status='open' ORDER BY id")

export const inputOf = (row: ProposalRow) => JSON.parse(row.input) as ProposalInput
export const changeOf = (row: { change: string }) => JSON.parse(row.change) as Change

/** Record an applied change. */
export function recordChange(store: Store, at: number, title: string, by: ChangeRow['by'], change: Change, proposal: number | null = null, why: string | null = null): number {
  // A change the assistant made by itself puts up its notice at once.
  return Number(
    tables(store).run('INSERT INTO tuning_changes(at,title,by,proposal,change,notice,why) VALUES(?,?,?,?,?,?,?)', at, title, by, proposal, JSON.stringify(change), by === 'assistant' ? 1 : 0, why).lastInsertRowid,
  )
}

export const recentChanges = (store: Store, limit = 100) => tables(store).all<ChangeRow>('SELECT * FROM tuning_changes ORDER BY id DESC LIMIT ?', limit)
export const recentProposals = (store: Store, limit = 100) => tables(store).all<ProposalRow>("SELECT * FROM tuning_proposals ORDER BY (status='open') DESC, id DESC LIMIT ?", limit)
