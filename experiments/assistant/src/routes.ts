// The HTTP API behind the dashboard, and the control API a deployment (Agent OS) uses. Each
// route is one registerRoute call, so a part or an extension adds its own the same way. Every
// route needs the key (see server.ts). The one address with a door of its own, POST /hook/<name>
// for outside events, is in src/parts/hooks.ts.
//
// A route that takes a body reads it with body(maxBytes), naming the most it takes: a larger
// body is answered 413 and never kept. A route that takes no body does not read one.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { loadAreas } from './areas.ts'
import type { Assistant, Attachment } from './assistant.ts'
import { label } from './assistant.ts'
import { localDay } from './clock.ts'
import { checkConfig, checkPolicy, defaultConfig, defaultPolicy, jsonSchemas } from './config.ts'
import { builtinPrompts, listSkills, readJson, readText, writeAtomic, type Paths } from './home.ts'
import { once } from './parts/hooks.ts'
import { stateBlock, systemPrompt } from './prompt.ts'
import { channelKindNames, commandFor, commandList, engineNames, refuse, registerRoute, renderSections, routeList, sectionList, settingsPartsList } from './registry.ts'
import { SERVER_ROUTES } from './server.ts'
import type { EventRow } from './store.ts'

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const object = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined)

/** The most bytes a body may have, by what the route takes. */
const SIZE = {
  /** A button press, a short answer, a command line. */
  small: 64_000,
  /** A settings file, a rules file, a prompt, a deployment's turn. */
  file: 1_000_000,
  /** A file from the editor. */
  edit: 3_000_000,
  /** A message with attachments, which travel as base64. */
  message: 40_000_000,
}

// --- the conversation and what is going on ---

registerRoute('GET', '/api/state', ({ assistant }) => assistant.snapshot())

registerRoute('GET', '/api/messages', ({ assistant, url }) => ({ messages: assistant.store.recentMessages(Math.min(+(url.searchParams.get('limit') ?? 80) || 80, 500), +(url.searchParams.get('before') ?? 0) || undefined) }))

/**
 * A sender that may send twice (a retry after a lost answer, a double tap) names the message with
 * an "idempotency-key" header or "clientId" in the body. A repeat within 24 hours gets the first
 * result back, with the header "idempotent-replayed: true", and is not put in the queue again.
 */
registerRoute('POST', '/api/message', async ({ assistant, body, req, res }) => {
  const input = await body(SIZE.message)
  const message = text(input.text).trim()
  const files: Attachment[] = (Array.isArray(input.files) ? input.files : [])
    .map(object)
    .filter((f): f is Record<string, unknown> => !!f && typeof f.data === 'string')
    .map((f) => ({ name: text(f.name) || 'file', mimeType: text(f.mimeType) || 'application/octet-stream', data: f.data as string }))
  if (!message && !files.length) throw refuse(400, 'Say something.')
  const take = () => assistant.take(message, text(input.channel) === 'terminal' ? 'terminal' : 'dashboard', files)
  const header = req.headers['idempotency-key']
  const id = (typeof header === 'string' ? header.trim() : '') || (typeof input.clientId === 'string' || typeof input.clientId === 'number' ? String(input.clientId).trim() : '')
  if (!id) return take()
  const first = await once(assistant, 'message', id, take)
  if (first.repeat) res.setHeader('idempotent-replayed', 'true')
  return first.value
})

registerRoute('POST', '/api/stop', ({ assistant, url }) => ({ stopped: assistant.cancel(url.searchParams.get('lane') ?? 'chat') }))

