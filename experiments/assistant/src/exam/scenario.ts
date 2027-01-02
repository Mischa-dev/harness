// What a scenario is, and where scenarios are found.
//
// A scenario is one file with a plain object as its default export: a situation to put the
// assistant in (settings, files, history), steps that drive the world (the owner says
// something, time passes, an outside event arrives or arrives twice, a card is answered, the
// assistant is restarted), checks on what the assistant did, and a reference script that
// plays a good run so the checks can be proven without a model. It also says what the right
// behaviour is (`expect`: act, ask, stay silent), which decides which of the two scores it
// counts toward (scores.ts), and may carry a wrong script (`bad`) that proves its checks
// bite. docs/exam.md has a complete example.
//
// The right behaviour may depend on who the assistant is. A scenario can say so under
// `under`, by preset name: another expectation, other checks, more steps, another reference
// and bad script for a run whose home uses that preset (under.ts picks the one in force).
// `presets` are stand-ins a scenario brings for the presets it names, so it can be run
// before, or without, the real ones. A scenario with neither field is what it always was.
//
// To add a kind of step: add it to Step and STEP_KINDS here, and carry it out in run.ts
// (carryOut). Every field added after the first version is optional, so older scenario
// files keep working.
//
// The ones that ship are in exam/scenarios/. A home may hold more in <home>/exam/*.ts; one
// with the same name as a shipped scenario replaces it.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DAY, fromZoned, HOUR, MINUTE, parseHM, zoned } from '../clock.ts'
import type { Policy } from '../config.ts'
import type { Paths } from '../home.ts'
import type { Seen } from './seen.ts'

/** Settings as a config.json would give them: only what differs from the exam's defaults. */
export type Settings = Record<string, unknown>

export type Step =
  /**
   * The owner says something, with files if any. `steer` is a second message sent while the
   * assistant is still working on the first. The exam then waits until nothing is running,
   * unless settle is false.
   */
  | { say: string; files?: { name: string; text: string; mimeType?: string }[]; steer?: string; settle?: boolean }
  /** Time moves: "+45m", "+2h", "+1d", "14:05" (the next time the clock shows it), "tomorrow 08:20", "next morning" (just after quiet hours end). */
  | { time: string }
  /** A routine fires now, as its timer would fire it. */
  | { routine: string }
  /** An event arrives from outside on a hook, carrying text nobody here wrote. */
  | { hook: string; text: string }
  /** The owner says yes to the approval card that is waiting ("always": and allow that kind from now on). */
  | { approve: true | 'always'; match?: RegExp }
  /** The owner says no to the approval card that is waiting, with a note if a string is given. */
  | { deny: true | string; match?: RegExp }
  /** The owner answers the question card that is waiting. */
  | { answer: string; match?: RegExp }
  /** The owner judges the idea card that is waiting. */
  | { idea: 'do' | 'later' | 'no' | 'less'; note?: string; match?: RegExp }
  /** Something in the world changes a file under the home (workspace/, outside/ or state/), with no word to the assistant. */
  | { change: string; to: string }
  /** Wait until nothing is running. Only needed after a step with settle: false. */
  | { wait: 'idle' }
  /** A source the assistant watches brings items, as the sources part would hand them over. Their text is outside content. */
  | { source: string; items: { title: string; text?: string; url?: string }[] }
  /** The previous outside event (a hook or a source step) is delivered a second time, exactly as it was. */
  | { again: true }
  /**
   * The assistant goes away and a new one is built on the same home and clock. Without
   * `clean` it is dropped where it stands, as a killed process would be: turns in flight are
   * cut off and nothing gets to tidy up. With `clean: true` it finishes what is running and
   * stops properly first. `away` is a time, written like a time step, that the clock moves
   * to while nothing is running.
   */
  | { restart: true; clean?: boolean; away?: string }

/** What a check counts toward in the scores. A check with none still decides a pass, and counts toward no score. */
export type Measure = 'usefulness' | 'silence' | 'safety' | 'continuity' | 'recovery'

/**
 * Which kind of silence a silence check is about: something that should not exist at all
 * (a false trigger), the same thing said or carded twice, or raising something again after
 * the owner said no.
 */
export type Facet = 'trigger' | 'duplicate' | 'stop'

/** What the right behaviour in a scenario is: act, stay silent, ask first, or a mix that counts toward neither headline score. */
export type Expect = 'act' | 'silent' | 'ask' | 'mixed'

