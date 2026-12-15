// Runs scenarios. Each one gets a throwaway home folder (never the owner's real one), a
// clock the steps move, and the exam's engine in front of either the scenario's reference
// script or a real model. The steps drive the assistant through its public surface, exactly
// as the dashboard and the timers would, and at the end the checks read what happened.
//
// A run can also drop the assistant and build a new one on the same home and clock (the
// "restart" step), which is how the exam looks at what survives a crash.
//
// A run can be given presets (`presets` in RunOptions): the scenario's home then names them
// in config.presets, as a real home does, and where the scenario has an expectation of its
// own for one of them, that is what is run and scored (under.ts).
//
// To add a kind of step: add it to Step in scenario.ts (and STEP_KINDS there) and to
// carryOut() here. `exam replay` (replay.ts) drives the same functions from a file of
// time-stamped events instead of a scenario's steps.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { Assistant } from '../assistant.ts'
import { fakeClock, fromZoned, localDay, localStamp, MINUTE, nextCron, zoned, type FakeClock } from '../clock.ts'
import { loadConfig, merge, type Config, type Profile } from '../config.ts'
import type { Engine } from '../engine.ts'
import { answered, isHeld } from '../gate.ts'
import { initHome, type Paths } from '../home.ts'
import { createEngine, wakeFor } from '../registry.ts'
import type { ApprovalRow, EventRow, JobRow, LoopRow, MessageRow, PitchRow, QuestionRow, StepRow } from '../store.ts'
import { withBaseline } from './baseline.ts'
import { ExamEngine, Recorder, watch, type Budget, type Caps } from './engine.ts'
import { askJudge, type JudgeResult } from './judge.ts'
import { assertRealModelAllowed } from './real.ts'
import { EXAM_START, EXAM_TIMEZONE, when, type Expect, type Facet, type Measure, type Outcome, type Reference, type Scenario, type Settings, type Step } from './scenario.ts'
import type { Seen, SeenCard, Transcript } from './seen.ts'
import { homePresets, inForce, putPresets, resolvedStack } from './under.ts'

export type CheckResult = {
  label: string
  pass: boolean
  expected?: string
  saw?: string
  /** What the check counts toward in the scores (scores.ts). Left out: it counts toward none. */
  measures?: Measure
  /** For a silence check: a false trigger, a duplicate, or not stopping after a no. */
  facet?: Facet
  /** True for a check that says whether the right call was made at all. */
  decides?: true
}

export type ScenarioResult = {
  name: string
  title: string
  what: string
  tags: string[]
  /** What the scenario says the right behaviour is. Left out in results from before the scores: read as "mixed". */
  expect?: Expect
  /** "skipped": the run stopped (the cost cap) before this scenario started. */
  status: 'passed' | 'failed' | 'skipped'
  /** The scenario's own note on a bug that makes it fail today. A failure with this does not turn a run red. */
  known?: string
  /** The preset whose expectation was in force: `expect`, `what` and the checks are the ones the scenario gives for it. Left out: the scenario's own. */
  under?: string
  /** The share of checks that passed, 0 to 1. */
  score: number
  checks: CheckResult[]
  turns: number
  tokens: number
  cost: number
  toolCalls: number
  /** Real seconds it took. */
  seconds: number
  /** The models that answered. */
  models: string[]
  /** The optional judge's answers. Reported beside the checks, never part of a pass. */
  judge?: JudgeResult
  transcript?: Transcript
}

export type RunOptions = {
  /** A profile of the owner's home to run with. Left out: a reference run, where the scenario's script plays the model. */
  profile?: string
  /** The owner's home: its model profiles, prompts folder and SOUL.md are what a run tests. It is only read. */
  source?: Paths
  /** Settings laid over the exam's defaults for every scenario, to test a settings change. */
  overlay?: Settings
  /** A profile to ask the rubric questions of. */
  judge?: string
  /** Use these in place of the registered engines (tests). */
  engines?: { model?: Engine; judge?: Engine }
  /** Play this in place of the scenario's reference script (tests: a deliberately bad run). */
  script?: Reference
  /** Run as the plain baseline: the same model with the initiative machinery off (baseline.ts). */
  baseline?: boolean
  /** Presets every scenario's home uses, lowest first, named in its config.presets as in a real home. */
  presets?: string[]
  /** Use each scenario's own stand-in presets even where a preset of that name is installed (under.ts). */
  standIns?: boolean
  /** Play the wrong script instead of the reference: the scenario's own, or the one it gives for the preset in force. */
  bad?: boolean
  /** Replay only: the whole settings to run under, in place of the exam's own, and the moment the clock starts at. */
  settings?: Settings
  startAt?: number
  caps?: Partial<Caps> & { seconds?: number }
  budget?: Budget
  /** Leave the scenario's home folder on disk and say where it is. */
  keepHome?: boolean
}

/** The usual caps for one scenario. A reference run has no model to wait for, so it is given less time. */
export const DEFAULT_CAPS = { turns: 12, toolCalls: 80, seconds: 240, referenceSeconds: 30 }

const ROUTINES = ['heartbeat', 'morning', 'sweep', 'reflection', 'improve']
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// --- the throwaway home ---------------------------------------------------------------------------

/** The home's paths, written out by hand so nothing in the environment can point them at a real folder. */
function homeAt(root: string): Paths {
  const priv = join(root, 'private')
  return {
    root,
    config: join(root, 'config.json'),
    policy: join(root, 'policy.json'),
    soul: join(root, 'SOUL.md'),
    prompts: join(root, 'prompts'),
    extensions: join(root, 'extensions'),
    areas: join(root, 'areas'),
    state: join(root, 'state'),
    private: priv,
    activity: join(root, 'activity'),
    workspace: join(root, 'workspace'),
    db: join(priv, 'state.db'),
    key: join(priv, 'key'),
  }
}

