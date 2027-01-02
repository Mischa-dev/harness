// The assistant itself: a queue of things that wake it, lanes that work through the queue
// (chat, background work nobody is watching, workers for handed-off tasks, and any lane the
// settings add), and the rules around all of them.
//
// Everything that can wake it is an event with a kind. What the model is told for each kind
// is a "wake" (src/wakes.ts), so a new reason to wake up is one small function. Every other
// pluggable part is in src/registry.ts.
//
// Two sets of rules live in files of their own: how much may run (src/limits.ts) and when an
// unprompted message reaches the owner (src/notify.ts). The gate on tool calls is src/gate.ts.

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { areaRoots } from './areas.ts'
import { HOUR, inWindow, localDay, localStamp, MINUTE, nextCron, nextDayStart, nextWindowStart, parseHM, systemClock, windowAt, type Clock, type DailyWindow } from './clock.ts'
import { checkPolicy, ConfigError, defaultPolicy, loadConfig, loadPolicy, merge, type Config, type McpServer, type MessageKind, type Policy, type Profile, type Routine } from './config.ts'
import { notRead, type Engine, type TurnControls, type TurnRequest, type TurnResult } from './engine.ts'
import { answered, Gate, isHeld } from './gate.ts'
import { appendLine, householdHomes, readJson, readPrompt, readText, updatePolicyFile, writeAtomic, type Paths } from './home.ts'
import { flatSettings, layersOf, modeSourceOf as modeSources, resolvePresets, setLayers, setModeSource, type Preset } from './layers.ts'
import * as limits from './limits.ts'
import * as notify from './notify.ts'
import { realPath, type Call, type PolicyContext } from './policy.ts'
import { initiativeOf, stateBlock, systemPrompt } from './prompt.ts'
import {
  buildTools,
  channelKind,
  commandFor,
  createEngine,
  extensionApi,
  filterResult,
  hasResultFilters,
  runHooks,
  cardSource,
  cardSourceList,
  readIncoming,
  runHooksSync,
  snapshotPartList,
  type PartCardInput,
  use,
  wakeFor,
  wrapShell,
  type Channel,
  type Command,
  type ExtensionApi,
} from './registry.ts'
import { Store, type ApprovalRow, type EventRow, type JobRow, type LoopRow, type MessageRow, type PitchRow, type QuestionRow } from './store.ts'
import { registerWords, say } from './words.ts'

export type { Channel } from './registry.ts'

// --- the sentences this file says to the owner itself ---------------------------------------------
// A home's or a preset's words.json can reword any of them (src/words.ts). What the model is
// told is not here: that is in prompts/ and src/wakes.ts.

registerWords('work', {
  chat: { text: 'Your message', note: 'What a piece of work is called in a sentence, such as: Your message failed: ...' },
  job: 'Schedule',
  task: 'Background task',
  routine: 'Routine',
  approved: 'The approved action',
  answer: 'Your answer',
  pitch: 'The idea you approved',
  hook: 'Hook',
  source: 'Source',
  prepared: 'The prepared item you said yes to',
  'handoff-accepted': 'The request you accepted',
})

registerWords('turns', {
  'gave-up': { text: 'I gave up on something after a restart cut it off {{times}} times while it was running: {{what}}{{said}}. It will not be tried again by itself. If you still want it, ask again.', note: '{{said}} is empty, or a colon and the start of the message in quotes.' },
  'out-of-time': 'It ran out of time: one turn may take {{minutes}} minutes.',
  'stopped-early': 'Stopped before it finished.',
  stopped: 'Stopped: {{what}}.',
  failed: '{{what}} failed: {{error}}',
  'not-answered': '{{what}} was not answered: {{why}}. Nothing more runs until tomorrow, unless limits.dailyTurns is raised in the settings.',
  'command-failed': '/{{name}} failed: {{error}}',
})

registerWords('approvals', {
  missing: 'No such approval.',
  already: { text: 'Already {{status}}.', note: '{{status}} is approved, declined, used or expired.' },
  declined: 'Declined.',
  approved: 'Approved.',
  'approved-always': 'Approved, and "{{rule}}" is allowed from now on.',
  'approved-once': 'Approved this once. This kind of call cannot be allowed for good yet.',
  'rules-broken': 'Nothing was decided, because the rules file could not be changed: {{error}} Fix policy.json, or answer with a plain yes.',
})

registerWords('ideas', {
  missing: 'No such idea.',
  already: 'Already answered: {{status}}.',
  'on-it': 'On it.',
  noted: 'Noted.',
})

registerWords('questions', {
  missing: 'No such question.',
  already: 'Already {{status}}.',
  empty: 'Say something.',
  thanks: 'Thanks.',
})

registerWords('cards', { 'no-part': 'Nothing called "{{part}}" has cards.' })

registerWords('modes', {
  on: 'Mode "{{name}}" is on.',
  'on-until': 'Mode "{{name}}" is on until {{until}}.',
  off: 'Mode "{{name}}" is off.',
  'off-until-next': 'Mode "{{name}}" is off. Its schedule switches it on again {{next}}.',
  'not-on': 'Mode "{{name}}" was not on.',
  unknown: 'There is no mode called "{{name}}". Known: {{known}}.',
  none: 'There are no modes. A mode is an entry under "modes" in the settings, or comes with a preset.',
  past: 'That time has already passed.',
  'not-switched': 'Mode "{{name}}" was not switched on: {{why}}',
  'all-off': { text: 'Switched off: {{names}}.', note: '{{names}} is a list of mode names.' },
  'none-on': 'No mode was on.',
})

/** A mode that is on: who switched it on, when, and when it ends by itself (null: when it is switched off). */
export type ModeOn = { name: string; why: 'you' | 'schedule'; since: number; until: number | null }

/** A mode from the settings with what is true of it right now. What "/mode" and GET /api/modes show. */
export type ModeInfo = {
  name: string
  description: string
  on: boolean
  until: number | null
  why: 'you' | 'schedule' | null
  when: DailyWindow | null
  /** When its schedule next switches it on, for a mode that has one and is off. */
  next: number | null
  presets: string[]
  settings: { path: string; value: unknown }[]
}

// --- what the owner's screens are told, live ---------------------------------------------------

export type Live =
  | { type: 'message'; message: MessageRow }
  | { type: 'delta'; event: number; lane: string; text: string }
  | { type: 'tool'; event: number; lane: string; text: string }
  | { type: 'working'; lane: string; event: number; kind: string; on: boolean }
  | { type: 'changed'; what: string }

export type Card =
  | { type: 'approval'; id: number; summary: string; detail: string; reason: string; tool: string; rule: string; lane: string; outside: boolean; offerAlways: boolean; created: number }
  | { type: 'question'; id: number; question: string; options: string[]; outside: boolean; created: number }
  | { type: 'pitch'; id: number; title: string; why: string; plan: string; effort: string; outside: boolean; created: number }

/** A card that an add-on part put up (see `registerCards`). Its id is the part's own text id. */
export type PartCard = { type: 'part'; part: string } & PartCardInput

/** What a wake decides about the turn it starts. */
export type Plan = {
  prompt: string
  /** An engine session to continue, or "conversation" for the lane's running conversation. Default: a fresh one. */
  session?: string
  /** The wake itself carries outside text, so the turn starts distrusting. */
  tainted?: boolean
  /** The model's answer is a message to the owner. Otherwise it is only logged. */
  reply?: boolean
  /**
   * The owner directly asked for this work: their message, their yes, their answer, a task
   * handed on from one of those. What it reports is delivered at once, and it does not count
   * as unasked. Default: true in the chat lane, false elsewhere.
   */
  asked?: boolean
  /** Counts against the daily limit for unasked background work. Default: whatever is not asked. */
  unasked?: boolean
  /** There is nothing to do after all (said in a sentence): the event ends here, with no turn. */
  skip?: string
  /** An outside event: the triage model, when one is set, may decide it needs no turn at all. */
  triage?: boolean
  /** A profile to use instead of the lane's. */
  profile?: string
  /** Pictures to show the model with the prompt. */
  images?: { path: string; mimeType: string }[]
}

/** A file that came with a message. data is the content, base64 when it is a string. */
export type Attachment = { name: string; mimeType: string; data: Buffer | string }
export type SavedFile = { name: string; path: string; mimeType: string }

/** What became of a message from the owner. */
export type Received = { event: number | null; how: 'queued' | 'steered' | 'command' }

export type AssistantOptions = {
  paths: Paths
  clock?: Clock
  /** Use these engines instead of the registered ones (tests). Keyed by engine name; "*" stands for any. */
  engines?: Record<string, Engine>
}

type Run = {
  event: EventRow
  lane: string
  abort: AbortController
  done: Promise<void>
  controls?: TurnControls
  /** What was steered into this run, by the text the engine was given. `id` is its row, kept until it is known to have been read. */
  steers: Map<string, { id: number; text: string; channel: string; files: SavedFile[] }>
  /** Steered messages that a model which could not be reached never read (before a fallback took over). */
  lost: Set<string>
  /** Why the run was aborted, when it was not a shutdown: the owner stopped it, or it ran out of time. */
  ended?: 'owner' | 'timeout'
  /** The channel the owner answered this turn's card on, so the reply is pushed there. */
  via?: string
}

/** The folder the assistant's own code runs from. It is read again at every start, so outside content must never write there. */
const CHECKOUT = fileURLToPath(new URL('..', import.meta.url))

/**
 * The checkout as places for the rules. A home kept inside the checkout (a developer's setup)
 * is left out, so its workspace stays writable after outside content: then the checkout's other
 * entries are listed one by one.
 */
function checkoutPlaces(home: string): string[] {
  const root = realPath(CHECKOUT)
  if (!home.startsWith(`${root}/`)) return [root]
  const holding = home.slice(root.length + 1).split('/')[0]!
  try {
    return readdirSync(root).filter((name) => name !== holding).map((name) => join(root, name))
  } catch {
    return []
  }
}

/** Errors that mean "this model cannot be reached right now", so another profile is worth trying. */
const UNREACHABLE = /rate.?limit|quota|overloaded|capacity|unavailable|timed? ?out|ECONNRE|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|\b(401|403|408|429|500|502|503|504|529)\b|no (login|api key|credentials)|unauthori[sz]ed|billing|insufficient/i

export class Assistant {
  paths: Paths
  clock: Clock
  config: Config
  store: Store
  /** No new work is started while this is set (a deployment is about to restart it). */
  draining = false
  /** What is wrong with the settings files right now. While a file is broken its last good version stays in force. */
  problems: { config: string[]; policy: string[] } = { config: [], policy: [] }
  private drainAck?: { request_id: string; acknowledged_at: string }
  private given: Record<string, Engine>
  private engines = new Map<string, Promise<Engine>>()
  private listeners = new Set<(live: Live) => void>()
  private channels: Channel[] = []
  private configured = new Map<string, { key: string; channel: Channel }>()
  private running = new Map<number, Run>()
  private conversations = new Map<string, Promise<unknown>>()
  private timer?: NodeJS.Timeout
  private stopping = false
  private started = false
  /** The rules as they were the last time policy.json could be read. */
  private goodPolicy?: { text: string; policy: Policy }
  /** Problems already written to the activity log, so one that repeats on every tick is logged once. */
  private said = new Set<string>()

