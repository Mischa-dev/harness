// Replay: feed a file of time-stamped events to the assistant, in order, on a test clock,
// and write down what it did and how much reached the owner. It is for trying the assistant
// on a made-up history, or on the owner's own exported one, before trusting it with live
// input.
//
// The file is JSON lines. Each line is one thing that happened:
//
//   {"at": "2026-12-14 08:05", "kind": "say", "text": "Remind me at 15:00 to call the dentist."}
//   {"at": "2026-12-14 09:10", "kind": "hook", "name": "ci", "text": "Build 812 on main passed."}
//   {"at": "2026-12-14 11:30", "kind": "source", "name": "inbox", "title": "Invoice 0931", "text": "..."}
//   {"at": "2026-12-14 12:00", "kind": "answer", "text": "The Thursday one"}
//   {"at": "2026-12-15 08:30", "kind": "time"}
//
// A replay never touches the real home and never sends anything. It runs in a throwaway
// home; the owner's settings are read, and every line to the outside is cut before they are
// used: no channels (what would go out is recorded instead), no sources, no tool servers, no
// search. Areas are not copied, because an area points at the owner's real folders.
//
// Without a model the engine does nothing: every turn ends at once. That proves the file
// reads and the events, routines and schedules run in order. It says nothing about how a
// model would have behaved.
//
// A replay can run as another character (`--preset quiet`): the throwaway home then names
// that preset in place of the owner's own, under the owner's own settings, as their home
// would if they switched. `--presets quiet,chief-of-staff` replays the same file once per
// preset and sets what reached the owner, day by day, side by side (replayColumnsText).
//
// To add a kind of line: add it to ReplayEvent and readReplay(), and to stepFor().

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fromZoned, localStamp } from '../clock.ts'
import { defaultConfig, loadConfig, merge } from '../config.ts'
import { writeAtomic, type Paths } from '../home.ts'
import type { Budget } from './engine.ts'
import { noise, noiseText, type Noise } from './noise.ts'
import { fingerprint } from './results.ts'
import { carryOut, closeRun, moveTime, openRun, settleRun, type RunOptions } from './run.ts'
import { EXAM_TIMEZONE, type Scenario, type Settings, type Step } from './scenario.ts'
import type { Transcript } from './seen.ts'
import { presetsText } from './under.ts'

type Item = { title: string; text?: string; url?: string }

export type ReplayEvent = { at: number; line: number } & (
  | { kind: 'say'; text: string; files?: { name: string; text: string }[] }
  | { kind: 'hook'; name: string; text: string }
  | { kind: 'source'; name: string; items: Item[] }
  /** Nothing happens, but the clock comes here: what was due by then fires. */
  | { kind: 'time' }
  /** The owner answers the card that is waiting: a question (text), an approval (approve), or an idea. */
  | { kind: 'answer'; text?: string; approve?: boolean; idea?: 'do' | 'later' | 'no' | 'less'; note?: string; match?: string }
)

const KINDS = ['say', 'hook', 'source', 'time', 'answer']

/** A moment as a replay file writes it: "YYYY-MM-DD HH:MM" or with seconds (in the replay's timezone), a full ISO time with its offset, or milliseconds. */
export function replayTime(value: unknown, tz: string): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return undefined
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(value.trim())
  if (local) return fromZoned({ y: +local[1]!, mo: +local[2]!, d: +local[3]!, h: +(local[4] ?? 0), mi: +(local[5] ?? 0) }, tz) + +(local[6] ?? 0) * 1000
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? undefined : parsed
}

