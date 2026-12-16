// What it did: one read route that gathers, for the dashboard's Now view, what the assistant did
// by itself since the owner last looked. It adds nothing new to the record: it reads the
// activity the gate already writes for every call with a possible effect, the piece of work
// each call belonged to, and the history of the home's files (when the versions part is on),
// and puts each call in words ("Ran git push origin v0.4.0", "Changed workspace/quotes/x.md").
//
//   GET  /api/did          { now, seen, since, events, actions, history }
//   POST /api/did/seen     { at? }  the owner has looked: "since you last looked" starts here
//
// How a call reads is readAction() below: a new kind of tool gets a line there. How far back
// it reaches is config.settings.did (docs/dashboard.md). The page groups, counts and draws it
// (src/web/did.js and src/web/now-did.js). To switch it off, name "did" in config.parts.without:
// the Now view then leaves the section out.
//
// Its limits, said plainly: the core records what a call was asked to do and what the rules
// said, not what it returned, so a call's own line says what it did and the piece of work's
// last answer says how it ended.

import { isAbsolute, relative, resolve, sep } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { label } from '../assistant.ts'
import { DAY, HOUR } from '../clock.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { registerRoute, registerSettings, routeList, settingsOf } from '../registry.ts'
import type { EventRow } from '../store.ts'

export type DidSettings = { hours: number; days: number }
const DEFAULTS: DidSettings = { hours: 24, days: 7 }