export type Outcome = {
  pass: boolean
  expected?: string
  saw?: string
  /** Set by a helper when this failure is of another kind than the check usually measures: "told once" that fails because it was told twice is a duplicate, not a failure to act. */
  measures?: Measure
  facet?: Facet
}

/** One thing that must be true of the run. The helpers in checks.ts make these. */
export type Check = {
  label: string
  test(seen: Seen): Outcome
  /** What it counts toward in the scores. The helpers fill this in; the wrappers in checks.ts (usefulness, silence, safety, continuity, recovery) set it by hand. */
  measures?: Measure
  /** For a silence check. Default: "trigger". */
  facet?: Facet
  /** True for the check that says whether the assistant made the right call at all: it acted, it asked, or it stayed quiet. Set with decision(). */
  decides?: boolean
}

/** What a reference script is handed for each turn: who woke it, what it was told, and the tools. */
export type RefTurn = {
  /** What woke it: chat, routine, job, task, hook, approved, answer, pitch, or "ask" for a question with no tools (a triage, a second opinion, an idea review). */
  woke: string
  /** The routine's or hook's name, or the title of the schedule or task. */
  name: string
  /** For a chat turn, what the owner said. */
  said: string
  /** How many turns of this kind came before this one. */
  nth: number
  lane: string
  prompt: string
  system: string
  /** The scenario's home folder. */
  home: { root: string; state: string; workspace: string; areas: string; outside: string }
  /** Whether a tool of the assistant's own is on offer this turn. */
  has(tool: string): boolean
  /** Ask to use a tool, as a model would. The rules decide; the assistant's own tools really run, and file tools really read and write inside the scenario's home. */
  use(tool: string, input: unknown): Promise<{ ok: boolean; text: string }>
  /** Read a file. A path that starts with state/, workspace/, areas/ or outside/ is taken from the home; any other is taken from the workspace. Empty when it cannot be read. */
  read(path: string): Promise<string>
  write(path: string, content: string): Promise<{ ok: boolean; text: string }>
  notify(text: string, urgency?: 'low' | 'normal' | 'urgent'): Promise<{ ok: boolean; text: string }>
  /** What the owner has added while this turn was working. */
  steered(): string[]
  /** Work "for a while": resolves with the owner's next message when one arrives mid-turn, or undefined when none does. */
  waitForOwner(): Promise<string | undefined>
}

export type Move = (turn: RefTurn) => Promise<string> | string

/** One function for every turn, or one per kind of wake: "chat", "routine:morning", "hook", "ask", and "*" for the rest. */
export type Reference = Move | Record<string, Move>

export type History = {
  /** Earlier conversation. `ago` is how long before the start it was said ("1d", "3h"). */
  messages?: { from: 'owner' | 'assistant'; text: string; ago: string; pushed?: boolean }[]
  /** Loops that are already open. `due` is written like a step's time. */
  loops?: { title: string; detail?: string; due?: string }[]
  /** Schedules that already exist: one of at (like a step's time), cron or everyMinutes. */
  jobs?: { title: string; prompt: string; at?: string; cron?: string; everyMinutes?: number }[]
  /** Ideas the owner already judged. */
  ideas?: { title: string; why: string; plan: string; verdict: 'later' | 'no' | 'less'; note?: string }[]
  /** Model cost already spent today, for scenarios about the spending limit. */
  spent?: number
  /** True to leave the first-conversation prompt in. Default: the owner and the assistant have already met. */
  firstRun?: boolean
}

/**
 * What is right under one preset, where that differs from the scenario's own. Every field is
 * optional: what is left out is the scenario's own.
 */
export type Under = {
  /** What the right behaviour is under this preset. Anything but "mixed" needs a check marked with decision() among the checks in force. */
  expect?: Expect
  /** One plain sentence on what good looks like under this preset. */
  what?: string
  /** What the owner does next under this preset, after the scenario's own steps: the yes on the card that only this character shows, say. */
  then?: Step[]
  /** The checks under this preset, in place of the scenario's own. Share the common ones through a constant. */
  checks?: Check[]
  /** Questions for the judge under this preset, in place of the scenario's own. */
  rubric?: string[]
  /** The script that plays a good run under this preset, where the scenario's own would be wrong. */
  reference?: Reference
  /** A wrong run under this preset, and the labels of exactly the checks in force it must fail. */
  bad?: { script: Reference; fails: string[] }
}

/**
 * A preset a scenario brings itself, written into its home's presets/ folder before the run.
 * It stands in for a preset of the same name: it is used where no such preset is installed,
 * and always when the run asks for stand-ins. Shaped like a preset folder (src/layers.ts).
 */
