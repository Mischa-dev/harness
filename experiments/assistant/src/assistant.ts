// The assistant itself: a queue of things that wake it, lanes that work through the queue
// (chat, background work nobody is watching, workers for handed-off tasks, and any lane the
// settings add), and the rules around all of them.
//
// Everything that can wake it is an event with a kind. What the model is told for each kind
// is a "wake" (src/wakes.ts), so a new reason to wake up is one small function. Every other
// pluggable part is in src/registry.ts.

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { areaRoots } from './areas.ts'
import { HOUR, inWindow, localDay, MINUTE, nextCron, systemClock, type Clock } from './clock.ts'
import { ConfigError, defaultPolicy, loadConfig, loadPolicy, type Config, type McpServer, type Policy, type Profile, type Routine } from './config.ts'
import type { Engine, TurnControls, TurnRequest, TurnResult } from './engine.ts'
import { answered, Gate, isHeld } from './gate.ts'
import { appendLine, readPrompt, readText, updatePolicyFile, type Paths } from './home.ts'
import type { PolicyContext } from './policy.ts'
import { stateBlock, systemPrompt } from './prompt.ts'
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
  wakeFor,
  wrapShell,
  type Channel,
  type Command,
  type ExtensionApi,
} from './registry.ts'
import { Store, type ApprovalRow, type EventRow, type JobRow, type MessageRow, type PitchRow, type QuestionRow } from './store.ts'

export type { Channel } from './registry.ts'

// --- what the owner's screens are told, live ---------------------------------------------------

export type Live =
  | { type: 'message'; message: MessageRow }
  | { type: 'delta'; event: number; lane: string; text: string }
  | { type: 'tool'; event: number; lane: string; text: string }
  | { type: 'working'; lane: string; event: number; kind: string; on: boolean }
  | { type: 'changed'; what: string }

