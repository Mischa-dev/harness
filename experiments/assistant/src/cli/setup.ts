// "setup": the onboarding at the command line. It walks the same steps as the dashboard's
// Welcome (src/onboarding/steps.ts), in the same order and with the same words: who you two
// are, the model, what kind of assistant, how much it does by itself, what it may do alone per
// kind of action, initiative, messages, spending, where it reaches you, what it watches. Then it
// shows everything in plain words, with what differs from a new assistant marked, and writes
// nothing until that is accepted. The answers become settings and rules in src/onboarding/plan.ts,
// the same code the dashboard saves through.
//
// Every question has a flag, so it also runs with no questions at all (--yes takes every
// default, or what the home has now) from a script or a test. A flag answers its question,
// which is then not asked. On a home that exists it starts from that home's answers and keeps
// everything it does not ask about.
//
// To ask one more thing: add a step in src/onboarding/steps.ts. A `fields` step is asked field
// by field here with no change to this file; add a flag below only if a script should be able
// to answer it (put it in `given` and set it in `fromFlags`).

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Config } from '../config.ts'
import { loadConfig } from '../config.ts'
import { resolvePaths, type Paths } from '../home.ts'
import { engineNames } from '../registry.ts'
import { KINDS, PICK_WORDS, type Pick } from '../onboarding/actions.ts'
import { groundFor, homeBase } from '../onboarding/ground.ts'
import { checkModel, signInLines } from '../onboarding/model.ts'
import { currentAnswers, planOf, saveAnswers, startingAnswers, type Plan } from '../onboarding/plan.ts'
import { hhmm, STEPS, TIME, validTimezone, VARIABLE, type Answers, type Field, type Step } from '../onboarding/steps.ts'
import { flag, listOption, noStrayOptions, numberOption, option } from './args.ts'
import { signInHelp } from './doctor.ts'
import { ask, fail, io, misuse, next, out, paint, table } from './io.ts'
import { askEngine, modelState, providerOf, type EngineModels } from './models.ts'
import { labelOf, LEVELS, parsePower, powerOf } from './power.ts'
import { changeLines, presetNames, presetProblems } from './presets.ts'
import { inForce, readObject } from './settings.ts'

export type SetupDeps = {
  /** What an engine can use right now, and every model it knows of (src/cli/models.ts). */
  models(engine: string, paths: Paths, config: Config): Promise<EngineModels>
}

const realDeps: SetupDeps = { models: askEngine }

/** "23:00-08:00" or "none", as the quietHours setting. undefined when it is neither. */
export function parseQuietHours(text: string): [string, string] | null | undefined {
  if (/^(none|off|never|no)$/i.test(text.trim())) return null
  const [from, to, ...more] = text.split(/\s*(?:-|–|\bto\b)\s*/).map((t) => t.trim())
  return from && to && !more.length && TIME.test(from) && TIME.test(to) ? [from, to] : undefined
}

const PICK_KEYS: Record<string, Pick> = { d: 'do', do: 'do', 'do-it': 'do', a: 'ask', ask: 'ask', n: 'never', never: 'never' }
const YES_NO = (a: string) => (/^(y|yes|n|no)$/i.test(a) ? a[0]!.toLowerCase() === 'y' : undefined)