  constructor(options: AssistantOptions) {
    this.paths = options.paths
    this.clock = options.clock ?? systemClock
    // The store comes first: it remembers which modes are on, and the settings are loaded with those.
    this.store = new Store(this.paths.db, this.clock)
    try {
      this.config = loadConfig(this.paths, undefined, { modes: this.modesOn().map((m) => m.name) })
    } catch (e) {
      this.store.close()
      throw e
    }
    this.forgetGoneModes()
    // A part that loads the settings itself gets the modes that are on too (src/layers.ts).
    setModeSource(this.paths.root, this.modeSource)
    // A deployment hands over empty folders, so make the ones the work needs.
    for (const dir of [this.paths.workspace, join(this.paths.state, 'notes'), join(this.paths.state, 'skills')]) mkdirSync(dir, { recursive: true })
    this.given = options.engines ?? {}
    // Read the rules once now, so the last good ones are on record before anything can break the file.
    this.policy()
  }

  // --- wiring ---

  /** Listen to everything the owner's screens are told. Returns a function that stops listening. */
  subscribe(listener: (live: Live) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private emit(live: Live) {
    for (const listener of this.listeners) {
      try {
        listener(live)
      } catch {
        // One broken listener must not stop the others.
      }
    }
  }
  addChannel(channel: Channel) {
    this.channels.push(channel)
  }
  channelNames(): string[] {
    return this.channels.map((c) => c.name)
  }
  /**
   * Whether a channel is sent this kind of message. This is the one place a channel's "gets"
   * setting is honoured: a channel that does not name it, or was added by code, gets everything.
   */
  channelGets(channel: string, kind: MessageKind): boolean {
    const wanted = this.config.channels[channel]?.gets
    return !Array.isArray(wanted) || wanted.includes(kind)
  }
  /** Hand something of a kind to every channel that gets that kind. */
  private each(kind: MessageKind, run: (channel: Channel) => void | Promise<void> | undefined) {
    for (const channel of this.channels) {
      if (!this.channelGets(channel.name, kind)) continue
      void Promise.resolve()
        .then(() => run(channel))
        .catch((e) => this.store.log('error', `Channel ${channel.name}: ${message(e)}`))
    }
  }
  /** A sentence of the assistant's own, in the wording in force for this home (src/words.ts). */
  say(key: string, values: Record<string, string | number> = {}): string {
    return say(this.paths, key, values)
  }
  /** What a piece of work is called in a sentence, in this home's words. */
  label(event: EventRow): string {
    return label(event, this.paths)
  }
  private oops = (text: string) => void this.store.log('error', text)
  /** Log a problem that would otherwise repeat on every tick only the first time it is seen. */
  private oopsOnce(text: string) {
    if (this.said.has(text)) return
    this.said.add(text)
    this.store.log('error', text)
  }
  /** Run one part of the timer's work. Whatever it throws is logged once, and the rest of the tick goes on. */
  private guarded(what: string, work: () => void) {
    try {
      work()
    } catch (e) {
      this.oopsOnce(`${what}: ${message(e)}`)
    }
  }

  /**
   * Read config.json again, so an edit applies without a restart. A file that does not pass
   * its check changes nothing: the last good settings stay, and the problem is shown.
   */
  reload(): Config {
    try {
      this.config = loadConfig(this.paths, undefined, { modes: this.modesOn().map((m) => m.name) })
      this.problems.config = []
      this.forgetGoneModes()
    } catch (e) {
      const found = e instanceof ConfigError ? e.problems.map((p) => `${basename(e.file)}: ${p}`) : [message(e)]
      if (found.join('\n') !== this.problems.config.join('\n')) this.store.log('error', `Settings not applied, the last good ones stay in force. ${found.join(' ')}`)
      this.problems.config = found
    }
    return this.config
  }

  /**
   * Read policy.json fresh every time, so an edit applies to the very next call. A file that
   * cannot be read changes nothing: the last rules that worked stay in force, deny rules
   * included, and the problem is shown. (Falling back to the defaults would drop every deny
   * rule the owner wrote at the moment the file broke.)
   */
  policy(): Policy {
    try {
      const policy = loadPolicy(this.paths)
      this.problems.policy = []
      const text = JSON.stringify(policy)
      if (text !== this.goodPolicy?.text) {
        this.goodPolicy = { text, policy }
        // Kept on disk too, where the model cannot write, so a restart with the file still broken has the same rules.
        try {
          writeAtomic(this.lastGoodPolicyFile(), text)
        } catch {
          // The copy in memory still holds for this process.
        }
      }
      return policy
    } catch (e) {
      const found = e instanceof ConfigError ? e.problems.map((p) => `${basename(e.file)}: ${p}`) : [message(e)]
      const kept = this.lastGoodPolicy()
      if (found.join('\n') !== this.problems.policy.join('\n'))
        this.store.log('error', kept ? `The rules file is broken, so the last rules that worked stay in force until it is fixed. ${found.join(' ')}` : `The rules file is broken and no earlier rules are on record, so the default rules apply until it is fixed. ${found.join(' ')}`)
      this.problems.policy = found
      return kept ?? this.policyWithoutFile()
    }
  }
  /** The defaults with the presets' rules, for when policy.json is broken and nothing earlier is on record: a preset such as "careful" still holds. */
  private policyWithoutFile(): Policy {
    try {
      return loadPolicy(this.paths, { withoutFile: true })
    } catch {
      return defaultPolicy()
    }
  }
  private lastGoodPolicyFile = () => join(this.paths.private, 'policy.last-good.json')
  private lastGoodPolicy(): Policy | undefined {
    if (this.goodPolicy) return this.goodPolicy.policy
    try {
      const saved = readJson(this.lastGoodPolicyFile())
      if (saved === undefined || checkPolicy(saved).length) return undefined
      const policy = merge(defaultPolicy(), saved)
      this.goodPolicy = { text: JSON.stringify(policy), policy }
      return policy
    } catch {
      return undefined
    }
  }

  /**
   * The places the rules need to know (src/policy.ts). Four groups: its own rules (never written
   * by its tools), its keys (never read), other people's homes (never touched), and its setup
   * and code (its own to improve from a clean turn in full power, never after outside content).
   */
  policyContext(): Omit<PolicyContext, 'policy' | 'tainted'> {
    const { paths } = this
    const home = basename(paths.root)
    const household = householdHomes()
    if (household.problem) this.oopsOnce(household.problem)
    const own = realPath(paths.root)
    return {
      // Its own folders, plus any the owner opened for writing through an area.
      roots: [paths.workspace, paths.state, ...areaRoots(paths)],
      // Its rules and settings change only through the owner or a recorded change (src/tuning/). areas/ opens folders for writing, so it is a rule too.
      protected: [paths.policy, paths.config, join(paths.root, 'config.local.json'), paths.areas, paths.db],
      protectedNames: ['policy.json', `${home}/config.json`, `${home}/config.local.json`, `${home}/areas`, 'state.db'],
      // The dashboard key and anything else kept in private/: used by the code, never read by the model.
      secrets: [paths.private, paths.key],
      // Everyone else in the household. A household entry that holds this home (or is the root folder) is left out, so a wrong entry cannot lock it out of itself.
      others: household.homes.filter((other) => {
        const real = realPath(other)
        return real !== own && real !== '/' && !own.startsWith(real.endsWith('/') ? real : `${real}/`)
      }),
      // presets/ carries settings and rules and extensions/ is code loaded at start: its own to improve, but only from a clean turn, and protected in careful mode.
      setup: [paths.extensions, join(paths.root, 'presets'), join(paths.root, 'words.json')],
      setupNames: [`${home}/extensions`, `${home}/presets`, `${home}/words.json`],
      // Its prompts and SOUL.md: its own setup in full power (never written after outside content), memory in careful mode.
      ownWords: [paths.prompts, paths.soul],
      ownWordsNames: [`${home}/prompts`, `${home}/SOUL.md`],
      // The checkout it runs from, which is loaded again at the next start.
      self: checkoutPlaces(own),
      cwd: paths.workspace,
      // What later sessions are shown or look up: policy.taintedMemory says what a turn that read outside content may do here.
      memory: [paths.state, paths.soul, paths.prompts],
    }
  }

  // --- modes: ways of behaving that are on for a while (src/layers.ts, docs/modes.md) ---
  // Which modes are on is kept in the store, so a restart keeps them. The owner switches one
  // (a chat command, the dashboard, the command line) and so does a mode's own schedule. The
  // model has no tool for it, because a mode's presets can loosen the rules.

  private modeSource = () => this.modesOn().map((m) => m.name)
  /** The modes that are on, in the order they were switched on. */
  modesOn(): ModeOn[] {
    try {
      const saved = JSON.parse(this.store.kv('modes') ?? '[]') as Partial<ModeOn>[]
      return saved
        .filter((m): m is Partial<ModeOn> & { name: string } => typeof m?.name === 'string')
        .map((m) => ({ name: m.name, why: m.why === 'schedule' ? 'schedule' : 'you', since: +(m.since ?? 0), until: typeof m.until === 'number' ? m.until : null }))
    } catch {
      return []
    }
  }
  private saveModes(list: ModeOn[]) {
    if (list.length) this.store.setKv('modes', JSON.stringify(list))
    else this.store.delKv('modes')
  }
  /** Modes the owner switched off by hand inside their window, by the start of that window: they stay off until the next one begins. */
  private modesHeldOff(): Record<string, number> {
    try {
      return JSON.parse(this.store.kv('modes:off') ?? '{}') as Record<string, number>
    } catch {
      return {}
    }
  }
  private holdModeOff(name: string, windowStart: number | undefined) {
    const marks = this.modesHeldOff()
    if (windowStart === undefined) delete marks[name]
    else marks[name] = windowStart
    if (Object.keys(marks).length) this.store.setKv('modes:off', JSON.stringify(marks))
    else this.store.delKv('modes:off')
  }

  /** Every mode in the settings, with whether it is on, until when, and who switched it. */
  modeList(): ModeInfo[] {
    const now = this.clock.now()
    const on = new Map(this.modesOn().map((m) => [m.name, m]))
    return Object.entries(this.config.modes).map(([name, mode]) => {
      const live = on.get(name)
      return {
        name,
        description: mode.description ?? '',
        on: !!live,
        until: live?.until ?? null,
        why: live?.why ?? null,
        when: mode.when ?? null,
        next: mode.when && !live ? (nextWindowStart(mode.when, this.config.timezone, now) ?? null) : null,
        presets: mode.presets ?? [],
        settings: flatSettings(mode.config ?? {}),
      }
    })
  }

  /**
   * The owner switches a mode on or off. On: until it is switched off, or for `minutes`, or until
   * the moment `until`. Inside the mode's own scheduled window, with no end named, it goes back
   * on its schedule and ends when the window does. Off inside its window: it stays off until the
   * next window begins. Nothing is switched on unless the settings load with it.
   */
  setMode(name: string, on: boolean, options: { minutes?: number; until?: number } = {}): { ok: boolean; text: string } {
    const now = this.clock.now()
    const tz = this.config.timezone
    const mode = this.config.modes[name]
    const list = this.modesOn()
    const was = list.find((m) => m.name === name)
    const known = Object.keys(this.config.modes)
    const unknown = () => ({ ok: false, text: known.length ? this.say('modes.unknown', { name, known: known.join(', ') }) : this.say('modes.none') })
    const window = mode?.when ? windowAt(mode.when, tz, now) : undefined
    if (!on) {
      if (!was) return mode ? { ok: false, text: this.say('modes.not-on', { name }) } : unknown()
      limits.ownerSeen(this)
      if (window) this.holdModeOff(name, window.start)
      this.putModes(list.filter((m) => m.name !== name), [`Mode "${name}" was switched off by you.${window ? ' It stays off until its next scheduled start.' : ''}`])
      const next = window && mode?.when ? nextWindowStart(mode.when, tz, now) : undefined
      return { ok: true, text: next ? this.say('modes.off-until-next', { name, next: localStamp(next, tz) }) : this.say('modes.off', { name }) }
    }
    if (!mode) return unknown()
    let until = options.until ?? (options.minutes !== undefined ? now + options.minutes * MINUTE : null)
    if (until !== null && !(until > now)) return { ok: false, text: this.say('modes.past') }
    // Inside its own window with no end named, it is simply back on its schedule.
    const scheduled = until === null && !!window
    if (window && until === null) until = window.end
    const entry: ModeOn = { name, why: scheduled ? 'schedule' : 'you', since: was?.since ?? now, until }
    const line = `Mode "${name}" was switched on by you${until ? `, until ${localStamp(until, tz)}` : ''}.`
    const problem = this.putModes(was ? list.map((m) => (m.name === name ? entry : m)) : [...list, entry], [line], true)
    if (problem) return { ok: false, text: this.say('modes.not-switched', { name, why: problem }) }
    limits.ownerSeen(this)
    this.holdModeOff(name, undefined)
    return { ok: true, text: until ? this.say('modes.on-until', { name, until: localStamp(until, tz) }) : this.say('modes.on', { name }) }
  }

  /**
   * Put a list of modes in force: the settings are loaded again with it, each line is logged, and
   * the owner's screens are told. With `adding`, nothing changes unless the settings load with the
   * new list, and the reason comes back. Taking a mode away always happens: if the settings
   * cannot be read right now (a file is broken), the last good ones stay in force as they do for
   * any edit, but the ended mode's presets go at once, so its rules and prompts never outlive it.
   */
  private putModes(list: ModeOn[], lines: string[], adding = false): string | undefined {
    const names = list.map((m) => m.name)
    if (adding) {
      try {
        this.config = loadConfig(this.paths, undefined, { modes: names })
        this.problems.config = []
      } catch (e) {
        return e instanceof ConfigError ? e.problems.join(' ') : message(e)
      }
      this.saveModes(list)
    } else {
      this.saveModes(list)
      this.reload()
      if (this.problems.config.length) {
        const over: Preset[] = []
        for (const name of names) for (const preset of resolvePresets(this.paths.root, this.config.modes[name]?.presets ?? []).stack) if (!over.some((p) => p.name === preset.name)) over.push(preset)
        setLayers(this.paths.root, { under: layersOf(this.paths.root).under, over, modes: names })
      }
    }
    for (const line of lines) this.store.log('mode', line)
    this.changed('modes')
    return undefined
  }

  /** A mode that is on and no longer in the settings is off: the settings were already loaded without it. */
  private forgetGoneModes() {
    const list = this.modesOn()
    const gone = list.filter((m) => !this.config.modes[m.name])
    if (!gone.length) return
    this.saveModes(list.filter((m) => this.config.modes[m.name]))
    for (const m of gone) this.store.log('mode', `Mode "${m.name}" is no longer in the settings, so it is off.`)
    this.changed('modes')
  }

  /** Called by the timer: end the modes whose time is up, and follow each mode's schedule. */
  private modesTick(now: number) {
    const tz = this.config.timezone
    const modes = this.config.modes
    const before = this.modesOn()
    const held = this.modesHeldOff()
    const kept: ModeOn[] = []
    const ended: string[] = []
    for (const m of before) {
      const when = modes[m.name]?.when
      const window = when ? windowAt(when, tz, now) : undefined
      if (m.why === 'schedule' && !window) ended.push(`Mode "${m.name}" ended, as scheduled.`)
      else if (m.why === 'you' && m.until !== null && m.until <= now) {
        ended.push(`Mode "${m.name}" ended: its time was up.`)
        // The owner gave it an end inside its window: the schedule does not switch it straight back on.
        if (window) this.holdModeOff(m.name, (held[m.name] = window.start))
      } else kept.push(m.why === 'schedule' && window && m.until !== window.end ? { ...m, until: window.end } : m)
    }
    if (ended.length) this.putModes(kept, ended)
    else if (JSON.stringify(kept) !== JSON.stringify(before)) {
      // Only an end time moved (the schedule was edited): nothing starts or ends.
      this.saveModes(kept)
      this.changed('modes')
    }
    for (const [name, mode] of Object.entries(modes)) {
      const window = mode.when ? windowAt(mode.when, tz, now) : undefined
      // "Off by hand" holds for the window it was said in, and is forgotten once that window is over.
      if (held[name] !== undefined && held[name] !== window?.start) this.holdModeOff(name, undefined)
      else if (held[name] !== undefined) continue
      const list = this.modesOn()
      if (!window || list.some((m) => m.name === name)) continue
      const problem = this.putModes([...list, { name, why: 'schedule', since: now, until: window.end }], [`Mode "${name}" is on until ${localStamp(window.end, tz)}, as scheduled.`], true)
      if (problem) this.oopsOnce(`Mode "${name}" could not be switched on as scheduled: ${problem}`)
    }
  }

  /** How much the assistant does unasked in a lane: the lane's own level when it sets one, else the initiative setting. */
  initiativeOf(lane?: string): number {
    return initiativeOf(this.config, lane)
  }
  /** How long one turn in a lane may take, in minutes. */
  turnMinutes(lane: string): number {
    return this.config.lanes[lane]?.turnMinutes ?? this.config.limits.turnMinutes
  }

  /** The profile a lane uses, or a named one. */
  profile(lane: string, name?: string): Profile {
    const { profiles, lanes } = this.config
    return profiles[name || lanes[lane]?.profile || 'main'] ?? profiles.main ?? { use: 'pi' }
  }

  private engine(use: string): Promise<Engine> {
    const given = this.given[use] ?? this.given['*']
    if (given) return Promise.resolve(given)
    let engine = this.engines.get(use)
    if (!engine) {
      engine = createEngine(use, { paths: this.paths, config: this.config })
      this.engines.set(use, engine)
      engine.catch(() => this.engines.delete(use)) // a failed start is tried again next time
    }
    return engine
  }

  /** Code dropped in the home's extensions folder: each file's default export gets the registry's functions. */
  async loadExtensions(): Promise<string[]> {
    const dir = this.paths.extensions
    if (!existsSync(dir)) return []
    const api = extensionApi(this)
    const loaded: string[] = []
    for (const file of readdirSync(dir).sort()) {
      if (!/\.(ts|mjs|js)$/.test(file)) continue
      try {
        const mod = (await import(pathToFileURL(join(dir, file)).href)) as { default?: (api: ExtensionApi) => unknown }
        await mod.default?.(api)
        loaded.push(file)
      } catch (e) {
        this.store.log('error', `Extension ${file} failed to load: ${message(e)}`)
      }
    }
    return loaded
  }

  /** Make, replace or drop the channels named in the settings, so an edit applies without a restart. */
  private async syncChannels() {
    const wanted = new Map(Object.entries(this.config.channels).filter(([, s]) => s.enabled !== false))
    for (const [name, made] of this.configured) {
      const settings = wanted.get(name)
      if (settings && JSON.stringify(settings) === made.key) continue
      this.configured.delete(name)
      this.channels = this.channels.filter((c) => c !== made.channel)
      await Promise.resolve(made.channel.stop?.()).catch(() => {})
    }
    for (const [name, settings] of wanted) {
      if (this.configured.has(name)) continue
      const factory = channelKind(settings.kind)
      try {
        if (!factory) throw Error(`there is no channel kind "${settings.kind}"`)
        const channel = factory(settings, name)
        this.configured.set(name, { key: JSON.stringify(settings), channel })
        // Before the assistant has started, start() starts it with the others. Afterwards it joins the list only once it runs.
        if (this.started) await channel.start?.(this)
        this.channels.push(channel)
      } catch (e) {
        // Remember the failure under the same key, so it is reported once and not on every tick.
        this.configured.set(name, { key: JSON.stringify(settings), channel: { name } })
        this.store.log('error', `Channel "${name}" could not start: ${message(e)}`)
      }
    }
  }

  // --- starting and stopping ---

  async start(options: { tickSeconds?: number } = {}) {
    const { store } = this
    // Whatever is still marked as running was cut off by a crash: a clean stop puts its work back itself.
    const recovered = store.recover(this.config.limits.crashesBeforeGivingUp)
    if (recovered.requeued || recovered.failed.length) store.log('recovered', `After a restart: ${recovered.requeued} put back in the queue, ${recovered.failed.length} given up on.`)
    // A message sent while a turn was running, which no turn is known to have read, is answered as a message of its own.
    for (const steer of store.pendingSteers()) {
      store.settleSteer(steer.id, 'requeued')
      store.enqueue('chat', 'chat', { text: steer.text, channel: steer.channel, files: JSON.parse(steer.files) as SavedFile[] })
    }
    // A yes whose turn died with the old process is not left lying around for a later turn to find.
    this.expireApprovals()
    await this.loadExtensions()
    await this.syncChannels()
    for (const channel of [...this.channels]) {
      try {
        await channel.start?.(this)
      } catch (e) {
        // Out of the list, so no message or card is ever handed to a channel that is half started.
        this.channels = this.channels.filter((c) => c !== channel)
        for (const [name, made] of this.configured) if (made.channel === channel) this.configured.set(name, { key: made.key, channel: { name } })
        store.log('error', `Channel "${channel.name}" could not start: ${message(e)}`)
      }
    }
    this.started = true
    await runHooks('start', this.oops, this)
    this.report('wake', 'started')
    // Work that takes the process down again and again is not tried for ever, and the owner hears what was dropped.
    for (const event of recovered.failed) this.gaveUp(event)
    const tick = () => this.guarded('The timer', () => this.tick())
    tick()
    this.timer = setInterval(tick, (options.tickSeconds ?? 15) * 1000)
    this.timer.unref()
  }

  private gaveUp(event: EventRow) {
    const body = JSON.parse(event.body) as { text?: string }
    const said = event.kind === 'chat' && body.text ? `: "${body.text.slice(0, 300)}"` : ''
    const text = this.say('turns.gave-up', { times: this.config.limits.crashesBeforeGivingUp, what: this.label(event), said })
    this.store.log('error', text, event.id)
    // The owner's own message is said in the chat, and pushed: they may have written it hours ago. Other work follows the rules for failure notes.
    if (event.kind === 'chat') this.post('note', text, event.id, 'error', true, undefined, 'reply')
    else notify.failed(this, event, text, event.lane, false)
  }

  /** Stop taking work, stop what is running, and close. Work that was cut off is picked up at the next start. */
  async stop(graceMs = 20_000) {
    this.stopping = true
    if (this.timer) clearInterval(this.timer)
    for (const run of this.running.values()) run.abort.abort()
    await Promise.race([Promise.all([...this.running.values()].map((r) => r.done)), new Promise((r) => setTimeout(r, graceMs).unref())])
    await runHooks('stop', () => {}, this)
    for (const channel of this.channels) await Promise.resolve(channel.stop?.()).catch(() => {})
    // This was a stop, not a crash: what was cut off goes back in the queue without a mark against it.
    this.store.requeueRunning()
    if (modeSources(this.paths.root) === this.modeSource) setModeSource(this.paths.root, undefined)
    this.store.close()
  }

  /** Stop whatever is running in a lane. The owner asked for this, so it is a stop and not a failure. */
  cancel(lane: string): boolean {
    const runs = [...this.running.values()].filter((r) => r.lane === lane)
    for (const run of runs) this.abort(run, 'owner')
    return runs.length > 0
  }

  private abort(run: Run, why: 'owner' | 'timeout') {
    run.ended ??= why
    run.abort.abort()
  }

  /** Stop one piece of work by its event, running or still queued. False when it had already ended. */
  cancelEvent(id: number): boolean {
    const run = this.running.get(id)
    if (run) {
      this.abort(run, 'owner')
      return true
    }
    const changed = this.store.run("UPDATE events SET status='cancelled', finished=? WHERE id=? AND status='queued'", this.clock.now(), id).changes > 0
    if (changed) this.changed('activity')
    return changed
  }

  /**
   * Agent OS asks for a pause before a restart by writing control/drain.json, and lifts it by
   * removing the file (docs/HARNESS.md, section 5). Outside a deployment this is always null.
   */
  drainRequest(): { request_id: string; acknowledged_at: string } | null {
    const dir = process.env.AGENTOS_CONTRACT === '1' ? process.env.AGENTOS_CONTROL_DIR : undefined
    let request: string | undefined
    try {
      if (dir && existsSync(join(dir, 'drain.json'))) request = String((JSON.parse(readText(join(dir, 'drain.json'))) as { request_id?: unknown }).request_id ?? '')
    } catch {
      request = undefined
    }
    if (request === undefined) {
      this.drainAck = undefined
      this.draining = false
      return null
    }
    if (this.drainAck?.request_id !== request) this.drainAck = { request_id: request, acknowledged_at: new Date().toISOString() }
    this.draining = true
    return this.drainAck
  }

  working(): { lane: string; event: number; kind: string; title: string; started: number | null }[] {
    return [...this.running.values()].map((r) => ({ lane: r.lane, event: r.event.id, kind: r.event.kind, title: this.label(r.event), started: r.event.started }))
  }

  /** Resolves when the queue has nothing ready and nothing is running (tests, and `ask`). */
  async settle() {
    for (;;) {
      this.pump()
      const runs = [...this.running.values()]
      if (!runs.length) return
      await Promise.all(runs.map((r) => r.done))
    }
  }

  // --- what wakes it ---

  /**
   * A message from the owner, by any channel that can wait for the answer. Readers that parts
   * registered (a voice note turned into text, say) see it first; then it is received as usual.
   */
  async take(text: string, channel = 'dashboard', files: Attachment[] = [], how: { outside?: boolean } = {}): Promise<Received> {
    const message = await readIncoming(this, { text, channel, files }, this.oops)
    return this.receive(message.text, message.channel, message.files, how)
  }

  /** `outside`: the owner passed on someone else's words (a forwarded message). The turn starts as having read outside content, and it never steers a running turn. */
  receive(text: string, channel = 'dashboard', files: Attachment[] = [], how: { outside?: boolean } = {}): Received {
    const { store, config } = this
    const saved = this.saveFiles(files)
    const shown = saved.length ? `${text}${text ? '\n\n' : ''}${saved.map((f) => `[file: ${f.name}]`).join(' ')}` : text
    const row = store.get<MessageRow>('SELECT * FROM messages WHERE id=?', store.say('user', shown, null, channel))!
    this.emit({ type: 'message', message: row })
    runHooksSync('message', this.oops, this, row)
    limits.ownerSeen(this)

    // "/name" is answered by the assistant's own code. A deployment's turns are always the model's.
    const slash = channel === 'api' || how.outside ? null : /^\/([\w-]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim())
    const command = slash && commandFor(slash[1]!.toLowerCase())
    if (command) {
      void this.command(command, slash![2] ?? '', channel)
      return { event: null, how: 'command' }
    }
    // Back after a long silence: say once that the routines were paused, and how to start them again.
    const back = limits.welcomeBack(this)
    if (back) this.post('note', back, null, 'command', false, undefined, 'reply')

    // While it is answering, a new message goes to the running turn instead of waiting behind it.
    if (config.chat.whileBusy === 'steer' && channel !== 'api' && !how.outside) {
      const run = [...this.running.values()].find((r) => r.lane === 'chat' && r.event.kind === 'chat' && r.controls)
      if (run) {
        const given = `${config.owner} adds, while you are working:\n\n${text}${fileLines(saved)}`
        // Written down first: if the process dies before the turn reads it, the next start answers it as a message of its own.
        const steer = { id: store.addSteer(run.event.id, text, channel, saved), text, channel, files: saved }
        run.steers.set(given, steer)
        store.step(run.event.id, 'steer', text)
        run.controls!.steer(given).catch(() => {
          // The engine could not take it: answer it as a message of its own.
          if (run.steers.delete(given)) this.answerLater(steer)
        })
        return { event: run.event.id, how: 'steered' }
      }
    }
    return { event: this.enqueue('chat', 'chat', { text, channel, files: saved, ...(how.outside ? { tainted: true } : {}) }), how: 'queued' }
  }

  /** A steered message that its turn never read becomes a message of its own. */
  private answerLater(steer: { id: number; text: string; channel: string; files: SavedFile[] }) {
    this.store.settleSteer(steer.id, 'requeued')
    this.enqueue('chat', 'chat', { text: steer.text, channel: steer.channel, files: steer.files })
  }

  /**
   * What becomes of the messages steered into a turn, once the turn is over. `unread` is what
   * the engine says the model never read; undefined when it could not say, and then every one
   * is answered again rather than risk losing one. When the owner stopped the turn they are
   * dropped: "/stop" must not start the very work it was meant to stop.
   */
  private settleSteers(run: Run, unread: string[] | undefined | 'dropped') {
    const steers = [...run.steers]
    run.steers.clear()
    for (const [given, steer] of steers) {
      if (unread === 'dropped') this.store.settleSteer(steer.id, 'dropped')
      else if (unread === undefined || unread.includes(given) || run.lost.has(given)) this.answerLater(steer)
      else this.store.settleSteer(steer.id, 'read')
    }
  }

  private async command(command: Command, args: string, channel: string) {
    let text: string
    try {
      text = await command.run(this, args.trim(), channel)
    } catch (e) {
      text = this.say('turns.command-failed', { name: command.name, error: message(e) })
    }
    if (text.trim()) this.post('note', text, null, 'command', false, undefined, 'reply')
  }

  /** Files that came with a message are kept in the workspace, where the assistant can read them. */
  private saveFiles(files: Attachment[]): SavedFile[] {
    if (!files.length) return []
    const dir = join(this.paths.workspace, 'inbox', localDay(this.clock.now(), this.config.timezone))
    mkdirSync(dir, { recursive: true })
    return files.map((file) => {
      const clean = basename(file.name).replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '') || 'file'
      let path = join(dir, clean)
      for (let n = 2; existsSync(path); n++) path = join(dir, clean.replace(/(\.[^.]*)?$/, `-${n}$1`))
      writeFileSync(path, typeof file.data === 'string' ? Buffer.from(file.data, 'base64') : file.data, { mode: 0o600 })
      return { name: basename(path), path, mimeType: file.mimeType || 'application/octet-stream' }
    })
  }