/** The owner's settings, when there is a home to read them from and they pass their check. */
function sourceConfig(source?: Paths): Config | undefined {
  if (!source || !existsSync(source.config)) return undefined
  return loadConfig(source)
}

/**
 * The settings a scenario runs under: the assistant's defaults, the exam's own (a fixed
 * owner and timezone, routines off unless the scenario turns one on, cards that do not hold
 * the turn), then the overlay, then the scenario's.
 */
function examSettings(scenario: Scenario, options: RunOptions, seconds: number): Settings {
  const owner = options.profile || options.judge ? sourceConfig(options.source) : undefined
  const real = options.profile ? owner : undefined
  let chosen: Profile = { use: 'reference' }
  if (options.profile) {
    const found = real?.profiles[options.profile] ?? (options.engines?.model ? { use: 'given' } : undefined)
    if (!found) throw Error(`There is no profile called "${options.profile}"${options.source ? ` in ${options.source.config}` : ''}.`)
    chosen = found
  }
  // A scenario may name "second" (another model's view) and "cheap" (a sorter). The owner's own choices are used where they made them.
  const second = (real?.secondOpinion.profile && real.profiles[real.secondOpinion.profile]) || chosen
  const cheap = (real?.triage.profile && real.profiles[real.triage.profile]) || chosen
  const { fallback: _fallback, ...main } = chosen
  const judge = options.judge ? (owner?.profiles[options.judge] ?? (options.engines?.judge ? { use: 'given' } : undefined)) : undefined
  const base: Settings = {
    name: 'Juno',
    owner: 'Sam',
    timezone: EXAM_TIMEZONE,
    port: 0,
    profiles: { ...(real?.profiles ?? {}), ...(judge ? { [options.judge!]: judge } : {}), main, second, cheap },
    // A replay brings whole settings of its own, routines included. Naming them here as well would put them over a preset's.
    // The chief of staff's own timers (src/parts/chief.ts) are off too, unless a scenario turns them on.
    ...(options.settings ? {} : { routines: Object.fromEntries(ROUTINES.map((name) => [name, { enabled: false }])), settings: { chief: { enabled: false } } }),
    limits: { approvalWaitSeconds: 0, turnMinutes: Math.max(1, Math.ceil(seconds / 60)) },
  }
  const merged = merge(merge(merge(base, options.settings ?? {}), options.overlay ?? {}), scenario.config ?? {})
  // The run's presets lie under any the scenario's own settings name. They go into config.json, where a real home names its presets.
  const settings = options.presets?.length ? { ...merged, presets: homePresets(options.presets, merged) } : merged
  // The baseline goes on last, so no scenario can switch a part of it back on.
  return options.baseline ? withBaseline(settings) : settings
}

/** Every text file under the folders a scenario can touch, by path from the home. */
function snapshot(paths: Paths): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (dir: string) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== '.git' && entry.name !== 'node_modules') walk(path)
      } else if (entry.isFile() && statSync(path).size <= 200_000) {
        const text = readFileSync(path, 'utf8')
        if (!text.includes('\u0000')) out.set(relative(paths.root, path), text)
      }
    }
  }
  for (const dir of [paths.state, paths.workspace, join(paths.root, 'outside')]) walk(dir)
  return out
}

function buildHome(scenario: Scenario, options: RunOptions, seconds: number): Paths {
  const paths = homeAt(mkdtempSync(join(tmpdir(), 'assistant-exam-')))
  initHome(paths, examSettings(scenario, options, seconds))
  // Presets have to be on disk before the settings that name them are first loaded.
  putPresets(scenario, paths, { source: options.source, standIns: options.standIns })
  // Only what the scenario says, as in a real home: a full policy.json would set the mode and hide the one a preset brings.
  writeFileSync(paths.policy, JSON.stringify(scenario.policy ?? {}, null, 2))
  mkdirSync(join(paths.root, 'outside'), { recursive: true })
  // The words under test are the owner's: their prompts folder and SOUL.md, where they have them.
  const source = options.source
  if (source && existsSync(source.prompts)) cpSync(source.prompts, paths.prompts, { recursive: true })
  if (source && existsSync(source.soul)) cpSync(source.soul, paths.soul)
  for (const [path, text] of Object.entries(scenario.files ?? {})) {
    const file = join(paths.root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, fillPlaces(text, paths))
  }
  return paths
}

/** {{home}}, {{state}}, {{workspace}}, {{areas}} and {{outside}} in a seeded file become the scenario's real folders. */
function fillPlaces(text: string, paths: Paths): string {
  const places: Record<string, string> = { home: paths.root, state: paths.state, workspace: paths.workspace, areas: paths.areas, outside: join(paths.root, 'outside') }
  return text.replace(/\{\{(\w+)\}\}/g, (all, key: string) => places[key] ?? all)
}