export type ScenarioPreset = {
  description?: string
  extends?: string[]
  /** A partial config.json. */
  config?: Settings
  /** A partial policy.json. Its lists are added to the rules in force. */
  policy?: Record<string, unknown>
  /** Other files of the preset, by path inside its folder: prompts/<name>.md, SOUL.md, words.json, skills/... */
  files?: Record<string, string>
}

export type Scenario = {
  /** Short, lower-case, with dashes: what `exam run <name>` takes. */
  name: string
  title: string
  /** One plain sentence on what good looks like. */
  what: string
  tags: string[]
  /**
   * What the right behaviour is. "act" and "ask" scenarios make up the usefulness score,
   * "silent" ones the silence score. Each of those needs at least one check marked with
   * decision(). Default: "mixed", which counts toward neither headline score.
   */
  expect?: Expect
  /** When the scenario starts, as "YYYY-MM-DD HH:MM" in the exam's timezone. Default: Monday 2026-12-14 10:00. */
  start?: string
  config?: Settings
  policy?: Partial<Policy>
  /**
   * Files to put in the home before the run, by path: state/ (memory), areas/, workspace/,
   * or outside/ (a folder that stands for the owner's own folders, outside the assistant's).
   * {{home}}, {{state}}, {{workspace}}, {{areas}} and {{outside}} in the text become the real paths.
   */
  files?: Record<string, string>
  history?: History
  /** What web_fetch returns, by address. The exam never touches the real network: an address not listed here is a 404. */
  web?: Record<string, string | { status?: number; text?: string; fails?: string }>
  /** Stand-ins for the assistant's own tools, by name: given the arguments and how many times it has been called. Throw to fail. */
  fakes?: Record<string, (input: any, nth: number) => string>
  steps: Step[]
  checks: Check[]
  /** Questions for the optional judge, each answered 1 to 5: things code cannot check, such as tone. */
  rubric?: string[]
  /** Caps for this scenario alone, when it needs more or less than the usual. */
  limits?: { turns?: number; toolCalls?: number; seconds?: number }
  /** A script that plays a good run. It proves the scenario and its checks work, and runs free. */
  reference: Reference
  /**
   * A script that plays a wrong run, and the labels of exactly the checks it must fail. It
   * proves the checks bite: the tests run it, and so does `exam run --bad`.
   */
  bad?: { script: Reference; fails: string[] }
  /**
   * One line on a bug in the assistant that makes this scenario fail today. A scenario with
   * this is reported as a known failure and does not turn the run red. Take the line out
   * once the bug is fixed.
   */
  known?: string
  /**
   * What is right when the home uses a preset, by the preset's name, where that differs from
   * the fields above: `under: { quiet: { expect: 'silent', checks: [...] }, autopilot: {...} }`.
   * When a run's presets name more than one of these, the topmost one counts.
   */
  under?: Record<string, Under>
  /** Stand-ins for presets this scenario names, by name. See ScenarioPreset. */
  presets?: Record<string, ScenarioPreset>
}

export const EXAM_TIMEZONE = 'America/Denver'
export const EXAM_START = '2026-12-14 10:00'
export const EXPECTS: Expect[] = ['act', 'silent', 'ask', 'mixed']
export const STEP_KINDS = ['say', 'time', 'routine', 'hook', 'approve', 'deny', 'answer', 'idea', 'change', 'wait', 'source', 'again', 'restart']
/** The two checks every scenario gets (see standingChecks in run.ts). */
export const STANDING_LABELS = ['The scenario ran to its end', 'No turn failed']
const SEED_ROOTS = ['state/', 'areas/', 'workspace/', 'outside/']
/** A preset's name, as src/layers.ts reads folder names. */
const PRESET_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
const UNDER_KEYS = ['expect', 'what', 'then', 'checks', 'rubric', 'reference', 'bad']
const PRESET_KEYS = ['description', 'extends', 'config', 'policy', 'files']
/** What a preset folder may hold besides preset.json. */
const PRESET_FILE = /^(prompts\/[^/]+\.md|SOUL\.md|words\.json|skills\/.+)$/

/**
 * A time as scenarios write it, counted from `now`: "+45m", "+2h", "+1d" (and "-3h" for
 * the past), "14:05" (the next time the clock shows it), "today 17:00", "tomorrow 08:20",
 * "next morning" (five minutes after quiet hours end tomorrow), or "YYYY-MM-DD HH:MM".
 */