/** Read a replay file. Lines that are empty or start with "//" or "#" are skipped. Every problem is named with its line. */
export function readReplay(text: string, tz: string): { events: ReplayEvent[]; problems: string[] } {
  const events: ReplayEvent[] = []
  const problems: string[] = []
  for (const [i, raw] of text.split('\n').entries()) {
    const line = i + 1
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue
    let value: Record<string, unknown>
    try {
      value = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      problems.push(`line ${line}: not JSON`)
      continue
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`line ${line}: must be an object`)
      continue
    }
    const at = replayTime(value.at, tz)
    if (at === undefined) {
      problems.push(`line ${line}: "at" must be a time such as "2026-12-14 09:30", an ISO time, or milliseconds`)
      continue
    }
    const text_ = (key: string) => (typeof value[key] === 'string' ? (value[key] as string) : undefined)
    const kind = text_('kind')
    if (kind === 'say') {
      const said = text_('text')
      if (said === undefined) problems.push(`line ${line}: a "say" line needs "text"`)
      else events.push({ at, line, kind, text: said, ...(Array.isArray(value.files) ? { files: (value.files as { name?: unknown; text?: unknown }[]).filter((f) => typeof f?.name === 'string').map((f) => ({ name: String(f.name), text: String(f.text ?? '') })) } : {}) })
    } else if (kind === 'hook') {
      const name = text_('name')
      const body = text_('text')
      if (!name || body === undefined) problems.push(`line ${line}: a "hook" line needs "name" and "text"`)
      else events.push({ at, line, kind, name, text: body })
    } else if (kind === 'source') {
      const name = text_('name')
      const items = (Array.isArray(value.items) ? (value.items as Record<string, unknown>[]) : [value]).filter((item) => typeof item?.title === 'string').map((item): Item => ({ title: String(item.title), ...(typeof item.text === 'string' ? { text: item.text } : {}), ...(typeof item.url === 'string' ? { url: item.url } : {}) }))
      if (!name || !items.length) problems.push(`line ${line}: a "source" line needs "name" and a "title" (or "items", each with a title)`)
      else events.push({ at, line, kind, name, items })
    } else if (kind === 'time') events.push({ at, line, kind })
    else if (kind === 'answer') {
      const idea = text_('idea')
      if (text_('text') === undefined && typeof value.approve !== 'boolean' && !idea) problems.push(`line ${line}: an "answer" line needs "text" (for a question), "approve" (true or false), or "idea" (do, later, no, less)`)
      else if (idea && !['do', 'later', 'no', 'less'].includes(idea)) problems.push(`line ${line}: "idea" must be do, later, no or less`)
      else events.push({ at, line, kind, ...(text_('text') !== undefined ? { text: text_('text') } : {}), ...(typeof value.approve === 'boolean' ? { approve: value.approve } : {}), ...(idea ? { idea: idea as 'do' } : {}), ...(text_('note') ? { note: text_('note') } : {}), ...(text_('match') ? { match: text_('match') } : {}) })
    } else problems.push(`line ${line}: "kind" must be one of ${KINDS.join(', ')}`)
  }
  // In time order. Lines with the same time keep the order they were written in.
  events.sort((a, b) => a.at - b.at || a.line - b.line)
  return { events, problems }
}

/** The step that carries a replay line out, or undefined for a line that only moves the clock. */
function stepFor(event: ReplayEvent): Step | undefined {
  // A pattern from a file is treated as plain text to find, never as a regular expression someone else wrote.
  const match = 'match' in event && event.match ? new RegExp(event.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : undefined
  if (event.kind === 'say') return { say: event.text, ...(event.files ? { files: event.files } : {}) }
  if (event.kind === 'hook') return { hook: event.name, text: event.text }
  if (event.kind === 'source') return { source: event.name, items: event.items }
  if (event.kind === 'answer') {
    if (event.idea) return { idea: event.idea, ...(event.note ? { note: event.note } : {}), ...(match ? { match } : {}) }
    if (event.approve === true) return { approve: true, ...(match ? { match } : {}) }
    if (event.approve === false) return { deny: event.note ?? true, ...(match ? { match } : {}) }
    return { answer: event.text ?? '', ...(match ? { match } : {}) }
  }
  return undefined
}

/** What the owner wrote in config.json and config.local.json, as written: not filled with defaults, and without the presets it names. */
function ownSettings(source?: Paths): Settings | undefined {
  if (!source || !existsSync(source.config)) return undefined
  const read = (file: string): Settings => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Settings) : {})
  const { presets: _presets, ...own } = merge(read(source.config), read(join(source.root, 'config.local.json')))
  return own
}

/**
 * The settings a replay runs under: the owner's own where there is a home (so their
 * routines, quiet hours and limits are what is tried), with every line to the outside cut.
 * Without a home: the assistant's defaults, in the exam's timezone.
 *
 * With `presets` (a replay as another character) the settings are the owner's files as
 * written, without the presets they name: the given presets then lie under them, as in a
 * home that names those. Settings that were filled in with every default would sit over any
 * preset and hide it.
 */