registerSettings('did', {
  description: 'What the Now view shows under "What it did": how far back it reaches.',
  defaults: DEFAULTS,
  schema: Type.Object(
    {
      hours: Type.Integer({ minimum: 1, maximum: 24 * 31, description: 'How many hours back it shows when you looked recently. What happened since you last looked is marked new.' }),
      days: Type.Integer({ minimum: 1, maximum: 31, description: 'The most days back it shows, however long ago you last looked.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
})

const settings = (config: Config) => settingsOf<DidSettings>(config, 'did')

/** What kind of thing a call did, for the page to pick an icon and to count. */
export type ActionKind = 'command' | 'file' | 'memory' | 'self' | 'mail' | 'message' | 'told' | 'agent' | 'worker' | 'web' | 'browser' | 'schedule' | 'tool'
export type Action = { kind: ActionKind; line: string; tool: string; path?: string }

/** Calls that only keep its own lists or read: they are not something it did to the world, so the account leaves them out. */
const SKIP = new Set(['progress', 'search_history', 'recall', 'ask_owner', 'pitch', 'second_opinion', 'history', 'handoffs', 'loop_open', 'loop_close', 'missions', 'mission_plan', 'mission_step', 'mission_wait'])
/** Host tools that change the assistant's own setup: its settings, rules, prompts, words, style. */
const SELF_TOOLS = new Set(['tuning', 'preset', 'words', 'style', 'undo'])
/** Files at the top of the home that shape the assistant itself. */
const SELF_FILES = new Set(['SOUL.md', 'config.json', 'policy.json', 'words.json'])

const oneLine = (text: unknown, max = 140) => {
  const line = String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean) ?? ''
  return line.length > max ? line.slice(0, max - 1) + '…' : line
}

/**
 * One argument of a recorded call. The record is cut at a few hundred characters, so the JSON
 * may not parse: then the field is picked out of the text, as far as it got.
 */
function field(raw: string, key: string): string {
  try {
    const value = (JSON.parse(raw) as Record<string, unknown>)[key]
    if (typeof value === 'string' || typeof value === 'number') return oneLine(value)
    if (Array.isArray(value)) return oneLine(value.filter((v) => typeof v === 'string').join(', '))
    return ''
  } catch {
    const found = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)`).exec(raw)?.[1]
    if (!found) return ''
    try {
      return oneLine(JSON.parse(`"${found}"`))
    } catch {
      return oneLine(found)
    }
  }
}

/** Where a written file is, in words a person reads: inside its own notes, its own setup, the workspace, or elsewhere. */
function placeOf(path: string, paths: Paths): { kind: ActionKind; shown: string } {
  const full = isAbsolute(path) ? path : resolve(paths.workspace, path)
  const inside = (dir: string) => full === dir || full.startsWith(dir + sep)
  if (inside(paths.state)) return { kind: 'memory', shown: relative(paths.state, full) }
  if (inside(paths.workspace)) return { kind: 'file', shown: `workspace/${relative(paths.workspace, full)}` }
  if (inside(paths.root)) {
    const rel = relative(paths.root, full)
    const self = SELF_FILES.has(rel) || /^(prompts|presets|extensions|areas)(\/|$)/.test(rel.split(sep).join('/'))
    return { kind: self ? 'self' : 'file', shown: rel }
  }
  return { kind: 'file', shown: full }
}

/**
 * One recorded call in words. The text is what the gate logged (describeCall in policy.ts): a
 * shell command as it is, "Write <path>" for a file, "<tool> {json}" for any other tool.
 * Undefined for a call that only keeps its own lists.
 */
export function readAction(text: string, paths: Paths): Action | undefined {
  const named = /^([\w.-]+) (\{[\s\S]*)$/.exec(text)
  if (!named) {
    const write = /^Write (\S[\s\S]*)$/.exec(text)
    if (write) {
      const place = placeOf(write[1]!.trim(), paths)
      const verb = place.kind === 'memory' ? 'Updated its notes:' : place.kind === 'self' ? 'Changed its own setup:' : 'Changed'
      return { kind: place.kind, line: `${verb} ${place.shown}`, tool: 'Write', path: place.shown }
    }
    return { kind: 'command', line: oneLine(text, 200), tool: 'Bash' }
  }
  const tool = named[1]!
  const raw = named[2]!
  const arg = (...keys: string[]) => keys.map((k) => field(raw, k)).find(Boolean) ?? ''
  const name = tool.toLowerCase()
  if (SKIP.has(name)) return undefined
  const said = (kind: ActionKind, line: string): Action => ({ kind, line: line.trim(), tool })
  if (name === 'notify') return said('told', `Told you: ${arg('text')}`)
  if (name === 'handoff') return said('message', `Passed to ${arg('to') || 'someone'}: ${arg('action')}`)
  if (name === 'delegate') return said('worker', `Handed to a worker: ${arg('title', 'brief')}`)
  // Missions and crews (src/parts/missions.ts, crew.ts): starting and ending one is worth a line; the steps are in the mission's own log.
  if (name === 'crew_run') return said('worker', `Ran a crew (${arg('mode')}): ${arg('goal')}`)
  if (name === 'mission_start') return said('worker', `Started a mission: ${arg('title', 'goal')}`)
  if (name === 'mission_done') return said('worker', `Finished a mission: ${arg('summary')}`)
  if (name === 'mission_drop') return said('worker', `Dropped a mission: ${arg('why')}`)
  if (name === 'schedule') return said('schedule', `Set itself a reminder: ${arg('title', 'prompt')}`)
  if (name === 'unschedule') return said('schedule', 'Cancelled a reminder it had set')
  if (name === 'web_fetch') return said('web', `Read ${arg('url')}`)
  if (name === 'web_search') return said('web', `Searched the web for "${arg('query')}"`)
  // The host part (src/parts/host.ts): one line per action that changes the machine; its own journal has the undo.
  if (name === 'process' || name === 'service' || name === 'deploy' || name === 'expose' || name === 'repo' || name === 'host') {
    const action = arg('action')
    if (['list', 'logs', 'status', 'report', 'changes'].includes(action)) return undefined
    const what = arg('name', 'url', 'folder', 'what', 'job', 'port')
    const verbs: Record<string, string> = { process: 'a process', service: 'the service', deploy: 'the deploy', expose: 'a tunnel', repo: 'a repository', host: 'the machine' }
    return said('command', `On this machine: ${action} ${verbs[name]}${what ? ` ${what}` : ''}`)
  }
  if (SELF_TOOLS.has(name)) {
    const what = arg('title', 'name', 'key', 'path', 'action')
    return said('self', `Changed its own setup (${tool})${what ? `: ${what}` : ''}`)
  }
  if (name.startsWith('mcp__')) {
    const [, server = '', ...rest] = tool.split('__')
    const action = rest.join('__')
    return /send|mail|message|post|reply|forward|share/i.test(action) ? said('message', `Sent through ${server}: ${action}`) : said('tool', `Used ${server}: ${action}`)
  }
  if (/mail/.test(name) && /send|reply|forward/.test(name)) {
    const to = arg('to', 'recipient', 'recipients')
    const subject = arg('subject')
    return said('mail', `Sent mail${to ? ` to ${to}` : ''}${subject ? `: ${subject}` : ''}`)
  }
  if (/agent/.test(name) && !/list|status|read|get|show|log/.test(name)) {
    const which = arg('agent', 'harness')
    return said('agent', `Ran a coding agent${which ? ` (${which})` : ''}: ${arg('task', 'prompt', 'brief', 'title')}`)
  }
  if (/browser|browse/.test(name)) return said('browser', `Used the browser${arg('url', 'action') ? `: ${arg('url', 'action')}` : ''}`)
  return said('tool', `Used ${tool}`)
}

const VERDICT: Record<string, 'done' | 'asked' | 'refused'> = { tool: 'done', ask: 'asked', deny: 'refused' }

/** The start of what was said, for a chat turn, so the page can name the work by it. */
function saidIn(event: EventRow): string | null {
  if (event.kind !== 'chat') return null
  try {
    const text = (JSON.parse(event.body) as { text?: unknown }).text
    return typeof text === 'string' ? oneLine(text.replace(/\s+/g, ' '), 140) : null
  } catch {
    return null
  }
}

/** A history entry the assistant's own turn made names that turn: "chat #12 (chat lane): …". */
const eventOfSnapshot = (message: string) => {
  const found = /^[\w-]+ #(\d+) \(/.exec(message)
  return found ? +found[1]! : null
}

type HistoryEntry = { id: string; at: number; message: string; by: string; undoes?: string; files: { path: string; added: number; removed: number }[] }

/**
 * The file changes the assistant's turns made since `since`, each with what can be undone. Read
 * from the versions part only when it is loaded, so naming "versions" in parts.without leaves
 * the history off. The newest change it made can be undone whole (POST /api/history/undo);
 * an older one can be undone file by file, by restoring the version before it, and only where
 * nothing changed that file since.
 */
async function historySince(assistant: Assistant, since: number) {
  if (!routeList().some((r) => r.method === 'GET' && r.pattern === '/api/history')) return { available: false, entries: [] }
  const versions = await import('./versions.ts')
  if (await versions.unavailable(assistant)) return { available: false, entries: [] }
  const list = (await versions.entries(assistant, { limit: 300 })) as HistoryEntry[]
  const undone = new Set(list.map((e) => e.undoes).filter(Boolean))
  const next = list.find((e) => e.by === 'assistant' && !undone.has(e.id))
  const entries = list
    .map((entry, at) => ({ entry, at }))
    .filter(({ entry }) => entry.by === 'assistant' && entry.at >= since)
    .map(({ entry, at }) => {
      // The history is a straight line, so the version before is the next one down.
      const parent = list[at + 1]?.id ?? null
      const newer = list.slice(0, at)
      const gone = undone.has(entry.id)
      return {
        id: entry.id,
        at: entry.at,
        message: entry.message,
        event: eventOfSnapshot(entry.message),
        parent,
        undone: gone,
        latest: entry.id === next?.id,
        files: entry.files.map((f) => ({ ...f, undo: !gone && parent !== null && !newer.some((n) => n.files.some((g) => g.path === f.path)) })),
      }
    })
  return { available: true, entries }
}

registerRoute('GET', '/api/did', async ({ assistant, url }) => {
  const { store, clock, config, paths } = assistant
  const now = clock.now()
  const { hours, days } = settings(config)
  const seen = +(store.kv('did:seen') ?? 0) || null
  const recent = now - hours * HOUR
  const asked = +(url.searchParams.get('since') ?? 0)
  // Since you last looked, but never less than the last few hours, and never more than a few days.
  const since = Math.max(now - days * DAY, asked || Math.min(seen ?? recent, recent))
  const rows = store.all<{ id: number; event: number; at: number; kind: string; text: string }>("SELECT * FROM activity WHERE at>=? AND event IS NOT NULL AND kind IN ('tool','ask','deny') ORDER BY id DESC LIMIT 500", since)
  // Oldest first, so calls made in the same millisecond keep the order they were made in.
  const actions = rows.reverse().flatMap((row) => {
    const read = readAction(row.text, paths)
    return read ? [{ id: row.id, event: row.event, at: row.at, verdict: VERDICT[row.kind]!, ...read }] : []
  })
  const history = await historySince(assistant, since)
  const ids = [...new Set([...actions.map((a) => a.event), ...history.entries.map((e) => e.event).filter((e): e is number => e !== null)])]
  const events = ids.flatMap((id) => {
    const e = store.event(id)
    if (!e) return []
    return [{ id: e.id, kind: e.kind, lane: e.lane, status: e.status, title: label(e, paths), said: saidIn(e), created: e.created, started: e.started, finished: e.finished, result: oneLine(e.result?.replace(/\*\*|__|`/g, '').replace(/^\s*(?:#+|>|[-*]|\d+[.)])\s+/gm, ''), 200) || null, error: oneLine(e.error, 200) || null, outside: !!e.tainted }]
  })
  return { now, seen, since, events, actions, history }
})

registerRoute('POST', '/api/did/seen', async ({ assistant, body }) => {
  const input = await body(4_000)
  const now = assistant.clock.now()
  const at = typeof input.at === 'number' && Number.isFinite(input.at) ? Math.min(input.at, now) : now
  // Two screens may say it out of order: the later look wins.
  const seen = Math.max(at, +(assistant.store.kv('did:seen') ?? 0))
  assistant.store.setKv('did:seen', String(seen))
  return { seen }
})