registerRoute('GET', '/api/commands', () => ({ commands: commandList().map((c) => ({ name: c.name, usage: c.usage ?? c.name, description: c.description })) }))
registerRoute('POST', '/api/command', async ({ assistant, body }) => {
  const input = text((await body(SIZE.small)).text).trim().replace(/^\//, '')
  const [name, ...rest] = input.split(/\s+/)
  const command = name ? commandFor(name.toLowerCase()) : undefined
  if (!command) throw refuse(404, `No command called "${name}".`)
  return { text: await command.run(assistant, rest.join(' '), 'dashboard') }
})

// --- cards ---

registerRoute('POST', '/api/approvals/:id', async ({ assistant, params, body }) => {
  const input = await body(SIZE.small)
  const decision = text(input.decision)
  if (decision !== 'approve' && decision !== 'decline' && decision !== 'always') throw refuse(400, 'decision is approve, decline or always.')
  return assistant.decide(+params.id!, decision, text(input.note), 'dashboard')
})
registerRoute('POST', '/api/pitches/:id', async ({ assistant, params, body }) => {
  const input = await body(SIZE.small)
  const verdict = text(input.verdict)
  if (verdict !== 'do' && verdict !== 'later' && verdict !== 'no' && verdict !== 'less') throw refuse(400, 'verdict is do, later, no or less.')
  return assistant.judge(+params.id!, verdict, text(input.note), 'dashboard')
})
registerRoute('POST', '/api/questions/:id', async ({ assistant, params, body }) => assistant.answer(+params.id!, text((await body(SIZE.small)).answer), 'dashboard'))
// A button on a card that an add-on part put up.
registerRoute('POST', '/api/cards/:part/:id', async ({ assistant, params, body }) => {
  const input = await body(SIZE.small)
  return assistant.act(params.part!, params.id!, text(input.action), text(input.note))
})

// --- modes: ways of behaving switched on for a while (docs/modes.md) ---

// Every mode in the settings, with whether it is on, until when, and who switched it on.
registerRoute('GET', '/api/modes', ({ assistant }) => ({ modes: assistant.modeList() }))
// The owner switches one: { on: true, minutes?: number, until?: ms } or { on: false }. The answer says what happened in words.
registerRoute('POST', '/api/modes/:name', async ({ assistant, params, body }) => {
  const input = await body(SIZE.small)
  if (typeof input.on !== 'boolean') throw refuse(400, 'on is true or false.')
  const minutes = input.minutes === undefined || input.minutes === null ? undefined : Number(input.minutes)
  const until = input.until === undefined || input.until === null ? undefined : Number(input.until)
  if (minutes !== undefined && !(minutes > 0 && Number.isFinite(minutes))) throw refuse(400, 'minutes is a number above 0.')
  if (until !== undefined && !Number.isFinite(until)) throw refuse(400, 'until is a time in milliseconds since 1970.')
  if (!assistant.config.modes[params.name!] && !assistant.modesOn().some((m) => m.name === params.name)) throw refuse(404, `There is no mode called "${params.name}".`)
  return assistant.setMode(params.name!, input.on, { minutes, until })
})

// --- work: the queue, what ran, and each step it took ---

const eventLine = (e: EventRow, where?: Paths) => ({ id: e.id, kind: e.kind, lane: e.lane, status: e.status, title: label(e, where), created: e.created, started: e.started, finished: e.finished, attempts: e.attempts, error: e.error })

const STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled']

registerRoute('GET', '/api/events', ({ assistant, url }) => {
  const q = url.searchParams
  // A status nobody has would give an empty list, which reads as "nothing happened".
  const status = q.get('status')
  if (status && !STATUSES.includes(status)) throw refuse(400, `There is no status "${status.slice(0, 40)}". A status is one of: ${STATUSES.join(', ')}.`)
  const where: string[] = []
  const args: (string | number)[] = []
  for (const key of ['kind', 'lane', 'status'] as const) {
    const value = q.get(key)
    if (value) {
      where.push(`${key}=?`)
      args.push(value)
    }
  }
  if (q.get('before')) {
    where.push('id<?')
    args.push(+q.get('before')!)
  }
  const limit = Math.min(+(q.get('limit') ?? 60) || 60, 300)
  const rows = assistant.store.all<EventRow>(`SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`, ...args, limit)
  return { events: rows.map((e) => eventLine(e, assistant.paths)) }
})
registerRoute('GET', '/api/events/:id', ({ assistant, params }) => {
  const found = assistant.inspect(+params.id!)
  if (!found) throw refuse(404, 'No such event.')
  const progress = assistant.store.kv(`progress:${params.id}`)
  return { ...found, progress: progress ? (JSON.parse(progress) as unknown) : null }
})
registerRoute('POST', '/api/events/:id/cancel', ({ assistant, params }) => ({ cancelled: assistant.cancelEvent(+params.id!) }))
/** A one-line summary of several pieces of work at once ("used 4 tools, 12s"), for the chat and the event list. */
registerRoute('GET', '/api/turns', ({ assistant, url }) => {
  const ids = (url.searchParams.get('ids') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300)
  if (!ids.length) return { turns: [] }
  const marks = ids.map(() => '?').join(',')
  const steps = assistant.store.all<{ event: number; kind: string; n: number }>(`SELECT event, kind, COUNT(*) n FROM steps WHERE event IN (${marks}) AND kind IN ('tool','refused') GROUP BY event, kind`, ...ids)
  // The answer step ends with "(model, N tokens, cost X)": the only place a turn's own cost is kept.
  const answers = assistant.store.all<{ event: number; text: string }>(`SELECT event, text FROM steps WHERE event IN (${marks}) AND kind='answer' ORDER BY id`, ...ids)
  const count = (event: number, kind: string) => steps.find((s) => s.event === event && s.kind === kind)?.n ?? 0
  // The start of the message that began a chat turn, so a list can name it by what was said.
  const said = (e: EventRow) => {
    try {
      const text = (JSON.parse(e.body) as { text?: unknown }).text
      return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 140) : null
    } catch {
      return null
    }
  }
  return {
    turns: assistant.store.all<EventRow>(`SELECT * FROM events WHERE id IN (${marks})`, ...ids).map((e) => {
      const tail = /\(([^()\n]*), (\d+) tokens(?:, cost ([\d.]+))?\)\s*$/.exec(answers.findLast((a) => a.event === e.id)?.text ?? '')
      return { ...eventLine(e, assistant.paths), said: e.kind === 'chat' ? said(e) : null, tools: count(e.id, 'tool'), refused: count(e.id, 'refused'), model: tail?.[1] ?? null, tokens: tail ? +tail[2]! : null, cost: tail?.[3] ? +tail[3] : null }
    }),
  }
})

