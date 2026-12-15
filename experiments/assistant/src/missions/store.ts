// Where missions and crews are kept: four tables in the assistant's own database, made by this
// file the first time anything touches them (no change to src/store.ts). Everything here is
// plain reading and writing; what a mission or a crew does lives in run.ts and crew.ts.
//
//   missions      one row per mission: the goal, why, when it is done, the plan, its status
//   mission_log   what was done for it, one line at a time, each with the turn that wrote it
//   crews         one row per crew run: its goal, how it works, who started it, its result
//   crew_turns    one row per member turn of a crew, with the event that ran it
//
// To keep something new about a mission, add a column with ALTER TABLE in ensureTables (guarded
// by a look at the columns), never by changing the CREATE statement alone: homes that already
// have the table would not get it.

import type { Store } from '../store.ts'

export type MissionStatus = 'planning' | 'active' | 'waiting' | 'blocked' | 'done' | 'dropped'
/** Statuses that are still open: they count against missions.maxActive. */
export const OPEN: MissionStatus[] = ['planning', 'active', 'waiting', 'blocked']
/** Statuses that wake by themselves when their time comes. */
export const MOVING: MissionStatus[] = ['planning', 'active', 'waiting']

export type Milestone = { title: string; steps: string[]; check: string; state: 'todo' | 'doing' | 'done'; doneAt?: number }

export type MissionRow = {
  id: number
  title: string
  goal: string
  why: string
  done_when: string
  /** JSON list of Milestone. */
  plan: string
  status: MissionStatus
  /** The owner paused it: it keeps its status and does not wake until resumed. */
  paused: number
  waiting_on: string | null
  follow_up: string | null
  waiting_since: number | null
  next_wake: number | null
  /** Failed steps in a row. Reset by a step that worked. */
  failures: number
  /** "owner" when the owner asked for it, "assistant" when it started one unasked. */
  origin: string
  /** Set once any turn that read outside content started or changed it. It never goes back. */
  tainted: number
  turns: number
  created: number
  updated: number
  finished: number | null
  /** The summary it was finished with, or why it was dropped. */
  outcome: string | null
  /** The event of the turn that started it. */
  started_by: number | null
}

export type LogRow = { id: number; mission: number; at: number; kind: string; text: string; evidence: string | null; event: number | null; tainted: number }

