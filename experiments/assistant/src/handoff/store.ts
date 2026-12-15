// Where handoffs are kept: two tables of this part's own in each home's database.
//
//   handoffs         one row per handoff this home sent ("out") or was sent ("in"), with its
//                    words, its status and when it last changed
//   handoff_outbox   messages approved to leave and not yet delivered: the offer itself, and
//                    each status going back. A row is removed only when the other side has
//                    answered, so a restart or an unreachable peer loses nothing.
//
// A handoff id is unique per direction and peer. That one rule gives "exactly once": a second
// delivery of the same offer finds its row and changes nothing. A peer is found by its name in
// any capitals (names.ts sameName), because the owner may rewrite "Sam" as "sam" in the settings
// while rows and outbox entries still hold the old spelling.
//
// To keep more about a handoff: add a column to the CREATE TABLE, and an ALTER TABLE in
// tables() for a database that an earlier version made.

import type { Store } from '../store.ts'
import { sameName } from './names.ts'

/** What a handoff this home sent can be. The first three never left this home. */
export type OutStatus = 'proposed' | 'dropped' | 'sending' | 'sent' | 'seen' | 'accepted' | 'declined' | 'done' | 'failed'
/** What a handoff this home received can be. */
export type InStatus = 'waiting' | 'accepted' | 'declined' | 'done'

export type HandoffRow = {
  /** This home's own number for it. Card ids are built from this, because it is safe in an address. */
  n: number
  /** The id both sides know it by. */
  id: string
  dir: 'out' | 'in'
  /** The other person's name, as this home's settings spell it. */
  peer: string
  action: string
  context: string
  status: OutStatus | InStatus
  /** One line from the person who answered. For "out" it is their words; for "in" it is this owner's. */
  note: string
  /** A line this home's assistant wrote for the other person, waiting for the owner's yes. Only for "in". */
  pending_note: string
  /** Why it could not be delivered, in this home's own words. Only for "out". */
  reason: string
  /** When the owner approved sharing it (the time the other side is given). */
  at: number
  created: number
  updated: number
  /** The turn that proposed it ("out") or that was started when it was accepted ("in"). */
  event: number | null
  /** Set when the turn that proposed it had read outside content. */
  tainted: number
  /** Set once the sender has been told this owner's screens showed it. Only for "in". */
  seen: number
}

export type OutboxRow = {
  n: number
  peer: string
  id: string
  kind: 'offer' | 'status'
  /** The exact text that is signed and sent. It is never rebuilt, so what was approved is what leaves. */
  body: string
  tries: number
  due: number
  created: number
}

const schema = `
CREATE TABLE IF NOT EXISTS handoffs(
  n INTEGER PRIMARY KEY, id TEXT NOT NULL, dir TEXT NOT NULL, peer TEXT NOT NULL,
  action TEXT NOT NULL, context TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', pending_note TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
  event INTEGER, tainted INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0,
  UNIQUE(dir, peer, id));
CREATE TABLE IF NOT EXISTS handoff_outbox(
  n INTEGER PRIMARY KEY, peer TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, created INTEGER NOT NULL);
`

// Each home has its own database, so "made already" is remembered per database and never per process.
const made = new WeakSet<Store>()

/** The store with this part's tables in it. Call it before every use: it does the work once per database. */
export function tables(store: Store): Store {
  if (!made.has(store)) {
    store.db.exec(schema)
    made.add(store)
  }
  return store
}

export const rowByN = (store: Store, n: number) => tables(store).get<HandoffRow>('SELECT * FROM handoffs WHERE n=?', n)
/** A handoff by direction, peer and id. The peer matches in any capitals: SQL "=" would not, and a renamed peer would lose its rows. */
export const rowOf = (store: Store, dir: 'out' | 'in', peer: string, id: string) =>
  tables(store)
    .all<HandoffRow>('SELECT * FROM handoffs WHERE dir=? AND id=? ORDER BY n', dir, id)
    .find((row) => sameName(row.peer, peer))
/** A handoff by the id both sides know. Ids are random, so one id names one handoff in practice. */
export const rowById = (store: Store, dir: 'out' | 'in', id: string) => tables(store).get<HandoffRow>('SELECT * FROM handoffs WHERE dir=? AND id=? ORDER BY n LIMIT 1', dir, id)
export const rows = (store: Store, dir: 'out' | 'in', limit = 200) => tables(store).all<HandoffRow>('SELECT * FROM handoffs WHERE dir=? ORDER BY n DESC LIMIT ?', dir, limit)
export const rowsWith = (store: Store, dir: 'out' | 'in', status: string) => tables(store).all<HandoffRow>('SELECT * FROM handoffs WHERE dir=? AND status=? ORDER BY n', dir, status)
export const outbox = (store: Store) => tables(store).all<OutboxRow>('SELECT * FROM handoff_outbox ORDER BY n')
/** Outbox entries of one kind for one handoff, the peer matched in any capitals. */
export const outboxOf = (store: Store, peer: string, id: string, kind: OutboxRow['kind']) =>
  tables(store)
    .all<OutboxRow>('SELECT * FROM handoff_outbox WHERE id=? AND kind=? ORDER BY n', id, kind)
    .filter((row) => sameName(row.peer, peer))
