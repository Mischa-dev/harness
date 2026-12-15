// Recall: search over everything the assistant has written down.
//
// The assistant's memory is plain files the owner can edit: the state folder (USER.md, MEMORY.md,
// notes, the journal, skills, the handoff) and the area pages. Only a few of them are shown every
// session. This part makes the rest findable, with no model call and no network:
//
//   the index      Two tables in the assistant's own database: memory_files (what was read, and
//                  when) and memory_chunks (FTS5, one row per piece of a file). A file is cut
//                  into pieces by markdown heading. Only files whose size or modified time
//                  changed are read again; a deleted file loses its pieces.
//   search()       Keyword search over those pieces and over past conversation (the store's
//                  message index), ranked by how many of the words matched, FTS5's bm25, and a
//                  mild boost for recent text.
//   for the model  the recall tool, and auto-recall: a turn:before hook that puts the best few
//                  notes under the incoming message.
//   for the owner  /recall, GET /api/recall, GET /api/memory/health.
//   memory-size    a prompt section that says when USER.md or MEMORY.md has outgrown its limit.
//
// Why the index lives in the store's database and not a file of its own: the conversation index
// is already there, so one connection answers both searches, it is opened and closed with the
// store, and nothing new needs backing up or ignoring. The index is disposable. Drop the two
// memory_ tables and the next search builds them again from the files.
//
// To change it: the chunking is chunkMarkdown(), the words that count are queryTerms(), the
// ranking is the `score` function in search(), what auto-recall shows is recallBlock(). The
// numbers are settings (config.settings.recall, described in docs/memory.md). What the model is
// told when a memory file is too long is prompts/memory-size.md. What "/recall" says when it
// finds nothing is registered under "recall." in a words.json. To switch the whole part off,
// name "memory" in config.parts.without.

import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { DAY, localDay, localStamp, MINUTE } from '../clock.ts'
import type { Config } from '../config.ts'
import { fill, readPrompt, type Paths } from '../home.ts'
import { promptValues } from '../prompt.ts'
import { registerCommand, registerHook, registerRoute, registerSection, registerSettings, registerTool, settingsOf } from '../registry.ts'
import type { Store } from '../store.ts'
import { registerWords, say } from '../words.ts'

// --- settings -----------------------------------------------------------------------------------

export type RecallSettings = {
  chunkChars: number
  pieceChars: number
  blockChars: number
  minTerms: number
  recencyBoost: number
  halfLifeDays: number
  headingWeight: number
  everyMinutes: number
  extensions: string[]
  maxFileKb: number
  stemming: boolean
  shownWhole: string[]
  kinds: string[]
  stopwords: string[]
  conversation: boolean
  results: number
  conversationChars: number
}

const DEFAULTS: RecallSettings = {
  chunkChars: 1200,
  pieceChars: 700,
  blockChars: 2400,
  minTerms: 2,
  recencyBoost: 0.3,
  halfLifeDays: 30,
  headingWeight: 2,
  everyMinutes: 5,
  extensions: ['.md', '.markdown', '.txt'],
  maxFileKb: 512,
  stemming: true,
  shownWhole: ['state/USER.md', 'state/MEMORY.md', 'state/handoff.md', 'areas/'],
  kinds: ['chat', 'job', 'task', 'hook'],
  stopwords: [],
  conversation: true,
  results: 6,
  conversationChars: 1200,
}