registerRoute('GET', '/api/activity', ({ assistant, url }) => {
  const before = +(url.searchParams.get('before') ?? 0)
  const limit = Math.min(+(url.searchParams.get('limit') ?? 100) || 100, 500)
  return { activity: assistant.store.all(`SELECT * FROM activity ${before ? 'WHERE id<?' : ''} ORDER BY id DESC LIMIT ?`, ...(before ? [before] : []), limit) }
})

/**
 * Every routine with what a person wants to know about it: when it runs, when it runs next, how
 * the last run went, which prompt it uses, and whether anything keeps it from running.
 */
registerRoute('GET', '/api/routines', ({ assistant }) => {
  const { store, config, clock, paths } = assistant
  const now = clock.now()
  const until = +(store.kv('routines:paused-until') ?? 0)
  const pausedUntil = until > now ? until : null
  return {
    now,
    /** Set while all routines are held back after repeated failures. */
    pausedUntil,
    routines: Object.entries(config.routines).map(([name, r]) => {
      const last = store.get<EventRow>("SELECT * FROM events WHERE kind='routine' AND json_extract(body,'$.name')=? ORDER BY id DESC LIMIT 1", name)
      const paused = !r.enabled || pausedUntil !== null
      return {
        name,
        enabled: r.enabled,
        /** True when it will not run on its own right now, with the reason beside it. */
        paused,
        pausedWhy: !r.enabled ? 'It is switched off.' : pausedUntil !== null ? 'All routines are paused after repeated failures.' : null,
        schedule: r.cron ? `cron ${r.cron}` : `every ${r.everyMinutes} min`,
        cron: r.cron ?? null,
        everyMinutes: r.everyMinutes ?? null,
        when: r.when,
        inQuietHours: r.inQuietHours,
        minInitiative: r.minInitiative,
        lane: r.lane,
        profile: r.profile ?? null,
        next: r.enabled ? +(store.kv(`routine:${name}:next`) ?? 0) || null : null,
        /** The last time its schedule came due, whether or not it then ran. */
        lastDue: +(store.kv(`routine:${name}:checked`) ?? 0) || null,
        lastRun: last ? (last.started ?? last.created) : null,
        lastStatus: last?.status ?? null,
        lastResult: last ? (last.result ?? last.error ?? '').slice(0, 600) || null : null,
        lastEvent: last?.id ?? null,
        prompt: r.prompt,
        /** True when the home has its own copy of the prompt, which wins over the built-in one. */
        promptChanged: existsSync(join(paths.prompts, r.prompt)),
      }
    }),
  }
})

