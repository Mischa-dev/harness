// Runtime state in one SQLite file. Private to this runtime: nothing here is portable memory.
// Everything a restart needs to carry on is in these tables.

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Clock } from './clock.ts'

export type EventRow = {
  id: number
  kind: string
  lane: string
  body: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  due: number
  created: number
  started: number | null
  finished: number | null
  attempts: number
  session: string | null
  result: string | null
  error: string | null
}

export type MessageRow = { id: number; role: 'user' | 'assistant' | 'note'; text: string; created: number; event: number | null; channel: string | null }
export type ActivityRow = { id: number; event: number | null; at: number; kind: string; text: string }
export type JobRow = {
  id: number
  title: string
  prompt: string
  cron: string | null
  every_min: number | null
  due: number
  enabled: number
  created: number
  last_run: number | null
  runs: number
  /** Set when it was created in a turn that had read outside content. */
  tainted: number
}
export type LoopRow = { id: number; title: string; detail: string; due: number | null; status: 'open' | 'done' | 'dropped'; created: number; closed: number | null; outcome: string | null }
export type ApprovalRow = {
  id: number
  event: number | null
  lane: string
  session: string | null
  tool: string
  input: string
  hash: string
  kind: string
  summary: string
  reason: string
  tainted: number
  promotable: number
  status: 'pending' | 'approved' | 'declined' | 'used' | 'expired'
  note: string | null
  created: number
  decided: number | null
  /** The change itself (a diff, the arguments), for the card. */
  detail: string
}
export type PitchRow = {
  id: number
  title: string
  why: string
  plan: string
  effort: string
  status: 'proposed' | 'accepted' | 'later' | 'declined' | 'less'
  note: string | null
  created: number
  decided: number | null
}

export type QuestionRow = {
  id: number
  event: number | null
  lane: string
  session: string | null
  question: string
  /** JSON list of the choices offered. */
  options: string
  status: 'pending' | 'answered' | 'expired'
  answer: string | null
  created: number
  decided: number | null
}
export type StepRow = { id: number; event: number; at: number; kind: string; text: string }

const schema = `
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, lane TEXT NOT NULL, body TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued', due INTEGER NOT NULL, created INTEGER NOT NULL,
  started INTEGER, finished INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
  session TEXT, result TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS events_ready ON events(status, lane, due);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, event INTEGER, channel TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(text, content='messages', content_rowid='id');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, event INTEGER, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, cron TEXT, every_min INTEGER,
  due INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, last_run INTEGER, runs INTEGER NOT NULL DEFAULT 0,
  tainted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS loops(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', due INTEGER,
  status TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL, closed INTEGER, outcome TEXT);
CREATE TABLE IF NOT EXISTS approvals(
  id INTEGER PRIMARY KEY, event INTEGER, lane TEXT NOT NULL, session TEXT, tool TEXT NOT NULL, input TEXT NOT NULL,
  hash TEXT NOT NULL, kind TEXT NOT NULL, summary TEXT NOT NULL, reason TEXT NOT NULL, tainted INTEGER NOT NULL DEFAULT 0,
  promotable INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', note TEXT, created INTEGER NOT NULL, decided INTEGER,
  announced INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS pitches(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, why TEXT NOT NULL, plan TEXT NOT NULL, effort TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'proposed', note TEXT, created INTEGER NOT NULL, decided INTEGER, announced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS questions(
  id INTEGER PRIMARY KEY, event INTEGER, lane TEXT NOT NULL, session TEXT, question TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending', answer TEXT, created INTEGER NOT NULL, decided INTEGER, announced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS steps(id INTEGER PRIMARY KEY, event INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS steps_event ON steps(event, id);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage(day TEXT NOT NULL, lane TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', turns INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, PRIMARY KEY(day, lane, model));
`

type Value = string | number | null

export class Store {
  db: DatabaseSync
  clock: Clock

