// From answers to files: what onboarding would write, the review that is shown before anything
// is saved, and the save itself, all or nothing. The dashboard (src/parts/onboarding.ts) and
// `setup` (src/cli/setup.ts) both go through here, so a screen and the terminal write the same.
//
//   currentAnswers(paths)              what this home answers now (a new home: the defaults)
//   startingAnswers(paths, answers, touched)
//                                      the answers given, and for the steps not touched yet the
//                                      answers in force with the character and level chosen
//   planOf(paths, answers)             the files as they would be, the review, and any problems
//   saveAnswers(paths, answers)        check everything, then write config.json and policy.json
//
// Only an answer that differs from what is in force is written, and a value equal to what the
// defaults and presets give is taken out of config.json rather than written into it. So running
// the onboarding again on a home starts from its own answers and keeps everything it does not ask
// about. No answer is a secret: Telegram is named by the variable that holds its token.

import { existsSync, readFileSync } from 'node:fs'
import { Type } from 'typebox'
import { checkConfig, checkPolicy, defaultConfig, type Config } from '../config.ts'
import { initHome, writeAtomic, writeSchemas, type Paths } from '../home.ts'
import { LEVELS, levelOf, labelOf } from '../cli/power.ts'
import { flatSettings } from '../layers.ts'
import { clone, getAt, isObject, same, setAt, unsetAt, type Obj } from '../cli/settings.ts'
import { registerSettings, settingsOf } from '../registry.ts'
import { KINDS, PICK_WORDS, stricter, type Draft, type View } from './actions.ts'
import { defaultGround, groundFor, homeBase, rulesWith, settingsWith, type Base, type Ground } from './ground.ts'
import { ANSWERED, STEPS, type Answers } from './steps.ts'

/** Raised when a step is added that a home that went through an older onboarding should see. */
export const ONBOARDING_VERSION = 1