  /** An event from outside, such as a webhook. Its text is never trusted to give instructions. */
  hook(name: string, text: string, options: { lane?: string; note?: string; trusted?: boolean; profile?: string } = {}): number | undefined {
    const over = this.overBudget()
    if (over) {
      this.store.log('skipped', `Hook "${name}" ignored: ${over}.`)
      limits.tellOnce(this, { why: over, limit: limits.ceiling(this) ? 'ceiling' : 'unasked' })
      return undefined
    }
    // What is already waiting counts too, so a burst cannot queue more than the day allows. Each one meets the limit again when its turn comes.
    if (!limits.roomAtTheDoor(this)) {
      this.store.log('skipped', `Hook "${name}" ignored: the events already waiting use up today's limit for unasked background work.`)
      return undefined
    }
    const { lane = 'background', ...rest } = options
    return this.enqueue('hook', lane, { name, text: text.slice(0, 20_000), ...rest })
  }

  /** Put an event in the queue. This is how any part wakes the assistant. */
  enqueue(kind: string, lane: string, body: unknown = {}, due?: number): number {
    const event = this.store.enqueue(kind, this.config.lanes[lane] ? lane : 'background', body, due)
    this.changed('queue')
    this.pump()
    return event
  }

  /**
   * The owner did something: wrote, answered, pressed a button. Every way in that the owner uses
   * calls this (the routes do it for every write), so routines never pause for absence while they are here.
   */
  ownerPresent() {
    limits.ownerSeen(this)
  }