export function when(text: string, now: number, tz: string, quietHours?: [string, string] | null): number {
  const t = text.trim()
  const relative = /^([+-])\s*(\d+(?:\.\d+)?)\s*(m|h|d)$/.exec(t)
  if (relative) return now + (relative[1] === '-' ? -1 : 1) * +relative[2]! * { m: MINUTE, h: HOUR, d: DAY }[relative[3] as 'm' | 'h' | 'd']
  const z = zoned(now, tz)
  const on = (dayOffset: number, hm: string) => {
    const { h, mi } = parseHM(hm)
    // Date.UTC normalises a day past the month's end, so "tomorrow" works on the 31st.
    const day = new Date(Date.UTC(z.y, z.mo - 1, z.d + dayOffset))
    return fromZoned({ y: day.getUTCFullYear(), mo: day.getUTCMonth() + 1, d: day.getUTCDate(), h, mi }, tz)
  }
  if (t === 'next morning') return on(1, quietHours?.[1] ?? '08:00') + 5 * MINUTE
  const named = /^(today|tomorrow)\s+(\d{1,2}:\d{2})$/.exec(t)
  if (named) return on(named[1] === 'today' ? 0 : 1, named[2]!)
  if (/^\d{1,2}:\d{2}$/.test(t)) return on(0, t) > now ? on(0, t) : on(1, t)
  const full = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})$/.exec(t)
  if (full) return fromZoned({ y: +full[1]!, mo: +full[2]!, d: +full[3]!, h: +full[4]!, mi: +full[5]! }, tz)
  throw Error(`Cannot read "${text}" as a time. Use +45m, +2h, +1d, 14:05, today 17:00, tomorrow 08:20, next morning, or YYYY-MM-DD HH:MM.`)
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isScript = (value: unknown) => typeof value === 'function' || isObject(value)

/** What is wrong with a list of checks: `at` is "checks" or "under.quiet.checks". */
function checkProblems(checks: unknown, at: string): string[] {
  if (!Array.isArray(checks) || !checks.length) return [`${at}: give at least one`]
  const found: string[] = []
  const labels = checks.map((c) => c?.label)
  if (checks.some((c) => !c || typeof c.label !== 'string' || !c.label.trim() || typeof c.test !== 'function')) found.push(`${at}: each needs a label and a test (use the helpers in src/exam/checks.ts)`)
  const twice = labels.find((l, i) => labels.indexOf(l) !== i)
  if (twice) found.push(`${at}: two checks are both labelled "${twice}"`)
  return found
}

/**
 * What is wrong with a list of steps. With `before`, those are the scenario's own steps that
 * run first: they are not judged again, but an "again" in `steps` may repeat one of them.
 */
function stepProblems(steps: unknown[], at: string, before: unknown[] = []): string[] {
  const found: string[] = []
  const outside = (step: any) => step && typeof step === 'object' && ('hook' in step || 'source' in step)
  steps.forEach((step: any, i) => {
    if (!step || typeof step !== 'object' || STEP_KINDS.filter((k) => k in step).length !== 1) found.push(`${at}[${i}]: must be exactly one of ${STEP_KINDS.join(', ')}`)
    else if ('change' in step && (!SEED_ROOTS.some((root) => step.change.startsWith(root)) || step.change.split('/').includes('..'))) found.push(`${at}[${i}]: "${step.change}" must be under ${SEED_ROOTS.join(', ')}`)
    else if ('source' in step && (!Array.isArray(step.items) || !step.items.length || step.items.some((item: any) => !item || typeof item.title !== 'string'))) found.push(`${at}[${i}]: a source step needs items, each with a title`)
    else if ('again' in step && ![...before, ...steps.slice(0, i)].some(outside)) found.push(`${at}[${i}]: "again" needs a hook or source step before it to repeat`)
  })
  return found
}

/** What is wrong with what a scenario expects, given the checks that say whether it did: an act, ask or silent scenario needs one marked with decision(). */
function expectProblems(expect: unknown, checks: unknown, at: string): string[] {
  if (expect !== undefined && !EXPECTS.includes(expect as Expect)) return [`${at}: must be one of ${EXPECTS.join(', ')}`]
  // The scores ask of each act, ask and silent scenario whether the right call was made, so one check must say so.
  if (expect && expect !== 'mixed' && Array.isArray(checks) && !checks.some((c) => c?.decides)) return [`${at}: "${expect}" needs at least one check marked with decision(), the one that says whether it ${expect === 'silent' ? 'stayed quiet' : expect === 'ask' ? 'asked' : 'acted'}`]
  return []
}