registerSettings('onboarding', {
  description: 'The onboarding: the first-run questions in the dashboard\'s Welcome and in "setup". docs/onboarding.md.',
  schema: Type.Object(
    { completed: Type.Integer({ minimum: 0, maximum: 1000, description: 'The version of the onboarding this home went through: 0 if it never did. The dashboard opens Welcome by itself on a home at 0 that has not chatted yet.' }) },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { completed: 0 },
})

export const onboardingDone = (config: Config) => settingsOf<{ completed: number }>(config, 'onboarding').completed > 0

const viewOf = (g: Ground): View => ({ paths: g.paths, config: g.config, policy: g.policy })

/** Every step's answer, read from a ground. */
export function answersOf(g: Ground): Answers {
  return Object.fromEntries(ANSWERED.map((s) => [s.id, clone(s.read!(g))])) as Answers
}

/** What this home answers now. A new home answers with the defaults. */
export function currentAnswers(paths: Paths): Answers {
  return answersOf(groundFor(paths, homeBase(paths), { asIs: true }))
}

/** What a new assistant answers: for marking what differs from the defaults. */
export const defaultAnswers = (paths: Paths): Answers => answersOf(defaultGround(paths))

/**
 * The answers to start a screen from: those given for the steps in `touched`, and for the rest
 * what is in force with the character and the power level that were chosen. A step that was
 * not touched follows those two, so picking "careful" preselects "ask me first" in the table.
 */
export function startingAnswers(paths: Paths, given: Partial<Answers>, touched: string[] = []): Answers {
  const now = currentAnswers(paths)
  const presets = given.character?.presets
  const base: Base = {
    character: Array.isArray(presets) && presets.every((p) => typeof p === 'string') ? presets : now.character.presets,
    level: LEVELS.some((l) => l.id === given.power?.level) ? given.power!.level : now.power.level,
  }
  const fresh = answersOf(groundFor(paths, base))
  const out = { ...fresh, character: { presets: base.character }, power: { level: base.level } } as Answers
  for (const id of touched) if (id in given && id !== 'character' && id !== 'power') (out as Record<string, unknown>)[id] = shaped((fresh as Record<string, unknown>)[id], (given as Record<string, unknown>)[id])
  // A row of the actions table changed by hand is named "actions.<kind>": it keeps its answer, and the other rows follow the level.
  for (const id of touched) {
    const kind = /^actions\.(.+)$/.exec(id)?.[1]
    if (kind && given.actions?.[kind]) out.actions = { ...out.actions, [kind]: given.actions[kind]! }
  }
  return out
}

/**
 * An answer that came from outside this process (a request from the dashboard), kept to the shape
 * of the answer it stands for: a key of the wrong type, or one the step does not have, keeps the
 * value it had. So a step's check and write always see the types they expect.
 */
export function shaped(like: unknown, given: unknown): unknown {
  if (Array.isArray(like)) return Array.isArray(given) && given.every((v) => typeof v === 'string') ? given.map((v: string) => v.trim()).filter(Boolean) : clone(like)
  if (isObject(like)) {
    if (!isObject(given)) return clone(like)
    // The actions table: one entry per kind, each a choice.
    if (Object.values(like).every((v) => v === 'do' || v === 'ask' || v === 'never'))
      return Object.fromEntries(Object.entries(like).map(([k, v]) => [k, given[k] === 'do' || given[k] === 'ask' || given[k] === 'never' ? given[k] : v]))
    return Object.fromEntries(Object.entries(like).map(([k, v]) => [k, shaped(v, given[k])]))
  }
  if (typeof like === 'string') return typeof given === 'string' ? given.trim() : like
  if (typeof like === 'number') return typeof given === 'number' && Number.isFinite(given) ? given : typeof given === 'string' && given.trim() !== '' && Number.isFinite(Number(given)) ? Number(given) : like
  if (typeof like === 'boolean') return typeof given === 'boolean' ? given : like
  return clone(like)
}

/**
 * At full power the outside-text guard is the level itself: "guarded" is full power with it on.
 * So where the row "act after reading other people's text" was changed from what the level and
 * the character give, the level moves with it: the row is asked later, so it wins.
 */
export function settleLevel(paths: Paths, answers: Answers): Answers {
  const pick = answers.actions?.outside
  if (!pick || (answers.power.level !== 'full' && answers.power.level !== 'guarded')) return answers
  const g = groundFor(paths, { character: answers.character.presets, level: answers.power.level })
  const outside = KINDS.find((k) => k.id === 'outside')!
  if (outside.read(viewOf(g)) === pick) return answers
  return { ...answers, power: { level: pick === 'ask' ? 'guarded' : 'full' } }
}

export type ReviewItem = { step: string; label: string; title: string; lines: string[]; changed: boolean; differs: boolean }
export type Plan = {
  config: Obj
  rules: Obj
  problems: string[]
  notes: string[]
  review: ReviewItem[]
  /** What changes in each file, by setting or rule, for whoever wants the detail. */
  files: { file: string; changes: string[] }[]
  /** Nothing would change. */
  same: boolean
}

/** The files a new home starts with (initHome), so a plan for a new home is compared with what would be there anyway. */
function startingFiles(paths: Paths): { config: Obj; rules: Obj } {
  const d = defaultConfig()
  return { config: { $schema: './config.schema.json', name: d.name, owner: d.owner, timezone: d.timezone }, rules: { $schema: './policy.schema.json', allow: [], learned: [] } }
}

function readObj(file: string): Obj {
  try {
    const value = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
    return isObject(value) ? value : {}
  } catch {
    return {}
  }
}

/** The files as they would be with these answers, what the review shows, and what stops them being saved. */
export function planOf(paths: Paths, given: Answers, options: { complete?: boolean } = {}): Plan {
  const answers = settleLevel(paths, given)
  const problems: string[] = []
  const base: Base = { character: answers.character.presets, level: answers.power.level }
  const home = groundFor(paths, homeBase(paths), { asIs: true })
  for (const step of STEPS) if (step.check && step.id in answers) problems.push(...step.check((answers as Record<string, unknown>)[step.id] as never, home))
  if (problems.length) return { config: {}, rules: {}, problems, notes: [], review: [], files: [], same: true }

  const g = groundFor(paths, base)
  const start = g.fresh ? startingFiles(paths) : { config: clone(g.file), rules: clone(readObj(paths.policy)) }
  const config = g.fresh ? { ...start.config } : clone(g.file)
  if (g.presets.length) config.presets = g.presets
  else delete config.presets
  const notes: string[] = []
  const draft: Draft = {
    paths,
    config,
    rules: g.fresh ? { ...start.rules, ...clone(g.rules) } : clone(g.rules),
    notes,
    view: () => ({ paths, config: settingsWith(paths, draft.config), policy: rulesWith(paths.root, g.presets, draft.rules) }),
    put(path, value) {
      if (same(getAt(g.unsaid, path), value)) unsetAt(draft.config, path)
      else setAt(draft.config, path, clone(value))
    },
  }
  const now = answersOf(g)
  for (const step of ANSWERED) {
    if (!step.write) continue
    const answer = (answers as Record<string, unknown>)[step.id]
    if (answer === undefined || same(answer, (now as Record<string, unknown>)[step.id])) continue
    try {
      step.write(answer as never, draft, g)
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e))
    }
  }
  if (options.complete !== false) setAt(draft.config, ['settings', 'onboarding', 'completed'], ONBOARDING_VERSION)
  problems.push(...checkConfig(draft.config, paths), ...checkPolicy(draft.rules).map((p) => `policy.json: ${p}`))
  if (problems.length) return { config: draft.config, rules: draft.rules, problems, notes, review: [], files: [], same: false }

  // --- what will really be in force, said in words ---
  const view = draft.view()
  const level = levelOf(paths.root, g.presets, view.policy)
  if (level.level !== answers.power.level) notes.push(`It will be ${labelOf(level.level).toLowerCase()}, not ${labelOf(answers.power.level).toLowerCase()}: ${level.from} asks for that.`)
  for (const kind of KINDS) {
    const wanted = answers.actions[kind.id]
    const got = kind.read(view)
    if (!wanted || wanted === got) continue
    notes.push(stricter(got, wanted) ? `${kind.label}: it still ${PICK_WORDS[got]}, because the level, a preset or another answer here asks for that (commands set to ask make connected tools ask too).` : `${kind.label}: it ${PICK_WORDS[got]}, because another answer here decides it (with commands off, nothing runs as a command).`)
  }
  const defaults = defaultAnswers(paths)
  const before = currentAnswers(paths)
  const effective = { ...answers, actions: Object.fromEntries(KINDS.map((k) => [k.id, k.read(view)])) } as Answers
  const review: ReviewItem[] = ANSWERED.map((step) => {
    const answer = (effective as Record<string, unknown>)[step.id]
    return {
      step: step.id,
      label: step.label,
      title: step.title,
      lines: step.describe ? step.describe(answer as never, view, g) : [],
      changed: !same(answer, (before as Record<string, unknown>)[step.id]),
      differs: !same(answer, (defaults as Record<string, unknown>)[step.id]),
    }
  })
  const actions = review.find((r) => r.step === 'actions')
  // Each kind on its own line, marked where it differs from what a new assistant does.
  if (actions) actions.lines = KINDS.map((k) => `${k.label}: ${PICK_WORDS[effective.actions[k.id]!]}${effective.actions[k.id] !== defaults.actions[k.id] ? ' (changed)' : ''}.`)

  const changes = (from: Obj, to: Obj) => {
    const was = new Map(flatSettings(from).map((e) => [e.path, JSON.stringify(e.value)]))
    const now = new Map(flatSettings(to).map((e) => [e.path, JSON.stringify(e.value)]))
    return [...new Set([...was.keys(), ...now.keys()])].filter((path) => path !== '$schema' && was.get(path) !== now.get(path))
  }
  const files = [
    { file: 'config.json', changes: changes(start.config, draft.config).filter((p) => !p.startsWith('settings.onboarding')) },
    { file: 'policy.json', changes: changes(start.rules, draft.rules) },
  ].filter((f) => f.changes.length)
  return { config: draft.config, rules: draft.rules, problems, notes, review, files, same: !files.length }
}