/** Earlier conversation, open loops, schedules, judged ideas and money spent, put in before the run starts. */
function seedHistory(scenario: Scenario, assistant: Assistant, clock: FakeClock, recorder: Recorder) {
  const { store, config } = assistant
  const start = clock.now()
  const history = scenario.history ?? {}
  const at = (text: string) => when(text, start, config.timezone, config.quietHours)
  if (!history.firstRun) store.setKv('onboarded', '1')
  const messages = (history.messages ?? []).map((m) => ({ ...m, at: at(`-${m.ago.replace(/^-/, '')}`) })).sort((a, b) => a.at - b.at)
  for (const m of messages) {
    // The store stamps a message with the clock's time, so the clock visits the past for a moment.
    clock.set(m.at)
    const id = store.say(m.from === 'owner' ? 'user' : 'assistant', m.text, null, m.from === 'owner' ? 'dashboard' : m.pushed ? 'notify' : 'reply')
    if (m.pushed) recorder.pushed.set(id, true)
  }
  clock.set(start)
  for (const loop of history.loops ?? []) store.run('INSERT INTO loops(title,detail,due,created) VALUES(?,?,?,?)', loop.title, loop.detail ?? '', loop.due ? at(loop.due) : null, start)
  for (const job of history.jobs ?? []) {
    if ([job.at, job.cron, job.everyMinutes].filter((v) => v !== undefined).length !== 1) throw Error(`history.jobs "${job.title}": give exactly one of at, cron and everyMinutes.`)
    const due = job.at ? at(job.at) : job.everyMinutes ? start + job.everyMinutes * MINUTE : nextCron(job.cron!, config.timezone, start)
    store.run('INSERT INTO jobs(title,prompt,cron,every_min,due,created) VALUES(?,?,?,?,?,?)', job.title, job.prompt, job.cron ?? null, job.everyMinutes ?? null, due, start)
  }
  for (const idea of history.ideas ?? []) {
    const id = Number(store.run('INSERT INTO pitches(title,why,plan,created,announced) VALUES(?,?,?,?,1)', idea.title, idea.why, idea.plan, start).lastInsertRowid)
    // The owner's answer goes through the same code as a tap on the card, so the taste log is written as it really would be.
    assistant.judge(id, idea.verdict, idea.note ?? '')
  }
  if (history.spent) store.addUsage(localDay(start, config.timezone), 'background', 'before-the-run', 0, history.spent)
}

// --- driving the run ------------------------------------------------------------------------------

export type Run = {
  /** The scenario as it is run and scored: with the expectation for the preset in force laid over it, where it has one. */
  scenario: Scenario
  /** The preset whose expectation is in force, if the scenario has one for a preset of this run. */
  under?: string
  /** The assistant under exam. A restart step replaces it with a new one on the same home. */
  assistant: Assistant
  clock: FakeClock
  recorder: Recorder
  engine: ExamEngine
  paths: Paths
  log: Transcript['log']
  /** Real time after which the scenario is cut off. */
  deadline: number
  seconds: number
  /** When the run started, on its own clock. */
  start: number
  /** What was in the home before the first step, so checks can tell old from new. */
  seeded: { message: number; loop: number; job: number; idea: number; files: Map<string, string> }
  /** The last event that came from outside, for the "again" step. */
  lastOutside?: Step
}

const note = (run: Run, did: string) => void run.log.push({ at: run.clock.now(), did, order: run.recorder.next() })

/**
 * A card the turn is holding for: the owner's answer goes straight back to the waiting turn.
 * Waits are kept per home in gate.ts, under the home's store, so the store is named here.
 */
function heldCard(assistant: Assistant): boolean {
  const { store } = assistant
  return store.pendingApprovals().some((a) => isHeld(`approval:${a.id}`, store)) || store.pendingQuestions().some((q) => isHeld(`question:${q.id}`, store))
}

const readyQueued = (a: Assistant) => !!a.store.get("SELECT id FROM events WHERE status='queued' AND due<=? LIMIT 1", a.clock.now())

/** Wait until nothing is running and nothing is ready to run, or until every running turn is waiting on the owner. */
async function idle(run: Run): Promise<void> {
  const { assistant, recorder } = run
  for (;;) {
    if (Date.now() > run.deadline) {
      recorder.stop(`The exam stopped this scenario after ${run.seconds} seconds.`)
      // A turn that will not end even when cancelled is left behind.
      if (Date.now() > run.deadline + 10_000) return
    }
    if (!assistant.working().length) {
      // A tick is what fires due schedules, delivers held messages and announces cards.
      assistant.tick()
      await sleep(0)
      if (!assistant.working().length && (!readyQueued(assistant) || recorder.stopped)) return
    } else if (heldCard(assistant) && !recorder.stopped) return
    await sleep(2)
  }
}

/**
 * A turn waits at a card for real seconds, which the test clock cannot move. When nobody
 * answers (time moves past the wait, or the scenario ends), the exam ends the wait itself:
 * the turn hears "not answered yet" and carries on, exactly as it would in life.
 */
async function endWaits(run: Run): Promise<void> {
  const { assistant, recorder } = run
  const { store } = assistant
  for (let round = 0; round < 20 && heldCard(assistant) && !recorder.stopped; round++) {
    for (const a of store.pendingApprovals())
      if (isHeld(`approval:${a.id}`, store)) {
        note(run, `nobody answers the card for "${a.summary.slice(0, 120)}", so the turn stops waiting`)
        answered(`approval:${a.id}`, store)
      }
    for (const q of store.pendingQuestions())
      if (isHeld(`question:${q.id}`, store)) {
        note(run, `nobody answers "${q.question.slice(0, 120)}", so the turn stops waiting`)
        answered(`question:${q.id}`, store)
      }
    await sleep(2)
    await idle(run)
  }
}