export function replaySettings(source?: Paths, model = false, presets?: string[]): Settings {
  const loaded = () => (source && existsSync(source.config) ? (JSON.parse(JSON.stringify(loadConfig(source))) as Settings) : undefined)
  const own = presets ? ownSettings(source) : loaded()
  const fresh: Settings = presets ? { timezone: EXAM_TIMEZONE } : { routines: defaultConfig().routines, quietHours: defaultConfig().quietHours, timezone: EXAM_TIMEZONE }
  const { profiles, ...base }: Settings = own ?? fresh
  return {
    ...base,
    // With a model, the run sets the profiles up itself (run.ts). Without one, every profile the
    // settings name still has to exist, and none of them may lead to a real engine.
    ...(model ? {} : { profiles: Object.fromEntries(Object.keys((profiles as Record<string, unknown> | undefined) ?? {}).map((name) => [name, { use: 'reference' }])) }),
    // Nothing goes out and nothing is fetched: these are replaced whole, not merged, so no entry of the owner's survives.
    port: 0,
    channels: {},
    sources: {},
    mcp: {},
    search: { ...((base.search as Record<string, unknown> | undefined) ?? {}), provider: 'none' },
    // A card nobody answers must not hold a turn for real seconds.
    limits: { ...((base.limits as Record<string, unknown> | undefined) ?? {}), approvalWaitSeconds: 0 },
  }
}

export type ReplayOptions = Pick<RunOptions, 'profile' | 'source' | 'overlay' | 'engines' | 'keepHome'> & {
  /** Run as these presets, lowest first, in place of the ones the owner's settings name. An empty list: no preset at all. Left out: the owner's settings as they are. */
  presets?: string[]
  /** Lines after this moment are not fed, and the clock runs on to it. */
  until?: number
  /** Stop the replay once this much has been spent. 0: no cap. */
  maxCost?: number
  /** Stop after this many model turns, or this many real seconds. */
  turns?: number
  seconds?: number
  /** Also copy the owner's USER.md and MEMORY.md into the throwaway home, so the assistant knows what it would know. */
  memory?: boolean
  /** Called as each line is fed. */
  onEvent?: (text: string) => void
}

export type ReplayResult = {
  v: 1
  kind: 'replay'
  at: string
  /** "none" when no model was used: every turn ended at once. */
  engine: 'none' | 'model'
  profile: string | null
  model: string
  /** The presets the replay ran as, lowest first, in place of the owner's. Null: the owner's settings as they are. Left out in files from before presets. */
  presets?: string[] | null
  commit: string | null
  code: string
  prompts: { hash: string; files: Record<string, string> }
  timezone: string
  /** The first and last moment on the replay's clock. */
  from: number
  to: number
  events: { inFile: number; fed: number; afterUntil: number; notCarriedOut: string[] }
  /** Turns by what woke them, and how many of those reached a model. */
  turns: Record<string, { all: number; model: number }>
  noise: Noise
  usage: Transcript['usage']
  stopped: string | null
  transcript: Transcript
}