export async function runSetup(start: Paths, args: string[], deps: SetupDeps = realDeps): Promise<void> {
  if (process.env.AGENTOS_CONTRACT === '1') fail('Under Agent OS the deployment sets the assistant up. Change its definition there.')
  const yes = flag(args, 'yes')
  const given = {
    name: option(args, 'name'),
    owner: option(args, 'owner'),
    timezone: option(args, 'timezone'),
    power: option(args, 'power'),
    presets: listOption(args, 'preset'),
    engine: option(args, 'engine'),
    model: option(args, 'model'),
    backgroundModel: option(args, 'background-model'),
    do: listOption(args, 'do'),
    ask: listOption(args, 'ask'),
    never: listOption(args, 'never'),
    initiative: numberOption(args, 'initiative'),
    quiet: option(args, 'quiet-hours'),
    perDay: numberOption(args, 'messages-per-day'),
    dailyCost: numberOption(args, 'daily-cost'),
    monthlyCost: numberOption(args, 'monthly-cost'),
    telegramEnv: option(args, 'telegram-token-env'),
    telegramChat: option(args, 'telegram-chat'),
    noTelegram: flag(args, 'no-telegram'),
    morning: option(args, 'morning'),
    feeds: listOption(args, 'watch-feed'),
  }
  noStrayOptions(args, 'setup')

  // --- flags are checked before anything is asked -------------------------------------------------
  const levelIds = LEVELS.map((l) => l.id).join(', ')
  const power = given.power === undefined ? undefined : parsePower(given.power)
  if (given.power !== undefined && !power) misuse(`--power is one of: ${levelIds}.`)
  if (given.timezone && !validTimezone(given.timezone)) misuse(`"${given.timezone}" is not a timezone this machine knows. Use a name such as Europe/Amsterdam.`)
  const engines = engineNames()
  if (given.engine && !engines.includes(given.engine)) misuse(`There is no engine called "${given.engine}". Known: ${engines.join(', ')}.`)
  const flaggedPicks: Record<string, Pick> = {}
  for (const pick of ['do', 'ask', 'never'] as const)
    for (const id of given[pick] ?? []) {
      const kind = KINDS.find((k) => k.id === id)
      if (!kind) misuse(`--${pick} takes kinds of action: ${KINDS.map((k) => k.id).join(', ')}.`)
      if (!kind.lines[pick]) misuse(`"${id}" cannot be set to "${pick}".`)
      flaggedPicks[id] = pick
    }
  if (given.initiative !== undefined && ![1, 2, 3, 4].includes(given.initiative)) misuse('--initiative is 1, 2, 3 or 4.')
  const quietBad = 'Write quiet hours as 23:00-08:00, or "none".'
  if (given.quiet !== undefined && parseQuietHours(given.quiet) === undefined) misuse(quietBad)
  if (given.perDay !== undefined && !(Number.isInteger(given.perDay) && given.perDay >= 0)) misuse('--messages-per-day is a whole number, 0 or more.')
  for (const [key, value] of [['daily-cost', given.dailyCost], ['monthly-cost', given.monthlyCost]] as const) if (value !== undefined && !(Number.isFinite(value) && value >= 0)) misuse(`--${key} is 0 or more.`)
  // Never repeat what was typed here: if it is not a variable name, it may be the token itself.
  const notAVariable = 'That is not the name of a variable. Do not type the token itself: give the name of the environment variable that holds it, such as TELEGRAM_BOT_TOKEN.'
  if (given.telegramEnv && !VARIABLE.test(given.telegramEnv)) misuse(notAVariable)
  if (given.morning !== undefined && !/^(off|none|no)$/i.test(given.morning) && !TIME.test(given.morning)) misuse('--morning is a time such as 08:15, or "off".')
  for (const url of given.feeds ?? []) if (!/^https?:\/\/\S+$/.test(url)) misuse(`--watch-feed takes a web address (http or https), not "${url}".`)

  // --- asking -------------------------------------------------------------------------------------
  let ended = false
  /** One question. undefined means "keep what is shown": Enter, --yes, or the end of piped answers. */
  const question = async (text: string, shown = ''): Promise<string | undefined> => {
    if (yes || ended) return undefined
    const answer = await ask(`${text}${shown ? ` [${shown}]` : ''}: `)
    if (answer === undefined) {
      // At a keyboard this is Ctrl+C or Ctrl+D: stop before anything is written.
      if (io().interactive) fail('Stopped. Nothing was changed.')
      ended = true
      return undefined
    }
    return answer.trim() || undefined
  }
  /** Ask until the answer passes. With piped answers a bad one stops the setup, because the next line belongs to the next question. */
  const checked = async <T>(text: string, shown: string, read: (answer: string) => T | undefined, problem: string): Promise<T | undefined> => {
    for (;;) {
      const answer = await question(text, shown)
      if (answer === undefined) return undefined
      const value = read(answer)
      if (value !== undefined) return value
      if (!io().interactive) fail(problem)
      out(problem)
    }
  }
  const asking = () => !yes && !ended

  // --- where it lives -----------------------------------------------------------------------------
  let paths = start
  const usual = join(homedir(), '.assistant')
  if (!yes && !process.env.ASSISTANT_HOME && paths.root === usual && !existsSync(paths.config)) {
    const where = await question('Where should its home folder go? It holds the settings, the memory and the conversation', '~/.assistant')
    if (where) paths = resolvePaths(where === '~' ? homedir() : where.startsWith('~/') ? join(homedir(), where.slice(2)) : where)
  }
  const fresh = !existsSync(paths.config)
  // On a home that exists, a settings file that does not pass its check stops here with the problems.
  if (!fresh) inForce(paths)
  const fileNow = fresh ? undefined : readObject(paths.config)
  out(fresh ? `Setting up a new assistant in ${paths.root}.` : `Changing the assistant in ${paths.root}. It keeps what you do not answer.`)
  if (!yes) out(`Press Enter to keep the value in [brackets]. Nothing is saved until you have seen all of it.`)

  let answers: Answers = currentAnswers(paths)
  const touched = new Set<string>()
  /** Record an answer, and after the character or the level, show the later steps as they would be with them. */
  const answer = <K extends keyof Answers>(id: K, value: Answers[K]) => {
    answers = { ...answers, [id]: value }
    touched.add(id)
    if (id === 'character' || id === 'power') answers = startingAnswers(paths, answers, [...touched])
  }
  // Connections are picked in Welcome or the Connections view (each needs a key stored apart), so setup does not ask them.
  const steps = STEPS.filter((s) => s.id !== 'review' && s.id !== 'connect')
  const header = (step: Step) => {
    if (!asking()) return
    out(`\n${paint.bold(`${steps.indexOf(step) + 1}/${steps.length}  ${step.title}`)}\n${paint.dim(step.why)}`)
    for (const note of step.notes ?? []) out(paint.dim(note))
  }
  const step = (id: string) => STEPS.find((s) => s.id === id)!
  const fieldOf = (s: Step, id: string) => s.fields!.find((f) => f.id === id)!

  /** Ask a field of a `fields` step, in the step's own words. */
  const askField = async (field: Field, now: unknown): Promise<unknown> => {
    const label = field.hint && field.kind !== 'toggle' ? `${field.label} (${field.hint.replace(/\.$/, '')})` : field.label
    if (field.kind === 'toggle') return checked(`${field.label}? (y or n)`, now ? 'y' : 'n', YES_NO, 'Answer y or n.')
    if (field.kind === 'time') return checked(label, String(now ?? ''), (a) => (TIME.test(a) ? hhmm(a) : undefined), 'Write a time as HH:MM, such as 08:15.')
    if (field.kind === 'number') return checked(label, String(now), (a) => (a.trim() !== '' && Number.isFinite(Number(a)) && Number(a) >= (field.min ?? -Infinity) ? Number(a) : undefined), `Answer a number${field.min !== undefined ? `, ${field.min} or more` : ''}.`)
    if (field.kind === 'variable') return checked(label, String(now ?? ''), (a) => (VARIABLE.test(a) ? a : undefined), notAVariable)
    if (field.kind === 'lines') {
      const list = now as string[]
      const typed = await question(`${label}, separated by spaces`, list.join(' ') || 'none')
      return typed === undefined ? undefined : /^(none|-)$/i.test(typed) ? [] : typed.split(/[\s,]+/).filter(Boolean)
    }
    if (field.id === 'timezone') return checked(label, String(now ?? ''), (a) => (validTimezone(a) ? a : undefined), 'That is not a timezone this machine knows. Use a name such as Europe/Amsterdam or America/Denver.')
    return question(label, String(now ?? ''))
  }
  /** A `fields` step: every field not answered by a flag, in order; a field shown only under a toggle is asked only when it is on. */
  const askFields = async <K extends keyof Answers>(id: K, flags: Partial<Answers[K]> = {}) => {
    const s = step(id)
    header(s)
    const value = { ...(answers[id] as Record<string, unknown>), ...flags } as Record<string, unknown>
    const before = JSON.stringify(value)
    for (const field of s.fields ?? []) {
      if (field.id in flags) continue
      if (field.when && !value[field.when]) continue
      const got = await askField(field, value[field.id])
      if (got !== undefined) value[field.id] = got
    }
    if (JSON.stringify(value) !== before || Object.keys(flags).length) answer(id, value as Answers[K])
  }

  // --- 1. who -------------------------------------------------------------------------------------
  await askFields('who', { ...(given.name ? { name: given.name } : {}), ...(given.owner ? { owner: given.owner } : {}), ...(given.timezone ? { timezone: given.timezone } : {}) })
  const who = answers.who
  if (!validTimezone(who.timezone)) fail(`"${who.timezone}" is not a timezone this machine knows.`)

  // --- 2. the model -------------------------------------------------------------------------------
  const config = () => loadConfig({ ...paths }, { config: { ...(fileNow ?? {}) } })
  let engine = given.engine ?? answers.model.engine
  let asked: EngineModels | undefined
  const engineModels = async () => (asked ??= await deps.models(engine, paths, config()).catch((e: unknown) => ({ usable: [], error: e instanceof Error ? e.message : String(e) })))
  const modelStep = step('model')
  header(modelStep)
  if (!given.engine && engines.length > 1 && asking()) engine = (await checked(`Which engine runs the model (${engines.join(', ')})?`, engine, (a) => (engines.includes(a) ? a : undefined), `Pick one of: ${engines.join(', ')}.`)) ?? engine
  let models: string[] = []
  if (asking() && !(given.model && given.backgroundModel)) {
    const got = await engineModels()
    models = got.usable
    if (got.error) out(`Could not ask ${engine} which models it can use: ${got.error}`)
    if (!models.length) out(['', 'No model can be used yet. There are two ways to sign Pi in, and both can wait until after this setup:', ...signInLines(paths).map((l, i) => (i < 2 ? `  ${i + 1}. ${l}` : l)), ''].join('\n'))
    else out(`${engine} can use ${models.length} model${models.length === 1 ? '' : 's'} with your logins and keys.`)
  }
  /** Pick from the list by number, narrow it by typing part of a name, or type a full provider/id. */
  const chooseModel = async (text: string, now: string, keep: string): Promise<string | undefined> => {
    let list = models
    for (;;) {
      if (!asking()) return undefined
      if (list.length && list.length <= 30) out(list.map((m, i) => `  ${String(i + 1).padStart(2)}  ${m}`).join('\n'))
      else if (list.length) out(`  ${list.length} models. Type part of a name to narrow the list, such as a provider or "mini".`)
      const typed = await question(`${text}${list.length ? ' (a number, part of a name, or provider/id)' : ' (as provider/id)'}`, now || keep)
      if (typed === undefined) return undefined
      const picked = /^\d+$/.test(typed) && list.length <= 30 ? list[+typed - 1] : models.find((m) => m === typed)
      if (picked) return picked
      const narrowed = models.filter((m) => m.toLowerCase().includes(typed.toLowerCase()))
      if (narrowed.length === 1) return narrowed[0]
      if (narrowed.length > 1) {
        list = narrowed
        continue
      }
      // Not in the list, but written like a model: take the owner's word. It is checked after saving, and said there.
      if (/^[^/\s]+\/\S+$/.test(typed)) return typed
      if (!io().interactive) fail(`"${typed}" is not a model as provider/id.`)
      out(models.length ? 'Nothing in the list matches that.' : 'Write it as provider/id, or press Enter to decide later.')
    }
  }
  const chat = given.model ?? (await chooseModel(fieldOf(modelStep, 'model').label.replace(/^For/, 'Model for'), answers.model.model, 'decide later'))
  const background = given.backgroundModel ?? (await chooseModel('Model for background work: routines and checks. A cheaper one is common', answers.model.background, 'the same'))
  if (chat !== undefined || background !== undefined || engine !== answers.model.engine) answer('model', { engine, model: chat ?? answers.model.model, background: background ?? answers.model.background })

  // --- 3. what kind of assistant ------------------------------------------------------------------
  const character = step('character')
  const offered = character.choices!(groundFor(paths, homeBase(paths), { asIs: true }))
  if (given.presets) {
    const names = presetNames(given.presets)
    const found = presetProblems(paths, names, fileNow)
    if (found.length) misuse(`Nothing was changed.\n${found.join('\n')}`)
    answer('character', { presets: names.filter((n) => n !== 'careful' && n !== 'locked-down') })
    // "--preset careful" is a level; it is taken as one unless --power says otherwise.
    if (!power && names.includes('locked-down')) answer('power', { level: 'locked-down' })
    else if (!power && names.includes('careful')) answer('power', { level: 'careful' })
  } else if (asking() && offered.length) {
    header(character)
    const rows = (group: string) => offered.filter((c) => c.group === group).map((c) => [`  ${String(offered.indexOf(c) + 1).padStart(2)}`, c.id, c.whole ?? c.line])
    out(table([['   0', 'the plain one', 'No preset: the defaults, and what you answer below.'], ...rows('character')]))
    const addOns = rows('add-on')
    if (addOns.length) out(`Small ones to add to a character:\n${table(addOns)}`)
    out('Several can be stacked, with commas: each lies over the one before, and what you set yourself lies over all of them.')
    for (;;) {
      const typed = await question('Which (numbers or names)', answers.character.presets.join(', ') || 'the plain one')
      if (typed === undefined) break
      const names = presetNames(typed.split(/[\s,]+/).filter(Boolean).map((word) => (/^\d+$/.test(word) ? (word === '0' ? 'none' : (offered[+word - 1]?.id ?? word)) : word)))
      const found = presetProblems(paths, names, fileNow)
      if (!found.length) {
        answer('character', { presets: names })
        break
      }
      // With piped answers the next line belongs to the next question, so a bad one stops the setup.
      if (!io().interactive) fail(`Nothing was changed.\n${found.join('\n')}`)
      out(found.join('\n'))
    }
  }
  if (touched.has('character')) out(answers.character.presets.length ? `Built from ${answers.character.presets.join(', then ')}:\n${changeLines(paths.root, answers.character.presets).join('\n')}` : 'The plain one: no preset.')

  // --- 4. how much it does by itself --------------------------------------------------------------
  const powerStep = step('power')
  if (power) answer('power', { level: power })
  else if (asking()) {
    header(powerStep)
    out(LEVELS.map((l, i) => `  ${i + 1}  ${l.label}. ${l.line}`).join('\n'))
    const level = await checked('Power (a number or a name)', answers.power.level, parsePower, `Answer 1 to 4, or one of: ${levelIds}.`)
    if (level) answer('power', { level })
  }

  // --- 5. what it may do alone --------------------------------------------------------------------
  if (Object.keys(flaggedPicks).length) {
    answers = { ...answers, actions: { ...answers.actions, ...flaggedPicks } }
    for (const id of Object.keys(flaggedPicks)) touched.add(`actions.${id}`)
  }
  if (asking()) {
    header(step('actions'))
    const drawTable = () => out(table(KINDS.map((k, i) => [`  ${String(i + 1).padStart(2)}`, k.label, PICK_WORDS[answers.actions[k.id]!]])))
    drawTable()
    const which = await question('Change any? Their numbers, such as "5 6", or Enter to keep them all', '')
    for (const word of which?.split(/[\s,]+/).filter(Boolean) ?? []) {
      const kind = KINDS[+word - 1] ?? KINDS.find((k) => k.id === word)
      if (!kind) {
        if (!io().interactive) fail(`There is no kind of action numbered "${word}".`)
        out(`There is no kind of action numbered "${word}".`)
        continue
      }
      const offers = (['do', 'ask', 'never'] as const).filter((p) => kind.lines[p])
      out(offers.map((p) => `    ${p === 'do' ? 'd' : p === 'ask' ? 'a' : 'n'}  ${p === 'do' ? 'do it' : p === 'ask' ? 'ask me first' : 'never'}: ${kind.lines[p]}`).join('\n'))
      const keys = offers.map((p) => (p === 'do' ? 'd' : p === 'ask' ? 'a' : 'n')).join(', ')
      const pick = await checked(`${kind.label} (${keys})`, answers.actions[kind.id] === 'do' ? 'd' : answers.actions[kind.id] === 'ask' ? 'a' : 'n', (a) => {
        const p = PICK_KEYS[a.toLowerCase()]
        return p && kind.lines[p] ? p : undefined
      }, `Answer ${keys}.`)
      if (pick) {
        answers = { ...answers, actions: { ...answers.actions, [kind.id]: pick } }
        touched.add(`actions.${kind.id}`)
      }
    }
  }

  // --- 6. initiative ------------------------------------------------------------------------------
  if (given.initiative !== undefined) answer('initiative', { level: given.initiative })
  else if (asking()) {
    const s = step('initiative')
    header(s)
    out(s.choices!(groundFor(paths, homeBase(paths), { asIs: true })).map((c) => `  ${c.id}  ${c.label}. ${c.line}${c.example ? `\n     ${paint.dim(`For example: ${c.example}`)}` : ''}`).join('\n'))
    const level = await checked('Initiative', String(answers.initiative.level), (a) => ([1, 2, 3, 4].includes(Number(a)) ? Number(a) : undefined), 'Answer 1, 2, 3 or 4.')
    if (level !== undefined) answer('initiative', { level })
  }

  // --- 7 to 10. messages, spending, reaching you, watching -----------------------------------------
  const quiet = given.quiet === undefined ? undefined : parseQuietHours(given.quiet)
  await askFields('quiet', { ...(quiet !== undefined ? (quiet ? { quiet: true, from: quiet[0], to: quiet[1] } : { quiet: false }) : {}), ...(given.perDay !== undefined ? { perDay: given.perDay } : {}) })
  await askFields('budget', { ...(given.dailyCost !== undefined ? { daily: given.dailyCost } : {}), ...(given.monthlyCost !== undefined ? { monthly: given.monthlyCost } : {}) })
  const telegram = given.noTelegram ? { telegram: false } : given.telegramEnv || given.telegramChat ? { telegram: true, ...(given.telegramEnv ? { tokenEnv: given.telegramEnv } : {}), ...(given.telegramChat ? { chatId: given.telegramChat } : {}) } : {}
  const morning = given.morning === undefined ? {} : /^(off|none|no)$/i.test(given.morning) ? { brief: false } : { brief: true, briefAt: hhmm(given.morning) }
  await askFields('reach', { ...telegram, ...morning })
  await askFields('watch', given.feeds ? { feeds: [...new Set([...answers.watch.feeds, ...given.feeds])] } : {})

  // --- the review: nothing is written before it is accepted ----------------------------------------
  answers = startingAnswers(paths, answers, [...touched])
  const plan = planOf(paths, answers)
  if (plan.problems.length) fail(`Nothing was changed, because:\n${plan.problems.map((p) => `  ${p}`).join('\n')}`)
  out(`\n${paint.bold(step('review').title)}${asking() ? `\n${paint.dim(step('review').why)}` : ''}`)
  for (const line of reviewLines(plan)) out(line)
  for (const note of plan.notes) out(paint.yellow(note))
  if (asking()) {
    const save = await checked('Save this? (y or n)', 'y', YES_NO, 'Answer y or n.')
    if (save === false) {
      out('Nothing was changed. Run setup again whenever you like.')
      return
    }
  }

  // --- save ---------------------------------------------------------------------------------------
  const saved = saveAnswers(paths, answers)
  if (!saved.saved) fail(`Not saved, because:\n${saved.problems.map((p) => `  ${p}`).join('\n')}`)
  const after = inForce(paths)
  const notes: string[] = []
  const powerAfter = powerOf(paths, after.presets)
  for (const [path, value] of [[['name'], who.name], [['timezone'], who.timezone], [['initiative'], answers.initiative.level]] as const) {
    const now = path.reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], after)
    if (touched.has(path[0] === 'initiative' ? 'initiative' : 'who') && now !== value) notes.push(`${path.join('.')} is still ${JSON.stringify(now)}: config.local.json or ASSISTANT_CONFIG sets it over config.json.`)
  }
  const telegramOn = Object.values(after.channels).find((c) => c.kind === 'telegram') as { tokenEnv?: string } | undefined
  if (answers.reach.telegram && telegramOn?.tokenEnv && !process.env[telegramOn.tokenEnv]) notes.push(`Telegram needs the bot token in ${telegramOn.tokenEnv}. Store it with: ${next(paths, `keys set ${telegramOn.tokenEnv}`)}`)
  if (answers.reach.telegram && !telegramOn) notes.push(`Telegram is not switched on yet, because it needs your chat id. Add it with: ${next(paths, 'setup --telegram-chat <id>')}`)

  // --- can the models that were named be used? ----------------------------------------------------
  // The files passing their check says nothing about the model: only the engine knows whether it exists
  // and whether a login or key for it is here. Asked for every model named in this run.
  const named = [...new Set([chat, background].filter((m): m is string => !!m))]
  /** Set when the assistant cannot answer yet, with what to do about it. */
  let blocked: string | undefined
  if (named.length) {
    const got = await engineModels()
    for (const model of named) {
      const state = modelState(model, got)
      if (state === 'unknown') notes.push((blocked = `${engine} does not know the model "${model}". It is saved as you typed it, and turns that use it will fail until it is changed. The ones it knows: ${next(paths, `models ${model.split('/').pop()!.split(/[-.:]/)[0]}`)}`))
      else if (state === 'no-login') notes.push((blocked ??= `"${model}" cannot be used yet: there is no login or API key for ${providerOf(model)}. ${signInHelp(paths)}`))
      else if (state === 'unchecked') notes.push(`Could not ask ${engine} whether "${model}" can be used: ${got.error}`)
    }
  } else if (!after.profiles.main?.model && (yes || ended || !models.length)) {
    const check = await checkModel(paths, after, async () => engineModels())
    if (!check.ready && !check.status.startsWith('Could not')) notes.push((blocked = `${engine} has no login or API key yet, so it cannot answer. ${signInHelp(paths)}`))
  }

  // --- say what happened and what is next ---------------------------------------------------------
  out()
  if (fresh) out(`Created ${paths.root}.`)
  const changes = saved.files.flatMap((f) => f.changes)
  out(changes.length ? `Set: ${changes.join(', ')}.` : fresh ? 'Everything is on its default.' : 'Nothing was changed.')
  out(`Power: ${labelOf(powerAfter.level).toLowerCase()}.`)
  out(`The settings and rules files pass their check.${blocked ? ' The model does not: see below.' : ''}`)
  for (const note of notes) out(paint.yellow(note))
  // Commands find this home by themselves when it is the usual one or ASSISTANT_HOME names it.
  const elsewhere = paths.root !== resolvePaths().root
  out(
    [
      '',
      blocked ? `Once the model is sorted out, start ${after.name}:` : `Start ${after.name}:`,
      `  ${next(paths, 'start')}`,
      '',
      `The dashboard is at http://${after.host}:${after.port}/ once it runs. It needs a key: "start" prints the link that signs you in, and so does "${next(paths, 'open')}". Its first message is a short hello: it asks a few things about you and says what it will do alone.`,
      '',
      'Also useful:',
      table([
        [`  ${next(paths, 'setup')}`, 'go through these questions again; it starts from your answers'],
        [`  ${next(paths, 'doctor')}`, 'check the models, keys, channels, presets and extensions'],
        [`  ${next(paths, 'service install')}`, 'keep it running in the background'],
        [`  ${next(paths, 'chat')}`, 'talk to it from this terminal'],
      ]),
      ...(elsewhere ? ['', `This home is not the usual ~/.assistant. Instead of adding --home each time, you can set ASSISTANT_HOME=${paths.root} in your shell profile.`] : []),
    ].join('\n'),
  )
}

/** The review as lines: a mark where it differs from a new assistant, the step's short name, and its words. */
export function reviewLines(plan: Plan): string[] {
  const width = Math.max(...plan.review.map((r) => r.label.length))
  const lines = plan.review.flatMap((r) => {
    const mark = r.differs ? paint.cyan('*') : ' '
    const [first = '', ...rest] = r.lines
    return [`${mark} ${r.label.padEnd(width)}  ${first}`, ...rest.map((l) => `  ${' '.repeat(width)}  ${l}`)]
  })
  return [...lines, paint.dim('* differs from a new assistant')]
}