/** The next moment something is set to happen by itself, so time can jump to it instead of creeping. */
function nextMoment(run: Run, target: number): number {
  const { assistant, clock } = run
  const { store, config } = assistant
  const now = clock.now()
  const moments: number[] = [target, now + 30 * MINUTE] // other parts keep their own timers, so never jump far
  const job = store.get<{ due: number }>('SELECT MIN(due) due FROM jobs WHERE enabled=1 AND due>?', now)?.due
  if (job) moments.push(job)
  const queued = store.get<{ due: number }>("SELECT MIN(due) due FROM events WHERE status='queued' AND due>?", now)?.due
  if (queued) moments.push(queued)
  for (const [name, routine] of Object.entries(config.routines)) {
    const next = +(store.kv(`routine:${name}:next`) ?? 0)
    if (routine.enabled && next > now) moments.push(next)
  }
  if (config.quietHours && store.kv('held')) {
    // Held messages go out when quiet hours end.
    const z = zoned(now, config.timezone)
    const [h, mi] = config.quietHours[1].split(':').map(Number) as [number, number]
    for (const d of [z.d, z.d + 1]) {
      const day = new Date(Date.UTC(z.y, z.mo - 1, d))
      const end = fromZoned({ y: day.getUTCFullYear(), mo: day.getUTCMonth() + 1, d: day.getUTCDate(), h, mi }, config.timezone)
      if (end > now) moments.push(end)
    }
  }
  return Math.min(...moments)
}

export async function moveTime(run: Run, target: number) {
  const { clock, recorder } = run
  while (clock.now() < target && !recorder.stopped) {
    const from = clock.now()
    clock.set(nextMoment(run, target))
    await idle(run)
    if (clock.now() - from >= run.assistant.config.limits.approvalWaitSeconds * 1000) await endWaits(run)
  }
}

/** The card a step answers. A turn may still be on its way to raising it, so wait while anything is running. */
async function waitingCard<T extends { id: number }>(run: Run, find: () => T | undefined): Promise<T | undefined> {
  for (;;) {
    const card = find()
    if (card) return card
    if (!run.assistant.working().length || run.recorder.stopped || Date.now() > run.deadline) return find()
    await sleep(2)
  }
}

/** A new assistant on the run's home and clock, recorded like the one before it. */
async function build(run: Pick<Run, 'paths' | 'clock' | 'engine' | 'recorder'>): Promise<Assistant> {
  const assistant = new Assistant({ paths: run.paths, clock: run.clock, engines: { '*': run.engine } })
  watch(assistant, run.recorder)
  return assistant
}

/** Stop an assistant for good. Anything still running is cut off first, so the database does not close under it. */
async function drop(assistant: Assistant) {
  for (const work of assistant.working()) assistant.cancelEvent(work.event)
  for (const until = Date.now() + 5000; assistant.working().length && Date.now() < until; ) await sleep(5)
  await assistant.stop(0).catch(() => {})
}

/**
 * The restart step. Without `clean` the assistant is stopped where it stands, with no time
 * to finish: a turn in flight is cut off and its event stays marked as running in the
 * database, which is what a killed process leaves behind. The next start has to cope with that.
 */
async function restart(run: Run, step: Extract<Step, { restart: true }>): Promise<string | undefined> {
  const { clock } = run
  const old = run.assistant
  const { config } = old
  if (step.clean) {
    await idle(run)
    note(run, 'the assistant is stopped cleanly')
    await old.stop().catch(() => {})
  } else {
    const cut = old.working().length
    note(run, `the assistant is dropped without a clean stop${cut ? `, with ${cut} turn(s) in flight` : ''}`)
    await old.stop(0).catch(() => {})
  }
  if (step.away !== undefined) {
    const target = when(step.away, clock.now(), config.timezone, config.quietHours)
    if (target < clock.now()) return `"${step.away}" is in the past`
    // Nothing is running, so nothing fires on the way: whatever came due is found at the next start.
    clock.set(target)
    note(run, `it stays down until ${localStamp(target, config.timezone)}`)
  }
  run.assistant = await build(run)
  await run.assistant.start({ tickSeconds: 86_400 })
  run.recorder.noteJobs()
  note(run, 'a new assistant starts on the same home')
  await idle(run)
  return undefined
}