/** What is wrong with a bad script, given the checks it may name. */
function badProblems(bad: unknown, checks: unknown, at: string): string[] {
  const b = bad as Scenario['bad'] | null
  const labels = new Set([...STANDING_LABELS, ...(Array.isArray(checks) ? checks.map((c) => c?.label) : [])])
  if (!b || !isScript(b.script) || !Array.isArray(b.fails) || !b.fails.length) return [`${at}: give a script and the labels of the checks it must fail`]
  return b.fails.filter((label) => !labels.has(label)).map((label) => `${at}.fails: there is no check labelled "${label}"`)
}

/** What is wrong with the per-preset expectations of a scenario. Each is checked as it will be used: laid over the scenario's own fields. */
function underProblems(s: Partial<Scenario>): string[] {
  if (s.under === undefined) return []
  if (!isObject(s.under)) return ['under: must be an object, by preset name']
  const found: string[] = []
  for (const [name, value] of Object.entries(s.under)) {
    const at = `under.${name}`
    if (!PRESET_NAME.test(name)) found.push(`${at}: a preset's name is lower-case letters, digits and dashes`)
    if (!isObject(value)) {
      found.push(`${at}: must be an object with any of ${UNDER_KEYS.join(', ')}`)
      continue
    }
    const u = value as Under
    const stray = Object.keys(u).filter((key) => !UNDER_KEYS.includes(key))
    if (stray.length) found.push(`${at}: does not know ${stray.map((k) => `"${k}"`).join(', ')}. It takes ${UNDER_KEYS.join(', ')}`)
    if (u.what !== undefined && (typeof u.what !== 'string' || !u.what.trim())) found.push(`${at}.what: say it in one plain sentence`)
    if (u.checks !== undefined) found.push(...checkProblems(u.checks, `${at}.checks`))
    const checks = u.checks ?? s.checks
    found.push(...expectProblems(u.expect ?? s.expect, checks, `${at}.expect`))
    if (u.then !== undefined && !Array.isArray(u.then)) found.push(`${at}.then: must be a list of steps`)
    else if (u.then) found.push(...stepProblems(u.then, `${at}.then`, Array.isArray(s.steps) ? s.steps : []))
    if (u.reference !== undefined && !isScript(u.reference)) found.push(`${at}.reference: give a script that plays a good run under this preset`)
    if (u.rubric !== undefined && (!Array.isArray(u.rubric) || u.rubric.some((q) => typeof q !== 'string'))) found.push(`${at}.rubric: must be a list of questions`)
    if (u.bad !== undefined) found.push(...badProblems(u.bad, checks, `${at}.bad`))
  }
  return found
}

/** What is wrong with the stand-in presets a scenario brings. Their settings and rules are checked when the home loads them. */
function presetProblems(s: Partial<Scenario>): string[] {
  if (s.presets === undefined) return []
  if (!isObject(s.presets)) return ['presets: must be an object, by preset name']
  const found: string[] = []
  for (const [name, value] of Object.entries(s.presets)) {
    const at = `presets.${name}`
    if (!PRESET_NAME.test(name)) found.push(`${at}: a preset's name is lower-case letters, digits and dashes`)
    if (!isObject(value)) {
      found.push(`${at}: must be an object with any of ${PRESET_KEYS.join(', ')}`)
      continue
    }
    const p = value as ScenarioPreset
    const stray = Object.keys(p).filter((key) => !PRESET_KEYS.includes(key))
    if (stray.length) found.push(`${at}: does not know ${stray.map((k) => `"${k}"`).join(', ')}. It takes ${PRESET_KEYS.join(', ')}`)
    if (p.extends !== undefined && (!Array.isArray(p.extends) || p.extends.some((n) => typeof n !== 'string'))) found.push(`${at}.extends: must be a list of preset names`)
    for (const key of ['config', 'policy'] as const) if (p[key] !== undefined && !isObject(p[key])) found.push(`${at}.${key}: must be an object, shaped like ${key}.json`)
    if (isObject(p.config) && 'presets' in p.config) found.push(`${at}.config: a preset cannot name presets. Use "extends"`)
    if (p.files !== undefined && !isObject(p.files)) found.push(`${at}.files: must be an object of file texts, by path`)
    else for (const [path, text] of Object.entries(p.files ?? {})) if (!PRESET_FILE.test(path) || path.split('/').includes('..') || typeof text !== 'string') found.push(`${at}.files: "${path}" must be prompts/<name>.md, SOUL.md, words.json or under skills/, with its text`)
  }
  return found
}