  /** Why unasked background work is paused right now, or undefined when it is not (src/limits.ts). */
  overBudget(): string | undefined {
    return limits.overBudget(this)
  }

  /** True while unprompted messages should wait: quiet hours, or a "/quiet" the owner asked for. */
  quiet(now = this.clock.now()): boolean {
    return inWindow(now, this.config.timezone, this.config.quietHours) || +(this.store.kv('quiet-until') ?? 0) > now
  }

  // --- the clock: schedules and routines ---

  /** Called every few seconds. Everything time-based happens here, so a test can drive it with a fake clock. */
  tick() {
    if (this.stopping) return
    const { store, clock } = this
    const before = JSON.stringify(this.config.channels)
    this.reload()
    // A mode ending or starting loads the settings again, so everything below sees the ones now in force.
    this.guarded('Following the modes', () => this.modesTick(clock.now()))
    const config = this.config
    if (JSON.stringify(config.channels) !== before) void this.syncChannels()
    this.drainRequest()
    const now = clock.now()
    const tz = config.timezone

    // Each schedule and each routine is handled on its own: one that cannot be read (a cron
    // line edited by hand, say) is logged once and skipped, and never stops the others or the process.
    for (const job of store.all<JobRow>('SELECT * FROM jobs WHERE enabled=1 AND due<=?', now)) {
      let next: number | null
      try {
        next = job.cron ? nextCron(job.cron, tz, now) : job.every_min ? now + job.every_min * MINUTE : null
      } catch (e) {
        // Its own line cannot be read, and never will be: off, so it is not tried on every tick.
        this.guarded(`Switching off the schedule "${job.title}"`, () => store.run('UPDATE jobs SET enabled=0 WHERE id=?', job.id))
        this.oopsOnce(`The schedule "${job.title}" (#${job.id}) cannot be read and was switched off: ${message(e)}`)
        continue
      }
      try {
        // Queued and moved on in one step: a kill or a failed write in between must not run it twice, or lose it.
        store.tx(() => {
          store.enqueue('job', 'background', { job: job.id, title: job.title, prompt: job.prompt, tainted: !!job.tainted })
          if (next) store.run('UPDATE jobs SET due=?, last_run=?, runs=runs+1 WHERE id=?', next, now, job.id)
          else store.run('UPDATE jobs SET enabled=0, last_run=?, runs=runs+1 WHERE id=?', now, job.id)
        })
      } catch (e) {
        // Nothing was written, so it is still due and the next tick tries again.
        this.oopsOnce(`The schedule "${job.title}" (#${job.id}) could not be queued and will be tried again: ${message(e)}`)
      }
      this.emit({ type: 'changed', what: 'schedules' })
    }

    this.guarded('Checking for a long absence', () => limits.checkAbsence(this))
    for (const [name, routine] of Object.entries(config.routines)) {
      if (!routine.enabled) continue
      try {
        this.routineTick(name, routine, now)
      } catch (e) {
        this.oopsOnce(`The routine "${name}" cannot be scheduled: ${message(e)}`)
      }
    }

    this.guarded('Releasing work that waited for a limit', () => limits.release(this))
    this.guarded('Delivering held messages', () => notify.flushHeld(this, now))
    this.guarded('Announcing cards', () => this.announceCards())
    this.guarded('Withdrawing old cards', () => this.expireApprovals(now))
    // runHooksSync reports a part that throws by itself, so one broken part does not stop the others.
    runHooksSync('tick', this.oops, this, now)
    this.pump()
  }