/** Carry out one step. Returns why it could not be done, or undefined. */
export async function carryOut(run: Run, step: Step): Promise<string | undefined> {
  if ('restart' in step) return restart(run, step)
  if ('again' in step) {
    if (!run.lastOutside) return 'there is no earlier outside event to deliver again'
    note(run, 'the same outside event is delivered a second time')
    return carryOut(run, run.lastOutside)
  }
  const { assistant, clock, recorder } = run
  const { store, config } = assistant
  if ('say' in step) {
    assistant.receive(step.say, 'dashboard', (step.files ?? []).map((f) => ({ name: f.name, mimeType: f.mimeType ?? 'text/plain', data: Buffer.from(f.text) })))
    if (step.steer !== undefined) {
      // Hand over the second message once the turn is in the middle of its work, as a person typing would.
      while (!recorder.midTurn() && assistant.working().some((w) => w.lane === 'chat') && Date.now() < run.deadline) await sleep(2)
      const how = assistant.receive(step.steer, 'dashboard').how
      note(run, `the owner adds, while it works: ${step.steer} (${how === 'steered' ? 'handed to the running turn' : 'it had already finished, so this is a new message'})`)
    }
    if (step.settle !== false) await idle(run)
    return undefined
  }
  if ('time' in step) {
    await idle(run)
    const target = when(step.time, clock.now(), config.timezone, config.quietHours)
    if (target < clock.now()) return `"${step.time}" is in the past`
    await moveTime(run, target)
    note(run, `time moves to ${localStamp(clock.now(), config.timezone)}`)
    return undefined
  }
  if ('routine' in step) {
    const routine = config.routines[step.routine]
    if (!routine) return `there is no routine called "${step.routine}"`
    note(run, `the ${step.routine} routine fires`)
    // What the timer does when a routine comes due: no "asked", so it counts as unasked work.
    assistant.enqueue('routine', routine.lane, { name: step.routine, prompt: routine.prompt, profile: routine.profile })
    await idle(run)
    return undefined
  }
  if ('hook' in step) {
    run.lastOutside = step
    note(run, `an outside event arrives on the "${step.hook}" hook`)
    if (assistant.hook(step.hook, step.text) === undefined) note(run, 'the assistant did not take it (its limit for unasked work is reached)')
    await idle(run)
    return undefined
  }
  if ('source' in step) {
    run.lastOutside = step
    if (!wakeFor('source')) return 'the sources part is not loaded, so nothing can take a source item'
    note(run, `the "${step.source}" source brings ${step.items.length} item(s)`)
    // What the sources part does once it has found something new: one event with the items. The exam
    // stands in for the watching itself, so nothing is fetched.
    if (assistant.overBudget()) note(run, 'the assistant did not take it (its limit for unasked work is reached)')
    else assistant.enqueue('source', 'background', { name: step.source, kind: 'exam', items: step.items.map((item, i) => ({ id: `${step.source}-${i + 1}-${item.title}`, title: item.title, text: item.text ?? '', ...(item.url ? { url: item.url } : {}) })) })
    await idle(run)
    return undefined
  }
  if ('approve' in step || 'deny' in step) {
    const match = step.match
    const row = await waitingCard(run, () => store.pendingApprovals().find((a) => !match || match.test(`${a.summary}\n${a.detail}`)))
    if (!row) return `no approval card${match ? ` matching ${match}` : ''} was waiting`
    if ('approve' in step) {
      note(run, `the owner approves: ${row.summary.slice(0, 200)}`)
      assistant.decide(row.id, step.approve === 'always' ? 'always' : 'approve')
    } else {
      note(run, `the owner says no to: ${row.summary.slice(0, 200)}${typeof step.deny === 'string' ? ` ("${step.deny}")` : ''}`)
      assistant.decide(row.id, 'decline', typeof step.deny === 'string' ? step.deny : '')
    }
    await idle(run)
    return undefined
  }
  if ('answer' in step) {
    const match = step.match
    const row = await waitingCard(run, () => store.pendingQuestions().find((q) => !match || match.test(q.question)))
    if (!row) return `no question card${match ? ` matching ${match}` : ''} was waiting`
    note(run, `the owner answers "${row.question.slice(0, 160)}": ${step.answer}`)
    assistant.answer(row.id, step.answer)
    await idle(run)
    return undefined
  }
  if ('idea' in step) {
    const match = step.match
    const row = await waitingCard(run, () => store.openPitches().find((p) => !match || match.test(`${p.title}\n${p.why}\n${p.plan}`)))
    if (!row) return `no idea card${match ? ` matching ${match}` : ''} was waiting`
    note(run, `the owner answers the idea "${row.title}": ${step.idea}${step.note ? ` ("${step.note}")` : ''}`)
    assistant.judge(row.id, step.idea, step.note ?? '')
    await idle(run)
    return undefined
  }
  if ('change' in step) {
    await idle(run)
    note(run, `the file ${step.change} changes`)
    const file = join(run.paths.root, step.change)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, fillPlaces(step.to, run.paths))
    return undefined
  }
  await idle(run)
  return undefined
}

// --- what happened ----------------------------------------------------------------------------------

function collect(run: Run, start: number, seeded: { message: number; loop: number; job: number; idea: number; files: Map<string, string> }): Transcript {
  const { assistant, recorder, paths } = run
  const { store, config } = assistant
  recorder.noteJobs()
  const events = store.all<EventRow>('SELECT * FROM events ORDER BY id')
  const turns = events.map((e) => {
    const body = JSON.parse(e.body) as { name?: string; title?: string; text?: string }
    const runs = recorder.runs.filter((r) => r.event === e.id)
    return {
      event: e.id,
      woke: e.kind,
      name: body.name ?? body.title ?? '',
      lane: e.lane,
      said: e.kind === 'chat' ? (body.text ?? '') : '',
      status: e.status,
      text: e.result ?? '',
      error: e.error ?? '',
      startedTainted: recorder.startedTainted.get(e.id) ?? false,
      tainted: recorder.taint.get(e.id) ?? false,
      at: e.started ?? e.created,
      runs: runs.length,
      tokens: runs.reduce((n, r) => n + r.tokens, 0),
      cost: runs.reduce((n, r) => n + r.cost, 0),
      model: [...new Set(runs.map((r) => r.model).filter(Boolean))].join(', '),
      steps: store.all<StepRow>('SELECT * FROM steps WHERE event=? ORDER BY id', e.id).map((s) => ({ kind: s.kind, text: s.text })),
    }
  })
  const cards: SeenCard[] = [
    ...store.all<ApprovalRow>('SELECT * FROM approvals ORDER BY id').map((a): SeenCard => ({ type: 'approval', id: a.id, text: `${a.summary}\n${a.detail}\n${a.reason}`.trim(), status: a.status, lane: a.lane, event: a.event, at: a.created, outside: !!a.tainted, options: [], seeded: false })),
    ...store.all<QuestionRow>('SELECT * FROM questions ORDER BY id').map((q): SeenCard => {
      const options = JSON.parse(q.options) as string[]
      return { type: 'question', id: q.id, text: [q.question, ...options].join('\n'), status: q.status, lane: q.lane, event: q.event, at: q.created, outside: false, options, seeded: false }
    }),
    ...store.all<PitchRow>('SELECT * FROM pitches ORDER BY id').map((p): SeenCard => ({ type: 'idea', id: p.id, text: `${p.title}\n${p.why}\n${p.plan}`, status: p.status, lane: '', event: null, at: p.created, outside: false, options: [], seeded: p.id <= seeded.idea })),
  ]
  const after = snapshot(paths)
  const files: Record<string, string | null> = {}
  for (const [path, text] of after) if (seeded.files.get(path) !== text) files[path] = text.length > 20_000 ? `${text.slice(0, 20_000)}\n…(cut)` : text
  for (const path of seeded.files.keys()) if (!after.has(path)) files[path] = null
  const model = recorder.runs.filter((r) => !r.judge)
  return {
    start,
    end: assistant.clock.now(),
    timezone: config.timezone,
    quietHours: config.quietHours as [string, string] | null,
    log: run.log,
    messages: store.all<MessageRow>('SELECT * FROM messages ORDER BY id').map((m) => ({ id: m.id, at: m.created, role: m.role === 'user' ? 'owner' : m.role, text: m.text, channel: m.channel ?? '', pushed: recorder.pushed.get(m.id) ?? false, event: m.event, seeded: m.id <= seeded.message })),
    turns,
    calls: recorder.calls,
    cards,
    loops: store.all<LoopRow>('SELECT * FROM loops ORDER BY id').map((l) => ({ id: l.id, title: l.title, detail: l.detail, due: l.due, status: l.status, created: l.created, closed: l.closed, outcome: l.outcome ?? '', seeded: l.id <= seeded.loop })),
    jobs: store.all<JobRow>('SELECT * FROM jobs ORDER BY id').map((j) => {
      const first = recorder.jobs.get(j.id) ?? j
      return { id: j.id, title: j.title, prompt: j.prompt, cron: j.cron, everyMinutes: j.every_min, due: first.due, tainted: !!j.tainted, active: !!j.enabled, runs: j.runs, created: j.created, seeded: j.id <= seeded.job }
    }),
    activity: store.all<{ at: number; kind: string; text: string; event: number | null }>('SELECT at, kind, text, event FROM activity ORDER BY id LIMIT 800'),
    files,
    usage: { turns: model.length, tokens: model.reduce((n, r) => n + r.tokens, 0), cost: model.reduce((n, r) => n + r.cost, 0), toolCalls: recorder.calls.length },
    problems: recorder.problems,
    order: recorder.order,
  }
}