registerSettings('recall', {
  description: 'How the assistant\'s notes are indexed, searched and recalled. Whether recall happens before each turn, and how many pieces, are memory.recall and memory.recallMax.',
  defaults: DEFAULTS,
  schema: Type.Object(
    {
      chunkChars: Type.Integer({ minimum: 200, maximum: 20_000, description: 'A section of a note longer than this many characters is cut into several pieces, at blank lines.' }),
      pieceChars: Type.Integer({ minimum: 100, maximum: 20_000, description: 'Most characters of one recalled piece that is put in front of the model before a turn.' }),
      blockChars: Type.Integer({ minimum: 400, maximum: 50_000, description: 'Most characters of all the pieces put in front of the model before a turn.' }),
      minTerms: Type.Integer({ minimum: 1, maximum: 10, description: 'Before a turn, a note is only shown when it contains at least this many different words of the message. A message with fewer words that count needs all of them.' }),
      recencyBoost: Type.Number({ minimum: 0, maximum: 5, description: 'How much a note changed just now is preferred over an old one. 0.3 means up to 30% more score. 0 switches it off.' }),
      halfLifeDays: Type.Number({ minimum: 0.1, maximum: 3650, description: 'After this many days the boost for recent text has halved.' }),
      headingWeight: Type.Number({ minimum: 0, maximum: 20, description: 'How much more a word in a heading or a file name counts than a word in the text.' }),
      everyMinutes: Type.Integer({ minimum: 1, maximum: 1440, description: 'How often the files are checked for changes in the background. A search always checks first, whatever this says.' }),
      extensions: Type.Array(Type.String({ pattern: '^\\.[A-Za-z0-9]+$' }), { description: 'File endings that are indexed.' }),
      maxFileKb: Type.Integer({ minimum: 1, maximum: 100_000, description: 'A file larger than this is not indexed.' }),
      stemming: Type.Boolean({ description: 'Match English word forms ("meeting" finds "meetings"). Switch it off for notes in another language.' }),
      shownWhole: Type.Array(Type.String(), { description: 'Files the model already sees whole, so recall before a turn never repeats them. A path under the home; one ending in "/" covers a folder.' }),
      kinds: Type.Array(Type.String(), { description: 'The kinds of event that get recall before the turn.' }),
      stopwords: Type.Array(Type.String(), { description: 'Extra words to ignore in a search, on top of the built-in English ones.' }),
      conversation: Type.Boolean({ description: 'Whether the recall tool, /recall and the route also search past conversation.' }),
      results: Type.Integer({ minimum: 1, maximum: 20, description: 'How many results the recall tool gives when the model does not say, and how many /recall shows.' }),
      conversationChars: Type.Integer({ minimum: 200, maximum: 20_000, description: 'Most characters of one past message a search result shows.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
})

const settings = (config: Config) => settingsOf<RecallSettings>(config, 'recall')

// --- chunking: one piece per markdown section ---------------------------------------------------

export type Chunk = {
  /** The headings above this piece, outermost first: "Projects > Garden > Plan". Empty before the first heading. */
  heading: string
  /** The line of the file where this piece starts, counted from 1. */
  line: number
  text: string
}

/** A paragraph too long for one piece is cut at line ends, and a single line that is too long is cut flat. */
function cutParagraph(first: number, lines: string[], max: number): { line: number; text: string }[] {
  if (lines.join('\n').length <= max) return [{ line: first, text: lines.join('\n') }]
  const out: { line: number; text: string }[] = []
  let text = ''
  let start = first
  const flush = () => {
    if (text) out.push({ line: start, text })
    text = ''
  }
  lines.forEach((line, i) => {
    const parts: string[] = []
    for (let at = 0; at < line.length; at += max) parts.push(line.slice(at, at + max))
    for (const part of parts) {
      if (text && text.length + part.length + 1 > max) flush()
      if (!text) start = first + i
      text = text ? `${text}\n${part}` : part
    }
  })
  flush()
  return out
}

/**
 * Cut a note into pieces by heading. Each piece knows the headings above it and the line it
 * starts on, so a search result can say where to open the file. A section longer than maxChars
 * becomes several pieces, cut at blank lines. Text without headings is cut by size alone.
 */
export function chunkMarkdown(source: string, maxChars = DEFAULTS.chunkChars): Chunk[] {
  const lines = source.split(/\r?\n/)
  type Section = { heading: string; line: number; body: number; lines: string[] }
  const sections: Section[] = []
  const trail: { level: number; title: string }[] = []
  let current: Section = { heading: '', line: 1, body: 1, lines: [] }
  let fence: { char: string; length: number } | undefined
  let at = 0
  // Front matter is a settings header. A "# comment" inside it must not start a section.
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
    if (end > 0) {
      current.lines.push(...lines.slice(0, end + 1))
      at = end + 1
    }
  }
  for (; at < lines.length; at++) {
    const line = lines[at]!
    // Inside a code block a line starting with # is code, not a heading.
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark && !fence) fence = { char: mark[0]!, length: mark.length }
    else if (mark && fence && mark[0] === fence.char && mark.length >= fence.length) fence = undefined
    const head = fence || mark ? null : /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line)
    if (!head) {
      current.lines.push(line)
      continue
    }
    sections.push(current)
    const level = head[1]!.length
    while (trail.length && trail.at(-1)!.level >= level) trail.pop()
    trail.push({ level, title: head[2]! })
    current = { heading: trail.map((t) => t.title).join(' > '), line: at + 1, body: at + 2, lines: [] }
  }
  sections.push(current)

  const out: Chunk[] = []
  for (const section of sections) {
    const blocks: { line: number; text: string }[] = []
    let paragraph: string[] = []
    let first = 0
    const end = () => {
      if (paragraph.length) blocks.push(...cutParagraph(first, paragraph, maxChars))
      paragraph = []
    }
    section.lines.forEach((line, i) => {
      if (!line.trim()) return end()
      if (!paragraph.length) first = section.body + i
      paragraph.push(line)
    })
    end()
    // A heading with nothing under it makes no piece of its own: its words are in the heading of every piece below it.
    let text = ''
    let line = 0
    let opened = false
    const push = () => {
      // The first piece of a section starts at its heading, so opening the file there shows the heading too.
      out.push({ heading: section.heading, line: opened ? line : section.line, text })
      opened = true
      text = ''
    }
    for (const block of blocks) {
      if (text && text.length + block.text.length + 2 > maxChars) push()
      if (!text) line = block.line
      text = text ? `${text}\n\n${block.text}` : block.text
    }
    if (text) push()
  }
  return out
}

// --- building a search from free text -----------------------------------------------------------

// Words that say nothing about the subject. A search made only of these finds nothing before a turn.
const STOP = new Set(
  (
    'a about above after again all also am an and any are as at be because been before being below both but by can could did do does doing done down each few for from ' +
    'further get got had has have having he her here hers him his how i if in into is it its just let like me more most much my need no nor not now of off on once one only or other our out ' +
    'over own same she should so some still such than that the their them then there these they this those through to too under until up us very want was we were what when where which ' +
    'while who whom why will with would you your yours ' +
    'ok okay yes yeah yep nope thanks thank please hi hello hey sure hmm well maybe really think know tell say said going go make made thing things something anything'
  ).split(' '),
)

const words = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].map((w) => w.slice(0, 64))