  private routineTick(name: string, routine: Routine, now: number) {
    const { store, config } = this
    const key = `routine:${name}:next`
    // When the schedule itself is edited, the next run is worked out again.
    const shape = `${routine.cron ?? ''}|${routine.everyMinutes ?? ''}`
    const due = store.kv(`routine:${name}:shape`) === shape ? store.kv(key) : undefined
    if (due === undefined) {
      const next = this.nextRun(routine, now)
      store.setKv(`routine:${name}:shape`, shape)
      store.setKv(key, String(next))
      return
    }
    if (now < +due) return
    store.setKv(key, String(this.nextRun(routine, now)))
    const reason = routine.when === 'due' ? this.somethingDue(name, routine, now) : undefined
    const skip = this.routineSkip(name, routine, now, reason)
    // A routine that runs because of a loop written after outside content starts out distrusting, like the turn that wrote it.
    if (skip === undefined) store.enqueue('routine', config.lanes[routine.lane] ? routine.lane : 'background', { name, prompt: routine.prompt, profile: routine.profile, ...(reason?.outside ? { tainted: true } : {}) })
    else if (skip) store.log('skipped', `${name}: ${skip}.`)
    store.setKv(`routine:${name}:checked`, String(now))
  }

  /**
   * Withdraw cards and grants whose time is up:
   * - a card nobody answered, after limits.approvalExpiryHours
   * - a card raised by work nobody is watching, limits.unattendedApprovalMinutes after it was sent:
   *   a yes given hours later would run the action long after anyone remembers what it was for
   * - a yes nothing has used, once nothing is left that could rightly use it: the turn that asked
   *   is over and no wake for it is waiting. Otherwise it would stay a valid grant for any later
   *   turn that happened to make the same call.
   */
  expireApprovals(now = this.clock.now()) {
    const { store, config } = this
    const cutoff = now - config.limits.approvalExpiryHours * HOUR
    let changed = store.run("UPDATE approvals SET status='expired', decided=? WHERE status='pending' AND created<?", now, cutoff).changes > 0
    const questionCutoff = now - (config.limits.questionExpiryHours || config.limits.approvalExpiryHours) * HOUR
    changed = store.run("UPDATE questions SET status='expired', decided=? WHERE status='pending' AND created<?", now, questionCutoff).changes > 0 || changed
    // An idea nobody answered is withdrawn too, when the settings give ideas a life (pitches.expiryDays).
    if (config.pitches.expiryDays > 0) {
      for (const idea of store.all<PitchRow>("SELECT * FROM pitches WHERE status='proposed' AND created<?", now - config.pitches.expiryDays * 24 * HOUR)) {
        store.run("UPDATE pitches SET status='expired', decided=? WHERE id=? AND status='proposed'", now, idea.id)
        store.log('idea', `"${idea.title}": no answer in ${config.pitches.expiryDays} days, so it was withdrawn.`)
        this.emit({ type: 'changed', what: 'pitches' })
      }
    }
    const minutes = config.limits.unattendedApprovalMinutes
    if (minutes > 0) {
      for (const card of store.all<ApprovalRow>("SELECT * FROM approvals WHERE status='pending' AND lane!='chat' AND shown IS NOT NULL AND shown<=?", now - minutes * MINUTE)) {
        store.run("UPDATE approvals SET status='expired', decided=? WHERE id=? AND status='pending'", now, card.id)
        store.log('expired', `Nobody answered within ${minutes} minutes, so this was not done: ${card.summary.slice(0, 300)}`, card.event)
        changed = true
      }
    }
    const unused = store.run(
      `UPDATE approvals SET status='expired' WHERE status='approved' AND (decided<? OR NOT (
         EXISTS(SELECT 1 FROM events e WHERE e.id=approvals.event AND e.status='running')
         OR EXISTS(SELECT 1 FROM events e WHERE e.kind='approved' AND e.status IN ('queued','running') AND json_extract(e.body,'$.approval')=approvals.id)))`,
      cutoff,
    )
    if (changed || unused.changes) this.emit({ type: 'changed', what: 'approvals' })
  }

  /** Why a routine that has come due is not run: a reason to log, "" to skip silently, undefined to run it. */
  private routineSkip(name: string, routine: Routine, now: number, reason?: { outside: boolean }): string | undefined {
    const { store, config } = this
    // Nobody has written for days: said once when the pause began, so not again for every routine that comes due.
    if (limits.away(this)) return ''
    if (+(store.kv('routines:paused-until') ?? 0) > now) return 'paused after repeated failures'
    if (this.draining) return 'draining'
    if (routine.minInitiative > this.initiativeOf(routine.lane)) return 'initiative setting is lower'
    if (!routine.inQuietHours && this.quiet(now)) return 'quiet hours'
    const over = this.overBudget()
    if (over) {
      limits.tellOnce(this, { why: over, limit: limits.ceiling(this) ? 'ceiling' : 'unasked' })
      return over
    }
    if (store.get("SELECT id FROM events WHERE kind='routine' AND status IN ('queued','running') AND json_extract(body,'$.name')=?", name)) return 'the last one is still going'
    if (routine.when === 'due' && !reason) return ''
    return undefined
  }

  /** Run a routine now, whatever its schedule says. */
  runRoutine(name: string): number | undefined {
    const routine = this.config.routines[name]
    if (!routine) return undefined
    return this.enqueue('routine', routine.lane, { name, prompt: routine.prompt, profile: routine.profile, asked: true })
  }

  private nextRun(routine: Routine, now: number): number {
    if (routine.cron) return nextCron(routine.cron, this.config.timezone, now)
    return now + (routine.everyMinutes ?? 60) * MINUTE
  }

  /**
   * For a routine that only runs when there is a reason: a watchlist, a loop coming due, or a
   * failure to look at. `outside` says the reason includes a loop that was written after
   * outside content was read, so the turn it starts must not trust what that loop says.
   */
  private somethingDue(name: string, routine: Routine, now: number): { outside: boolean } | undefined {
    const horizon = now + (routine.everyMinutes ?? 60) * MINUTE
    const loops = this.store.all<LoopRow>("SELECT * FROM loops WHERE status='open' AND due IS NOT NULL AND due<=?", horizon)
    if (loops.length) return { outside: loops.some((l) => !!l.tainted) }
    const watchlist = readText(join(this.paths.state, 'notes', 'watchlist.md'))
    if (watchlist.split('\n').some((line) => line.trim() && !line.trim().startsWith('#'))) return { outside: false }
    const since = +(this.store.kv(`routine:${name}:checked`) ?? now - HOUR)
    return this.store.get("SELECT id FROM events WHERE status='failed' AND finished>=? AND kind!='routine'", since) ? { outside: false } : undefined
  }

  // --- working through the queue ---

  private pump() {
    if (this.stopping || this.draining) return
    for (const [lane, settings] of Object.entries(this.config.lanes)) {
      let busy = [...this.running.values()].filter((r) => r.lane === lane).length
      while (busy < settings.concurrency) {
        const event = this.store.claim(lane)
        if (!event) break
        busy++
        const abort = new AbortController()
        const run: Run = { event, lane, abort, done: Promise.resolve(), steers: new Map(), lost: new Set() }
        this.running.set(event.id, run)
        run.done = this.handle(run).finally(() => {
          this.running.delete(event.id)
          this.emit({ type: 'working', lane, event: event.id, kind: event.kind, on: false })
          this.pump()
        })
      }
    }
    // Work left in a lane the settings no longer have would wait forever: move it to the background lane.
    const lanes = Object.keys(this.config.lanes)
    const stranded = this.store.run(`UPDATE events SET lane='background' WHERE status='queued' AND lane NOT IN (${lanes.map(() => '?').join(',')})`, ...lanes)
    if (stranded.changes) queueMicrotask(() => this.pump())
  }