/**
 * Save the answers: everything is checked first, and only then are the two files written. If the
 * second write fails, the first is put back, so a home never ends up with half the answers.
 * A new home is made first (its folders and starting files), and only once everything passed.
 */
export function saveAnswers(paths: Paths, answers: Answers): Plan & { saved: boolean } {
  const plan = planOf(paths, answers)
  if (plan.problems.length) return { ...plan, saved: false }
  if (!existsSync(paths.config)) initHome(paths)
  const before = existsSync(paths.config) ? readFileSync(paths.config, 'utf8') : undefined
  writeAtomic(paths.config, JSON.stringify(plan.config, null, 2) + '\n')
  try {
    writeAtomic(paths.policy, JSON.stringify(plan.rules, null, 2) + '\n')
  } catch (e) {
    if (before !== undefined) writeAtomic(paths.config, before)
    throw e
  }
  writeSchemas(paths)
  return { ...plan, saved: true }
}

/** One line on what it does alone, for the first conversation and the end of setup. */
export function aloneLine(view: View): string {
  const picks = Object.fromEntries(KINDS.map((k) => [k.id, k.read(view)]))
  const asks = KINDS.filter((k) => picks[k.id] === 'ask').map((k) => k.label.toLowerCase())
  const never = KINDS.filter((k) => picks[k.id] === 'never').map((k) => k.label.toLowerCase())
  if (!asks.length && !never.length) return 'It does everything by itself, with no approval cards; what it did shows under What it did, with Undo.'
  const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join('; ')} and ${items.at(-1)}` : items[0])
  return [asks.length ? `It asks you first before it will: ${list(asks)}.` : '', never.length ? `It never will: ${list(never)}.` : '', 'Everything else it does by itself.'].filter(Boolean).join(' ')
}