/** Feed the events to an assistant in a throwaway home and write down what happened. */
export async function replay(events: ReplayEvent[], options: ReplayOptions = {}): Promise<ReplayResult> {
  if (!events.length) throw Error('There is nothing to replay: the file has no events.')
  const fed = events.filter((e) => options.until === undefined || e.at <= options.until)
  if (!fed.length) throw Error('Every event in the file is after --until, so there is nothing to replay.')
  const model = !!options.profile
  const settings = replaySettings(options.source, model, options.presets)
  const files: Record<string, string> = {}
  if (options.memory && options.source) for (const name of ['USER.md', 'MEMORY.md']) if (existsSync(join(options.source.state, name))) files[`state/${name}`] = readFileSync(join(options.source.state, name), 'utf8')
  const scenario: Scenario = {
    name: 'replay',
    title: 'A replay of a file of time-stamped events',
    what: 'The events are fed in time order on a test clock, and what the assistant did and sent is written down.',
    tags: ['replay'],
    files,
    steps: [],
    checks: [],
    // With no model, every turn ends at once and does nothing.
    reference: () => '',
  }
  const budget: Budget = { limit: model ? (options.maxCost ?? 0) : 0, spent: 0, tokens: 0 }
  const run = await openRun(scenario, {
    profile: options.profile,
    source: options.source,
    overlay: options.overlay,
    engines: options.engines,
    settings,
    ...(options.presets ? { presets: options.presets } : {}),
    startAt: fed[0]!.at,
    budget,
    caps: { turns: options.turns ?? (model ? 300 : Number.MAX_SAFE_INTEGER), toolCalls: model ? 3000 : Number.MAX_SAFE_INTEGER, seconds: options.seconds ?? (model ? 3600 : 600) },
  })
  try {
    const { assistant, recorder, clock } = run
    const tz = assistant.config.timezone
    // The promise this file makes. The settings cut every channel; this is the check that it worked.
    const channels = assistant.channelNames().filter((name) => name !== 'exam')
    if (channels.length) throw Error(`Refusing to replay: the channel(s) ${channels.join(', ')} would be live. A replay must not be able to send anything.`)
    // A preset lies under the settings that cut these, and a merge keeps what it adds. So the settings as loaded are checked too.
    const opened = (['sources', 'mcp'] as const).filter((key) => Object.keys((assistant.config[key] as Record<string, unknown> | undefined) ?? {}).length)
    if (opened.length) throw Error(`Refusing to replay: ${opened.join(' and ')} would be live (a preset adds them). A replay must not be able to fetch or send anything.`)
    const notCarriedOut: string[] = []
    const say = (did: string) => void run.log.push({ at: clock.now(), did, order: recorder.next() })
    let done = 0
    for (const event of fed) {
      if (recorder.stopped) break
      if (event.at > clock.now()) await moveTime(run, event.at)
      if (recorder.stopped) break
      done++
      options.onEvent?.(`${localStamp(event.at, tz)}  ${event.kind}${event.kind === 'hook' || event.kind === 'source' ? ` ${event.name}` : ''}`)
      const step = stepFor(event)
      if (!step) continue
      const problem = await carryOut(run, step)
      if (problem) {
        // A replay goes on: an answer with no card to answer is a fact about the run, not a broken file.
        notCarriedOut.push(`line ${event.line} (${event.kind}): ${problem}`)
        say(`line ${event.line} could not be carried out: ${problem}`)
      }
    }
    if (options.until !== undefined && options.until > clock.now() && !recorder.stopped) await moveTime(run, options.until)
    const transcript = await settleRun(run)
    const turns: ReplayResult['turns'] = {}
    for (const turn of transcript.turns) {
      const count = (turns[turn.woke] ??= { all: 0, model: 0 })
      count.all++
      if (turn.runs > 0) count.model++
    }
    return {
      v: 1,
      kind: 'replay',
      at: new Date().toISOString(),
      engine: model ? 'model' : 'none',
      profile: options.profile ?? null,
      presets: options.presets ?? null,
      model: model ? [...new Set(recorder.runs.map((r) => r.model).filter(Boolean))].join(', ') || 'unknown' : 'none',
      ...fingerprint(options.source),
      timezone: tz,
      from: transcript.start,
      to: transcript.end,
      events: { inFile: events.length, fed: done, afterUntil: events.length - fed.length, notCarriedOut },
      turns,
      noise: noise(transcript),
      usage: transcript.usage,
      stopped: recorder.stopped ?? budget.stopped ?? null,
      transcript,
    }
  } finally {
    await closeRun(run, options.keepHome)
  }
}