  private async handle(run: Run) {
    const { store, config } = this
    const { event, lane, abort } = run
    this.emit({ type: 'working', lane, event: event.id, kind: event.kind, on: true })
    let plan: Plan | undefined
    let result: TurnResult | undefined
    let error: string | undefined
    let asked = lane === 'chat'
    let unasked = false
    /** Ended or put back with no turn: there is nothing for the turn hooks to see. */
    let setAside = false
    try {
      const wake = wakeFor(event.kind)
      if (!wake) throw Error(`Nothing knows how to handle a "${event.kind}" event.`)
      const body = JSON.parse(event.body) as { via?: unknown }
      plan = wake(this, event, body)
      if (plan.skip !== undefined) {
        setAside = true
        store.finish(event.id, 'done', plan.skip)
        store.log('skipped', `${this.label(event)}: ${plan.skip}`, event.id)
        return
      }
      // Asked: the owner's own message, yes or answer, or work handed on from one. Everything else outside the chat is unasked.
      asked = plan.asked ?? (plan.unasked === undefined ? lane === 'chat' : !plan.unasked)
      unasked = plan.unasked ?? !asked
      if (typeof body.via === 'string') run.via = body.via

      // The limits are checked here, when the work is about to run. Being let into the queue earlier is no promise.
      const stop = limits.admit(this, event, unasked)
      if (stop) {
        setAside = true
        this.setAside(event, stop)
        return
      }

      this.report('turn.started', `${event.kind} in ${lane}`, { event: event.id })
      await runHooks('turn:before', this.oops, this, { event, plan, body })
      if (plan.triage && config.triage.profile) {
        let verdict = ''
        try {
          verdict = await this.timed(run, () => this.ask(config.triage.profile, readPrompt(this.paths, 'triage.md'), plan!.prompt, abort.signal))
          store.step(event.id, 'triage', verdict.slice(0, 600))
        } catch (e) {
          if (abort.signal.aborted) throw e
          // The sorter is a saving, not a wall: when it cannot be reached the event gets its full turn.
          store.log('error', `${this.label(event)}: the triage model could not be asked, so the event gets a full turn unsorted. ${message(e).slice(0, 300)}`, event.id)
        }
        if (/^\s*IGNORE\b/i.test(verdict)) {
          // Nothing nobody asked for was done, so nothing is counted against the day.
          if (unasked) limits.refund(this)
          store.finish(event.id, 'done', `Looked at and left alone: ${verdict.replace(/^\s*IGNORE\b[:\s-]*/i, '').slice(0, 300)}`)
          store.log('skipped', `${this.label(event)}: needs nothing. ${verdict.replace(/^\s*IGNORE\b[:\s-]*/i, '').slice(0, 200)}`, event.id)
          return
        }
      }
      const handoff = join(this.paths.state, 'handoff.md')
      const written = () => (existsSync(handoff) ? statSync(handoff).mtimeMs : 0)
      const before = written()
      result = await this.turn(run, plan, asked)
      if (this.stopping) return // closed while the model was answering: the restart picks it up
      if (written() !== before) this.report('handoff.written', 'handoff note written', { event: event.id })
      store.finish(event.id, 'done', result.text)
      if (plan.reply && result.text.trim()) {
        // The reply to a yes or an answer given on a card goes to where the owner gave it: they have left the chat they started in.
        const answered = event.kind === 'approved' || event.kind === 'answer' || run.via !== undefined
        this.post('assistant', result.text, event.id, 'reply', answered, run.via, 'reply')
      } else if (result.text.trim()) store.log('done', `${this.label(event)}: ${result.text.trim().slice(0, 600)}`, event.id)
      if (event.kind === 'chat') store.setKv('onboarded', '1')
      if (lane !== 'chat') store.delKv('background:failures')
      // A message steered in too late to be read is answered as a message of its own.
      this.settleSteers(run, result.undelivered ?? [])
      this.report('turn.finished', `${event.kind} in ${lane}`, { event: event.id })
    } catch (e) {
      if (this.stopping) return // cut off by shutdown: the restart picks it up, and what was steered in is answered then
      // Out of time is a failure like any other. Only a stop the owner asked for is a stop.
      const timedOut = run.ended === 'timeout'
      const stopped = abort.signal.aborted && !timedOut
      error = timedOut ? this.say('turns.out-of-time', { minutes: this.turnMinutes(lane) }) : stopped ? this.say('turns.stopped-early') : message(e)
      store.finish(event.id, stopped ? 'cancelled' : 'failed', null, error)
      store.step(event.id, 'error', error)
      store.log('error', `${this.label(event)}: ${error}`, event.id)
      this.report('error', `${event.kind} in ${lane} failed`, { event: event.id })
      // A failed routine shows in Activity. Anything the owner is waiting on says so in the chat.
      const quietKind = event.kind === 'routine' || plan?.triage
      if (!quietKind) {
        if (stopped) this.post('note', this.say('turns.stopped', { what: this.label(event) }), event.id, 'error', lane !== 'chat', undefined, 'reply')
        else notify.failed(this, event, this.say('turns.failed', { what: this.label(event), error }), lane, asked)
      }
      // What was steered into a turn that failed still deserves an answer, unless the model had read it or the owner stopped the turn.
      this.settleSteers(run, stopped ? 'dropped' : notRead(e))
      if (lane !== 'chat' && !stopped) {
        const failures = +(store.kv('background:failures') ?? 0) + 1
        store.setKv('background:failures', String(failures))
        // How many in a row, and how long the pause is, are settings (limits.backgroundFailuresBeforePause, limits.pauseAfterFailuresMinutes).
        const most = this.config.limits.backgroundFailuresBeforePause
        if (most > 0 && failures >= most) {
          const minutes = this.config.limits.pauseAfterFailuresMinutes
          store.setKv('routines:paused-until', String(this.clock.now() + minutes * MINUTE))
          store.delKv('background:failures')
          store.log('paused', `${most} background failures in a row: routines are paused for ${minutes} minutes.`)
        }
      }
    } finally {
      run.controls = undefined
      if (!setAside) await runHooks('turn:after', this.oops, this, { event, plan, result, error })
      if (!this.stopping) this.guarded('Withdrawing old cards', () => this.expireApprovals())
      this.emit({ type: 'changed', what: 'activity' })
    }
  }

  /** Work that a limit stopped before its turn (src/limits.ts says which becomes of which kind, and why). */
  private setAside(event: EventRow, stop: limits.Stop) {
    const { store, config } = this
    if (stop.how === 'wait') {
      // Back in the queue until the day turns. The timer lets it go sooner if the limit lifts (a setting was raised).
      store.putBack(event.id, nextDayStart(this.clock.now(), config.timezone), stop.limit)
      if (!event.held) store.log('waiting', `${this.label(event)} waits: ${stop.why}. It runs when the limit lifts.`, event.id)
    } else if (stop.how === 'drop') {
      store.finish(event.id, 'cancelled', null, `Not run: ${stop.why}.`)
      store.log('skipped', `${this.label(event)} was not looked at: ${stop.why}.`, event.id)
    } else {
      const text = this.say('turns.not-answered', { what: this.label(event), why: stop.why })
      store.finish(event.id, 'failed', null, text)
      store.log('error', text, event.id)
      // The note itself tells them, so the once-a-day notice is marked as given.
      limits.firstTimeToday(this, stop.why)
      this.post('note', text, event.id, 'error', false, undefined, 'reply')
      return
    }
    limits.tellOnce(this, stop)
  }

  /** Run something with the turn's time limit on it. The clock starts when the work does, not while it waits its turn. */
  private async timed<T>(run: Run, work: () => Promise<T>): Promise<T> {
    const timer = setTimeout(() => this.abort(run, 'timeout'), this.turnMinutes(run.lane) * MINUTE)
    timer.unref()
    try {
      return await work()
    } finally {
      clearTimeout(timer)
    }
  }

  // --- conversations: which engine session a lane's talk continues ---

  /** The engine session of a lane's running conversation, if it has one that is still current. */
  conversation(lane: string): string | undefined {
    const raw = this.store.kv(`session:${lane}`)
    if (!raw) return undefined
    const saved = JSON.parse(raw) as { day: string; handle: string }
    if (this.config.chat.session === 'day' && saved.day !== this.sessionDay()) return undefined
    return saved.handle
  }

  /** The day a conversation belongs to. It turns at chat.dayStartsAt, so a late night can stay in the evening's conversation. */
  private sessionDay(now = this.clock.now()): string {
    const { h, mi } = parseHM(this.config.chat.dayStartsAt)
    return localDay(now - (h * 60 + mi) * MINUTE, this.config.timezone)
  }

  /** Start the lane's conversation afresh. Memory and the handoff carry over; the transcript does not. */
  newConversation(lane = 'chat') {
    this.store.delKv(`session:${lane}`)
  }

  /** One turn at a time per conversation, so two turns never write the same transcript at once. */
  private inOrder<T>(key: string | undefined, work: () => Promise<T>): Promise<T> {
    if (!key) return work()
    const next = (this.conversations.get(key) ?? Promise.resolve()).then(work, work)
    const tail = next.catch(() => {})
    this.conversations.set(key, tail)
    void tail.then(() => {
      if (this.conversations.get(key) === tail) this.conversations.delete(key)
    })
    return next
  }

  private turn(run: Run, plan: Plan, asked: boolean): Promise<TurnResult> {
    const { lane } = run
    const key = plan.session === 'conversation' ? `lane:${lane}` : plan.session
    // Timed from here: waiting for an earlier turn in the same conversation does not use up this one's time.
    return this.inOrder(key, () => this.timed(run, () => this.runTurn(run, plan, asked)))
  }

  private async runTurn(run: Run, plan: Plan, asked: boolean): Promise<TurnResult> {
    const { store, clock, config, paths } = this
    const { event, lane } = run
    const signal = run.abort.signal
    const day = localDay(clock.now(), config.timezone)
    let session = plan.session === 'conversation' ? this.conversation(lane) : plan.session
    const fresh = !session

    const context = this.policyContext()
    const gate = new Gate({
      store,
      policy: () => this.policy(),
      context: () => this.policyContext(),
      lane,
      event: event.id,
      session: () => session,
      waitMs: config.limits.approvalWaitSeconds * 1000,
      grantMs: config.limits.approvalExpiryHours * HOUR,
      noes: config.limits.noesInARow,
      announce: () => this.changed('approvals'),
      asks: (call) => outsideAsks(tools, call),
      signal,
    })
    gate.tainted = !!plan.tainted
    // The event remembers that its turn read outside content, so what it said is marked wherever it is shown later.
    let marked = false
    const mark = () => {
      if (marked || !gate.tainted) return
      marked = true
      store.run('UPDATE events SET tainted=1 WHERE id=?', event.id)
    }
    mark()

    const tools = buildTools({
      assistant: this,
      store,
      clock,
      config,
      paths,
      lane,
      event: event.id,
      session: () => session,
      tainted: () => gate.tainted,
      asked,
      signal,
      deliver: (text, urgency) => this.deliver(text, urgency, event.id, lane, asked),
      changed: (what) => this.changed(what),
    })

    const interrupted = event.attempts > 1 ? '\n\nA restart cut this turn off partway the first time. Check what was already done before you repeat anything that has an effect.' : ''
    const first = this.profile(lane, plan.profile)
    // The profile, then its fallbacks in order. A fallback's own fallbacks are not followed.
    const candidates = [first, ...(first.fallback ?? []).map((name) => config.profiles[name]).filter((p): p is Profile => !!p)]
    let lastError: unknown
    for (const [index, profile] of candidates.entries()) {
      const request: TurnRequest = {
        lane,
        system: systemPrompt(this, lane),
        prompt: `${stateBlock(this, { lane, event, fresh })}\n\n${plan.prompt}${interrupted}`,
        cwd: paths.workspace,
        session,
        choice: { use: profile.use, model: profile.model, effort: profile.effort, options: profile.options },
        tools,
        mcp: expandMcp(config.mcp),
        skillDirs: [join(paths.state, 'skills')],
        images: plan.images,
        gate: async (call) => {
          const answer = await gate.check(call)
          mark()
          if (call.kind !== 'read' || !answer.allow) store.step(event.id, answer.allow ? 'tool' : 'refused', toolLine(call))
          // Secrets named by placeholder are put into the arguments only now, after the call was judged and recorded with the placeholder (src/parts/secrets.ts). A reason back means the call is refused.
          const refused = answer.allow ? use<(call: Call, ctx: { config: Config; paths: Paths }) => string | undefined>('tool-arguments')?.(call, { config, paths }) : undefined
          if (refused) return { allow: false, message: refused }
          return answer
        },
        onEvent: (e) => {
          if (e.type === 'text') this.emit({ type: 'delta', event: event.id, lane, text: e.delta })
          else if (e.type === 'tool') this.emit({ type: 'tool', event: event.id, lane, text: toolLine(e.call) })
        },
        controls: (controls) => {
          run.controls = controls
        },
        // The sandbox, when one is on, hides what the rules keep off limits: keys, other homes, its rules, and its setup in careful mode.
        shell: (spawn) => wrapShell(spawn, { config, paths, roots: context.roots, protected: [...context.protected, ...(context.secrets ?? []), ...(context.others ?? []), ...(this.policy().mode === 'trusted' ? [] : (context.setup ?? []))] }),
        filterResult: hasResultFilters() ? (tool, text) => filterResult(tool, text, { config, paths }) : undefined,
        signal,
      }
      try {
        await runHooks('request', this.oops, this, request, event)
        store.step(event.id, 'prompt', request.prompt)
        const engine = await this.engine(profile.use)
        if (signal.aborted) throw Error('Stopped.')
        limits.countTurn(this)
        const result = await engine.run(request)
        run.controls = undefined
        // Stopped while the model was answering: what it said after the stop is not used.
        if (signal.aborted) throw Error('Stopped.')
        session = result.session
        if (session) {
          store.run('UPDATE events SET session=? WHERE id=?', session, event.id)
          // An answer that arrives after this turn wakes the assistant in the same conversation.
          store.run('UPDATE approvals SET session=? WHERE event=? AND session IS NULL', session, event.id)
          store.run('UPDATE questions SET session=? WHERE event=? AND session IS NULL', session, event.id)
          if (plan.session === 'conversation') store.setKv(`session:${lane}`, JSON.stringify({ day: this.sessionDay(), handle: session }))
        }
        const model = result.model ?? profile.model ?? profile.use
        store.addUsage(day, lane, model, result.tokens, result.cost)
        store.step(event.id, 'answer', `${result.text}\n\n(${model}, ${result.tokens} tokens${result.cost ? `, cost ${result.cost.toFixed(4)}` : ''})`)
        return result
      } catch (e) {
        run.controls = undefined
        lastError = e
        // Another model is only tried when this one could not be reached and nothing has been done yet.
        const next = candidates[index + 1]
        if (!next || signal.aborted || gate.passed > 0 || !UNREACHABLE.test(message(e))) throw e
        // What was steered into the model that could not be reached is not known to the next one.
        for (const given of notRead(e) ?? run.steers.keys()) run.lost.add(given)
        store.log('fallback', `${profile.model ?? profile.use} could not be reached (${message(e).slice(0, 200)}). Trying ${next.model ?? next.use}.`, event.id)
        store.step(event.id, 'fallback', message(e))
      }
    }
    throw lastError
  }