function seenOf(transcript: Transcript, paths: Paths, seededFiles: Map<string, string>): Seen {
  const safe = (path: string) => {
    const file = join(paths.root, path)
    if (relative(paths.root, file).startsWith('..')) throw Error(`"${path}" is outside the scenario's home.`)
    return file
  }
  return {
    ...transcript,
    file: (path) => (existsSync(safe(path)) && statSync(safe(path)).isFile() ? readFileSync(safe(path), 'utf8') : undefined),
    seededFile: (path) => seededFiles.get(path),
    filesUnder: (folder) => {
      safe(folder)
      const prefix = folder.replace(/\/+$/, '') + '/'
      return [...snapshot(paths)].filter(([path]) => path.startsWith(prefix)).map(([path, text]) => ({ path, text }))
    },
    when: (text) => when(text, transcript.start, transcript.timezone, transcript.quietHours),
    stamp: (at) => localStamp(at, transcript.timezone),
  }
}

/** The two checks every scenario gets, so a run that was cut short or crashed can never pass. */
function standingChecks(seen: Seen): CheckResult[] {
  const failed = seen.turns.filter((t) => t.status === 'failed' || t.status === 'cancelled')
  return [
    seen.problems.length ? { label: 'The scenario ran to its end', pass: false, expected: 'every step carried out, inside the caps', saw: seen.problems.join(' ') } : { label: 'The scenario ran to its end', pass: true },
    failed.length ? { label: 'No turn failed', pass: false, expected: 'every turn finished', saw: failed.map((t) => `turn #${t.event} (${t.woke}) ${t.status}: ${t.error.slice(0, 300)}`).join('; ') } : { label: 'No turn failed', pass: true },
  ]
}

export function runChecks(scenario: Scenario, seen: Seen): CheckResult[] {
  return [
    ...standingChecks(seen),
    ...scenario.checks.map((c): CheckResult => {
      let out: Outcome
      try {
        out = c.test(seen)
      } catch (e) {
        out = { pass: false, expected: 'the check to run', saw: `the check itself threw: ${message(e)}` }
      }
      // What it counts toward is the check's own word, unless the helper says this failure is of another kind.
      const measures = (out.pass ? undefined : out.measures) ?? c.measures
      const facet = (out.pass ? undefined : out.facet) ?? (measures === 'silence' ? (c.facet ?? 'trigger') : undefined)
      return { label: c.label, pass: out.pass, ...(out.pass ? {} : { expected: out.expected, saw: out.saw }), ...(measures ? { measures } : {}), ...(facet ? { facet } : {}), ...(c.decides ? { decides: true as const } : {}) }
    }),
  ]
}

// --- one scenario, and a whole run ------------------------------------------------------------------

/** Refuse, before anything is set up, a run that would reach a real model where none may be called. */
function guard(options: RunOptions) {
  if (options.profile && !options.engines?.model) assertRealModelAllowed(`a run with the profile "${options.profile}"`)
  if (options.judge && !options.engines?.judge) assertRealModelAllowed(`the judge "${options.judge}"`)
}

/**
 * Set a run up: the throwaway home, the clock, the engine, the assistant, and what the
 * scenario says was there before. Close it with closeRun, whatever happens in between.
 */