registerRoute('POST', '/api/routines/:name/run', ({ assistant, params }) => {
  const event = assistant.runRoutine(params.name!)
  if (event === undefined) throw refuse(404, 'No such routine.')
  return { event }
})
registerRoute('DELETE', '/api/schedules/:id', ({ assistant, params }) => {
  const done = assistant.store.run('UPDATE jobs SET enabled=0 WHERE id=? AND enabled=1', +params.id!)
  assistant.changed('schedules')
  return { cancelled: done.changes > 0 }
})
registerRoute('POST', '/api/loops/:id/close', async ({ assistant, params, body }) => {
  const input = await body(SIZE.small)
  const done = assistant.store.run("UPDATE loops SET status=?, outcome=?, closed=? WHERE id=? AND status='open'", input.dropped ? 'dropped' : 'done', text(input.outcome) || 'closed by the owner', assistant.clock.now(), +params.id!)
  assistant.changed('loops')
  return { closed: done.changes > 0 }
})

registerRoute('GET', '/api/usage', ({ assistant, url }) => {
  const days = Math.min(+(url.searchParams.get('days') ?? 30) || 30, 366)
  const now = assistant.clock.now()
  const tz = assistant.config.timezone
  return { since: localDay(now - days * 86_400_000, tz), rows: assistant.store.usageRows(localDay(now - days * 86_400_000, tz)), limits: assistant.config.limits }
})

// --- settings, rules and prompts: read, check, save ---

registerRoute('GET', '/api/config', ({ assistant }) => ({
  /** What config.json says: only what differs from the defaults. This is what the editor changes. */
  file: readJson(assistant.paths.config) ?? {},
  /** Every setting as it is in force, defaults and all layers applied. */
  effective: assistant.config,
  // A part's own settings have their defaults too, so a form can show what a setting left unset is.
  defaults: { ...defaultConfig(), settings: Object.fromEntries(settingsPartsList().map(([name, part]) => [name, part.defaults ?? {}])) },
  schema: jsonSchemas().config,
  problems: assistant.problems.config,
  /** Every address the server answers right now: its own, these routes, and whatever parts and extensions added. */
  known: { engines: engineNames(), channelKinds: channelKindNames(), sections: sectionList(), routes: [...SERVER_ROUTES, ...routeList()] },
}))
registerRoute('POST', '/api/config/check', async ({ body }) => ({ problems: checkConfig((await body(SIZE.file)).file) }))
registerRoute('PUT', '/api/config', async ({ assistant, body }) => {
  const file = object((await body(SIZE.file)).file)
  if (!file) throw refuse(400, 'Send { file: { ...settings } }.')
  const problems = checkConfig(file)
  if (problems.length) return { saved: false, problems }
  writeAtomic(assistant.paths.config, JSON.stringify(file, null, 2) + '\n')
  assistant.reload()
  assistant.changed('config')
  return { saved: true, problems: assistant.problems.config }
})

registerRoute('GET', '/api/policy', ({ assistant }) => ({ file: readJson(assistant.paths.policy) ?? {}, effective: assistant.policy(), defaults: defaultPolicy(), schema: jsonSchemas().policy, problems: assistant.problems.policy }))
registerRoute('POST', '/api/policy/check', async ({ body }) => ({ problems: checkPolicy((await body(SIZE.file)).file) }))
registerRoute('PUT', '/api/policy', async ({ assistant, body }) => {
  const file = object((await body(SIZE.file)).file)
  if (!file) throw refuse(400, 'Send { file: { ...rules } }.')
  const problems = checkPolicy(file)
  if (problems.length) return { saved: false, problems }
  writeAtomic(assistant.paths.policy, JSON.stringify(file, null, 2) + '\n')
  assistant.changed('config')
  return { saved: true, problems: [] }
})