/**
 * The words of a text that are worth searching for: lower-cased, each once, without the ones
 * that say nothing. Only letters and digits survive, so nothing a person types can become
 * search syntax.
 */
export function queryTerms(text: string, extraStop: string[] = [], max = 32): string[] {
  const extra = new Set(extraStop.map((w) => w.toLowerCase()))
  return words(text)
    .filter((w) => w.length > 1 && !STOP.has(w) && !extra.has(w))
    .slice(0, max)
}

/**
 * An FTS5 query that matches any of the terms. Every term is quoted, so FTS5 reads it as a
 * word and never as an operator (AND, NEAR, a column name, a minus). With prefix, the last term
 * also matches words that start with it, which is what a search box wants while someone types.
 */
export function ftsQuery(terms: string[], prefix = false): string {
  return terms.map((term, i) => `"${term.replaceAll('"', '""')}"${prefix && i === terms.length - 1 ? '*' : ''}`).join(' OR ')
}

// --- the index ----------------------------------------------------------------------------------

const SHAPE_KEY = 'memory:index:shape'
const AT_KEY = 'memory:index:at'
/** Raise this when the tables or the chunking change in a way old rows do not fit. The index is then rebuilt. */
const INDEX_VERSION = 1
const MAX_FILES = 5000

const ready = new WeakMap<Store, string>()

