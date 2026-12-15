// Sources: how the assistant notices things without being told. A source (an entry under
// "sources" in config.json) is checked on a timer by plain code, with no model call. Only
// when a check finds something new is the assistant woken, and then the cheap triage step
// decides whether it is worth a real turn. docs/sources.md is the owner's guide.
//
// This file is the scheduler, the wake, the API routes, the "/sources" chat command and the
// "sources" command line. The kinds themselves (url, feed, file, command, mcp) are in
// src/sources/kinds.ts, and what a kind is built from is in src/sources/core.ts.
//
// To change it:
//   - a new kind of source: registerSourceKind('name', { check(source, ctx) { ... } })
//   - what the model is told on a wake: prompts/source.md (or a source's own "prompt" file)
//   - the defaults for every source: "settings": { "sources": { ... } } in config.json
//   - what "/sources" answers: the sentences registered under "sources." below, in a words.json
//   - from an extension: use('sources.registerKind') gives registerSourceKind
//
// State, all in the store's kv table:
//   source:<name>:state     when it was checked, what came of it, when it is due next
//   source:<name>:pending   items found and not yet handed to the assistant
//   source:<name>:data:*    the kind's own memory: a cursor, a hash, the ids it has seen

import { Type } from 'typebox'
import { Assistant } from '../assistant.ts'
import { localDay, localStamp, MINUTE, nextCron, parseCron } from '../clock.ts'
import type { Config } from '../config.ts'
import { fill, readPrompt } from '../home.ts'
import { decide } from '../policy.ts'
import { promptValues } from '../prompt.ts'
import { provide, refuse, registerCli, registerCommand, registerHook, registerRoute, registerSettings, registerWake, settingsOf } from '../registry.ts'
import { makeContext, registerSourceKind, scrubber, sourceKind, sourceKindNames, type Source, type SourceItem } from '../sources/core.ts'
import '../sources/kinds.ts'
import { sha, stable } from '../sources/text.ts'
import type { Store } from '../store.ts'
import { registerWords, say } from '../words.ts'

export { registerSourceKind, setSourceFetch, setSourceRunner, sourceKindNames, spawnRunner } from '../sources/core.ts'
export type { Fetch, Runner, Source, SourceContext, SourceItem, SourceKind } from '../sources/core.ts'

// --- settings for all sources: config.settings.sources -------------------------------------------

type Defaults = { timeoutSeconds: number; maxWakesPerDay: number; maxItems: number; maxBytes: number; maxBackoffMinutes: number; keepItems: number; listedByTitle: number; itemChars: number }