const promptNames = (paths: Paths) => {
  const names = new Set<string>()
  for (const dir of [builtinPrompts, paths.prompts]) if (existsSync(dir)) for (const f of readdirSync(dir)) if (f.endsWith('.md')) names.add(f)
  // These three are starting content for the home's own files, not prompts that are read at run time.
  for (const seed of ['SOUL.md', 'USER.md', 'MEMORY.md']) names.delete(seed)
  return [...names].sort()
}
const safeName = (name: string) => {
  if (!/^[\w.-]+\.md$/.test(name) || name.includes('..')) throw refuse(400, 'A prompt is a file name ending in .md.')
  return name
}
registerRoute('GET', '/api/prompts', ({ assistant }) => ({
  prompts: promptNames(assistant.paths).map((name) => {
    const own = join(assistant.paths.prompts, name)
    const builtin = join(builtinPrompts, name)
    return { name, text: readText(existsSync(own) ? own : builtin), builtin: existsSync(builtin) ? readText(builtin) : null, changed: existsSync(own) }
  }),
}))
registerRoute('PUT', '/api/prompts/:name', async ({ assistant, params, body }) => {
  writeAtomic(join(assistant.paths.prompts, safeName(params.name!)), text((await body(SIZE.file)).text))
  return { saved: true }
})
/** Removing the home's copy brings the built-in prompt back. */
registerRoute('DELETE', '/api/prompts/:name', ({ assistant, params }) => {
  rmSync(join(assistant.paths.prompts, safeName(params.name!)), { force: true })
  return { reset: true }
})
/** Exactly what the model would be told right now, for a lane: the way to see what a prompt edit does. */
registerRoute('GET', '/api/prompt-preview', ({ assistant, url }) => {
  const lane = url.searchParams.get('lane') ?? 'chat'
  return { lane, system: systemPrompt(assistant, lane), state: stateBlock(assistant, { lane, fresh: true }), sections: sectionList() }
})
/** The same, one named section at a time, so the dashboard can show which block says what and how long each is. */
registerRoute('GET', '/api/prompt-sections', ({ assistant, url }) => {
  const lane = url.searchParams.get('lane') ?? 'chat'
  const all = sectionList()
  const off = assistant.config.prompt.without
  const context = { assistant, config: assistant.config, paths: assistant.paths, store: assistant.store, clock: assistant.clock, lane, fresh: true }
  // Leaving out every other section renders exactly this one.
  const only = (name: string, where: 'system' | 'state') => renderSections(where, context, all.filter((s) => s.name !== name).map((s) => s.name))[0] ?? ''
  return { lane, sections: all.map((s) => ({ ...s, off: off.includes(s.name), text: off.includes(s.name) ? '' : only(s.name, s.where) })) }
})

// --- the assistant's files: memory, notes, skills, the soul, the areas ---

const fileRoots = (paths: Paths): Record<string, string> => ({ state: paths.state, areas: paths.areas, workspace: paths.workspace, home: paths.root })
/** In "home" only these may be read or written through the API: never the key, the database or the settings. */
const HOME_FILES = ['SOUL.md']

function fileAt(assistant: Assistant, root: string, path: string): string {
  const base = fileRoots(assistant.paths)[root]
  if (!base) throw refuse(400, 'root is state, areas, workspace or home.')
  const full = resolve(base, path)
  if (full !== base && !full.startsWith(base + sep)) throw refuse(400, 'That path leaves the folder.')
  if (root === 'home' && !HOME_FILES.includes(relative(base, full))) throw refuse(403, 'Only SOUL.md is edited this way.')
  return full
}

function tree(dir: string, base = dir, depth = 0): { path: string; size: number; modified: number }[] {
  if (!existsSync(dir) || depth > 5) return []
  const out: { path: string; size: number; modified: number }[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...tree(full, base, depth + 1))
    else if (entry.isFile()) {
      const stat = statSync(full)
      out.push({ path: relative(base, full), size: stat.size, modified: stat.mtimeMs })
    }
    if (out.length > 2000) break
  }
  return out
}

