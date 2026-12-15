// The thinking behind "What it did" on the Now view, kept apart from the drawing: grouping what
// the assistant did by piece of work, newest first; tying each file change from the history to
// the call that made it, with the undo that fits; folding in what other parts record (changes
// to its own setup, mail it sent, coding agents it ran) when they are there; and the one
// sentence that sums it up.
//
// Pure functions with no browser API, so test/dashboard.test.ts checks them under Node. The
// view that draws them is now-did.js; the server side is src/parts/did.ts (GET /api/did).
//
// A part with a record of its own joins by being one more entry in SOURCES: where its routes
// start, what its lines are called, and which list in its answer holds them.

import { plural } from './format.js'

/** Optional parts whose own records join the account, each under its route prefix. */
export const SOURCES = [
  { id: 'tuning', prefix: '/api/tuning', kind: 'self', group: 'Changes to its own setup', lists: ['changes'], mine: (x) => x.by !== 'you' },
  { id: 'self', prefix: '/api/self', kind: 'self', group: 'Changes to its own setup', lists: ['changes', 'log', 'entries', 'items'], mine: (x) => x.by !== 'you' && x.by !== 'owner' },
  { id: 'mail', prefix: '/api/mail', kind: 'mail', group: 'Mail it sent', lists: ['sent', 'mail', 'messages', 'items'], mine: (x) => !/draft/i.test(String(x.status ?? '')) },
  { id: 'agents', prefix: '/api/agents', kind: 'agent', group: 'Coding agents it ran', lists: ['runs', 'agents', 'items', 'entries'], mine: () => true },
]

/**
 * Which GET route of a part to read for its record: among the routes the server has under the
 * prefix (none with a ":name" in it), one whose name says it is a record (changes, sent, runs,
 * log), else the prefix itself. Undefined when the part is not there.
 */
export function pickRoute(routes, prefix) {
  const gets = [...routes].filter((r) => r.startsWith(`GET ${prefix}`) && !r.includes(':')).map((r) => r.slice(4))
  const under = gets.filter((p) => p === prefix || p.startsWith(`${prefix}/`))
  return under.find((p) => /\/(changes|sent|runs|log|history)$/.test(p)) ?? under.find((p) => p === prefix)
}

/** The route that undoes one entry of a part's record ("POST /api/tuning/changes/:id/undo"), or undefined. */
export function undoPattern(routes, prefix) {
  return [...routes].find((r) => r.startsWith(`POST ${prefix}/`) && /\/:\w+\/undo$/.test(r))?.slice(5)
}

const text = (v) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : '')
const firstLine = (v, max = 160) => {
  const line = text(v).split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
const time = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : 0)

/**
 * A part's answer, read loosely: its shape is the part's own, so the list is found by name
 * and each entry gives what it has (a time, a title, a result, the piece of work it belongs to).
 * Entries the owner made, drafts, and those without a time are left out.
 */
export function looseItems(data, source, routes = []) {
  const list = Array.isArray(data) ? data : (source.lists.map((k) => data?.[k]).find(Array.isArray) ?? [])
  const undo = undoPattern(routes, source.prefix)
  return list
    .filter((x) => x && typeof x === 'object' && source.mine(x))
    .map((x) => {
      const id = x.id ?? x.key ?? null
      const at = time(x.at ?? x.sentAt ?? x.sent ?? x.finished ?? x.ended ?? x.started ?? x.created ?? x.updated)
      const title = firstLine(x.title ?? x.subject ?? x.summary ?? x.task ?? x.name ?? x.what ?? x.text)
      const to = firstLine(x.to ?? x.recipient ?? x.recipients)
      const who = firstLine(x.agent ?? x.harness)
      const line = source.kind === 'mail' ? `Sent mail${to ? ` to ${to}` : ''}${title ? `: ${title}` : ''}` : source.kind === 'agent' ? `Ran a coding agent${who ? ` (${who})` : ''}${title ? `: ${title}` : ''}` : `Changed its own setup: ${title || 'a change'}`
      const result = firstLine(x.result ?? x.outcome ?? x.line ?? (typeof x.status === 'string' ? x.status : ''))
      const event = Number.isInteger(x.event) ? x.event : Number.isInteger(x.eventId) ? x.eventId : null
      return { key: `${source.id}:${id ?? at}`, kind: source.kind, line, result, at, event, verdict: 'done', undone: !!x.undone, undo: undo && id !== null && !x.undone ? { label: 'Undo', sure: 'Undo it?', calls: [{ path: undo.replace(/:\w+/, encodeURIComponent(String(id))), body: undefined }] } : null, group: source.group }
    })
    .filter((x) => x.at > 0)
}