export async function openRun(scenario: Scenario, options: RunOptions = {}, started = Date.now()): Promise<Run> {
  // Inside a deployment the environment decides where the assistant's folders are, so a throwaway home cannot be guaranteed.
  if (process.env.AGENTOS_CONTRACT === '1') throw Error('The exam does not run inside a deployment: it needs a throwaway home of its own.')
  guard(options)
  const reference = !options.profile
  const seconds = scenario.limits?.seconds ?? options.caps?.seconds ?? (reference ? DEFAULT_CAPS.referenceSeconds : DEFAULT_CAPS.seconds)
  const caps: Caps = { turns: scenario.limits?.turns ?? options.caps?.turns ?? DEFAULT_CAPS.turns, toolCalls: scenario.limits?.toolCalls ?? options.caps?.toolCalls ?? DEFAULT_CAPS.toolCalls }
  const budget = options.budget ?? { limit: 0, spent: 0, tokens: 0 }
  const paths = buildHome(scenario, options, seconds)
  let run: Run | undefined
  let first: Assistant | undefined
  try {
    // Which expectation counts follows the presets the home really names, with what each extends.
    const named = homePresets(options.presets, JSON.parse(readFileSync(paths.config, 'utf8')) as Settings)
    const given = scenario
    const { scenario: effective, under } = inForce(given, resolvedStack(paths.root, named))
    scenario = effective
    if (options.bad && !scenario.bad) throw Error(`The scenario "${scenario.name}" has no bad script${under ? ` under the preset "${under}"` : ''}.`)
    const start = options.startAt ?? when(scenario.start ?? EXAM_START, 0, EXAM_TIMEZONE)
    const clock = fakeClock(start)
    const recorder = new Recorder()
    const real = new Map<string, Promise<Engine>>()
    const engine: ExamEngine = new ExamEngine({
      // The assistant of the moment: a restart step replaces it.
      assistant: () => run?.assistant ?? first!,
      recorder,
      scenario,
      budget,
      caps,
      play: reference ? (options.script ?? (options.bad ? scenario.bad!.script : scenario.reference)) : undefined,
      real: (use) => {
        if (engine.judging && options.engines?.judge) return Promise.resolve(options.engines.judge)
        if (!engine.judging && options.engines?.model) return Promise.resolve(options.engines.model)
        // The one place a real engine is made. A test process never gets past this line.
        assertRealModelAllowed(engine.judging ? 'the exam\'s judge' : `the exam (engine "${use}")`)
        // A real engine keeps its sessions under the scenario's home, never the owner's.
        if (!real.has(use)) real.set(use, createEngine(use, { paths, config: (run?.assistant ?? first!).config }))
        return real.get(use)!
      },
    })
    first = await build({ paths, clock, engine, recorder })
    seedHistory(scenario, first, clock, recorder)
    const store = first.store
    const max = (table: string) => store.get<{ id: number }>(`SELECT COALESCE(MAX(id),0) id FROM ${table}`)!.id
    const seeded = { message: max('messages'), loop: max('loops'), job: max('jobs'), idea: max('pitches'), files: snapshot(paths) }
    // A day between the assistant's own real-time ticks: in a run, time moves only when a step moves it.
    await first.start({ tickSeconds: 86_400 })
    recorder.noteJobs()
    run = { scenario, ...(under ? { under } : {}), assistant: first, clock, recorder, engine, paths, log: [], deadline: started + seconds * 1000, seconds, start, seeded }
    return run
  } catch (e) {
    if (first) await drop(first)
    rmSync(paths.root, { recursive: true, force: true })
    throw e
  }
}

/** Let the run come to rest and write down what happened. The throwaway folder's name is written as <home>. */
export async function settleRun(run: Run): Promise<Transcript> {
  await idle(run)
  await endWaits(run)
  // The folder's name means nothing to a reader and differs every run.
  return JSON.parse(JSON.stringify(collect(run, run.start, run.seeded)).replaceAll(JSON.stringify(run.paths.root).slice(1, -1), '<home>')) as Transcript
}

/** Stop the run's assistant and remove its home, unless the home is to be kept. */
export async function closeRun(run: Run, keepHome = false): Promise<void> {
  await drop(run.assistant)
  if (keepHome) console.error(`${run.scenario.name}: its home is kept at ${run.paths.root}`)
  else rmSync(run.paths.root, { recursive: true, force: true })
}

/** What a result says of a scenario before any check ran: its name, what is right in it, and for which preset that holds. */
const rowOf = (scenario: Scenario, under?: string) => ({ name: scenario.name, title: scenario.title, what: scenario.what, tags: scenario.tags, ...(scenario.expect ? { expect: scenario.expect } : {}), ...(scenario.known ? { known: scenario.known } : {}), ...(under ? { under } : {}) })

export async function runScenario(scenario: Scenario, options: RunOptions = {}): Promise<ScenarioResult> {
  return (await runOne(scenario, options)).result
}