registerSettings('sources', {
  description: 'Defaults for every source. The sources themselves are under "sources", and each may set its own timeoutSeconds, maxWakesPerDay and maxItems.',
  schema: Type.Object(
    {
      timeoutSeconds: Type.Integer({ description: 'A check is given up after this long.', minimum: 1, maximum: 600 }),
      maxWakesPerDay: Type.Integer({ description: 'Most wakes a day from one source. What it finds after that waits for the next day.', minimum: 1, maximum: 1000 }),
      maxItems: Type.Integer({ description: 'Most items shown in full in one wake. Up to listedByTitle more are listed by title.', minimum: 1, maximum: 200 }),
      listedByTitle: Type.Integer({ description: 'Past maxItems, how many more items of one wake are listed by their title alone. The rest are only counted.', minimum: 0, maximum: 500 }),
      keepItems: Type.Integer({ description: 'Most items one source keeps while they wait to be handed over (in quiet hours, past the day\'s limit). Past that the oldest are dropped and counted.', minimum: 1, maximum: 2000 }),
      itemChars: Type.Integer({ description: 'Most characters kept of one item\'s text. A longer one is cut.', minimum: 200, maximum: 20_000 }),
      maxBytes: Type.Integer({ description: 'Most bytes read from an address, a tool or a program in one check.', minimum: 1000, maximum: 50_000_000 }),
      maxBackoffMinutes: Type.Integer({ description: 'A source that keeps failing is tried again at most this far apart.', minimum: 1, maximum: 10_080 }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { timeoutSeconds: 30, maxWakesPerDay: 12, maxItems: 20, maxBytes: 1_000_000, maxBackoffMinutes: 360, keepItems: 200, listedByTitle: 30, itemChars: 4000 },
})

// An extension takes it with use('sources.registerKind'), so it never imports this file by path.
provide('sources.registerKind', registerSourceKind)

const defaultsOf = (config: Config) => settingsOf<Defaults>(config, 'sources')

// --- what is remembered about a source ------------------------------------------------------------

type State = {
  /** What is watched (the kind and its own keys). When it changes, the source starts over. */
  shape?: string
  /** The timer as written, so an edit to it works out the next check again. */
  schedule?: string
  next?: number
  /** A first check has been done, so what a check finds from now on is news. */
  primed?: boolean
  paused?: boolean
  lastCheck?: number
  lastChange?: number
  lastResult?: string
  lastError?: string
  failures?: number
  /** Items found since the source was set up. */
  items?: number
  pending?: number
  /** Why what is pending has not been handed over yet. */
  held?: string
  wakeDay?: string
  wakes?: number
  lastWake?: number
}
type Pending = { items: SourceItem[]; dropped: number }
/** What a "source" event carries. */
type WakeBody = { name: string; kind: string; items: SourceItem[]; more?: { title: string }[]; dropped?: number; asked?: boolean }

/** About as much text as a webhook may carry (assistant.hook), shared between the items of one wake. Not a setting: it bounds what one event may carry at all. */
const WAKE_TEXT = 20_000

const stateKey = (name: string) => `source:${name}:state`
const pendingKey = (name: string) => `source:${name}:pending`
const dataPrefix = (name: string) => `source:${name}:data:`

function readJson<T>(store: Store, key: string): T | undefined {
  try {
    const raw = store.kv(key)
    return raw ? (JSON.parse(raw) as T) : undefined
  } catch {
    return undefined
  }
}
const readState = (store: Store, name: string): State => readJson<State>(store, stateKey(name)) ?? {}
const writeState = (store: Store, name: string, state: State) => store.setKv(stateKey(name), JSON.stringify(state))
const readPending = (store: Store, name: string): Pending => readJson<Pending>(store, pendingKey(name)) ?? { items: [], dropped: 0 }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (cut)` : text)
/** How many items, for the model (in a wake) and in what is kept about a source. */
const count = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

// --- settings of one source ------------------------------------------------------------------------

const everyText = (source: Source) => (source.cron ? `cron ${source.cron}` : `every ${source.everyMinutes ?? '?'} min`)

function nextRegular(source: Source, now: number, tz: string): number {
  try {
    if (source.cron) return nextCron(source.cron, tz, now)
  } catch {
    // A cron line that cannot be read is reported by the check itself.
  }
  return now + (source.everyMinutes ?? 15) * MINUTE
}

/** How long to wait after this many failures in a row: the usual gap, then double each time, up to the cap. */
function backoff(source: Source, failures: number, defaults: Defaults): number {
  const base = (source.everyMinutes ?? 5) * MINUTE
  return Math.min(base * 2 ** Math.min(failures - 1, 20), defaults.maxBackoffMinutes * MINUTE)
}

/** The keys that say how a source is run, not what it watches. Editing them does not start the source over. */
const GENERAL = ['everyMinutes', 'cron', 'note', 'prompt', 'trusted', 'enabled', 'lane', 'profile', 'triage', 'inQuietHours', 'wakeOnFirst', 'maxWakesPerDay', 'maxItems', 'timeoutSeconds']
const shapeOf = (source: Source) => sha(stable(Object.fromEntries(Object.entries(source).filter(([key]) => !GENERAL.includes(key))))).slice(0, 16)

/** What is wrong with a source's settings, one line per problem. The schema checks the types; this checks the rest. */
export function sourceProblems(source: Source, config: Config): string[] {
  const found: string[] = []
  const kind = sourceKind(source.kind)
  if (!kind) found.push(`there is no source kind "${source.kind}". Known: ${sourceKindNames().join(', ')}.`)
  if (!source.cron === !source.everyMinutes) found.push('give exactly one of everyMinutes and cron.')
  if (source.cron) {
    try {
      parseCron(source.cron)
    } catch (e) {
      found.push(`${message(e)}.`)
    }
  }
  if (source.lane && !config.lanes[source.lane]) found.push(`there is no lane called "${source.lane}".`)
  if (source.profile && !config.profiles[source.profile]) found.push(`there is no profile called "${source.profile}".`)
  if (kind?.problems) found.push(...kind.problems(source, config))
  return found
}

/** Make whatever a kind returned safe to keep: text only, capped, one entry per id. */
function tidy(found: unknown, itemChars: number): SourceItem[] {
  if (!Array.isArray(found)) return []
  const ids = new Set<string>()
  const out: SourceItem[] = []
  for (const raw of found as Partial<SourceItem>[]) {
    if (!raw || typeof raw !== 'object') continue
    const title = clip(String(raw.title ?? '').replace(/\s+/g, ' ').trim(), 200) || '(no title)'
    const text = clip(String(raw.text ?? '').trim(), itemChars)
    const id = (String(raw.id ?? '') || sha(`${title}\n${text}`).slice(0, 24)).slice(0, 300)
    if (ids.has(id)) continue
    ids.add(id)
    out.push({ id, title, text, ...(typeof raw.url === 'string' && raw.url ? { url: raw.url.slice(0, 500) } : {}), ...(typeof raw.at === 'number' && Number.isFinite(raw.at) ? { at: raw.at } : {}) })
  }
  return out
}

// --- checking --------------------------------------------------------------------------------------

export type CheckResult = {
  name: string
  ok: boolean
  /** What the check found that it had not seen before. */
  items: SourceItem[]
  /** This was the source's first check (or the first since what it watches was edited). */
  first: boolean
  /** The check was kept: its findings are remembered. False for a test check. */
  saved: boolean
  error?: string
  note?: string
  /** The event that woke the assistant, when the check led to one. */
  event?: number
  /** Why what was found waits instead of waking the assistant now. */
  held?: string
}
export type CheckOptions = {
  /** Keep what the check finds, as the timer does. Left out: a test check that saves nothing and wakes nobody. */
  save?: boolean
  /** With save: wake the assistant with what it finds, even on a first check, in quiet hours or past the day's limit. The owner asked. */
  wake?: boolean
}

/** Per source: the checks running or waiting (busy), and the last one in line, which the next waits for (chains). */
type Flights = { chains: Map<string, Promise<unknown>>; busy: Map<string, number>; aborts: Set<AbortController> }
const flights = new WeakMap<Assistant, Flights>()
const stopped = new WeakSet<Assistant>()
function flightsOf(assistant: Assistant): Flights {
  let mine = flights.get(assistant)
  if (!mine) flights.set(assistant, (mine = { chains: new Map(), busy: new Map(), aborts: new Set() }))
  return mine
}

/** True while a check of this source is running or waiting its turn. */
export const checking = (assistant: Assistant, name: string) => flightsOf(assistant).busy.has(name)

/**
 * Check one source now. Checks of the same source never overlap: a second one waits for the
 * first. Never throws: a failure comes back as { ok: false, error }.
 */
export function checkSource(assistant: Assistant, name: string, options: CheckOptions = {}): Promise<CheckResult> {
  const mine = flightsOf(assistant)
  mine.busy.set(name, (mine.busy.get(name) ?? 0) + 1)
  const run = (mine.chains.get(name) ?? Promise.resolve())
    .then(() => runCheck(assistant, name, options))
    // Counted down before the caller hears the result, so "is it checking?" is true right away.
    .finally(() => {
      const left = (mine.busy.get(name) ?? 1) - 1
      if (left) return void mine.busy.set(name, left)
      mine.busy.delete(name)
      mine.chains.delete(name)
    })
  mine.chains.set(name, run.catch(() => {}))
  return run
}

/** Resolves when no check is running (tests). */
export async function settleSources(assistant: Assistant): Promise<void> {
  for (;;) {
    const mine = flightsOf(assistant)
    if (!mine.busy.size) return
    await Promise.all([...mine.chains.values()])
  }
}

async function runCheck(assistant: Assistant, name: string, options: CheckOptions): Promise<CheckResult> {
  const { store, clock, config, paths } = assistant
  const source = config.sources[name]
  if (!source) return { name, ok: false, items: [], first: false, saved: false, error: `There is no source called "${name}".` }
  const defaults = defaultsOf(config)
  const mine = flightsOf(assistant)
  const before = readState(store, name)
  const shape = shapeOf(source)
  // A new source, or one whose address, path or tool was edited: what the last one remembered does not apply.
  const fresh = before.shape !== shape
  const first = fresh || !before.primed

  // The kind's memory is written to the side and kept only when the check succeeds, so a
  // check that fails halfway, runs out of time or is only a test leaves no trace.
  const prefix = dataPrefix(name)
  const writes = new Map<string, string | undefined>()
  let open = true
  const kv = {
    get: (key: string) => (!open ? undefined : writes.has(key) ? writes.get(key) : fresh ? undefined : store.kv(prefix + key)),
    set: (key: string, value: string) => void (open && writes.set(key, value)),
    del: (key: string) => void (open && writes.set(key, undefined)),
  }

  const abort = new AbortController()
  const scrub = scrubber()
  const notes: string[] = []
  const seconds = source.timeoutSeconds ?? defaults.timeoutSeconds
  // This timer is what ends a check that hangs, so it must be able to fire: it is not unref'd.
  // It is cleared the moment the check ends, and stopping the assistant ends every check.
  const timer = setTimeout(() => abort.abort(), seconds * 1000)
  mine.aborts.add(abort)
  let items: SourceItem[] = []
  let error: string | undefined
  try {
    const found = sourceProblems(source, config)
    if (found.length) throw Error(`Its settings need fixing: ${found.join(' ')}`)
    const policy = assistant.policyContext()
    // A source's call to a tool is judged by the rules like the model's. "No rule yet" does not
    // stop it, because the owner wrote the source into the settings, which is their yes. A rule
    // that denies the tool, or says it always needs a yes, does: a source has nobody to ask.
    const refusal = (tool: string, input: unknown) => {
      const verdict = decide({ tool, kind: 'mcp', input }, { ...policy, policy: assistant.policy(), tainted: false })
      if (verdict.action === 'deny') return `the rules deny ${tool}`
      if (verdict.action === 'ask' && !verdict.promotable) return `the rules say ${tool} always needs your yes, and a source has nobody to ask`
      return undefined
    }
    const ctx = makeContext({ name, config, paths, clock, roots: policy.roots, protected: policy.protected, kv, signal: abort.signal, maxBytes: defaults.maxBytes, note: (text) => void notes.push(text), secret: (value) => scrub.add(value), refusal })
    const work = Promise.resolve().then(() => sourceKind(source.kind)!.check(source, ctx))
    const gaveUp = new Promise<never>((_resolve, reject) => abort.signal.addEventListener('abort', () => reject(Error(stopped.has(assistant) ? 'the assistant stopped' : `no answer after ${seconds} seconds`)), { once: true }))
    // Whichever loses the race may still fail later. Nobody is waiting for it then.
    work.catch(() => {})
    gaveUp.catch(() => {})
    items = tidy(await Promise.race([work, gaveUp]), defaults.itemChars)
  } catch (e) {
    error = clip(scrub.clean(message(e)), 500)
  } finally {
    open = false
    clearTimeout(timer)
    mine.aborts.delete(abort)
  }
  const note = notes.join('; ') || undefined
  const result: CheckResult = { name, ok: !error, items, first, saved: false, ...(error ? { error } : {}), ...(note ? { note } : {}) }
  if (!options.save || stopped.has(assistant)) return result

  try {
    const now = clock.now()
    const tz = config.timezone
    const state = readState(store, name) // read again: it may have been paused while the check ran
    state.lastCheck = now
    if (error) {
      state.failures = (state.failures ?? 0) + 1
      state.lastError = error
      state.next = now + backoff(source, state.failures, defaults)
      // Said once when it starts failing, not on every retry.
      if (state.failures === 1) store.log('error', `Source "${name}" could not be checked: ${error}`)
    } else {
      if (fresh) store.run('DELETE FROM kv WHERE instr(key, ?)=1', prefix)
      for (const [key, value] of writes) {
        if (value === undefined) store.delKv(prefix + key)
        else store.setKv(prefix + key, value)
      }
      if (state.failures) store.log('source', `Source "${name}" can be checked again.`)
      state.failures = 0
      delete state.lastError
      state.shape = shape
      state.primed = true
      state.items = (state.items ?? 0) + items.length
      if (items.length) state.lastChange = now
      // The first check only learns what is already there, so a new feed does not arrive as fifty "new" entries.
      const learning = first && !source.wakeOnFirst && !options.wake
      state.lastResult = [learning ? `first check: ${count(items.length)} recorded, nobody woken` : items.length ? `${count(items.length)} new` : 'nothing new', note].filter(Boolean).join('; ')
      if (items.length && !learning) {
        const pending = readPending(store, name)
        pending.items.push(...items)
        const over = pending.items.length - defaults.keepItems
        if (over > 0) {
          pending.items.splice(0, over) // the oldest go, and the wake says how many
          pending.dropped += over
        }
        store.setKv(pendingKey(name), JSON.stringify(pending))
        state.pending = pending.items.length
      }
      state.next = nextRegular(source, now, tz)
      result.saved = true
    }
    writeState(store, name, state)
    const handed = flush(assistant, name, now, !!options.wake)
    if (handed.event !== undefined) result.event = handed.event
    if (handed.held) result.held = handed.held
    assistant.changed('sources')
  } catch (e) {
    // The store is closed (the assistant stopped mid-check): nothing more to keep.
    if (!stopped.has(assistant)) result.error ??= message(e)
  }
  return result
}

// --- waking ----------------------------------------------------------------------------------------

/**
 * Hand what a source has found to the assistant as one event, if now is a time for it.
 * Quiet hours, the budget for unasked work and the source's daily limit only delay the
 * wake: what was found stays pending and goes out with the next wake that is allowed.
 */
function flush(assistant: Assistant, name: string, now: number, asked = false): { event?: number; held?: string } {
  const { store, config } = assistant
  const source = config.sources[name]
  const pending = readPending(store, name)
  if (!source || !pending.items.length) return {}
  const defaults = defaultsOf(config)
  const state = readState(store, name)
  const hold = (why: string) => {
    if (state.held !== why) writeState(store, name, { ...state, held: why })
    return { held: why }
  }
  const day = localDay(now, config.timezone)
  const wakes = state.wakeDay === day ? (state.wakes ?? 0) : 0
  if (!asked) {
    if (assistant.draining) return hold('a restart is coming')
    if (!source.inQuietHours && assistant.quiet(now)) return hold('quiet hours')
    const over = assistant.overBudget()
    if (over) return hold(over)
    const most = source.maxWakesPerDay ?? defaults.maxWakesPerDay
    if (wakes >= most) return hold(`today's limit of ${most} wakes from this source is reached`)
  }
  // One wake per source at a time, so a busy source queues items, not turns.
  if (store.get("SELECT id FROM events WHERE kind='source' AND status IN ('queued','running') AND json_extract(body,'$.name')=?", name)) return hold('its last wake is still being handled')

  const most = source.maxItems ?? defaults.maxItems
  const rest = pending.items.slice(most)
  const listed = defaults.listedByTitle
  const body: WakeBody = {
    name,
    kind: source.kind,
    items: pending.items.slice(0, most),
    ...(rest.length && listed ? { more: rest.slice(0, listed).map((item) => ({ title: item.title })) } : {}),
    ...(pending.dropped + Math.max(0, rest.length - listed) ? { dropped: pending.dropped + Math.max(0, rest.length - listed) } : {}),
    ...(asked ? { asked: true } : {}),
  }
  store.delKv(pendingKey(name))
  const { held: _held, ...kept } = state
  writeState(store, name, { ...kept, pending: 0, wakeDay: day, wakes: wakes + 1, lastWake: now })
  return { event: assistant.enqueue('source', source.lane ?? 'background', body) }
}

/** The items as the model reads them. Outside text cannot close the block it is shown in. */
function renderItems(body: WakeBody, tz: string): string {
  const safe = (text: string) => text.replace(/<(?=\/?\s*items?\b)/gi, '&lt;')
  const each = Math.max(300, Math.floor(WAKE_TEXT / Math.max(1, body.items.length)))
  const blocks = body.items.map((item, i) => {
    const lines = [`<item n="${i + 1}">`, `Title: ${safe(item.title)}`]
    if (item.at) lines.push(`When: ${localStamp(item.at, tz)}`)
    if (item.url) lines.push(`Link: ${safe(item.url)}`)
    if (item.text) lines.push('', safe(clip(item.text, each)))
    lines.push('</item>')
    return lines.join('\n')
  })
  if (body.more?.length) blocks.push(`${body.more.length} more, by title only:\n${body.more.map((item) => `- ${safe(item.title)}`).join('\n')}`)
  if (body.dropped) blocks.push(`${body.dropped} more are not shown.`)
  return blocks.join('\n\n')
}

registerWake('source', (a, _event, body: WakeBody) => {
  // The source's settings are read now, not when the items were found, so an edit to the
  // note applies at once. A source that is gone by now is treated as untrusted.
  const source = a.config.sources[body.name]
  let template: string
  try {
    template = readPrompt(a.paths, source?.prompt ?? 'source.md')
  } catch {
    template = readPrompt(a.paths, 'source.md')
  }
  // promptValues gives {{taste}} (the owner's verdicts on earlier ideas) and reads it only when the file asks for it.
  const values = Object.assign(promptValues(a.config, a.paths), {
    source: body.name,
    kind: body.kind,
    count: count(body.items.length + (body.more?.length ?? 0) + (body.dropped ?? 0)),
    note: source?.note?.trim() || `${a.config.owner} left no note for this source. Judge by what you know about them.`,
    items: renderItems(body, a.config.timezone),
  })
  return { prompt: fill(template, values), tainted: source?.trusted !== true, unasked: !body.asked, triage: source?.triage !== false, profile: source?.profile }
})

// --- the timer -------------------------------------------------------------------------------------

registerHook('tick', (assistant, now) => {
  const sources = Object.entries(assistant.config.sources)
  if (!sources.length || stopped.has(assistant)) return
  const { store, config } = assistant
  for (const [name, source] of sources) {
    if (source.enabled === false) continue
    const state = readState(store, name)
    if (state.paused) continue
    // A new source is checked at once. One whose timer was edited is worked out again from now.
    const schedule = `${source.cron ?? ''}|${source.everyMinutes ?? ''}`
    let next = state.next
    if (state.schedule !== schedule) {
      next = state.next === undefined ? now : nextRegular(source, now, config.timezone)
      writeState(store, name, { ...state, schedule, next })
    }
    // The check runs on its own and the tick moves on. While one is running, no second one is started.
    if (next === undefined || now >= next) {
      if (!checking(assistant, name)) void checkSource(assistant, name, { save: true })
    } else if (state.pending) flush(assistant, name, now)
  }
})

registerHook('stop', async (assistant) => {
  stopped.add(assistant)
  const mine = flights.get(assistant)
  if (!mine) return
  for (const abort of mine.aborts) abort.abort()
  await Promise.race([Promise.all([...mine.chains.values()]), new Promise((resolve) => setTimeout(resolve, 2000).unref())])
})

// --- listing, pausing ------------------------------------------------------------------------------

export type SourceLine = {
  name: string
  kind: string
  every: string
  enabled: boolean
  paused: boolean
  trusted: boolean
  lastCheck: number | null
  lastChange: number | null
  lastResult: string | null
  lastError: string | null
  failures: number
  /** Items found since the source was set up. */
  items: number
  /** Found and not yet handed to the assistant, and why. */
  pending: number
  held: string | null
  wakesToday: number
  lastWake: number | null
  nextCheck: number | null
  checking: boolean
  /** What is wrong with its settings. */
  problems: string[]
}

export function listSources(assistant: Assistant): SourceLine[] {
  const { store, config, clock } = assistant
  const now = clock.now()
  const day = localDay(now, config.timezone)
  return Object.entries(config.sources).map(([name, source]) => {
    const state = readState(store, name)
    const enabled = source.enabled !== false
    return {
      name,
      kind: source.kind,
      every: everyText(source),
      enabled,
      paused: !!state.paused,
      trusted: source.trusted === true,
      lastCheck: state.lastCheck ?? null,
      lastChange: state.lastChange ?? null,
      lastResult: state.lastResult ?? null,
      lastError: state.lastError ?? null,
      failures: state.failures ?? 0,
      items: state.items ?? 0,
      pending: state.pending ?? 0,
      held: state.pending ? (state.held ?? null) : null,
      wakesToday: state.wakeDay === day ? (state.wakes ?? 0) : 0,
      lastWake: state.lastWake ?? null,
      nextCheck: enabled && !state.paused ? (state.next ?? now) : null,
      checking: checking(assistant, name),
      problems: sourceProblems(source, config),
    }
  })
}

/** Stop or restart the timer for one source without editing the settings. False: no such source. */
export function pauseSource(assistant: Assistant, name: string, paused: boolean): boolean {
  if (!assistant.config.sources[name]) return false
  const state = readState(assistant.store, name)
  if (paused) state.paused = true
  else delete state.paused
  writeState(assistant.store, name, state)
  assistant.changed('sources')
  return true
}

// What "/sources" and "sources" answer, in pieces a words.json can reword. The result of the last
// check and why items wait are kept with the source as the code wrote them, and shown as they are.
registerWords('sources', {
  none: 'No sources are set up. Add one under "sources" in config.json: docs/sources.md has an example of each kind.',
  line: { text: '{{name}} ({{kind}}, {{every}}{{trusted}}): {{state}}', note: '{{every}} is how often it is checked, {{trusted}} is the sentence "trusted" below or nothing, {{state}} one of the states below.' },
  trusted: ', trusted',
  off: 'off',
  paused: 'paused',
  'checking-now': 'checking now',
  next: 'next check {{when}}',
  never: 'never',
  'last-checked': 'last checked {{when}}{{result}}',
  'so-far': { text: '{{items}} so far, {{wakes}} today{{change}}', note: '{{items}} and {{wakes}} are counts said with the sentences below.' },
  'items-one': '1 item',
  'items-many': '{{count}} items',
  'wakes-one': '1 wake',
  'wakes-many': '{{count}} wakes',
  'last-change': ', last change {{when}}',
  waiting: '{{items}} waiting{{why}}',
  failing: 'failing ({{failures}} in a row): {{error}}',
  problem: 'settings: {{problem}}',
  'check-failed': '{{name}}: the check failed. {{error}}',
  'check-new': '{{name}}: {{items}} new{{note}}.',
  'check-nothing': '{{name}}: nothing new{{note}}.',
  'test-first': 'This was a test check, so nothing was saved. It would be the first check, which only records what is there and wakes nobody.',
  'test-check': 'This was a test check: nothing was saved and nobody was woken.',
  woken: 'The assistant was woken with it (#{{event}}).',
  held: 'It waits for now: {{why}}.',
  'first-check': 'This was the first check, so it was recorded and nobody was woken.',
  missing: { text: 'There is no source called "{{name}}". {{known}}', note: '{{known}} is one of the two sentences below.' },
  known: 'Known: {{names}}.',
  'known-none': 'None are set up.',
  'now-paused': '{{name}} is paused.',
  'now-resumed': '{{name}} is checked again.',
  usage: 'Say /sources, /sources check <name>, /sources run <name>, /sources pause <name> or /sources resume <name>.',
})

type Words = (short: string, values?: Record<string, string | number>) => string
const wordsFor = (assistant: Assistant): Words => (short, values) => say(assistant.paths, `sources.${short}`, values)
const items = (word: Words, n: number) => (n === 1 ? word('items-one') : word('items-many', { count: n }))

function describeSources(assistant: Assistant): string {
  const tz = assistant.config.timezone
  const word = wordsFor(assistant)
  const when = (at: number | null) => (at ? localStamp(at, tz) : word('never'))
  const lines = listSources(assistant).map((s) => {
    const state = !s.enabled ? word('off') : s.paused ? word('paused') : s.checking ? word('checking-now') : word('next', { when: when(s.nextCheck) })
    const facts = [
      word('line', { name: s.name, kind: s.kind, every: s.every, trusted: s.trusted ? word('trusted') : '', state }),
      `  ${word('last-checked', { when: when(s.lastCheck), result: s.lastResult ? `: ${s.lastResult}` : '' })}`,
      `  ${word('so-far', { items: items(word, s.items), wakes: s.wakesToday === 1 ? word('wakes-one') : word('wakes-many', { count: s.wakesToday }), change: s.lastChange ? word('last-change', { when: when(s.lastChange) }) : '' })}`,
    ]
    if (s.pending) facts.push(`  ${word('waiting', { items: items(word, s.pending), why: s.held ? `: ${s.held}` : '' })}`)
    if (s.lastError) facts.push(`  ${word('failing', { failures: s.failures, error: s.lastError })}`)
    for (const problem of s.problems) facts.push(`  ${word('problem', { problem })}`)
    return facts.join('\n')
  })
  return lines.length ? lines.join('\n') : word('none')
}

function describeCheck(word: Words, result: CheckResult, tz: string, textLength: number): string {
  if (!result.ok) return word('check-failed', { name: result.name, error: result.error ?? '' })
  const note = result.note ? ` (${result.note})` : ''
  const head = [result.items.length ? word('check-new', { name: result.name, items: items(word, result.items.length), note }) : word('check-nothing', { name: result.name, note })]
  if (!result.saved) head.push(result.first && result.items.length ? word('test-first') : word('test-check'))
  else if (result.event !== undefined) head.push(word('woken', { event: result.event }))
  else if (result.held) head.push(word('held', { why: result.held }))
  else if (result.first && result.items.length) head.push(word('first-check'))
  const lines = result.items.map((item, i) => {
    const facts = [`${i + 1}. ${item.title}`]
    if (item.at) facts.push(`   ${localStamp(item.at, tz)}`)
    if (item.url) facts.push(`   ${item.url}`)
    if (item.text) facts.push(...clip(item.text, textLength).split('\n').map((line) => `   ${line}`))
    return facts.join('\n')
  })
  return [head.join(' '), ...lines].join('\n')
}

// --- the API ---------------------------------------------------------------------------------------

const known = (assistant: Assistant, name: string) => {
  if (!assistant.config.sources[name]) throw refuse(404, `There is no source called "${name}".`)
  return name
}

registerRoute('GET', '/api/sources', ({ assistant }) => ({ sources: listSources(assistant), kinds: sourceKindNames() }))

/**
 * A test check by default: it shows what a check finds and keeps nothing. "?save=1" checks
 * as the timer would, only now. "?wake=1" does that and wakes the assistant with what it finds.
 */
registerRoute('POST', '/api/sources/:name/check', ({ assistant, params, url }) => {
  const on = (key: string) => ['1', 'true', 'yes'].includes(url.searchParams.get(key) ?? '')
  return checkSource(assistant, known(assistant, params.name!), on('wake') ? { save: true, wake: true } : on('save') ? { save: true } : {})
})
registerRoute('POST', '/api/sources/:name/pause', ({ assistant, params }) => ({ name: params.name, paused: pauseSource(assistant, known(assistant, params.name!), true) }))
registerRoute('POST', '/api/sources/:name/resume', ({ assistant, params }) => ({ name: params.name, paused: !pauseSource(assistant, known(assistant, params.name!), false) }))

// --- chat: /sources --------------------------------------------------------------------------------

registerCommand({
  name: 'sources',
  usage: 'sources [check <name> [wake] | run <name> | pause <name> | resume <name>]',
  description: 'Show what is watched and how each source is doing, try a check, run one now, or pause one.',
  async run(a, args) {
    const [, verb, rest = ''] = /^(\S+)\s*([\s\S]*)$/.exec(args) ?? []
    if (!verb) return describeSources(a)
    const names = Object.keys(a.config.sources)
    const word = wordsFor(a)
    const missing = (name: string) => word('missing', { name, known: names.length ? word('known', { names: names.join(', ') }) : word('known-none') })
    if (verb === 'check') {
      // "wake" after the name does a real check and wakes the assistant with what it finds.
      const wake = !a.config.sources[rest] && /\swake$/.test(rest)
      const name = wake ? rest.replace(/\s+wake$/, '') : rest
      if (!a.config.sources[name]) return missing(name)
      return describeCheck(word, await checkSource(a, name, wake ? { save: true, wake: true } : {}), a.config.timezone, 300)
    }
    // "run" is the timer's own check, only now: what it finds is kept and handed over by the usual rules.
    if (verb === 'run') return a.config.sources[rest] ? describeCheck(word, await checkSource(a, rest, { save: true }), a.config.timezone, 300) : missing(rest)
    if (verb === 'pause' || verb === 'resume') return pauseSource(a, rest, verb === 'pause') ? word(verb === 'pause' ? 'now-paused' : 'now-resumed', { name: rest }) : missing(rest)
    return word('usage')
  },
})

// --- command line: node main.ts sources ------------------------------------------------------------

registerCli({
  name: 'sources',
  usage: 'sources [check <name>]',
  summary: 'List the sources, or try one check and print what it finds (nothing is saved)',
  async run({ paths, args, needHome }) {
    needHome()
    const assistant = new Assistant({ paths })
    try {
      // An extension may bring its own kind of source.
      await assistant.loadExtensions()
      if (args[0] !== 'check') return console.log(describeSources(assistant))
      const name = args.slice(1).join(' ')
      if (!assistant.config.sources[name]) {
        console.error(name ? `There is no source called "${name}". Known: ${Object.keys(assistant.config.sources).join(', ') || 'none'}.` : 'Usage: node main.ts sources check <name>')
        process.exitCode = 1
        return
      }
      const result = await checkSource(assistant, name)
      console.log(describeCheck(wordsFor(assistant), result, assistant.config.timezone, 1500))
      if (!result.ok) process.exitCode = 1
    } finally {
      assistant.store.close()
    }
  },
})