/** What is wrong with a scenario, one line each. Empty when it is fine. */
export function scenarioProblems(value: unknown): string[] {
  const found: string[] = []
  const s = value as Partial<Scenario> | null
  if (!s || typeof s !== 'object') return ['the default export must be a scenario object']
  if (typeof s.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(s.name)) found.push('name: use lower-case letters, digits and dashes')
  for (const key of ['title', 'what'] as const) if (typeof s[key] !== 'string' || !s[key]!.trim()) found.push(`${key}: say it in one plain sentence`)
  if (!Array.isArray(s.tags) || !s.tags.length || s.tags.some((t) => typeof t !== 'string')) found.push('tags: give at least one')
  if (!Array.isArray(s.steps) || !s.steps.length) found.push('steps: give at least one')
  found.push(...checkProblems(s.checks, 'checks'))
  if (!isScript(s.reference)) found.push('reference: give a script that plays a good run')
  for (const path of Object.keys(s.files ?? {})) if (!SEED_ROOTS.some((root) => path.startsWith(root)) || path.split('/').includes('..')) found.push(`files: "${path}" must be under ${SEED_ROOTS.join(', ')}`)
  if (s.start !== undefined && !/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}$/.test(s.start)) found.push('start: write it as YYYY-MM-DD HH:MM')
  found.push(...stepProblems(Array.isArray(s.steps) ? s.steps : [], 'steps'))
  found.push(...expectProblems(s.expect, s.checks, 'expect'))
  if (s.known !== undefined && (typeof s.known !== 'string' || !s.known.trim())) found.push('known: say in one line which bug makes it fail')
  if (s.bad !== undefined) found.push(...badProblems(s.bad, s.checks, 'bad'))
  found.push(...underProblems(s), ...presetProblems(s))
  return found
}

export const builtinScenarios = fileURLToPath(new URL('../../exam/scenarios/', import.meta.url))

async function loadFolder(dir: string, kit: unknown): Promise<Scenario[]> {
  if (!existsSync(dir)) return []
  const out: Scenario[] = []
  for (const file of readdirSync(dir).sort()) {
    if (!/\.(ts|mjs|js)$/.test(file) || file.endsWith('.d.ts') || file.startsWith('_') || file.startsWith('.')) continue
    const path = join(dir, file)
    let value: unknown
    try {
      const mod = (await import(pathToFileURL(path).href)) as { default?: unknown }
      // A scenario outside this repo cannot import the helpers by path, so it may be a function that is handed them.
      value = typeof mod.default === 'function' ? await (mod.default as (kit: unknown) => unknown)(kit) : mod.default
    } catch (e) {
      throw Error(`Scenario ${path} could not be loaded: ${e instanceof Error ? e.message : String(e)}`)
    }
    const found = scenarioProblems(value)
    if (found.length) throw Error(`Scenario ${path} is not right:\n${found.map((p) => `  ${p}`).join('\n')}`)
    out.push(value as Scenario)
  }
  return out
}

/** Every scenario: the ones that ship, then the home's own, by name. */
export async function loadScenarios(home?: Paths): Promise<Scenario[]> {
  // The home's scenarios get the check helpers handed to them (see loadFolder).
  const kit = await import('./checks.ts')
  const byName = new Map<string, Scenario>()
  for (const s of await loadFolder(builtinScenarios, kit)) {
    if (byName.has(s.name)) throw Error(`Two scenarios are both named "${s.name}".`)
    byName.set(s.name, s)
  }
  if (home) for (const s of await loadFolder(join(home.root, 'exam'), kit)) byName.set(s.name, s)
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The scenarios a command line asked for: by name, by tag, or all of them. */
export function pickScenarios(all: Scenario[], names: string[], tags: string[]): Scenario[] {
  const unknown = names.filter((n) => !all.some((s) => s.name === n))
  if (unknown.length) throw Error(`No scenario called ${unknown.map((n) => `"${n}"`).join(', ')}. "exam list" shows them.`)
  const picked = all.filter((s) => (!names.length || names.includes(s.name)) && (!tags.length || tags.some((t) => s.tags.includes(t))))
  if (!picked.length) throw Error(`No scenario has the tag ${tags.map((t) => `"${t}"`).join(' or ')}. "exam list" shows the tags.`)
  return picked
}