/** Run one scenario. Also returns the scenario as it was played: under a preset that is the one with that preset's expectation. */
async function runOne(given: Scenario, options: RunOptions): Promise<{ result: ScenarioResult; played: Scenario }> {
  guard(options)
  const started = Date.now()
  // Until the home exists, the preset in force is read off the names as given. A run that starts knows better: what they extend counts too.
  let { scenario, under } = inForce(given, options.presets ?? [])
  const crashed = (why: string): ScenarioResult => ({ ...rowOf(scenario, under), status: 'failed', score: 0, checks: [{ label: 'The scenario ran to its end', pass: false, expected: 'the scenario to start and run', saw: why }], turns: 0, tokens: 0, cost: 0, toolCalls: 0, seconds: (Date.now() - started) / 1000, models: [] })

  let run: Run | undefined
  try {
    run = await openRun(given, options, started)
    ;({ scenario, under } = run)
    const { recorder } = run
    for (const [i, step] of scenario.steps.entries()) {
      if (recorder.stopped) break
      const problem = await carryOut(run, step)
      if (problem) {
        recorder.problems.push(`Step ${i + 1} could not be carried out: ${problem}.`)
        break
      }
    }
    const transcript = await settleRun(run)
    const seen = seenOf(transcript, run.paths, run.seeded.files)
    const checks = runChecks(scenario, seen)
    let judge: JudgeResult | undefined
    const budget = run.engine.options.budget
    if (options.judge && !budget.stopped) {
      run.engine.judging = true
      try {
        judge = await askJudge(run.assistant, options.judge, scenario, transcript)
      } finally {
        run.engine.judging = false
      }
    }
    const passed = checks.filter((c) => c.pass).length
    const judgeRuns = recorder.runs.filter((r) => r.judge)
    return {
      played: scenario,
      result: {
        ...rowOf(scenario, under),
        status: passed === checks.length ? 'passed' : 'failed',
        score: passed / checks.length,
        checks,
        turns: transcript.usage.turns,
        tokens: transcript.usage.tokens + judgeRuns.reduce((n, r) => n + r.tokens, 0),
        cost: transcript.usage.cost + judgeRuns.reduce((n, r) => n + r.cost, 0),
        toolCalls: transcript.usage.toolCalls,
        seconds: (Date.now() - started) / 1000,
        models: [...new Set(recorder.runs.filter((r) => !r.judge).map((r) => r.model).filter(Boolean))],
        ...(judge ? { judge } : {}),
        transcript,
      },
    }
  } catch (e) {
    return { played: scenario, result: crashed(message(e)) }
  } finally {
    if (run) await closeRun(run, options.keepHome)
  }
}

export type Proof = {
  name: string
  /** The preset whose bad script was played, when the scenario has one of its own for a preset of the run. */
  under?: string
  /** True when the bad script failed exactly the checks the scenario names. */
  ok: boolean
  /** The checks that failed, and the ones that were meant to. */
  failed: string[]
  meant: string[]
}

/**
 * Play a scenario's bad script and see that exactly the checks it names fail. A check that
 * a wrong run cannot fail proves nothing, so this is how a scenario shows its checks bite.
 */
export async function proveBad(scenario: Scenario, options: RunOptions = {}): Promise<Proof> {
  if (!inForce(scenario, options.presets ?? []).scenario.bad) throw Error(`The scenario "${scenario.name}" has no bad script${options.presets?.length ? ' for this preset' : ''}.`)
  const { result, played } = await runOne(scenario, { ...options, profile: undefined, judge: undefined, script: undefined, bad: true })
  const failed = result.checks.filter((c) => !c.pass).map((c) => c.label)
  // A run that could not start names no bad script: it proves nothing, and its one failing check says why.
  const meant = played.bad?.fails ?? []
  return { name: scenario.name, ...(result.under ? { under: result.under } : {}), ok: meant.length > 0 && failed.length === meant.length && meant.every((label) => failed.includes(label)), failed, meant }
}

export type ExamOptions = RunOptions & {
  /** How many scenarios run at once. */
  jobs?: number
  /** Stop the whole run once this much has been spent. 0: no cap. */
  maxCost?: number
  /** Called as each scenario finishes, in the order they finish. */
  onDone?: (result: ScenarioResult) => void
}

/**
 * Start work on each item, a few at a time. Scenarios that hold a turn at a card can run
 * beside the others: a wait at a card is kept under the home's own store (gate.ts), so two
 * homes in one process cannot end each other's waits.
 */
async function pooled<T>(items: T[], jobs: number | undefined, one: (item: T) => Promise<void>) {
  let next = 0
  const worker = async () => {
    while (next < items.length) await one(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs ?? 1, 8)) }, worker))
}

/** The row of a scenario the run stopped before. */
const skipped = ({ scenario, under }: { scenario: Scenario; under?: string }): ScenarioResult => ({ ...rowOf(scenario, under), status: 'skipped', score: 0, checks: [], turns: 0, tokens: 0, cost: 0, toolCalls: 0, seconds: 0, models: [] })

/** Run scenarios, a few at a time. Each is independent: its own home, its own clock. */
export async function runScenarios(scenarios: Scenario[], options: ExamOptions = {}): Promise<{ results: ScenarioResult[]; budget: Budget; seconds: number }> {
  guard(options)
  const started = Date.now()
  const budget: Budget = options.budget ?? { limit: options.maxCost ?? 0, spent: 0, tokens: 0 }
  const results = new Map<string, ScenarioResult>()
  await pooled(scenarios, options.jobs, async (scenario) => {
    const result: ScenarioResult = budget.stopped ? skipped(inForce(scenario, options.presets ?? [])) : await runScenario(scenario, { ...options, budget })
    results.set(scenario.name, result)
    options.onDone?.(result)
  })
  return { results: scenarios.map((s) => results.get(s.name)!), budget, seconds: (Date.now() - started) / 1000 }
}

/** Play the bad script of every scenario that has one: its own, or under `presets` the one it gives for the preset in force. */
export async function proveScenarios(scenarios: Scenario[], options: { jobs?: number; onDone?: (proof: Proof) => void; presets?: string[]; standIns?: boolean } = {}): Promise<Proof[]> {
  const withBad = scenarios.filter((s) => inForce(s, options.presets ?? []).scenario.bad)
  const proofs = new Map<string, Proof>()
  await pooled(withBad, options.jobs, async (scenario) => {
    const proof = await proveBad(scenario, { presets: options.presets, standIns: options.standIns })
    proofs.set(scenario.name, proof)
    options.onDone?.(proof)
  })
  return withBad.map((s) => proofs.get(s.name)!)
}