export type CrewMode = 'parallel' | 'review' | 'council'
export type CrewMember = { role: string; task: string; profile?: string }
export type CrewRow = {
  id: number
  goal: string
  mode: CrewMode
  status: 'running' | 'done' | 'failed' | 'cancelled'
  /** JSON list of CrewMember, as they were asked for. */
  members: string
  /** Review mode: the most rounds. */
  rounds: number
  /** The event of the turn that started it, and its lane. The result goes back there. */
  starter: number | null
  lane: string
  mission: number | null
  asked: number
  tainted: number
  created: number
  finished: number | null
  result: string | null
  /** A mission turn has been shown the result. */
  seen: number
}
export type CrewTurnRow = {
  id: number
  crew: number
  event: number
  kind: 'member' | 'maker' | 'reviewer' | 'synthesis'
  role: string
  task: string
  profile: string | null
  round: number
  status: 'queued' | 'done' | 'failed' | 'cancelled'
  result: string | null
  tainted: number
  created: number
  finished: number | null
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS missions(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', done_when TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'planning', paused INTEGER NOT NULL DEFAULT 0,
  waiting_on TEXT, follow_up TEXT, waiting_since INTEGER, next_wake INTEGER, failures INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'owner', tainted INTEGER NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, finished INTEGER, outcome TEXT, started_by INTEGER);
CREATE INDEX IF NOT EXISTS missions_due ON missions(status, next_wake);
CREATE TABLE IF NOT EXISTS mission_log(
  id INTEGER PRIMARY KEY, mission INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
  evidence TEXT, event INTEGER, tainted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS mission_log_by ON mission_log(mission, id);
CREATE TABLE IF NOT EXISTS crews(
  id INTEGER PRIMARY KEY, goal TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', members TEXT NOT NULL,
  rounds INTEGER NOT NULL DEFAULT 1, starter INTEGER, lane TEXT NOT NULL, mission INTEGER, asked INTEGER NOT NULL DEFAULT 0,
  tainted INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, finished INTEGER, result TEXT, seen INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS crew_turns(
  id INTEGER PRIMARY KEY, crew INTEGER NOT NULL, event INTEGER NOT NULL, kind TEXT NOT NULL, role TEXT NOT NULL, task TEXT NOT NULL,
  profile TEXT, round INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'queued', result TEXT, tainted INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, finished INTEGER);
CREATE INDEX IF NOT EXISTS crew_turns_by ON crew_turns(crew, id);
`

const ready = new WeakSet<Store>()
/** Make the tables when this store has not got them yet. Cheap after the first call. */
export function ensureTables(store: Store): Store {
  if (ready.has(store)) return store
  for (const statement of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) store.run(statement)
  ready.add(store)
  return store
}

// --- missions ------------------------------------------------------------------------------------

export function getMission(store: Store, id: number): MissionRow | undefined {
  return ensureTables(store).get<MissionRow>('SELECT * FROM missions WHERE id=?', id)
}

export function listMissions(store: Store, options: { open?: boolean; limit?: number } = {}): MissionRow[] {
  ensureTables(store)
  if (options.open) return store.all<MissionRow>(`SELECT * FROM missions WHERE status IN (${OPEN.map(() => '?').join(',')}) ORDER BY id`, ...OPEN)
  return store.all<MissionRow>('SELECT * FROM missions ORDER BY finished IS NOT NULL, COALESCE(finished, 0) DESC, id DESC LIMIT ?', options.limit ?? 100)
}

export const openCount = (store: Store) => ensureTables(store).get<{ n: number }>(`SELECT COUNT(*) n FROM missions WHERE status IN (${OPEN.map(() => '?').join(',')})`, ...OPEN)!.n

export function insertMission(store: Store, row: Omit<MissionRow, 'id' | 'paused' | 'failures' | 'turns' | 'finished' | 'outcome' | 'waiting_on' | 'follow_up' | 'waiting_since'>): number {
  ensureTables(store)
  return Number(
    store.run(
      'INSERT INTO missions(title,goal,why,done_when,plan,status,next_wake,origin,tainted,created,updated,started_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      row.title,
      row.goal,
      row.why,
      row.done_when,
      row.plan,
      row.status,
      row.next_wake,
      row.origin,
      row.tainted,
      row.created,
      row.updated,
      row.started_by,
    ).lastInsertRowid,
  )
}

type Changeable = Partial<Omit<MissionRow, 'id' | 'created'>>
/** Change some columns of a mission. Column names come from this code, never from a caller's text. */
export function updateMission(store: Store, id: number, change: Changeable, now: number) {
  const entries = Object.entries({ ...change, updated: now }).filter(([, v]) => v !== undefined)
  ensureTables(store).run(`UPDATE missions SET ${entries.map(([k]) => `${k}=?`).join(', ')} WHERE id=?`, ...(entries.map(([, v]) => v) as (string | number | null)[]), id)
}

export function addLog(store: Store, entry: { mission: number; at: number; kind: string; text: string; evidence?: string | null; event?: number | null; tainted?: boolean }): number {
  return Number(
    ensureTables(store).run('INSERT INTO mission_log(mission,at,kind,text,evidence,event,tainted) VALUES(?,?,?,?,?,?,?)', entry.mission, entry.at, entry.kind, entry.text.slice(0, 4000), entry.evidence?.slice(0, 4000) ?? null, entry.event ?? null, entry.tainted ? 1 : 0)
      .lastInsertRowid,
  )
}

/** The latest `limit` lines of a mission's log, oldest first. */
export function recentLog(store: Store, mission: number, limit: number): LogRow[] {
  return ensureTables(store).all<LogRow>('SELECT * FROM mission_log WHERE mission=? ORDER BY id DESC LIMIT ?', mission, limit).reverse()
}

export function milestonesOf(row: Pick<MissionRow, 'plan'>): Milestone[] {
  try {
    const list = JSON.parse(row.plan) as unknown
    return Array.isArray(list) ? (list as Milestone[]) : []
  } catch {
    return []
  }
}

/** The mission event waiting or running for this mission, if there is one. */
export function pendingWake(store: Store, mission: number) {
  return store.get<{ id: number; status: string }>("SELECT id, status FROM events WHERE kind='mission' AND status IN ('queued','running') AND json_extract(body,'$.mission')=? ORDER BY id LIMIT 1", mission)
}

// --- crews ---------------------------------------------------------------------------------------

export function getCrew(store: Store, id: number): CrewRow | undefined {
  return ensureTables(store).get<CrewRow>('SELECT * FROM crews WHERE id=?', id)
}
export function crewTurns(store: Store, crew: number): CrewTurnRow[] {
  return ensureTables(store).all<CrewTurnRow>('SELECT * FROM crew_turns WHERE crew=? ORDER BY id', crew)
}
export function crewsOf(store: Store, mission: number): CrewRow[] {
  return ensureTables(store).all<CrewRow>('SELECT * FROM crews WHERE mission=? ORDER BY id', mission)
}
export const membersOf = (crew: Pick<CrewRow, 'members'>) => JSON.parse(crew.members) as CrewMember[]