/** A path from the history ("state/USER.md") and one from a call ("USER.md", "workspace/x") name the same file when one ends the other. */
const samePath = (a, b) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`)

/** What kind of file a history path is, for one that no recorded call explains (an edit made by a command, say). */
function fileKind(path) {
  if (/^state\//.test(path)) return { kind: 'memory', line: `Updated its notes: ${path.slice(6)}` }
  if (/^(prompts|presets|extensions|areas)\//.test(path) || /^(SOUL\.md|config\.json|policy\.json|words\.json)$/.test(path)) return { kind: 'self', line: `Changed its own setup: ${path}` }
  return { kind: 'file', line: `Changed ${path}` }
}

const counted = (f) => (f.added || f.removed ? ` (${f.added} added, ${f.removed} removed)` : '')

/**
 * Everything it did, by piece of work, newest first. `did` is the answer of GET /api/did;
 * `extras` are lines from SOURCES (looseItems). Each group: { key, event, title, said, kind,
 * status, at, result, error, outside, isNew, lines, undo }. Each line: { key, kind, line, at,
 * verdict ('done', 'asked', 'refused'), result?, undo? }. An undo is { label, sure, calls:
 * [{ path, body }] }: the requests that take it back, in order.
 */
export function groupDid(did, extras = []) {
  const groups = new Map()
  const events = new Map((did?.events ?? []).map((e) => [e.id, e]))
  const groupFor = (event, fallback) => {
    const key = event !== null && events.has(event) ? `event:${event}` : `group:${fallback}`
    if (!groups.has(key)) {
      const e = events.get(event)
      groups.set(key, e ? { key, event: e.id, title: e.title, said: e.said ?? null, kind: e.kind, status: e.status, at: 0, result: e.result ?? null, error: e.error ?? null, outside: !!e.outside, lines: [], undo: null } : { key, event: null, title: fallback, said: null, kind: null, status: null, at: 0, result: null, error: null, outside: false, lines: [], undo: null })
    }
    return groups.get(key)
  }
  for (const a of did?.actions ?? []) groupFor(a.event, 'Other work').lines.push({ key: `a:${a.id}`, kind: a.kind, line: a.line, at: a.at, verdict: a.verdict, path: a.path ?? null, undo: null })

  // File changes from the history: on the call that made them, with the undo that fits.
  for (const entry of did?.history?.entries ?? []) {
    const group = groupFor(entry.event, 'Changes to its files')
    // The newest change it made is undone whole, as /undo does; not when every file of it has changed again since.
    if (entry.latest && !entry.undone && entry.files.some((f) => f.undo)) group.undo = { label: entry.files.length > 1 ? 'Undo these file changes' : 'Undo the file change', sure: 'Undo it?', calls: [{ path: '/api/history/undo', body: undefined }] }
    for (const file of entry.files) {
      const restore = !entry.latest && file.undo && entry.parent ? { label: 'Put back', sure: 'Put the old version back?', calls: [{ path: '/api/history/restore', body: { id: entry.parent, path: file.path } }] } : null
      const line = group.lines.find((l) => l.path && l.verdict === 'done' && !l.file && samePath(file.path, l.path))
      if (line) Object.assign(line, { file: file.path, line: `${line.line}${counted(file)}`, undo: restore, undone: entry.undone })
      else group.lines.push({ key: `h:${entry.id}:${file.path}`, ...fileKind(file.path), line: `${fileKind(file.path).line}${counted(file)}`, at: entry.at, verdict: 'done', file: file.path, undo: restore, undone: entry.undone })
    }
  }

  // What other parts recorded: on its piece of work when it names one, beside the call that did it when there is one.
  for (const x of extras) {
    const group = groupFor(x.event, x.group)
    const twin = group.lines.find((l) => l.kind === x.kind && l.verdict === 'done' && !l.joined && x.event !== null)
    if (twin) Object.assign(twin, { joined: true, result: x.result || twin.result, undo: x.undo ?? twin.undo, undone: x.undone })
    else group.lines.push({ key: x.key, kind: x.kind, line: x.line, at: x.at, verdict: 'done', result: x.result, undo: x.undo, undone: x.undone })
  }

  const seen = did?.seen ?? null
  const out = [...groups.values()].filter((g) => g.lines.length)
  for (const g of out) {
    g.lines.sort((a, b) => a.at - b.at)
    g.at = Math.max(...g.lines.map((l) => l.at))
    g.isNew = seen === null || g.at > seen
  }
  return out.sort((a, b) => b.at - a.at)
}

/** How each kind is counted in the sentence at the top, in the order the sentence names them. */
const COUNTS = [
  ['command', (n) => `ran ${plural(n, 'command')}`],
  ['file', (n) => `changed ${plural(n, 'file')}`],
  ['mail', (n) => `sent ${n} ${n === 1 ? 'mail' : 'mails'}`],
  ['message', (n) => `sent ${plural(n, 'message')}`],
  ['agent', (n) => `ran ${plural(n, 'coding agent')}`],
  ['told', (n) => `told you ${plural(n, 'thing')}`],
  ['worker', (n) => `handed ${plural(n, 'task')} to workers`],
  ['self', (n) => `changed its own setup ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}`],
  ['memory', (n) => `updated its notes ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}`],
  ['web', (n) => `looked at the web ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}`],
  ['browser', (n) => `used the browser ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}`],
  ['schedule', (n) => `set ${plural(n, 'reminder')} for itself`],
  ['tool', (n) => `used ${plural(n, 'other tool')}`],
]

/**
 * One sentence for the groups given: "Ran 4 commands, changed 2 files and sent 1 mail." Calls
 * that waited for a yes or that a rule refused are said after, because they did not happen by
 * themselves. Empty when nothing happened.
 */
export function didSummary(groups) {
  const lines = groups.flatMap((g) => g.lines)
  const done = new Map()
  for (const l of lines.filter((l) => l.verdict === 'done')) done.set(l.kind, (done.get(l.kind) ?? 0) + 1)
  const parts = COUNTS.filter(([kind]) => done.get(kind)).map(([kind, say]) => say(done.get(kind)))
  const asked = lines.filter((l) => l.verdict === 'asked').length
  const refused = lines.filter((l) => l.verdict === 'refused').length
  const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? '')
  const first = parts.length ? `${list(parts).charAt(0).toUpperCase()}${list(parts).slice(1)}.` : ''
  const held = [asked && `asked you first ${asked === 1 ? 'once' : `${asked} times`}`, refused && `${plural(refused, 'call')} refused by a rule`].filter(Boolean)
  const second = held.length ? `${list(held).charAt(0).toUpperCase()}${list(held).slice(1)}.` : ''
  return [first, second].filter(Boolean).join(' ')
}

/** The kinds of line, with the icon each is drawn with and what it is called on its own. */
export const LINE_KINDS = {
  command: { icon: 'keyboard', label: 'Command' },
  file: { icon: 'file', label: 'File' },
  memory: { icon: 'memory', label: 'Its notes' },
  self: { icon: 'yours', label: 'Its setup' },
  mail: { icon: 'send', label: 'Mail' },
  message: { icon: 'chat', label: 'Message' },
  told: { icon: 'chat', label: 'Told you' },
  agent: { icon: 'work', label: 'Coding agent' },
  worker: { icon: 'people', label: 'Worker' },
  web: { icon: 'link', label: 'Web' },
  browser: { icon: 'link', label: 'Browser' },
  schedule: { icon: 'clock', label: 'Reminder' },
  tool: { icon: 'bolt', label: 'Tool' },
}