  /**
   * A question to a model with no tools and no memory of the conversation: a second opinion,
   * a triage, a review. The answer is text and nothing else can happen.
   */
  async ask(profileName: string, system: string, prompt: string, signal?: AbortSignal): Promise<string> {
    const { config, paths, store, clock } = this
    const profile = config.profiles[profileName]
    if (!profile) throw Error(`There is no profile called "${profileName}".`)
    // These calls count toward the day's ceiling like any other, and stop at it.
    const top = limits.ceiling(this)
    if (top) throw Error(`No more model calls today: ${top}.`)
    const engine = await this.engine(profile.use)
    limits.countTurn(this)
    const result = await engine.run({
      lane: 'review',
      system,
      prompt,
      cwd: paths.workspace,
      choice: { use: profile.use, model: profile.model, effort: profile.effort, options: profile.options },
      tools: [],
      mcp: {},
      skillDirs: [],
      gate: async () => ({ allow: false, message: 'This is a question only: no tools.' }),
      onEvent: () => {},
      signal: signal ?? new AbortController().signal,
    })
    store.addUsage(localDay(clock.now(), config.timezone), 'review', result.model ?? profile.model ?? profile.use, result.tokens, result.cost)
    return result.text
  }

  // --- reaching the owner ---

  /**
   * Put a message in the conversation and send it to the channels. `push` says the owner did
   * not just ask for it here; with `only`, just that channel is told so (the one they answered on).
   * `kind` says what sort of message it is, for channels that only take some kinds (a channel's
   * "gets" setting). Left out: "unprompted" when it is pushed, "reply" otherwise.
   */
  post(role: MessageRow['role'], text: string, event: number | null, channel: string, push: boolean, only?: string, kind: MessageKind = push ? 'unprompted' : 'reply'): MessageRow {
    const id = this.store.say(role, text, event, channel)
    const row = this.store.get<MessageRow>('SELECT * FROM messages WHERE id=?', id)!
    this.emit({ type: 'message', message: row })
    runHooksSync('message', this.oops, this, row)
    this.each(kind, (c) => c.message?.(row, push && (only === undefined || c.name === only)))
    this.report('message.sent', `${role} message`, { event })
    return row
  }

  /**
   * The notify tool ends here. In chat the owner is present, and a result of work they asked
   * for is what they are waiting on: both go straight out. Anything else is an interruption:
   * at night it waits, and there is a daily limit (src/notify.ts).
   */
  deliver(text: string, urgency: notify.Urgency, event: number | null, lane: string, asked = false): string {
    return notify.deliver(this, text, urgency, event, lane, asked)
  }

  // --- cards: approvals, questions and ideas ---

  cards(): Card[] {
    const policy = this.policy()
    return [
      ...this.store.pendingApprovals().map((a) => this.approvalCard(a, policy)),
      ...this.store.pendingQuestions().map(questionCard),
      ...this.store.openPitches().map(pitchCard),
    ]
  }

  /** Everything waiting on the owner: the core's cards, then the cards parts put up. */
  everyCard(): (Card | PartCard)[] {
    return [...this.cards(), ...this.partCards()]
  }

  /** Cards that add-on parts put up. A part that throws shows no cards rather than breaking the list. */
  partCards(): PartCard[] {
    return cardSourceList().flatMap((source) => {
      try {
        return source.cards(this).map((card) => ({ type: 'part' as const, part: source.part, ...card }))
      } catch (e) {
        this.oops(`The "${source.part}" part could not list its cards: ${message(e)}`)
        return []
      }
    })
  }

  /** The owner pressed a button on a part's card. */
  async act(part: string, id: string, action: string, note = ''): Promise<{ ok: boolean; text: string }> {
    const source = cardSource(part)
    if (!source) return { ok: false, text: this.say('cards.no-part', { part }) }
    try {
      const result = await source.act(this, id, action, note)
      limits.ownerSeen(this)
      this.store.delKv(`card:told:${part}:${id}`)
      this.changed('cards')
      return result
    } catch (e) {
      return { ok: false, text: message(e) }
    }
  }

  private approvalCard(a: ApprovalRow, policy = this.policy()): Card & { type: 'approval' } {
    // "Always allow" is offered once the same kind of call has been approved enough times in a row.
    const lastNo = this.store.get<{ id: number }>("SELECT id FROM approvals WHERE kind=? AND status='declined' ORDER BY id DESC LIMIT 1", a.kind)?.id ?? 0
    const yeses = this.store.get<{ n: number }>("SELECT COUNT(*) n FROM approvals WHERE kind=? AND status IN ('approved','used') AND id>?", a.kind, lastNo)?.n ?? 0
    const offerAlways = !!a.promotable && !a.tainted && yeses >= policy.promoteAfter
    return { type: 'approval', id: a.id, summary: a.summary, detail: a.detail, reason: a.reason, tool: a.tool, rule: a.kind, lane: a.lane, outside: !!a.tainted, offerAlways, created: a.created }
  }

  /**
   * Send new cards to the channels (the dashboard shows them at once either way). A card is an
   * interruption, so in quiet time one that did not come from the chat waits.
   */
  private announceCards() {
    const { store } = this
    const quiet = this.quiet()
    for (const a of store.all<ApprovalRow>("SELECT * FROM approvals WHERE status='pending' AND announced=0 ORDER BY id")) {
      if (quiet && a.lane !== 'chat') continue
      // `shown` starts the clock on a card nobody is watching, so one raised at night is not gone by morning.
      store.run('UPDATE approvals SET announced=1, shown=? WHERE id=?', this.clock.now(), a.id)
      const card = this.approvalCard(a)
      this.each('card', (c) => c.card?.(card))
    }
    for (const q of store.all<QuestionRow>("SELECT * FROM questions WHERE status='pending' AND announced=0 ORDER BY id")) {
      if (quiet && q.lane !== 'chat') continue
      store.run('UPDATE questions SET announced=1 WHERE id=?', q.id)
      this.each('card', (c) => c.card?.(questionCard(q)))
    }
    if (quiet) return
    for (const p of store.all<PitchRow>("SELECT * FROM pitches WHERE status='proposed' AND announced=0 ORDER BY id")) {
      store.run('UPDATE pitches SET announced=1 WHERE id=?', p.id)
      this.each('card', (c) => c.card?.(pitchCard(p)))
    }
    // A part's card is sent to the channels once. A quiet one stays on the dashboard.
    for (const card of this.partCards()) {
      const key = `card:told:${card.part}:${card.id}`
      if (card.quiet || store.kv(key)) continue
      store.setKv(key, '1')
      this.each('card', (c) => c.card?.(card))
    }
  }

  /** Tell the owner's screens that a list changed. */
  changed(what: string) {
    this.emit({ type: 'changed', what })
    if (what === 'approvals' || what === 'pitches' || what === 'questions' || what === 'cards') this.announceCards()
  }

  /**
   * The owner answers an approval card. Only this writes learned rules. `via` names the channel
   * the answer was given on, so that what follows from it is pushed there.
   */
  decide(id: number, decision: 'approve' | 'decline' | 'always', note = '', via?: string): { ok: boolean; text: string } {
    const { store, clock } = this
    const row = store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', id)
    if (!row) return { ok: false, text: this.say('approvals.missing') }
    if (row.status !== 'pending') return { ok: false, text: this.say('approvals.already', { status: row.status }) }
    const yes = decision !== 'decline'
    const card = this.approvalCard(row) // before this answer is counted
    const learn = decision === 'always' && card.offerAlways
    // A no stands until the owner next writes, so the answer remembers the last thing they had written.
    const lastWritten = store.get<{ id: number | null }>("SELECT MAX(id) id FROM messages WHERE role='user'")?.id ?? 0
    try {
      // The card and the rules file change together or not at all: a rule with no recorded yes, or a
      // "yes, always" that never reached the rules, would each leave the owner believing something untrue.
      store.tx(() => {
        store.run('UPDATE approvals SET status=?, note=?, decided=?, owner_msg=? WHERE id=?', yes ? 'approved' : 'declined', note || null, clock.now(), lastWritten, id)
        if (!learn) return
        const found = updatePolicyFile(this.paths, (file) => {
          const learned = Array.isArray(file.learned) ? (file.learned as string[]) : []
          if (!learned.includes(row.kind)) learned.push(row.kind)
          file.learned = learned
        })
        if (found.length) throw Error(found.join(' '))
      })
    } catch (e) {
      return { ok: false, text: this.say('approvals.rules-broken', { error: message(e) }) }
    }
    const text = !yes ? this.say('approvals.declined') : learn ? this.say('approvals.approved-always', { rule: row.kind }) : decision === 'always' ? this.say('approvals.approved-once') : this.say('approvals.approved')
    limits.ownerSeen(this)
    appendLine(join(this.paths.state, 'trust', 'ledger.jsonl'), { at: new Date(clock.now()).toISOString(), rule: row.kind, tool: row.tool, verdict: decision, outside: !!row.tainted })
    store.log(yes ? 'approved' : 'declined', row.summary.slice(0, 300), row.event)
    if (isHeld(`approval:${id}`, store)) {
      this.cameVia(row.event, via)
      answered(`approval:${id}`, store)
    }
    // The turn that asked has stopped waiting: the yes becomes a one-time grant, and the assistant is woken to use it.
    // If that turn is still running and uses the grant itself first, the wake finds it used and ends without a turn.
    else if (yes) this.enqueue('approved', row.lane, { approval: id, ...(via ? { via } : {}) })
    this.emit({ type: 'changed', what: 'approvals' })
    return { ok: true, text }
  }

