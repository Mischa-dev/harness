import { systemClock } from './clock.mjs'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { CronExpressionParser } from 'cron-parser'

export const uid = () => randomUUID().slice(0, 13)
export const day = () => systemClock.day()
export const clip = (v, n = 9000) =>
  String(typeof v === 'string' ? v : (JSON.stringify(v) ?? '')).slice(0, n)
export const next = (cron, tz, currentDate) =>
  CronExpressionParser.parse(cron, { tz, currentDate: new Date(currentDate) })
    .next()
    .getTime()
const terms = (t) =>
  new Set(
    t
      .toLowerCase()
      .match(/[\p{L}\p{N}_-]{3,}/gu)
      ?.filter(
        (w) =>
          ![
            'what',
            'and',
            'the',
            'can',
            'you',
            'this',
            'that',
            'for',
            'how',
            'are',
            'was',
            'would',
            'have',
          ].includes(w),
      ),
  )
export class Store {
  constructor(path, clock = systemClock) {
    this.clock = clock
    this.db = new DatabaseSync(path)
    this.db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS notes(name TEXT COLLATE NOCASE PRIMARY KEY,value TEXT,kind TEXT,source TEXT,stamp INTEGER);
 CREATE TABLE IF NOT EXISTS revisions(id TEXT PRIMARY KEY,name TEXT COLLATE NOCASE,value TEXT,source TEXT,stamp INTEGER);
 CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,scope TEXT,role TEXT,body TEXT,stamp INTEGER);
 CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(body, content=chat, content_rowid=id);
 CREATE TRIGGER IF NOT EXISTS indexchat AFTER INSERT ON chat BEGIN INSERT INTO search(rowid,body) VALUES(new.id,new.body); END;
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,kind TEXT,body TEXT,status TEXT,due INTEGER,cron TEXT,parent TEXT,result TEXT,stamp INTEGER);
 CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,job TEXT,label TEXT,stamp INTEGER);
 CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS usage(d TEXT,lane TEXT,calls INTEGER,tokens INTEGER,cost REAL,PRIMARY KEY(d,lane));
 UPDATE jobs SET status='uncertain' WHERE status='running' AND kind='action';
 UPDATE jobs SET status='queued' WHERE status='running';
 `)
  }
  run(sql, ...args) {
    return this.db.prepare(sql).run(...args)
  }
  all(sql, ...args) {
    return this.db.prepare(sql).all(...args)
  }
  one(sql, ...args) {
    return this.db.prepare(sql).get(...args)
  }
  get(key) {
    return this.one('SELECT v FROM state WHERE k=?', key)?.v
  }
  set(k, v) {
    this.run('INSERT OR REPLACE INTO state VALUES(?,?)', k, v)
  }
  event(job, label) {
    this.run('INSERT INTO events(job,label,stamp) VALUES(?,?,?)', job, label, this.clock.now())
  }
  say(scope, role, body) {
    this.run(
      'INSERT INTO chat(scope,role,body,stamp) VALUES(?,?,?,?)',
      scope,
      role,
      clip(body, 24000),
      this.clock.now(),
    )
  }
  history(scope, query) {
    let tokens = [...terms(query)].slice(0, 8)
    if (!tokens.length) return []
    return this.all(
      'SELECT chat.role,substr(chat.body,1,700) AS text,stamp FROM search JOIN chat ON chat.id=search.rowid WHERE search MATCH ? AND scope=? ORDER BY rank LIMIT 6',
      tokens.map((x) => '"' + x + '"').join(' OR '),
      scope,
    )
  }
  save(name, value, kind, source) {
    name = name.trim()
    if (!name || name.length > 100 || !value.trim() || value.length > 2000)
      throw Error('Invalid note length')
    const prev = this.one('SELECT * FROM notes WHERE name=?', name)
    if (kind === 'observation' && prev && prev.kind !== 'observation') return 'Confirmed note kept'
    if (prev?.kind === 'skill' && kind !== 'skill') throw Error('Choose a different topic')
    if (kind === 'skill')
      this.run('INSERT INTO revisions VALUES(?,?,?,?,?)', uid(), name, value, source, this.clock.now())
    this.run(
      'INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?)',
      name,
      value,
      kind,
      source,
      this.clock.now(),
    )
    return 'Saved ' + name
  }
  forget(name) {
    this.run('DELETE FROM revisions WHERE name=?', name)
    return this.run('DELETE FROM notes WHERE name=?', name).changes
  }
  recall(query) {
    let q = terms(query)
    return this.all(
      "SELECT * FROM notes WHERE kind!='observation' OR stamp>? ORDER BY stamp DESC",
      this.clock.now() - 30 * 86400000,
    )
      .map((r) => ({ ...r, score: [...terms(r.name + ' ' + r.value)].filter((t) => q.has(t)).length }))
      .filter((r) => r.score)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
  }
  enqueue(
    kind,
    body,
    { due = this.clock.now(), cron = null, parent = null, status = 'queued', id = uid() } = {},
  ) {
    this.run(
      'INSERT OR IGNORE INTO jobs VALUES(?,?,?,?,?,?,?,NULL,?)',
      id,
      kind,
      JSON.stringify(body),
      status,
      due,
      cron,
      parent,
      this.clock.now(),
    )
    return id
  }
  job(id) {
    return this.one('SELECT * FROM jobs WHERE id=?', id)
  }
  exhausted(c, lane) {
    const usage = this.one(
      'SELECT sum(tokens) tokens,sum(cost) cost,sum(CASE WHEN lane=? THEN calls ELSE 0 END) calls FROM usage WHERE d=?',
      lane,
      this.clock.day(),
    )
    return (
      (usage.tokens ?? 0) >= (c.dailyTokens ?? Infinity) ||
      (usage.cost ?? 0) >= (c.dailyUSD ?? Infinity) ||
      (usage.calls ?? 0) >= (lane === 'background' ? (c.backgroundCalls ?? 8) : (c.chatCalls ?? 80))
    )
  }
  reserve(lane, limit) {
    const stamp = this.clock.day()
    if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Model calls disabled')
    if (
      !this.run(
        'INSERT INTO usage VALUES(?,?,1,0,0) ON CONFLICT(d,lane) DO UPDATE SET calls=calls+1 WHERE calls<?',
        stamp,
        lane,
        limit,
      ).changes
    )
      throw Error('Daily call limit reached')
    return stamp
  }
}