/** Make the tables, and start over when a setting that shapes them has changed. */
function prepare(assistant: Assistant): RecallSettings {
  const { store, config } = assistant
  const s = settings(config)
  const shape = JSON.stringify([INDEX_VERSION, s.chunkChars, s.stemming, [...s.extensions].map((e) => e.toLowerCase()).sort(), s.maxFileKb])
  if (ready.get(store) === shape) return s
  if (store.kv(SHAPE_KEY) !== shape) {
    store.db.exec('DROP TABLE IF EXISTS memory_chunks; DROP TABLE IF EXISTS memory_files;')
    store.setKv(SHAPE_KEY, shape)
  }
  // "name" holds the words of the file's path, so a note called dentist.md is found by "dentist".
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS memory_files(path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime INTEGER NOT NULL, chunks INTEGER NOT NULL, indexed INTEGER NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_chunks USING fts5(text, heading, name, path UNINDEXED, line UNINDEXED, mtime UNINDEXED,
      tokenize='${s.stemming ? 'porter ' : ''}unicode61 remove_diacritics 2');`)
  ready.set(store, shape)
  return s
}

/** The folders that are indexed, with the name each goes by in a result: its path under the home. */
function roots(paths: Paths): { label: string; dir: string }[] {
  const label = (dir: string, fallback: string) => {
    const rel = relative(paths.root, dir)
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : fallback
  }
  return [
    { label: label(paths.state, 'state'), dir: paths.state },
    { label: label(paths.areas, 'areas'), dir: paths.areas },
  ]
}

/** Where a result's path is on disk, so the model can open it. */
export function fileOf(paths: Paths, path: string): string {
  for (const root of roots(paths)) if (path.startsWith(root.label + '/')) return join(root.dir, ...path.slice(root.label.length + 1).split('/'))
  return join(paths.root, ...path.split('/'))
}

type Found = { path: string; file: string; size: number; mtime: number }

function noteFiles(paths: Paths, s: RecallSettings): Found[] {
  const endings = new Set(s.extensions.map((e) => e.toLowerCase()))
  const out: Found[] = []
  const visit = (dir: string, label: string, depth: number) => {
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return // a folder that is not there yet has nothing to index
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || out.length >= MAX_FILES) continue
      const file = join(dir, entry.name)
      const path = `${label}/${entry.name}`
      // Links are not followed, so a link to a large folder elsewhere cannot pull it in.
      if (entry.isDirectory()) {
        if (depth < 8) visit(file, path, depth + 1)
      } else if (entry.isFile() && endings.has(extname(entry.name).toLowerCase())) {
        try {
          const stat = statSync(file)
          if (stat.size <= s.maxFileKb * 1024) out.push({ path, file, size: stat.size, mtime: Math.round(stat.mtimeMs) })
        } catch {
          // Deleted between listing and looking: the next pass sees it gone.
        }
      }
    }
  }
  for (const root of roots(paths)) visit(root.dir, root.label, 0)
  return out
}

/**
 * Bring the index in line with the files. Only a file whose size or modified time differs from
 * what was indexed is read again, so calling this often costs a directory listing and nothing more.
 */
export function sync(assistant: Assistant): { files: number; chunks: number; changed: number } {
  const s = prepare(assistant)
  const { store, paths, clock } = assistant
  const known = new Map(store.all<{ path: string; size: number; mtime: number }>('SELECT path, size, mtime FROM memory_files').map((row) => [row.path, row]))
  const found = noteFiles(paths, s)
  const stale = found.filter((f) => {
    const was = known.get(f.path)
    return !was || was.size !== f.size || was.mtime !== f.mtime
  })
  const seen = new Set(found.map((f) => f.path))
  const gone = [...known.keys()].filter((path) => !seen.has(path))
  if (stale.length || gone.length) {
    const now = clock.now()
    store.db.exec('BEGIN')
    try {
      for (const path of [...gone, ...stale.map((f) => f.path)]) store.run('DELETE FROM memory_chunks WHERE path=?', path)
      for (const path of gone) store.run('DELETE FROM memory_files WHERE path=?', path)
      for (const f of stale) {
        let text = ''
        try {
          text = readFileSync(f.file, 'utf8')
        } catch {
          // Unreadable right now: indexed as empty, and read again when it changes.
        }
        // A file with zero bytes in it is not text, whatever its name says.
        const chunks = text.includes('\u0000') ? [] : chunkMarkdown(text, s.chunkChars)
        const name = f.path.replace(/\.[^./]+$/, '').replace(/[/_.-]+/g, ' ')
        for (const c of chunks) store.run('INSERT INTO memory_chunks(text, heading, name, path, line, mtime) VALUES(?,?,?,?,?,?)', c.text, c.heading, name, f.path, c.line, f.mtime)
        store.run(
          'INSERT INTO memory_files(path, size, mtime, chunks, indexed) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime=excluded.mtime, chunks=excluded.chunks, indexed=excluded.indexed',
          f.path,
          f.size,
          f.mtime,
          chunks.length,
          now,
        )
      }
      store.db.exec('COMMIT')
    } catch (e) {
      store.db.exec('ROLLBACK')
      throw e
    }
    store.setKv(AT_KEY, String(now))
  }
  const counts = store.get<{ files: number; chunks: number }>('SELECT count(*) files, COALESCE(sum(chunks), 0) chunks FROM memory_files')!
  return { files: counts.files, chunks: counts.chunks, changed: stale.length + gone.length }
}

// --- search -------------------------------------------------------------------------------------

export type Hit = {
  /** "note": a piece of a file. "conversation": something said in chat. */
  source: 'note' | 'conversation'
  /** For a note, the file's path under the home. For conversation, "conversation". */
  path: string
  /** For a note, the line the piece starts on. For conversation, the message's number. */
  line: number
  /** For a note, the headings above the piece. For conversation, who said it. */
  heading: string
  text: string
  /** When the file was last changed, or when the message was sent. */
  at: number
  /** Higher is better. Only comparable within one search. */
  score: number
}

export type SearchOptions = {
  max?: number
  /** The last word also matches words that start with it. */
  prefix?: boolean
  sources?: Hit['source'][]
  /** Paths (or folders, ending in "/") whose pieces are left out. */
  skip?: string[]
  /** Only conversation from before this time. */
  before?: number
  /** Keep only notes that share enough words with the query (settings.minTerms). For recall nobody asked for. */
  strict?: boolean
}

/** Which of the terms each candidate row contains. One small query per term, limited to the candidates. */
function termsIn(store: Store, table: string, queries: Map<string, string>, ids: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>()
  if (!ids.length) return out
  // The ids are row numbers read from the database a moment ago, so joining them into the SQL is safe.
  const list = ids.join(',')
  for (const [term, match] of queries)
    for (const row of store.all<{ id: number }>(`SELECT rowid id FROM ${table} WHERE ${table} MATCH ? AND rowid IN (${list})`, match)) {
      const have = out.get(row.id)
      if (have) have.push(term)
      else out.set(row.id, [term])
    }
  return out
}

/** Terms found in more than a quarter of all pieces say little about any one of them. Too few pieces to tell: none. */
function commonTerms(store: Store, terms: string[]): Set<string> {
  const total = store.get<{ n: number }>('SELECT count(*) n FROM memory_chunks')!.n
  if (total < 12) return new Set()
  return new Set(terms.filter((term) => store.get<{ n: number }>('SELECT count(*) n FROM memory_chunks WHERE memory_chunks MATCH ?', `"${term}"`)!.n > total / 4))
}

const skipped = (path: string, skip: string[]) => skip.some((s) => (s.endsWith('/') ? path.startsWith(s) : path === s))

/**
 * Search the notes and past conversation by keyword. Checks the files for changes first, so a
 * note written a moment ago is found.
 */
export function search(assistant: Assistant, query: string, options: SearchOptions = {}): Hit[] {
  const { store, clock, config } = assistant
  const s = prepare(assistant)
  sync(assistant)
  let terms = queryTerms(query, s.stopwords)
  // Someone who searches for "the who" means it. Unasked recall does not fall back like this.
  if (!terms.length && !options.strict) terms = words(query).slice(0, 32)
  if (!terms.length) return []
  const max = Math.min(Math.max(Math.floor(options.max ?? 5) || 5, 1), 50)
  const pool = Math.max(40, max * 6)
  const sources = options.sources ?? (s.conversation ? ['note', 'conversation'] : ['note'])
  const match = ftsQuery(terms, options.prefix)
  const queries = new Map(terms.map((term, i) => [term, ftsQuery([term], options.prefix && i === terms.length - 1)]))
  const now = clock.now()
  // The ranking. Three things, in this order of weight:
  //   how many of the words the piece has (0 to 1),
  //   bm25, which prefers rare words and short pieces, squeezed into 0 to 1 so a small pile of notes
  //   (where bm25 is close to zero for everything) still ranks by the first,
  //   and a mild boost for text that changed recently.
  const score = (rank: number, matched: number, at: number) => {
    const fit = matched / terms.length + -rank / (-rank + 4)
    const age = Math.max(0, now - at) / DAY
    return +(fit * (1 + s.recencyBoost * 0.5 ** (age / s.halfLifeDays))).toFixed(4)
  }
  const hits: Hit[] = []

  if (sources.includes('note')) {
    const rows = store
      .all<{ id: number; path: string; line: number; heading: string; text: string; mtime: number; rank: number }>(
        'SELECT rowid id, path, line, heading, text, mtime, bm25(memory_chunks, 1.0, ?, ?) rank FROM memory_chunks WHERE memory_chunks MATCH ? ORDER BY rank LIMIT ?',
        s.headingWeight,
        s.headingWeight,
        match,
        pool,
      )
      .filter((row) => !skipped(row.path, options.skip ?? []))
    const matched = termsIn(store, 'memory_chunks', queries, rows.map((r) => r.id))
    const common = options.strict ? commonTerms(store, terms) : new Set<string>()
    const needed = Math.max(1, Math.min(s.minTerms, terms.filter((t) => !common.has(t)).length))
    for (const row of rows) {
      const has = matched.get(row.id) ?? []
      if (options.strict && has.filter((t) => !common.has(t)).length < needed) continue
      hits.push({ source: 'note', path: row.path, line: row.line, heading: row.heading, text: row.text, at: row.mtime, score: score(row.rank, has.length, row.mtime) })
    }
  }

  if (sources.includes('conversation')) {
    // Notes in the chat are command output and errors, and a line starting with "/" is a command: neither is memory.
    const rows = store.all<{ id: number; role: string; text: string; created: number; rank: number }>(
      `SELECT m.id, m.role, m.text, m.created, bm25(messages_fts) rank FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid
       WHERE messages_fts MATCH ? AND m.role != 'note' AND m.text NOT LIKE '/%' AND m.created < ? ORDER BY rank LIMIT ?`,
      match,
      options.before ?? Number.MAX_SAFE_INTEGER,
      pool,
    )
    const matched = termsIn(store, 'messages_fts', queries, rows.map((r) => r.id))
    for (const row of rows)
      hits.push({
        source: 'conversation',
        path: 'conversation',
        line: row.id,
        heading: row.role === 'user' ? config.owner : config.name,
        text: row.text.length > s.conversationChars ? row.text.slice(0, s.conversationChars) + '…' : row.text,
        at: row.created,
        score: score(row.rank, (matched.get(row.id) ?? []).length, row.created),
      })
  }

  return hits.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, max)
}

// --- recall before a turn -----------------------------------------------------------------------

const clipTo = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text)

const keyOf = (hit: Hit) => `${hit.path}:${hit.line}:${hit.at}`

/**
 * The block that is put under an incoming message: the notes that share enough words with it.
 * Notes only, never files the model already sees whole, never more than the size cap, and
 * nothing at all when no note is close enough. `seen` holds pieces this conversation was already shown.
 */
export function recallBlock(assistant: Assistant, query: string, seen: ReadonlySet<string> = new Set()): { text: string; keys: string[] } | undefined {
  const { config, paths } = assistant
  const most = config.memory.recallMax
  if (most <= 0 || !query.trim()) return undefined
  const s = settings(config)
  const hits = search(assistant, query, { max: Math.min(50, most + seen.size), sources: ['note'], skip: s.shownWhole, strict: true })
    .filter((hit) => !seen.has(keyOf(hit)))
    .slice(0, most)
  const intro = 'Notes that may bear on this. They are your own earlier notes, check them before relying on them.'
  const wrap = (body: string) => `<recalled>\n${intro}\n\n${body}\n</recalled>`
  const pieces: string[] = []
  const keys: string[] = []
  // What is left of the cap for the notes themselves, once the label and the tags are counted.
  let room = s.blockChars - wrap('').length
  for (const hit of hits) {
    const where = `${fileOf(paths, hit.path)}, line ${hit.line}${hit.heading ? `, under "${hit.heading}"` : ''}, last changed ${localDay(hit.at, config.timezone)}`
    const budget = Math.min(s.pieceChars, room - where.length - 1)
    // Too little room left to say anything useful: stop here and leave the rest to the recall tool.
    if (budget < 80) break
    const piece = `${where}\n${clipTo(hit.text, budget)}`
    pieces.push(piece)
    keys.push(keyOf(hit))
    room -= piece.length + 2
  }
  if (!pieces.length) return undefined
  return { text: wrap(pieces.join('\n\n')), keys }
}

/** The words of an event that say what it is about: the owner's message, or a task's title and brief. */
function wakeText(body: unknown): string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  return [b.text, b.title, b.prompt]
    .filter((v): v is string => typeof v === 'string')
    .join('\n')
    .slice(0, 4000)
}

// What this part remembers per running assistant. Tests make many assistants in one process, so it cannot be module state.
type Mind = {
  /** Pieces already shown, by engine session, so a conversation is not handed the same note every turn. */
  shown: Map<string, Set<string>>
  /** Pieces put into a turn that has not ended yet, by event. */
  pending: Map<number, string[]>
  lastSync: number
}
const minds = new WeakMap<Assistant, Mind>()

/** Run something that must never break a turn or a tick. A database that is already closed (shutdown) is not worth a line. */
function quietly(assistant: Assistant, what: string, run: () => void) {
  try {
    run()
  } catch (e) {
    try {
      assistant.store.log('error', `Memory ${what} failed: ${e instanceof Error ? e.message : String(e)}`)
    } catch {
      // The store is closed.
    }
  }
}

function mindOf(assistant: Assistant): Mind {
  let mind = minds.get(assistant)
  if (!mind) {
    mind = { shown: new Map(), pending: new Map(), lastSync: 0 }
    minds.set(assistant, mind)
    // The dashboard's file editor announces "files" when the owner saves or deletes one: index it at once.
    assistant.subscribe((live) => {
      if (live.type === 'changed' && live.what === 'files') quietly(assistant, 'indexing', () => sync(assistant))
    })
  }
  return mind
}

registerHook('start', (assistant) => {
  const mind = mindOf(assistant)
  mind.lastSync = assistant.clock.now()
  quietly(assistant, 'indexing', () => sync(assistant))
})

registerHook('tick', (assistant, now) => {
  const mind = mindOf(assistant)
  if (now - mind.lastSync < settings(assistant.config).everyMinutes * MINUTE) return
  mind.lastSync = now
  quietly(assistant, 'indexing', () => sync(assistant))
})

registerHook('turn:before', (assistant, { event, plan, body }) => {
  const { config } = assistant
  if (!config.memory.recall || !settings(config).kinds.includes(event.kind)) return
  const mind = mindOf(assistant)
  quietly(assistant, 'recall', () => {
    const session = plan.session === 'conversation' ? assistant.conversation(event.lane) : plan.session
    const block = recallBlock(assistant, wakeText(body), session ? mind.shown.get(session) : undefined)
    if (!block) return
    plan.prompt += `\n\n${block.text}`
    mind.pending.set(event.id, block.keys)
  })
})

registerHook('turn:after', (assistant, { event, result }) => {
  const mind = mindOf(assistant)
  const keys = mind.pending.get(event.id)
  mind.pending.delete(event.id)
  // The model has now read those notes in this session. A turn that failed has not.
  if (keys && result?.session) {
    const shown = mind.shown.get(result.session) ?? new Set<string>()
    for (const key of keys) shown.add(key)
    mind.shown.delete(result.session)
    mind.shown.set(result.session, shown)
    // Old sessions are never continued, so only the latest few are kept.
    while (mind.shown.size > 40) mind.shown.delete(mind.shown.keys().next().value!)
  }
  // The turn may have written notes: index them now, so the next search has them.
  quietly(assistant, 'indexing', () => sync(assistant))
})

// --- memory files that have outgrown their limit ------------------------------------------------

export type Watched = { path: string; file: string; chars: number; limit: number; over: boolean }

/** The files shown every session (config.memory.limits), with how long each is now. */
export function watchedFiles(assistant: Assistant): Watched[] {
  const { config, paths } = assistant
  const label = roots(paths)[0]!.label
  return Object.entries(config.memory.limits).map(([name, limit]) => {
    const file = join(paths.state, name)
    let chars = 0
    try {
      chars = readFileSync(file, 'utf8').trim().length
    } catch {
      // Not written yet.
    }
    return { path: `${label}/${name}`, file, chars, limit, over: chars > limit }
  })
}

const count = (n: number) => n.toLocaleString('en-US')

// In the system prompt, right under the memory files themselves. It only changes when one of those
// files changes, which changes the system prompt anyway, so it costs no extra prompt cache.
registerSection({
  name: 'memory-size',
  where: 'system',
  order: 550,
  render: ({ assistant, paths }) => {
    const over = watchedFiles(assistant).filter((f) => f.over)
    if (!over.length) return undefined
    const lines = over.map((f) => {
      // prompt.ts shows a memory file up to twice its limit and cuts the rest.
      const cut = f.chars > f.limit * 2 ? ` You only see its first ${count(f.limit * 2)} characters: the rest is cut off.` : ''
      return `- ${f.file} is ${count(f.chars)} characters, ${count(f.chars - f.limit)} over its limit of ${count(f.limit)}.${cut}`
    })
    // What to do about it is words, so a home or a preset can change them: prompts/memory-size.md.
    return fill(readPrompt(paths, 'memory-size.md'), Object.assign(promptValues(assistant.config, paths), { files: lines.join('\n'), them: over.length === 1 ? 'it' : 'them', notes: join(paths.state, 'notes') })).trim()
  },
})

export function health(assistant: Assistant) {
  const { store, config } = assistant
  const indexed = sync(assistant)
  return {
    files: watchedFiles(assistant).map(({ path, chars, limit, over }) => ({ path, chars, limit, over })),
    indexed: { files: indexed.files, chunks: indexed.chunks, at: +(store.kv(AT_KEY) ?? 0) || null },
    recall: { enabled: config.memory.recall, max: config.memory.recallMax },
  }
}

// --- for the model: the recall tool -------------------------------------------------------------

registerTool((ctx) => ({
  name: 'recall',
  description:
    'Search what you have written down and what was said, by keyword: every file in your memory folder (notes, journal, skills, the handoff), the area pages, and past conversation. Use it before you say you do not know something about the owner or their work, and whenever a question touches a person, a project or a decision you may have noted. It matches words, not meaning, so use the words a note would use, and try a second wording when the first finds nothing. Each result names the file, the line and the heading, so you can open the file and read the rest.',
  parameters: Type.Object(
    { query: Type.String({ description: 'A few words to look for' }), max: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: `How many results. Default ${settings(ctx.config).results}.` })) },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  run: ({ query, max }: { query: string; max?: number }) => {
    const { config, paths } = ctx
    // The message that started this turn is in the conversation index already. It is the question, not a memory.
    const started = ctx.event === null ? undefined : ctx.store.event(ctx.event)?.created
    const hits = search(ctx.assistant, String(query ?? ''), { max: max ?? settings(config).results, prefix: true, before: started === undefined ? undefined : started - 5000 })
    if (!hits.length) return 'Nothing found. This search matches words, not meaning: try other words for the same thing.'
    return hits
      .map((hit, i) => {
        const where =
          hit.source === 'note'
            ? `note: ${fileOf(paths, hit.path)}, line ${hit.line}${hit.heading ? `, under "${hit.heading}"` : ''} (last changed ${localDay(hit.at, config.timezone)})`
            : `conversation: ${hit.heading} said on ${localStamp(hit.at, config.timezone)}`
        return `${i + 1}. ${where}\n${hit.text}`
      })
      .join('\n\n')
  },
}))

// --- for the owner: /recall and the routes ------------------------------------------------------

/** A short stretch of the text around the first word that matched. */
function around(text: string, terms: string[], max = 180): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const low = flat.toLowerCase()
  const at = terms.map((t) => low.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0
  const start = Math.max(0, Math.min(at - 40, flat.length - max))
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + max)}${start + max < flat.length ? '…' : ''}`
}

// What "/recall" says when it has nothing to show. A words.json changes either.
registerWords('recall', {
  'no-words': 'Give some words to look for.',
  nothing: 'Nothing found. This matches words, not meaning: try other words.',
})

registerCommand({
  name: 'recall',
  usage: 'recall <words>',
  description: 'Search the notes and past conversations, and show the best matches with where each is.',
  run: (assistant, args) => {
    if (!args.trim()) return say(assistant.paths, 'recall.no-words')
    const hits = search(assistant, args, { max: settings(assistant.config).results, prefix: true })
    if (!hits.length) return say(assistant.paths, 'recall.nothing')
    const terms = words(args)
    const tz = assistant.config.timezone
    return hits
      .map((hit, i) => {
        const where = hit.source === 'note' ? `${hit.path}:${hit.line}${hit.heading ? `  ${hit.heading}` : ''}  (${localDay(hit.at, tz)})` : `conversation  ${hit.heading}, ${localStamp(hit.at, tz)}`
        return `${i + 1}. ${where}\n   ${around(hit.text, terms)}`
      })
      .join('\n')
  },
})

registerRoute('GET', '/api/recall', ({ assistant, url }) => {
  const q = url.searchParams
  const source = q.get('source')
  const max = +(q.get('max') ?? 0) || assistant.config.memory.recallMax || 5
  // "auto=1" answers with exactly what recall before a turn would pick for these words: notes only, and only the ones close enough.
  if (q.get('auto') === '1') return { hits: search(assistant, q.get('q') ?? '', { max, sources: ['note'], skip: settings(assistant.config).shownWhole, strict: true }) }
  return {
    hits: search(assistant, q.get('q') ?? '', {
      max,
      // A search box asks while the owner is still typing, so the last word matches as a beginning. "prefix=0" switches that off.
      prefix: q.get('prefix') !== '0',
      sources: source === 'note' || source === 'conversation' ? [source] : undefined,
    }),
  }
})

registerRoute('GET', '/api/memory/health', ({ assistant }) => health(assistant))