registerRoute('GET', '/api/files', ({ assistant, url }) => {
  const root = url.searchParams.get('root') ?? 'state'
  const path = url.searchParams.get('path')
  if (!path) return { root, files: root === 'home' ? HOME_FILES.map((p) => ({ path: p, size: readText(join(assistant.paths.root, p)).length, modified: 0 })) : tree(fileAt(assistant, root, '.')) }
  const full = fileAt(assistant, root, path)
  if (!existsSync(full) || !statSync(full).isFile()) throw refuse(404, 'No such file.')
  if (statSync(full).size > 2_000_000) throw refuse(413, 'Too large to show.')
  return { root, path, text: readFileSync(full, 'utf8'), modified: statSync(full).mtimeMs }
})
registerRoute('PUT', '/api/files', async ({ assistant, body }) => {
  const input = await body(SIZE.edit)
  const root = text(input.root) || 'state'
  if (!text(input.path)) throw refuse(400, 'path is needed.')
  const full = fileAt(assistant, root, text(input.path))
  // Someone else (the assistant itself, most likely) changed it since the editor read it: don't overwrite blindly.
  if (typeof input.modified === 'number' && existsSync(full) && Math.abs(statSync(full).mtimeMs - input.modified) > 1) return { saved: false, conflict: true, text: readFileSync(full, 'utf8'), modified: statSync(full).mtimeMs }
  writeAtomic(full, text(input.text))
  assistant.changed('files')
  return { saved: true, modified: statSync(full).mtimeMs }
})
registerRoute('DELETE', '/api/files', ({ assistant, url }) => {
  const full = fileAt(assistant, url.searchParams.get('root') ?? 'state', url.searchParams.get('path') ?? '')
  if (!existsSync(full) || !statSync(full).isFile()) throw refuse(404, 'No such file.')
  rmSync(full)
  assistant.changed('files')
  return { deleted: true }
})

registerRoute('GET', '/api/memory', ({ assistant }) => {
  const { paths, config } = assistant
  return {
    files: ['USER.md', 'MEMORY.md', 'handoff.md', 'notes/watchlist.md'].map((name) => ({ name, text: readText(join(paths.state, name)), limit: config.memory.limits[name] ?? null })),
    skills: listSkills(paths).map((s) => ({ name: s.name, description: s.description })),
    soul: readText(paths.soul),
    areas: loadAreas(paths).map((a) => ({ name: a.name, paths: a.paths, write: a.write, initiative: a.initiative ?? null, direction: a.direction })),
  }
})

// --- the control API of the Agent OS harness contract (docs/HARNESS.md, sections 5 and 7) ---

registerRoute('GET', '/agentos/v1/health', ({ assistant }) => {
  const drain = assistant.drainRequest()
  return {
    contract: 1,
    pid: process.pid,
    status: 'ready',
    admission: drain ? 'draining' : 'accepting',
    active_work: assistant.working().length,
    drain: drain ? { request_id: drain.request_id, acknowledged_at: drain.acknowledged_at } : null,
    updated_at: new Date().toISOString(),
  }
})
registerRoute('POST', '/agentos/v1/turns', async ({ assistant, body }) => {
  const input = await body(SIZE.file)
  const message = text(input.input)
  const idem = text(input.idempotency_key)
  if (!message.trim() || !idem) throw refuse(400, 'input and idempotency_key are required.')
  const known = assistant.store.kv(`turn:${idem}`)
  if (known) return { turn_id: `t${known}`, acceptance: 'accepted' }
  if (assistant.drainRequest()) throw refuse(503, 'Draining.')
  const { event } = assistant.receive(message, 'api')
  assistant.store.setKv(`turn:${idem}`, String(event))
  return { turn_id: `t${event}`, acceptance: 'accepted' }
})
const turnOf = (assistant: Assistant, id: string) => {
  const event = /^t\d+$/.test(id) ? assistant.store.event(+id.slice(1)) : undefined
  if (!event || event.kind !== 'chat') throw refuse(404, 'No such turn.')
  return event
}
registerRoute('GET', '/agentos/v1/turns/:id', ({ assistant, params }) => {
  const event = turnOf(assistant, params.id!)
  const state = event.status === 'done' ? 'finished' : event.status === 'failed' ? 'failed' : event.status === 'cancelled' ? 'cancelled' : 'running'
  const output = state === 'finished' ? (event.result ?? '') : state === 'failed' ? (event.error ?? '') : undefined
  return { turn_id: `t${event.id}`, state, ...(output === undefined ? {} : { output: output.slice(0, 900_000) }) }
})
registerRoute('POST', '/agentos/v1/turns/:id/cancel', ({ assistant, params }) => ({ cancelled: assistant.cancelEvent(turnOf(assistant, params.id!).id) }))