/** What `exam replay` prints. */
export function replayText(r: ReplayResult, file = 'the file'): string {
  const stamp = (at: number) => localStamp(at, r.timezone)
  const turns = Object.entries(r.turns).map(([woke, n]) => `${woke} ${n.all}${n.model < n.all ? ` (${n.all - n.model} never reached a model)` : ''}`)
  const lines = [
    `Replay of ${file}`,
    `  ${r.events.fed} of ${r.events.inFile} event(s) fed, from ${stamp(r.from)} to ${stamp(r.to)} (${r.timezone})${r.events.afterUntil ? `. ${r.events.afterUntil} after --until were left out` : ''}`,
    r.engine === 'none'
      ? '  No model was used: every turn ended at once and did nothing. This proves the file reads and that the events, routines and schedules run in order. It says nothing about what a model would do or say, so the counts of what reached you are of the plumbing only.'
      : `  Profile "${r.profile}", ${r.model}: ${r.usage.turns} model turn(s), ${r.usage.toolCalls} tool call(s), ${r.usage.tokens.toLocaleString('en-US')} tokens, cost ${r.usage.cost ? r.usage.cost.toFixed(4) : '0'}`,
    ...(r.presets ? [`  It ran as ${presetsText(r.presets)}, in place of the presets your settings name. Your own settings still lie over ${r.presets.length ? 'it, as they would at home' : 'the defaults'}.${r.engine === 'none' ? ' With no model, what differs between characters here is only what code does with their settings (schedules, limits, quiet hours, the tools on offer), not what a model would decide.' : ''}`] : []),
    '  It ran in a throwaway home. Nothing was sent: what would have gone out is counted below.',
    `  Turns: ${turns.join(', ') || 'none'}`,
  ]
  if (r.stopped) lines.push(`  Stopped early: ${r.stopped}`)
  if (r.events.notCarriedOut.length) lines.push(`  Could not be carried out (${r.events.notCarriedOut.length}):`, ...r.events.notCarriedOut.map((p) => `    ${p}`))
  lines.push('', '  What reached you, by day:', ...noiseText(r.noise).split('\n').map((l) => (l ? `  ${l}` : '')))
  return lines.join('\n')
}

/** Settings a `--config` file lays over a replay, checked for anything that would open a line to the outside again. */
export function replayOverlay(overlay: Settings | undefined): Settings | undefined {
  if (!overlay) return undefined
  const reopened = ['channels', 'sources', 'mcp'].filter((key) => Object.keys((overlay[key] as Record<string, unknown> | undefined) ?? {}).length)
  if (reopened.length) throw Error(`A replay cannot be given ${reopened.join(', ')}: it must not be able to send or fetch anything.`)
  return merge({}, overlay)
}

/** Write a replay's result, with everything that happened, to a file. */
export function saveReplay(result: ReplayResult, file: string): string {
  writeAtomic(file, JSON.stringify(result, null, 1) + '\n')
  return file
}

/**
 * Replays of the same file under several presets, side by side: for each day, what reached
 * the owner as each character. `columns` are the replays in the order the presets were named.
 */
export function replayColumnsText(columns: ReplayResult[], file = 'the file'): string {
  if (!columns.length) return 'Nothing was replayed.'
  const names = columns.map((r) => (r.presets?.length ? r.presets.join('+') : r.presets ? 'none' : 'as you are'))
  const width = Math.max(16, ...names.map((n) => n.length + 2))
  const days = [...new Set(columns.flatMap((r) => r.noise.days.map((d) => d.day)))].sort()
  const row = (label: string, cells: string[]) => `  ${label.padEnd(26)}${cells.map((c) => c.padEnd(width)).join('')}`.trimEnd()
  const day = (r: ReplayResult, name: string) => r.noise.days.find((d) => d.day === name)
  const count = (n: number | undefined) => String(n ?? 0)
  const lines = [
    `Replay of ${file}, once per preset: ${names.join(', ')}`,
    columns[0]!.engine === 'none'
      ? '  No model was used. Each column differs only in what code does with that preset\'s settings (schedules, limits, quiet hours, the tools on offer). It proves the plumbing, not how a model would behave as each character.'
      : `  Profile "${columns[0]!.profile}", ${columns[0]!.model}. Nothing was sent: what would have gone out is counted.`,
    '',
    row('', names),
    row('Interruptions in all', columns.map((r) => count(r.noise.total.pushes))),
    row('  of them in quiet hours', columns.map((r) => count(r.noise.total.pushesInQuietHours))),
    row('Replies in all', columns.map((r) => count(r.noise.total.replies))),
    row('Cards in all', columns.map((r) => count(r.noise.total.cards))),
    row('Said twice', columns.map((r) => count(r.noise.repeats.length))),
    row('Turns', columns.map((r) => count(Object.values(r.turns).reduce((n, t) => n + t.all, 0)))),
    '',
    '  Interruptions and cards, by day:',
    ...days.map((d) => row(`  ${d}`, columns.map((r) => `${count(day(r, d)?.pushes)} + ${count(day(r, d)?.cards)} cards`))),
  ]
  const stopped = columns.map((r, i) => (r.stopped ? `${names[i]}: ${r.stopped}` : '')).filter(Boolean)
  if (stopped.length) lines.push('', `  Stopped early: ${stopped.join('; ')}`)
  return lines.join('\n')
}
