// The self part's two tables. What it changed is not here: every change it makes goes into
// tuning's change log (src/tuning/store.ts, tuning_changes), so /changes and one Undo cover
// everything the assistant changed about itself.
//
//   self_pending   a change to one of its files that waits for the owner's Apply (files "ask",
//                  or a preset change that loosens the rules): the change as it would be written.
//   self_code      each change to its own code: the goal, the branch and folder it was made in,
//                  how the checks went, and how it ended.
//
// Made on first use. To add a column: add it to the schema and to `added`.

import type { Store } from '../store.ts'

export type PendingRow = { id: number; created: number; title: string; why: string; change: string; waits: string | null; status: 'open' | 'applied' | 'discarded' | 'withdrawn'; decided: number | null; event: number | null }

export type CodeStatus = 'working' | 'checking' | 'ready' | 'failed' | 'merged' | 'discarded' | 'nothing'
export type CodeRow = {
  id: number
  created: number
  goal: string
  branch: string
  /** The worktree: the whole checkout's copy. */
  dir: string
  /** Where the assistant's folder is inside the checkout ("" when it is the top), so inside the worktree too. */
  sub: string
  /** The commit the branch started from. */
  base: string
  status: CodeStatus
  /** What the worker said, the checks' results, or why it failed: short, and never holding a secret. */
  note: string | null
  /** The diff, cut to a size a card can show. */
  diff: string | null
  /** The worker's turn read outside content: never merged without the owner's press. */
  tainted: number
  event: number | null
  decided: number | null
}

const schema = `
CREATE TABLE IF NOT EXISTS self_pending(
  id INTEGER PRIMARY KEY, created INTEGER NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, change TEXT NOT NULL, waits TEXT,
  status TEXT NOT NULL DEFAULT 'open', decided INTEGER, event INTEGER);
CREATE TABLE IF NOT EXISTS self_code(
  id INTEGER PRIMARY KEY, created INTEGER NOT NULL, goal TEXT NOT NULL, branch TEXT NOT NULL, dir TEXT NOT NULL, sub TEXT NOT NULL DEFAULT '', base TEXT NOT NULL,
  status TEXT NOT NULL, note TEXT, diff TEXT, tainted INTEGER NOT NULL DEFAULT 0, event INTEGER, decided INTEGER);
`
const added: [string, string, string][] = []

const ready = new WeakSet<Store>()
export function selfTables(store: Store): Store {
  if (ready.has(store)) return store
  store.db.exec(schema)
  for (const [table, name, type] of added) {
    const has = store.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === name)
    if (!has) store.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  }
  ready.add(store)
  return store
}

export const pendingById = (store: Store, id: number) => selfTables(store).get<PendingRow>('SELECT * FROM self_pending WHERE id=?', id)
export const openPending = (store: Store) => selfTables(store).all<PendingRow>("SELECT * FROM self_pending WHERE status='open' ORDER BY id")
export const codeById = (store: Store, id: number) => selfTables(store).get<CodeRow>('SELECT * FROM self_code WHERE id=?', id)
export const recentCode = (store: Store, limit = 20) => selfTables(store).all<CodeRow>('SELECT * FROM self_code ORDER BY id DESC LIMIT ?', limit)