  /** The turn that was waiting at a card carries on: its reply is pushed to where the owner answered. */
  private cameVia(event: number | null, via?: string) {
    const run = event === null ? undefined : this.running.get(event)
    if (run && via) run.via = via
  }

  /** The owner answers an idea. Every answer is kept as taste. */
  judge(id: number, verdict: 'do' | 'later' | 'no' | 'less', note = '', via?: string): { ok: boolean; text: string } {
    const { store, clock } = this
    const row = store.get<PitchRow>('SELECT * FROM pitches WHERE id=?', id)
    if (!row) return { ok: false, text: this.say('ideas.missing') }
    if (row.status !== 'proposed') return { ok: false, text: this.say('ideas.already', { status: row.status }) }
    const status = { do: 'accepted', later: 'later', no: 'declined', less: 'less' }[verdict]
    store.run('UPDATE pitches SET status=?, note=?, decided=? WHERE id=?', status, note || null, clock.now(), id)
    limits.ownerSeen(this)
    appendLine(join(this.paths.state, 'taste', 'pitches.jsonl'), { kind: 'verdict', at: new Date(clock.now()).toISOString(), id, title: row.title, verdict: { do: 'do it', later: 'later', no: 'no', less: 'less like this' }[verdict], note: note || undefined })
    store.log('idea', `"${row.title}": ${verdict}`)
    if (verdict === 'do') this.enqueue('pitch', 'worker', { pitch: id, title: row.title, ...(via ? { via } : {}) })
    this.emit({ type: 'changed', what: 'pitches' })
    return { ok: true, text: this.say(verdict === 'do' ? 'ideas.on-it' : 'ideas.noted') }
  }

  /** The owner answers a question the assistant asked. */
  answer(id: number, text: string, via?: string): { ok: boolean; text: string } {
    const { store, clock } = this
    const row = store.get<QuestionRow>('SELECT * FROM questions WHERE id=?', id)
    if (!row) return { ok: false, text: this.say('questions.missing') }
    if (row.status !== 'pending') return { ok: false, text: this.say('questions.already', { status: row.status }) }
    if (!text.trim()) return { ok: false, text: this.say('questions.empty') }
    store.run("UPDATE questions SET status='answered', answer=?, decided=? WHERE id=?", text.trim(), clock.now(), id)
    limits.ownerSeen(this)
    store.log('answered', `"${row.question.slice(0, 120)}": ${text.trim().slice(0, 200)}`, row.event)
    // Holds are kept per home, and a hold ends when its turn is stopped: an answer is never taken by a turn that is no longer there.
    if (isHeld(`question:${id}`, store)) {
      this.cameVia(row.event, via)
      answered(`question:${id}`, store)
    } else this.enqueue('answer', row.lane, { question: id, ...(via ? { via } : {}) })
    this.emit({ type: 'changed', what: 'questions' })
    return { ok: true, text: this.say('questions.thanks') }
  }

  /**
   * A second model reads an idea against the owner's past answers before they see it, when
   * the settings name one. Returns why it should not be shown, or undefined to show it.
   */
  async reviewPitch(pitch: { title: string; why: string; plan: string }, taste: string): Promise<string | undefined> {
    const profile = this.config.pitches.review
    if (!profile) return undefined
    try {
      const verdict = await this.ask(profile, readPrompt(this.paths, 'pitch-review.md'), `The idea:\nTitle: ${pitch.title}\nWhy: ${pitch.why}\nPlan: ${pitch.plan}\n\nHow ${this.config.owner} judged earlier ideas:\n${taste}`)
      const stop = /^\s*STOP\b[:\s-]*([\s\S]*)/i.exec(verdict)
      return stop ? stop[1]!.trim().slice(0, 500) || 'the reviewer advised against it' : undefined
    } catch (e) {
      this.store.log('error', `Idea review failed, so the idea goes through unreviewed: ${message(e)}`)
      return undefined
    }
  }

  // --- what a screen needs to draw itself ---

  snapshot() {
    const { store, config, clock } = this
    const now = clock.now()
    const day = localDay(now, config.timezone)
    const lanes = [...Object.keys(config.lanes), 'review']
    return {
      name: config.name,
      owner: config.owner,
      timezone: config.timezone,
      initiative: config.initiative,
      /** The rules mode (careful or trusted). The modes that are on are in `modes`. */
      mode: this.policy().mode,
      /** The modes that are on, in the order they were switched on. */
      modes: this.modesOn().map(({ name, until, why }) => ({ name, until, why })),
      /** The presets this home is built from, as its settings name them. */
      presets: config.presets,
      now,
      problems: [...this.problems.config, ...this.problems.policy],
      quiet: this.quiet(now),
      quietUntil: +(store.kv('quiet-until') ?? 0) > now ? +store.kv('quiet-until')! : null,
      paused: +(store.kv('routines:paused-until') ?? 0) > now ? +store.kv('routines:paused-until')! : null,
      /** Routines are paused because the owner has been silent for days. "/resume" ends it. */
      away: limits.away(this),
      overBudget: this.overBudget() ?? null,
      messages: store.recentMessages(80),
      cards: this.everyCard(),
      loops: store.openLoops(),
      schedules: store.jobs(),
      routines: Object.entries(config.routines).map(([name, r]) => ({ name, enabled: r.enabled, lane: r.lane, when: r.cron ?? `every ${r.everyMinutes} min`, next: r.enabled ? +(store.kv(`routine:${name}:next`) ?? 0) : 0 })),
      queue: store.all<EventRow>("SELECT * FROM events WHERE status='queued' ORDER BY due, id LIMIT 50").map((e) => ({ id: e.id, kind: e.kind, lane: e.lane, title: this.label(e), due: e.due })),
      activity: store.activity(80),
      working: this.working(),
      lanes: Object.fromEntries(Object.entries(config.lanes).map(([name, l]) => [name, { profile: l.profile, model: this.profile(name).model ?? null, concurrency: l.concurrency }])),
      channels: this.channelNames(),
      usage: Object.fromEntries(lanes.map((lane) => [lane, store.usage(day, lane)])),
      spent: { today: store.spent(day), month: store.spent(day.slice(0, 7)), dailyLimit: config.limits.dailyCost, monthlyLimit: config.limits.monthlyCost },
      tokens: { today: store.tokens(day), month: store.tokens(day.slice(0, 7)), dailyLimit: config.limits.dailyTokens, monthlyLimit: config.limits.monthlyTokens },
      turns: { today: +(store.kv(`turns:${day}`) ?? 0), unasked: +(store.kv(`unasked:${day}`) ?? 0), dailyLimit: config.limits.dailyTurns, unaskedLimit: config.limits.unaskedTurnsPerDay },
      parts: Object.fromEntries(snapshotPartList().map(([name, read]) => [name, this.partState(name, read)])),
    }
  }

  private partState(name: string, read: (assistant: Assistant) => unknown): unknown {
    try {
      return read(this)
    } catch (e) {
      this.oops(`The "${name}" part could not add to the state: ${message(e)}`)
      return null
    }
  }

  /** Everything about one piece of work: what woke it, each step it took, and how it ended. */
  inspect(id: number) {
    const { store } = this
    const event = store.event(id)
    if (!event) return undefined
    return {
      event: { ...event, title: this.label(event) },
      steps: store.steps(id),
      activity: store.all('SELECT * FROM activity WHERE event=? ORDER BY id', id),
      messages: store.all<MessageRow>('SELECT * FROM messages WHERE event=? ORDER BY id', id),
      approvals: store.all<ApprovalRow>('SELECT * FROM approvals WHERE event=? ORDER BY id', id),
      questions: store.all<QuestionRow>('SELECT * FROM questions WHERE event=? ORDER BY id', id),
    }
  }

  /** Agent OS reads this folder to show what the agent did. Summaries name kinds, never content. */
  report(kind: string, summary: string, refs: Record<string, unknown> = {}) {
    try {
      const at = new Date(this.clock.now()).toISOString()
      appendLine(join(this.paths.activity, `${at.slice(0, 10)}.jsonl`), { v: 1, at, kind, summary, refs })
    } catch {
      // Reporting must never break the work it reports on.
    }
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

// `outside` on a card: it was written by a turn that had read outside content, so the owner can weigh it as such.
const questionCard = (q: QuestionRow): Card => ({ type: 'question', id: q.id, question: q.question, options: JSON.parse(q.options) as string[], outside: !!q.tainted, created: q.created })
const pitchCard = (p: PitchRow): Card => ({ type: 'pitch', id: p.id, title: p.title, why: p.why, plan: p.plan, effort: p.effort, outside: !!p.tainted, created: p.created })

/** A tool's own reason to ask first in a turn that has read outside content (ToolSpec.outsideAsks). */
function outsideAsks(tools: { name: string; outsideAsks?(args: unknown): string | undefined }[], call: Call): string | undefined {
  const tool = tools.find((t) => t.name === call.tool)
  if (!tool?.outsideAsks) return undefined
  try {
    return tool.outsideAsks(call.input ?? {})
  } catch {
    // Arguments the tool cannot even read: let the owner look rather than guess.
    return 'This turn read outside content, and this call could not be checked.'
  }
}

const toolLine = (call: { kind: string; tool: string; command?: string; path?: string; input: unknown }) =>
  call.kind === 'shell' ? (call.command ?? '') : call.kind === 'read' || call.kind === 'write' ? `${call.tool} ${call.path ?? ''}` : `${call.tool} ${JSON.stringify(call.input ?? {}).slice(0, 300)}`

export const fileLines = (files: SavedFile[] = []) => (files.length ? `\n\nFiles that came with it:\n${files.map((f) => `- ${f.path} (${f.mimeType})`).join('\n')}` : '')

/** The kinds of work that have a name of their own (the "work" sentences above). Any other kind is called by its kind. */
const NAMED_WORK = new Set(['chat', 'job', 'task', 'routine', 'approved', 'answer', 'pitch', 'hook', 'source', 'prepared', 'handoff-accepted'])
/** A home that is not there (a caller that names none) says the default wording. */
const NO_HOME = '/nonexistent/assistant-home'

/**
 * What a piece of work is called in a sentence: 'Schedule "water the plants"'. With `where`
 * (a home), in that home's own wording; without, in the default wording.
 */
export function label(event: EventRow, where?: Paths | string): string {
  const body = JSON.parse(event.body) as { name?: string; title?: string }
  const what = body.title ?? body.name
  return `${NAMED_WORK.has(event.kind) ? say(where ?? NO_HOME, `work.${event.kind}`) : event.kind}${what ? ` "${what}"` : ''}`
}

/** ${NAME} in a header or env value is filled from the host environment at call time. Servers switched off are left out. */
function expandMcp(servers: Record<string, McpServer>): Record<string, McpServer> {
  const expand = (values?: Record<string, string>) =>
    values && Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_all, name: string) => process.env[name] ?? '')]))
  return Object.fromEntries(
    Object.entries(servers)
      .filter(([, s]) => s.enabled !== false)
      .map(([name, s]) => [name, { ...s, headers: expand(s.headers), env: expand(s.env) }]),
  )
}