  constructor(file: string, clock: Clock) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.clock = clock
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;')
    this.db.exec(schema)
    this.upgrade()
  }

  /** A database made by an earlier version gets the columns it lacks. Nothing is ever dropped. */
  private upgrade() {
    const has = (table: string, column: string) => this.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === column)
    const add = (table: string, column: string, type: string) => {
      if (!has(table, column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    }
    add('approvals', 'announced', 'INTEGER NOT NULL DEFAULT 0')
    add('approvals', 'detail', "TEXT NOT NULL DEFAULT ''")
    add('pitches', 'announced', 'INTEGER NOT NULL DEFAULT 0')
    add('jobs', 'tainted', 'INTEGER NOT NULL DEFAULT 0')
    if (!has('usage', 'model')) {
      this.db.exec(`ALTER TABLE usage RENAME TO usage_old;
        CREATE TABLE usage(day TEXT NOT NULL, lane TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', turns INTEGER NOT NULL DEFAULT 0,
          tokens INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, PRIMARY KEY(day, lane, model));
        INSERT INTO usage(day,lane,model,turns,tokens,cost) SELECT day,lane,'',turns,tokens,cost FROM usage_old;
        DROP TABLE usage_old;`)
    }
  }

  run(sql: string, ...args: Value[]) {
    return this.db.prepare(sql).run(...args)
  }
  get<T>(sql: string, ...args: Value[]): T | undefined {
    return this.db.prepare(sql).get(...args) as T | undefined
  }
  all<T>(sql: string, ...args: Value[]): T[] {
    return this.db.prepare(sql).all(...args) as T[]
  }
  close() {
    this.db.close()
  }

  // --- key/value ---
  kv(key: string): string | undefined {
    return this.get<{ value: string }>('SELECT value FROM kv WHERE key=?', key)?.value
  }
  setKv(key: string, value: string) {
    this.run('INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value)
  }
  delKv(key: string) {
    this.run('DELETE FROM kv WHERE key=?', key)
  }

  // --- events: everything the assistant reacts to goes through this queue ---
  enqueue(kind: string, lane: string, body: unknown = {}, due = this.clock.now()): number {
    const now = this.clock.now()
    return Number(this.run('INSERT INTO events(kind,lane,body,due,created) VALUES(?,?,?,?,?)', kind, lane, JSON.stringify(body), due, now).lastInsertRowid)
  }
  event(id: number) {
    return this.get<EventRow>('SELECT * FROM events WHERE id=?', id)
  }
  /** Claim the next ready event in a lane. */
  claim(lane: string): EventRow | undefined {
    const now = this.clock.now()
    const row = this.get<EventRow>("SELECT * FROM events WHERE status='queued' AND lane=? AND due<=? ORDER BY due, id LIMIT 1", lane, now)
    if (!row) return undefined
    this.run("UPDATE events SET status='running', started=?, attempts=attempts+1 WHERE id=?", now, row.id)
    return this.event(row.id)
  }
  finish(id: number, status: 'done' | 'failed' | 'cancelled', result: string | null, error: string | null = null) {
    this.run('UPDATE events SET status=?, finished=?, result=?, error=? WHERE id=?', status, this.clock.now(), result, error, id)
  }
  /** After a restart, work that was running goes back in the queue once; a second crash fails it. */
  recover(): { requeued: number; failed: number } {
    const failed = this.run("UPDATE events SET status='failed', error='Interrupted twice by a restart', finished=? WHERE status='running' AND attempts>=2", this.clock.now())
    const requeued = this.run("UPDATE events SET status='queued' WHERE status='running'")
    return { requeued: Number(requeued.changes), failed: Number(failed.changes) }
  }

  // --- conversation ---
  say(role: MessageRow['role'], text: string, event: number | null = null, channel: string | null = null): number {
    return Number(this.run('INSERT INTO messages(role,text,created,event,channel) VALUES(?,?,?,?,?)', role, text, this.clock.now(), event, channel).lastInsertRowid)
  }
  recentMessages(limit: number, before?: number): MessageRow[] {
    const rows = before
      ? this.all<MessageRow>('SELECT * FROM messages WHERE id<? ORDER BY id DESC LIMIT ?', before, limit)
      : this.all<MessageRow>('SELECT * FROM messages ORDER BY id DESC LIMIT ?', limit)
    return rows.reverse()
  }
  messagesSince(ts: number): MessageRow[] {
    return this.all<MessageRow>('SELECT * FROM messages WHERE created>=? ORDER BY id', ts)
  }
  search(query: string, limit = 8): MessageRow[] {
    const terms = query.match(/[\p{L}\p{N}_]+/gu)
    if (!terms?.length) return []
    const match = terms.map((t) => `"${t}"`).join(' OR ')
    return this.all<MessageRow>('SELECT m.* FROM messages_fts f JOIN messages m ON m.id=f.rowid WHERE messages_fts MATCH ? ORDER BY rank LIMIT ?', match, limit)
  }

  // --- activity: what it did, for the owner to see ---
  log(kind: string, text: string, event: number | null = null): ActivityRow {
    const at = this.clock.now()
    const id = Number(this.run('INSERT INTO activity(event,at,kind,text) VALUES(?,?,?,?)', event, at, kind, text.slice(0, 2000)).lastInsertRowid)
    return { id, event, at, kind, text }
  }
  activity(limit = 100, since = 0): ActivityRow[] {
    return this.all<ActivityRow>('SELECT * FROM activity WHERE at>=? ORDER BY id DESC LIMIT ?', since, limit).reverse()
  }

  // --- what each turn did, step by step ---
  step(event: number, kind: string, text: string) {
    this.run('INSERT INTO steps(event,at,kind,text) VALUES(?,?,?,?)', event, this.clock.now(), kind, text.slice(0, 4000))
  }
  steps(event: number): StepRow[] {
    return this.all<StepRow>('SELECT * FROM steps WHERE event=? ORDER BY id', event)
  }

  // --- usage: turns, tokens and cost by day, lane and model ---
  addUsage(day: string, lane: string, model: string, tokens: number, cost: number) {
    this.run(
      'INSERT INTO usage(day,lane,model,turns,tokens,cost) VALUES(?,?,?,1,?,?) ON CONFLICT(day,lane,model) DO UPDATE SET turns=turns+1, tokens=tokens+excluded.tokens, cost=cost+excluded.cost',
      day,
      lane,
      model,
      tokens,
      cost,
    )
  }
  usage(day: string, lane: string) {
    return this.get<{ turns: number; tokens: number; cost: number }>('SELECT COALESCE(SUM(turns),0) turns, COALESCE(SUM(tokens),0) tokens, COALESCE(SUM(cost),0) cost FROM usage WHERE day=? AND lane=?', day, lane)!
  }
  /** Model cost for every day that starts with this: "2026-12-14" for a day, "2026-12" for a month. */
  spent(dayPrefix: string): number {
    return this.get<{ cost: number }>('SELECT COALESCE(SUM(cost),0) cost FROM usage WHERE day LIKE ?', dayPrefix + '%')!.cost
  }
  usageRows(sinceDay: string) {
    return this.all<{ day: string; lane: string; model: string; turns: number; tokens: number; cost: number }>('SELECT * FROM usage WHERE day>=? ORDER BY day, lane, model', sinceDay)
  }

  // --- open loops: things promised or waiting ---
  openLoops(): LoopRow[] {
    return this.all<LoopRow>("SELECT * FROM loops WHERE status='open' ORDER BY COALESCE(due, 9e18), id")
  }
  // --- schedules ---
  jobs(): JobRow[] {
    return this.all<JobRow>('SELECT * FROM jobs WHERE enabled=1 ORDER BY due')
  }
  // --- approvals and pitches ---
  pendingApprovals(): ApprovalRow[] {
    return this.all<ApprovalRow>("SELECT * FROM approvals WHERE status='pending' ORDER BY id")
  }
  pendingQuestions(): QuestionRow[] {
    return this.all<QuestionRow>("SELECT * FROM questions WHERE status='pending' ORDER BY id")
  }
  openPitches(): PitchRow[] {
    return this.all<PitchRow>("SELECT * FROM pitches WHERE status='proposed' ORDER BY id")
  }
}