export type Card =
  | { type: 'approval'; id: number; summary: string; detail: string; reason: string; tool: string; rule: string; lane: string; outside: boolean; offerAlways: boolean; created: number }
  | { type: 'question'; id: number; question: string; options: string[]; created: number }
  | { type: 'pitch'; id: number; title: string; why: string; plan: string; effort: string; created: number }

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
  /** Counts against the daily limit for unasked background work. */
  unasked?: boolean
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
  /** What was steered into this run, by the text the engine was given. */
  steers: Map<string, { text: string; channel: string; files: SavedFile[] }>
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

  constructor(options: AssistantOptions) {
    this.paths = options.paths
    this.clock = options.clock ?? systemClock
    this.config = loadConfig(this.paths)
    // A deployment hands over empty folders, so make the ones the work needs.
    for (const dir of [this.paths.workspace, join(this.paths.state, 'notes'), join(this.paths.state, 'skills')]) mkdirSync(dir, { recursive: true })
    this.store = new Store(this.paths.db, this.clock)
    this.given = options.engines ?? {}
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
  private each(run: (channel: Channel) => void | Promise<void> | undefined) {
    for (const channel of this.channels)
      void Promise.resolve()
        .then(() => run(channel))
        .catch((e) => this.store.log('error', `Channel ${channel.name}: ${message(e)}`))
  }
  private oops = (text: string) => void this.store.log('error', text)

  /**
   * Read config.json again, so an edit applies without a restart. A file that does not pass
   * its check changes nothing: the last good settings stay, and the problem is shown.
   */
  reload(): Config {
    try {
      this.config = loadConfig(this.paths)
      this.problems.config = []
    } catch (e) {
      const found = e instanceof ConfigError ? e.problems.map((p) => `${basename(e.file)}: ${p}`) : [message(e)]
      if (found.join('\n') !== this.problems.config.join('\n')) this.store.log('error', `Settings not applied, the last good ones stay in force. ${found.join(' ')}`)
      this.problems.config = found
    }
    return this.config
  }

  /** Read policy.json fresh every time, so an edit applies to the very next call. A broken file means the careful defaults. */
  policy(): Policy {
    try {
      const policy = loadPolicy(this.paths)
      this.problems.policy = []
      return policy
    } catch (e) {
      const found = e instanceof ConfigError ? e.problems.map((p) => `policy.json: ${p}`) : [message(e)]
      if (found.join('\n') !== this.problems.policy.join('\n')) this.store.log('error', `The rules file is broken, so the careful defaults apply until it is fixed. ${found.join(' ')}`)
      this.problems.policy = found
      return defaultPolicy()
    }
  }

  policyContext(): Omit<PolicyContext, 'policy' | 'tainted'> {
    const { paths } = this
    const home = basename(paths.root)
    return {
      // Its own folders, plus any the owner opened for writing through an area.
      roots: [paths.workspace, paths.state, ...areaRoots(paths)],
      protected: [paths.policy, paths.config, join(paths.root, 'config.local.json'), paths.private, paths.extensions, paths.areas],
      protectedNames: ['policy.json', `${home}/config.json`, `${home}/config.local.json`, `${home}/extensions`, `${home}/areas`, 'state.db'],
      cwd: paths.workspace,
      // What later sessions are shown or look up: a turn that read outside content asks before it writes here (policy.taintedMemory).
      memory: [paths.state, paths.soul, paths.prompts],
    }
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
        this.channels.push(channel)
        if (this.started) await channel.start?.(this)
      } catch (e) {
        // Remember the failure under the same key, so it is reported once and not on every tick.
        this.configured.set(name, { key: JSON.stringify(settings), channel: { name } })
        this.store.log('error', `Channel "${name}" could not start: ${message(e)}`)
      }
    }
  }

  // --- starting and stopping ---

  async start(options: { tickSeconds?: number } = {}) {
    const recovered = this.store.recover()
    if (recovered.requeued || recovered.failed) this.store.log('recovered', `After a restart: ${recovered.requeued} put back in the queue, ${recovered.failed} given up on.`)
    await this.loadExtensions()
    await this.syncChannels()
    for (const channel of this.channels) await Promise.resolve(channel.start?.(this)).catch((e) => this.store.log('error', `Channel "${channel.name}" could not start: ${message(e)}`))
    this.started = true
    await runHooks('start', this.oops, this)
    this.report('wake', 'started')
    this.tick()
    this.timer = setInterval(() => this.tick(), (options.tickSeconds ?? 15) * 1000)
    this.timer.unref()
  }

  /** Stop taking work, stop what is running, and close. Work that was cut off is picked up at the next start. */
  async stop(graceMs = 20_000) {
    this.stopping = true
    if (this.timer) clearInterval(this.timer)
    for (const run of this.running.values()) run.abort.abort()
    await Promise.race([Promise.all([...this.running.values()].map((r) => r.done)), new Promise((r) => setTimeout(r, graceMs).unref())])
    await runHooks('stop', () => {}, this)
    for (const channel of this.channels) await Promise.resolve(channel.stop?.()).catch(() => {})
    this.store.close()
  }

  /** Stop whatever is running in a lane. */
  cancel(lane: string): boolean {
    const runs = [...this.running.values()].filter((r) => r.lane === lane)
    for (const run of runs) run.abort.abort()
    return runs.length > 0
  }

  /** Stop one piece of work by its event, running or still queued. False when it had already ended. */
  cancelEvent(id: number): boolean {
    const run = this.running.get(id)
    if (run) {
      run.abort.abort()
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
    return [...this.running.values()].map((r) => ({ lane: r.lane, event: r.event.id, kind: r.event.kind, title: label(r.event), started: r.event.started }))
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

  /** A message from the owner, with any files that came with it. */
  /**
   * A message from the owner, by any channel that can wait for the answer. Readers that parts
   * registered (a voice note turned into text, say) see it first; then it is received as usual.
   */
  async take(text: string, channel = 'dashboard', files: Attachment[] = []): Promise<Received> {
    const message = await readIncoming(this, { text, channel, files }, this.oops)
    return this.receive(message.text, message.channel, message.files)
  }

  receive(text: string, channel = 'dashboard', files: Attachment[] = []): Received {
    const { store, config } = this
    const saved = this.saveFiles(files)
    const shown = saved.length ? `${text}${text ? '\n\n' : ''}${saved.map((f) => `[file: ${f.name}]`).join(' ')}` : text
    const row = store.get<MessageRow>('SELECT * FROM messages WHERE id=?', store.say('user', shown, null, channel))!
    this.emit({ type: 'message', message: row })
    runHooksSync('message', this.oops, this, row)

    // "/name" is answered by the assistant's own code. A deployment's turns are always the model's.
    const slash = channel === 'api' ? null : /^\/([\w-]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim())
    const command = slash && commandFor(slash[1]!.toLowerCase())
    if (command) {
      void this.command(command, slash![2] ?? '', channel)
      return { event: null, how: 'command' }
    }

    // While it is answering, a new message goes to the running turn instead of waiting behind it.
    if (config.chat.whileBusy === 'steer' && channel !== 'api') {
      const run = [...this.running.values()].find((r) => r.lane === 'chat' && r.event.kind === 'chat' && r.controls)
      if (run) {
        const given = `${config.owner} adds, while you are working:\n\n${text}${fileLines(saved)}`
        run.steers.set(given, { text, channel, files: saved })
        store.step(run.event.id, 'steer', text)
        run.controls!.steer(given).catch(() => {
          // The engine could not take it: answer it as a message of its own.
          if (run.steers.delete(given)) this.enqueue('chat', 'chat', { text, channel, files: saved })
        })
        return { event: run.event.id, how: 'steered' }
      }
    }
    return { event: this.enqueue('chat', 'chat', { text, channel, files: saved }), how: 'queued' }
  }

  private async command(command: Command, args: string, channel: string) {
    let text: string
    try {
      text = await command.run(this, args.trim(), channel)
    } catch (e) {
      text = `/${command.name} failed: ${message(e)}`
    }
    if (text.trim()) this.post('note', text, null, 'command', false)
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

  /** Why unasked background work is paused right now, or undefined when it is not. */
  overBudget(): string | undefined {
    const { store, config, clock } = this
    const day = localDay(clock.now(), config.timezone)
    const { unaskedTurnsPerDay, dailyCost, monthlyCost } = config.limits
    if (+(store.kv(`unasked:${day}`) ?? 0) >= unaskedTurnsPerDay) return "today's limit for unasked background work is reached"
    if (dailyCost > 0 && store.spent(day) >= dailyCost) return `today's spending limit (${dailyCost}) is reached`
    if (monthlyCost > 0 && store.spent(day.slice(0, 7)) >= monthlyCost) return `this month's spending limit (${monthlyCost}) is reached`
    return undefined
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
    const config = this.reload()
    if (JSON.stringify(config.channels) !== before) void this.syncChannels()
    this.drainRequest()
    const now = clock.now()
    const tz = config.timezone

    for (const job of store.all<JobRow>('SELECT * FROM jobs WHERE enabled=1 AND due<=?', now)) {
      store.enqueue('job', 'background', { job: job.id, title: job.title, prompt: job.prompt, tainted: !!job.tainted })
      const next = job.cron ? nextCron(job.cron, tz, now) : job.every_min ? now + job.every_min * MINUTE : null
      if (next) store.run('UPDATE jobs SET due=?, last_run=?, runs=runs+1 WHERE id=?', next, now, job.id)
      else store.run('UPDATE jobs SET enabled=0, last_run=?, runs=runs+1 WHERE id=?', now, job.id)
      this.emit({ type: 'changed', what: 'schedules' })
    }

    for (const [name, routine] of Object.entries(config.routines)) {
      if (!routine.enabled) continue
      const key = `routine:${name}:next`
      // When the schedule itself is edited, the next run is worked out again.
      const shape = `${routine.cron ?? ''}|${routine.everyMinutes ?? ''}`
      const due = store.kv(`routine:${name}:shape`) === shape ? store.kv(key) : undefined
      if (due === undefined) {
        store.setKv(`routine:${name}:shape`, shape)
        store.setKv(key, String(this.nextRun(routine, now)))
        continue
      }
      if (now < +due) continue
      store.setKv(key, String(this.nextRun(routine, now)))
      const skip = this.routineSkip(name, routine, now)
      if (skip === undefined) store.enqueue('routine', config.lanes[routine.lane] ? routine.lane : 'background', { name, prompt: routine.prompt, profile: routine.profile })
      else if (skip) store.log('skipped', `${name}: ${skip}.`)
      store.setKv(`routine:${name}:checked`, String(now))
    }

    this.flushHeld(now)
    this.announceCards()
    const cutoff = now - config.limits.approvalExpiryHours * HOUR
    const expired = store.run("UPDATE approvals SET status='expired', decided=? WHERE status='pending' AND created<?", now, cutoff)
    const lapsed = store.run("UPDATE questions SET status='expired', decided=? WHERE status='pending' AND created<?", now, cutoff)
    if (expired.changes || lapsed.changes) this.emit({ type: 'changed', what: 'approvals' })
    runHooksSync('tick', this.oops, this, now)
    this.pump()
  }

  /** Why a routine that has come due is not run: a reason to log, "" to skip silently, undefined to run it. */
  private routineSkip(name: string, routine: Routine, now: number): string | undefined {
    const { store, config } = this
    if (+(store.kv('routines:paused-until') ?? 0) > now) return 'paused after repeated failures'
    if (this.draining) return 'draining'
    if (routine.minInitiative > config.initiative) return 'initiative setting is lower'
    if (!routine.inQuietHours && this.quiet(now)) return 'quiet hours'
    const over = this.overBudget()
    if (over) return over
    if (store.get("SELECT id FROM events WHERE kind='routine' AND status IN ('queued','running') AND json_extract(body,'$.name')=?", name)) return 'the last one is still going'
    if (routine.when === 'due' && !this.somethingDue(name, routine, now)) return ''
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

  /** For a routine that only runs when there is a reason: a watchlist, a loop coming due, or a failure to look at. */
  private somethingDue(name: string, routine: Routine, now: number): boolean {
    const watchlist = readText(join(this.paths.state, 'notes', 'watchlist.md'))
    if (watchlist.split('\n').some((line) => line.trim() && !line.trim().startsWith('#'))) return true
    const horizon = now + (routine.everyMinutes ?? 60) * MINUTE
    if (this.store.get("SELECT id FROM loops WHERE status='open' AND due IS NOT NULL AND due<=?", horizon)) return true
    const since = +(this.store.kv(`routine:${name}:checked`) ?? now - HOUR)
    return !!this.store.get("SELECT id FROM events WHERE status='failed' AND finished>=? AND kind!='routine'", since)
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
        const run: Run = { event, lane, abort, done: Promise.resolve(), steers: new Map() }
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
    this.report('turn.started', `${event.kind} in ${lane}`, { event: event.id })
    const timeout = setTimeout(() => abort.abort(), config.limits.turnMinutes * MINUTE)
    timeout.unref()
    let plan: Plan | undefined
    let result: TurnResult | undefined
    let error: string | undefined
    try {
      const wake = wakeFor(event.kind)
      if (!wake) throw Error(`Nothing knows how to handle a "${event.kind}" event.`)
      const body = JSON.parse(event.body) as unknown
      plan = wake(this, event, body)
      await runHooks('turn:before', this.oops, this, { event, plan, body })
      if (plan.unasked) {
        const key = `unasked:${localDay(this.clock.now(), config.timezone)}`
        store.setKv(key, String(+(store.kv(key) ?? 0) + 1))
      }
      if (plan.triage && config.triage.profile) {
        const verdict = await this.ask(config.triage.profile, readPrompt(this.paths, 'triage.md'), plan.prompt, abort.signal)
        store.step(event.id, 'triage', verdict.slice(0, 600))
        if (/^\s*IGNORE\b/i.test(verdict)) {
          store.finish(event.id, 'done', `Looked at and left alone: ${verdict.replace(/^\s*IGNORE\b[:\s-]*/i, '').slice(0, 300)}`)
          store.log('skipped', `${label(event)}: needs nothing. ${verdict.replace(/^\s*IGNORE\b[:\s-]*/i, '').slice(0, 200)}`, event.id)
          return
        }
      }
      const handoff = join(this.paths.state, 'handoff.md')
      const written = () => (existsSync(handoff) ? statSync(handoff).mtimeMs : 0)
      const before = written()
      result = await this.turn(run, plan)
      if (this.stopping) return // closed while the model was answering: the restart picks it up
      if (written() !== before) this.report('handoff.written', 'handoff note written', { event: event.id })
      store.finish(event.id, 'done', result.text)
      if (plan.reply && result.text.trim()) this.post('assistant', result.text, event.id, 'reply', false)
      else if (result.text.trim()) store.log('done', `${label(event)}: ${result.text.trim().slice(0, 600)}`, event.id)
      if (event.kind === 'chat') store.setKv('onboarded', '1')
      if (lane !== 'chat') store.delKv('background:failures')
      // A message steered in too late to be read is answered as a message of its own.
      for (const given of result.undelivered ?? []) {
        const late = run.steers.get(given)
        if (late) this.enqueue('chat', 'chat', late)
      }
      this.report('turn.finished', `${event.kind} in ${lane}`, { event: event.id })
    } catch (e) {
      if (this.stopping) return // cut off by shutdown: the restart picks it up
      const stopped = abort.signal.aborted
      error = stopped ? 'Stopped before it finished.' : message(e)
      store.finish(event.id, stopped ? 'cancelled' : 'failed', null, error)
      store.step(event.id, 'error', error)
      store.log('error', `${label(event)}: ${error}`, event.id)
      this.report('error', `${event.kind} in ${lane} failed`, { event: event.id })
      // A failed routine shows in Activity. Anything the owner is waiting on says so in the chat.
      const quietKind = event.kind === 'routine' || plan?.triage
      if (!quietKind) this.post('note', stopped ? `Stopped: ${label(event)}.` : `${label(event)} failed: ${error}`, event.id, 'error', lane !== 'chat')
      // What was steered into a turn that failed still deserves an answer.
      for (const late of run.steers.values()) this.enqueue('chat', 'chat', late)
      if (lane !== 'chat' && !stopped) {
        const failures = +(store.kv('background:failures') ?? 0) + 1
        store.setKv('background:failures', String(failures))
        if (failures >= 3) {
          store.setKv('routines:paused-until', String(this.clock.now() + HOUR))
          store.delKv('background:failures')
          store.log('paused', 'Three background failures in a row: routines are paused for an hour.')
        }
      }
    } finally {
      clearTimeout(timeout)
      run.controls = undefined
      await runHooks('turn:after', this.oops, this, { event, plan, result, error })
      this.emit({ type: 'changed', what: 'activity' })
    }
  }

  // --- conversations: which engine session a lane's talk continues ---

  /** The engine session of a lane's running conversation, if it has one that is still current. */
  conversation(lane: string): string | undefined {
    const raw = this.store.kv(`session:${lane}`)
    if (!raw) return undefined
    const saved = JSON.parse(raw) as { day: string; handle: string }
    if (this.config.chat.session === 'day' && saved.day !== localDay(this.clock.now(), this.config.timezone)) return undefined
    return saved.handle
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

  private turn(run: Run, plan: Plan): Promise<TurnResult> {
    const { lane } = run
    const key = plan.session === 'conversation' ? `lane:${lane}` : plan.session
    return this.inOrder(key, () => this.runTurn(run, plan))
  }

  private async runTurn(run: Run, plan: Plan): Promise<TurnResult> {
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
      announce: () => this.changed('approvals'),
      signal,
    })
    gate.tainted = !!plan.tainted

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
      deliver: (text, urgency) => this.deliver(text, urgency, event.id, lane),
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
          if (call.kind !== 'read' || !answer.allow) store.step(event.id, answer.allow ? 'tool' : 'refused', toolLine(call))
          return answer
        },
        onEvent: (e) => {
          if (e.type === 'text') this.emit({ type: 'delta', event: event.id, lane, text: e.delta })
          else if (e.type === 'tool') this.emit({ type: 'tool', event: event.id, lane, text: toolLine(e.call) })
        },
        controls: (controls) => {
          run.controls = controls
        },
        shell: (spawn) => wrapShell(spawn, { config, paths, roots: context.roots, protected: context.protected }),
        filterResult: hasResultFilters() ? (tool, text) => filterResult(tool, text, { config, paths }) : undefined,
        signal,
      }
      try {
        await runHooks('request', this.oops, this, request, event)
        store.step(event.id, 'prompt', request.prompt)
        const engine = await this.engine(profile.use)
        if (signal.aborted) throw Error('Stopped.')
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
          if (plan.session === 'conversation') store.setKv(`session:${lane}`, JSON.stringify({ day, handle: session }))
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
    const engine = await this.engine(profile.use)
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

  /** Put a message in the conversation and send it to the channels. */
  post(role: MessageRow['role'], text: string, event: number | null, channel: string, push: boolean): MessageRow {
    const id = this.store.say(role, text, event, channel)
    const row = this.store.get<MessageRow>('SELECT * FROM messages WHERE id=?', id)!
    this.emit({ type: 'message', message: row })
    runHooksSync('message', this.oops, this, row)
    this.each((c) => c.message?.(row, push))
    this.report('message.sent', `${role} message`, { event })
    return row
  }

  /**
   * The notify tool ends here. In chat the owner is present, so it goes straight out.
   * From anywhere else it is an interruption: at night it waits, and there is a daily limit.
   */
  deliver(text: string, urgency: 'low' | 'normal' | 'urgent', event: number | null, lane: string): string {
    const { store, clock, config } = this
    const now = clock.now()
    if (lane !== 'chat') {
      const key = `notified:${localDay(now, config.timezone)}`
      const sent = +(store.kv(key) ?? 0)
      if (urgency !== 'urgent') {
        if (this.quiet(now)) return this.hold(text, now, 'It is quiet time, so this is held and will be delivered when it ends.')
        if (sent >= config.limits.notifyPerDay) return this.hold(text, now, "Today's notification limit is reached, so this is held for tomorrow morning.")
      }
      store.setKv(key, String(sent + 1))
    }
    this.post('assistant', text, event, 'notify', lane !== 'chat')
    return 'Sent.'
  }

  private hold(text: string, now: number, why: string): string {
    const held = JSON.parse(this.store.kv('held') ?? '[]') as { text: string; at: number }[]
    held.push({ text, at: now })
    this.store.setKv('held', JSON.stringify(held))
    this.store.log('held', text.slice(0, 300))
    return why
  }

  private flushHeld(now: number) {
    const { store, config } = this
    const raw = store.kv('held')
    if (!raw || this.quiet(now)) return
    const held = JSON.parse(raw) as { text: string; at: number }[]
    if (!held.length) return
    // Something held because of the daily limit waits for the next day.
    const today = localDay(now, config.timezone)
    if (+(store.kv(`notified:${today}`) ?? 0) >= config.limits.notifyPerDay) return
    store.delKv('held')
    store.setKv(`notified:${today}`, String(+(store.kv(`notified:${today}`) ?? 0) + 1))
    const text = held.length === 1 ? held[0]!.text : `While you were away:\n\n${held.map((h) => `- ${h.text}`).join('\n')}`
    this.post('assistant', text, null, 'notify', true)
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
    if (!source) return { ok: false, text: `Nothing called "${part}" has cards.` }
    try {
      const result = await source.act(this, id, action, note)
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
      store.run('UPDATE approvals SET announced=1 WHERE id=?', a.id)
      const card = this.approvalCard(a)
      this.each((c) => c.card?.(card))
    }
    for (const q of store.all<QuestionRow>("SELECT * FROM questions WHERE status='pending' AND announced=0 ORDER BY id")) {
      if (quiet && q.lane !== 'chat') continue
      store.run('UPDATE questions SET announced=1 WHERE id=?', q.id)
      this.each((c) => c.card?.(questionCard(q)))
    }
    if (quiet) return
    for (const p of store.all<PitchRow>("SELECT * FROM pitches WHERE status='proposed' AND announced=0 ORDER BY id")) {
      store.run('UPDATE pitches SET announced=1 WHERE id=?', p.id)
      this.each((c) => c.card?.(pitchCard(p)))
    }
    // A part's card is sent to the channels once. A quiet one stays on the dashboard.
    for (const card of this.partCards()) {
      const key = `card:told:${card.part}:${card.id}`
      if (card.quiet || store.kv(key)) continue
      store.setKv(key, '1')
      this.each((c) => c.card?.(card))
    }
  }

  /** Tell the owner's screens that a list changed. */
  changed(what: string) {
    this.emit({ type: 'changed', what })
    if (what === 'approvals' || what === 'pitches' || what === 'questions' || what === 'cards') this.announceCards()
  }

  /** The owner answers an approval card. Only this writes learned rules. */
  decide(id: number, decision: 'approve' | 'decline' | 'always', note = ''): { ok: boolean; text: string } {
    const { store, clock } = this
    const row = store.get<ApprovalRow>('SELECT * FROM approvals WHERE id=?', id)
    if (!row) return { ok: false, text: 'No such approval.' }
    if (row.status !== 'pending') return { ok: false, text: `Already ${row.status}.` }
    const yes = decision !== 'decline'
    const card = this.approvalCard(row) // before this answer is counted
    store.run('UPDATE approvals SET status=?, note=?, decided=? WHERE id=?', yes ? 'approved' : 'declined', note || null, clock.now(), id)
    let text = yes ? 'Approved.' : 'Declined.'
    if (decision === 'always') {
      if (card.offerAlways) {
        updatePolicyFile(this.paths, (file) => {
          const learned = Array.isArray(file.learned) ? (file.learned as string[]) : []
          if (!learned.includes(row.kind)) learned.push(row.kind)
          file.learned = learned
        })
        text = `Approved, and "${row.kind}" is allowed from now on.`
      } else text = 'Approved this once. This kind of call cannot be allowed for good yet.'
    }
    appendLine(join(this.paths.state, 'trust', 'ledger.jsonl'), { at: new Date(clock.now()).toISOString(), rule: row.kind, tool: row.tool, verdict: decision, outside: !!row.tainted })
    store.log(yes ? 'approved' : 'declined', row.summary.slice(0, 300), row.event)
    if (isHeld(`approval:${id}`)) answered(`approval:${id}`)
    // The turn that asked has moved on: the yes becomes a one-time grant, and the assistant is woken to use it.
    else if (yes) this.enqueue('approved', row.lane, { approval: id })
    this.emit({ type: 'changed', what: 'approvals' })
    return { ok: true, text }
  }

  /** The owner answers an idea. Every answer is kept as taste. */
  judge(id: number, verdict: 'do' | 'later' | 'no' | 'less', note = ''): { ok: boolean; text: string } {
    const { store, clock } = this
    const row = store.get<PitchRow>('SELECT * FROM pitches WHERE id=?', id)
    if (!row) return { ok: false, text: 'No such idea.' }
    if (row.status !== 'proposed') return { ok: false, text: `Already answered: ${row.status}.` }
    const status = { do: 'accepted', later: 'later', no: 'declined', less: 'less' }[verdict]
    store.run('UPDATE pitches SET status=?, note=?, decided=? WHERE id=?', status, note || null, clock.now(), id)
    appendLine(join(this.paths.state, 'taste', 'pitches.jsonl'), { kind: 'verdict', at: new Date(clock.now()).toISOString(), id, title: row.title, verdict: { do: 'do it', later: 'later', no: 'no', less: 'less like this' }[verdict], note: note || undefined })
    store.log('idea', `"${row.title}": ${verdict}`)
    if (verdict === 'do') this.enqueue('pitch', 'worker', { pitch: id, title: row.title })
    this.emit({ type: 'changed', what: 'pitches' })
    return { ok: true, text: verdict === 'do' ? 'On it.' : 'Noted.' }
  }

  /** The owner answers a question the assistant asked. */
  answer(id: number, text: string): { ok: boolean; text: string } {
    const { store, clock } = this
    const row = store.get<QuestionRow>('SELECT * FROM questions WHERE id=?', id)
    if (!row) return { ok: false, text: 'No such question.' }
    if (row.status !== 'pending') return { ok: false, text: `Already ${row.status}.` }
    if (!text.trim()) return { ok: false, text: 'Say something.' }
    store.run("UPDATE questions SET status='answered', answer=?, decided=? WHERE id=?", text.trim(), clock.now(), id)
    store.log('answered', `"${row.question.slice(0, 120)}": ${text.trim().slice(0, 200)}`, row.event)
    if (isHeld(`question:${id}`)) answered(`question:${id}`)
    else this.enqueue('answer', row.lane, { question: id })
    this.emit({ type: 'changed', what: 'questions' })
    return { ok: true, text: 'Thanks.' }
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
      mode: this.policy().mode,
      now,
      problems: [...this.problems.config, ...this.problems.policy],
      quiet: this.quiet(now),
      quietUntil: +(store.kv('quiet-until') ?? 0) > now ? +store.kv('quiet-until')! : null,
      paused: +(store.kv('routines:paused-until') ?? 0) > now ? +store.kv('routines:paused-until')! : null,
      overBudget: this.overBudget() ?? null,
      messages: store.recentMessages(80),
      cards: this.everyCard(),
      loops: store.openLoops(),
      schedules: store.jobs(),
      routines: Object.entries(config.routines).map(([name, r]) => ({ name, enabled: r.enabled, lane: r.lane, when: r.cron ?? `every ${r.everyMinutes} min`, next: r.enabled ? +(store.kv(`routine:${name}:next`) ?? 0) : 0 })),
      queue: store.all<EventRow>("SELECT * FROM events WHERE status='queued' ORDER BY due, id LIMIT 50").map((e) => ({ id: e.id, kind: e.kind, lane: e.lane, title: label(e), due: e.due })),
      activity: store.activity(80),
      working: this.working(),
      lanes: Object.fromEntries(Object.entries(config.lanes).map(([name, l]) => [name, { profile: l.profile, model: this.profile(name).model ?? null, concurrency: l.concurrency }])),
      channels: this.channelNames(),
      usage: Object.fromEntries(lanes.map((lane) => [lane, store.usage(day, lane)])),
      spent: { today: store.spent(day), month: store.spent(day.slice(0, 7)), dailyLimit: config.limits.dailyCost, monthlyLimit: config.limits.monthlyCost },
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
      event: { ...event, title: label(event) },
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

const questionCard = (q: QuestionRow): Card => ({ type: 'question', id: q.id, question: q.question, options: JSON.parse(q.options) as string[], created: q.created })
const pitchCard = (p: PitchRow): Card => ({ type: 'pitch', id: p.id, title: p.title, why: p.why, plan: p.plan, effort: p.effort, created: p.created })

const toolLine = (call: { kind: string; tool: string; command?: string; path?: string; input: unknown }) =>
  call.kind === 'shell' ? (call.command ?? '') : call.kind === 'read' || call.kind === 'write' ? `${call.tool} ${call.path ?? ''}` : `${call.tool} ${JSON.stringify(call.input ?? {}).slice(0, 300)}`

export const fileLines = (files: SavedFile[] = []) => (files.length ? `\n\nFiles that came with it:\n${files.map((f) => `- ${f.path} (${f.mimeType})`).join('\n')}` : '')

/** What a piece of work is called in a sentence: 'Schedule "water the plants"'. */
export function label(event: EventRow): string {
  const body = JSON.parse(event.body) as { name?: string; title?: string }
  const names: Record<string, string> = {
    chat: 'Your message',
    job: 'Schedule',
    task: 'Background task',
    routine: 'Routine',
    approved: 'The approved action',
    answer: 'Your answer',
    pitch: 'The idea you approved',
    hook: 'Hook',
    source: 'Source',
  }
  const what = body.title ?? body.name
  return `${names[event.kind] ?? event.kind}${what ? ` "${what}"` : ''}`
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
