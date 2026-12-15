// The first run: a short conversation that makes the home folder and writes the few settings
// most people change. Every question has a flag, so it also runs with no questions at all
// (--yes) from a script or a test. On a home that exists it shows what is set now and
// changes only what is answered.
//
// The first question after the folder is how much it may do by itself (src/cli/power.ts): full
// power, the default; full power without the outside-text guard; careful; locked down. It is
// written as the presets "careful" or "locked-down" and one rule value, never as a setting of
// its own. The next is what kind of assistant this is for: the presets that are installed
// (src/layers.ts), each a whole character or a small piece to stack on one. What is chosen
// there decides the values the later questions show in their brackets.
//
// To ask about one more setting: add a flag and a question in runSetup, and push the answer
// onto `wanted` with the setting's path. The saving, the check and the summary need no change.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultPolicy, layered, loadConfig, loadPolicy, type Config } from '../config.ts'
import { initHome, resolvePaths, updatePolicyFile, writeSchemas, type Paths } from '../home.ts'
import { engineNames } from '../registry.ts'
import { flag, listOption, noStrayOptions, numberOption, option } from './args.ts'
import { signInHelp } from './doctor.ts'
import { envFile } from './envfile.ts'
import { ask, fail, io, misuse, next, out, paint, table } from './io.ts'
import { askEngine, modelState, providerOf, type EngineModels } from './models.ts'
import { labelOf, LEVELS, levelOf, parsePower, policyFor, powerOf, presetsFor, type Power } from './power.ts'
import { changeLines, installed, presetNames, presetProblems } from './presets.ts'
import { changeConfig, fullDefaults, getAt, inForce, inForceWith, presetLayers, readObject, same, setAt, showPath, unsetAt } from './settings.ts'

export type SetupDeps = {
  /** What an engine can use right now, and every model it knows of (src/cli/models.ts). */
  models(engine: string, paths: Paths, config: Config): Promise<EngineModels>
}

const realDeps: SetupDeps = { models: askEngine }

const INITIATIVE = [
  '1  Only answers. It never proposes or starts work on its own.',
  '2  Also proposes work, and waits for your yes.',
  '3  Also does work it is sure you want, then tells you. Proposes what is costly or a matter of taste.',
  '4  Acts on its own judgement wherever it may, and reports afterwards.',
]

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/

const validTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** "23:00-08:00" or "none", as the quietHours setting. undefined when it is neither. */
export function parseQuietHours(text: string): [string, string] | null | undefined {
  if (/^(none|off|never|no)$/i.test(text.trim())) return null
  const [from, to, ...more] = text.split(/\s*(?:-|–|\bto\b)\s*/).map((t) => t.trim())
  return from && to && !more.length && TIME.test(from) && TIME.test(to) ? [from, to] : undefined
}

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
    telegramEnv: option(args, 'telegram-token-env'),
    telegramChat: option(args, 'telegram-chat'),
    noTelegram: flag(args, 'no-telegram'),
    quiet: option(args, 'quiet-hours'),
    initiative: numberOption(args, 'initiative'),
    dailyCost: numberOption(args, 'daily-cost'),
    monthlyCost: numberOption(args, 'monthly-cost'),
  }
  noStrayOptions(args, 'setup')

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

  // --- where it lives -----------------------------------------------------------------------------
  let paths = start
  const usual = join(homedir(), '.assistant')
  if (!yes && !process.env.ASSISTANT_HOME && paths.root === usual && !existsSync(paths.config)) {
    const where = await question('Where should its home folder go? It holds the settings, the memory and the conversation', '~/.assistant')
    if (where) paths = resolvePaths(where === '~' ? homedir() : where.startsWith('~/') ? join(homedir(), where.slice(2)) : where)
  }
  const fresh = !existsSync(paths.config)
  const defaults = fullDefaults()
  // On a home that exists, a settings file that does not pass its check stops here with the problems.
  let before: Config = fresh ? defaults : inForce(paths)
  const fileNow = fresh ? undefined : readObject(paths.config)
  out(fresh ? `Setting up a new assistant in ${paths.root}.` : `Changing the assistant in ${paths.root}. It keeps what you do not answer.`)
  if (!yes) out(`Press Enter to keep the value in [brackets].\n`)

  // --- how much it may do by itself ---------------------------------------------------------------
  // Asked first, because it decides more than any other answer.
  const powerWords = LEVELS.map((l) => l.id).join(', ')
  if (given.power !== undefined && !parsePower(given.power)) misuse(`--power is one of: ${powerWords}.`)
  const powerNow = levelOf(paths.root, before.presets, fresh ? defaultPolicy() : loadPolicy(paths))
  if (given.power === undefined && !yes) out(`How much should it do by itself?\n${LEVELS.map((l, i) => `  ${i + 1}  ${l.label}. ${l.line}`).join('\n')}`)
  /** The level answered. undefined keeps the one the home has. */
  const power: Power | undefined = given.power !== undefined ? parsePower(given.power) : await checked('Power (a number or a name)', powerNow.level, parsePower, `Answer 1 to 4, or one of: ${powerWords}.`)
  if (power && !yes && given.power === undefined) out()

  // --- what kind of assistant ---------------------------------------------------------------------
  // A preset is a whole character (or a small piece to stack on one). It comes first because it
  // decides what every later question shows as the value to keep.
  /** The presets to build on, when that was answered. undefined keeps the ones the home has. */
  let presets: string[] | undefined
  if (given.presets) {
    presets = presetNames(given.presets)
    const found = presetProblems(paths, presets, fileNow)
    if (found.length) misuse(`Nothing was changed.\n${found.join('\n')}`)
  } else {
    // A preset whose own file is broken is not offered. "doctor" says what is wrong with it.
    const choices = installed(paths.root).filter((p) => !p.problems.length)
    if (!yes && choices.length) {
      out(`What kind of assistant do you want? Each of these is a preset: settings, rules, words and a character in one.\n${table([['   0', 'the plain one', 'No preset: the defaults, and what you answer below.'], ...choices.map((p, i) => [`  ${String(i + 1).padStart(2)}`, p.name, p.description || ''])])}`)
      out('Several can be stacked, with commas: each lies over the one before, and what you set yourself lies over all of them.')
      for (;;) {
        const answer = await question('Which (numbers or names)', before.presets.join(', ') || 'the plain one')
        if (answer === undefined) break
        const names = presetNames(answer.split(/[\s,]+/).filter(Boolean).map((word) => (/^\d+$/.test(word) ? (word === '0' ? 'none' : (choices[+word - 1]?.name ?? word)) : word)))
        const found = presetProblems(paths, names, fileNow)
        if (!found.length) {
          presets = names
          break
        }
        // With piped answers the next line belongs to the next question, so a bad one stops the setup.
        if (!io().interactive) fail(`Nothing was changed.\n${found.join('\n')}`)
        out(found.join('\n'))
      }
    }
  }
  // The level is written as presets: "careful" or "locked-down" first, under the character.
  if (power) {
    const base = presets ?? before.presets
    const withLevel = presetsFor(paths.root, power, base)
    if (!same(withLevel, base)) {
      const found = presetProblems(paths, withLevel, fileNow)
      if (found.length) fail(`Nothing was changed.\n${found.join('\n')}`)
      presets = withLevel
    }
  }
  if (presets) {
    out(presets.length ? `Built from ${presets.join(', then ')}:\n${changeLines(paths.root, presets).join('\n')}` : 'The plain one: no preset.')
    if (!yes) out()
    // From here on "what is set now" means: with these presets under the home's own settings.
    if (!same(presets, before.presets)) before = inForceWith(paths, { ...(fileNow ?? {}), presets })
  }

  /** What was answered: a setting's path, its new value, and what to call it in the summary. */
  const wanted: { parts: string[]; value: unknown }[] = []
  const want = (path: string[], value: unknown) => void wanted.push({ parts: path, value })
  const notes: string[] = []

  // --- who ----------------------------------------------------------------------------------------
  const name = given.name ?? (await question('What should the assistant be called?', before.name))
  if (name) want(['name'], name)
  const owner = given.owner ?? (await question('What should it call you?', before.owner))
  if (owner) want(['owner'], owner)
  if (given.timezone && !validTimezone(given.timezone)) misuse(`"${given.timezone}" is not a timezone this machine knows. Use a name such as Europe/Amsterdam.`)
  const timezone = given.timezone ?? (await checked(fresh ? 'Your timezone (this machine says so)' : 'Your timezone', before.timezone, (a) => (validTimezone(a) ? a : undefined), 'That is not a timezone this machine knows. Use a name such as Europe/Amsterdam or America/Denver.'))
  if (timezone) want(['timezone'], timezone)

  // --- which model --------------------------------------------------------------------------------
  const engines = engineNames()
  if (given.engine && !engines.includes(given.engine)) misuse(`There is no engine called "${given.engine}". Known: ${engines.join(', ')}.`)
  const mainNow = before.profiles.main ?? { use: 'pi' }
  let engine = given.engine ?? mainNow.use
  if (!given.engine && engines.length > 1) engine = (await checked(`Which engine runs the model (${engines.join(', ')})?`, engine, (a) => (engines.includes(a) ? a : undefined), `Pick one of: ${engines.join(', ')}.`)) ?? engine
  if (engine !== mainNow.use) want(['profiles', 'main', 'use'], engine)

  let models: string[] = []
  /** What the engine said about its models, asked once: for the list to choose from, and to check what was chosen. */
  let asked: EngineModels | undefined
  const engineModels = async () => (asked ??= await deps.models(engine, paths, before).catch((e: unknown) => ({ usable: [], error: e instanceof Error ? e.message : String(e) })))
  const choosing = !yes && !ended && !(given.model && given.backgroundModel)
  if (choosing) {
    const got = await engineModels()
    models = got.usable
    if (got.error) out(`Could not ask ${engine} which models it can use: ${got.error}`)
    if (!models.length) {
      const checkout = fileURLToPath(new URL('../../', import.meta.url))
      out(
        [
          '',
          'No model can be used yet. There are two ways to sign Pi in, and both can wait until after this setup:',
          `  1. Your ChatGPT/Codex login: run "npx pi" in ${checkout}, type /login and pick it.`,
          `  2. An API key in an environment variable, such as OPENAI_API_KEY. Keep it in ${envFile(paths)}: ${next(paths, 'keys set OPENAI_API_KEY')}`,
          `Afterwards "${next(paths, 'models')}" lists what it can use.`,
          '',
        ].join('\n'),
      )
    } else out(`\n${engine} can use ${models.length} model${models.length === 1 ? '' : 's'} with your logins and keys.`)
  }
  /** Pick from the list by number, narrow it by typing part of a name, or type a full provider/id. */
  const chooseModel = async (text: string, now: string | undefined, keep: string): Promise<string | undefined> => {
    let list = models
    for (;;) {
      if (list.length && list.length <= 30) out(list.map((m, i) => `  ${String(i + 1).padStart(2)}  ${m}`).join('\n'))
      else if (list.length) out(`  ${list.length} models. Type part of a name to narrow the list, such as a provider or "mini".`)
      const answer = await question(`${text}${list.length ? ' (a number, part of a name, or provider/id)' : ' (as provider/id)'}`, now ?? keep)
      if (answer === undefined) return undefined
      const picked = /^\d+$/.test(answer) && list.length <= 30 ? list[+answer - 1] : models.find((m) => m === answer)
      if (picked) return picked
      const narrowed = models.filter((m) => m.toLowerCase().includes(answer.toLowerCase()))
      if (narrowed.length === 1) return narrowed[0]
      if (narrowed.length > 1) {
        list = narrowed
        continue
      }
      // Not in the list, but written like a model: take the owner's word. It is checked before the summary, and said there.
      if (/^[^/\s]+\/\S+$/.test(answer)) return answer
      if (!io().interactive) fail(`"${answer}" is not a model as provider/id.`)
      out(models.length ? 'Nothing in the list matches that.' : 'Write it as provider/id, or press Enter to decide later.')
    }
  }
  const chat = given.model ?? (await chooseModel('Model for talking with you', mainNow.model, 'decide later'))
  if (chat) want(['profiles', 'main', 'model'], chat)
  const backgroundProfile = before.lanes.background?.profile ?? 'main'
  const backgroundNow = before.profiles[backgroundProfile]?.model
  const background = given.backgroundModel ?? (await chooseModel('Model for background work: routines and checks. A cheaper one is common', backgroundProfile === 'main' ? undefined : backgroundNow, 'the same'))
  if (background) {
    if (background === (chat ?? mainNow.model)) want(['lanes', 'background', 'profile'], 'main')
    else {
      want(['profiles', 'background', 'use'], engine)
      want(['profiles', 'background', 'model'], background)
      want(['lanes', 'background', 'profile'], 'background')
    }
  }

  // --- Telegram -----------------------------------------------------------------------------------
  const telegramNow = Object.entries(before.channels).find(([, c]) => c.kind === 'telegram')
  const channel = telegramNow?.[0] ?? 'telegram'
  const channelNow = (telegramNow?.[1] ?? {}) as { tokenEnv?: string; chatId?: string | number }
  // Never repeat what was typed here: if it is not a variable name, it may be the token itself.
  const notAVariable = 'That is not the name of a variable. Do not type the token itself: give the name of the environment variable that holds it, such as TELEGRAM_BOT_TOKEN.'
  if (given.telegramEnv && !VARIABLE.test(given.telegramEnv)) misuse(notAVariable)
  let tokenEnv = given.telegramEnv
  let chatId = given.telegramChat
  const flagged = !!(given.telegramEnv || given.telegramChat)
  if (!given.noTelegram && !flagged) {
    const wants = await checked('Also reach it from Telegram? (y or n)', telegramNow ? 'y' : 'n', (a) => (/^(y|yes|n|no)$/i.test(a) ? a[0]!.toLowerCase() : undefined), 'Answer y or n.')
    if (wants === 'y' || (wants === undefined && telegramNow && !yes && !ended)) {
      tokenEnv = await checked('Name of the environment variable that holds the bot token (the name, never the token)', channelNow.tokenEnv ?? 'TELEGRAM_BOT_TOKEN', (a) => (VARIABLE.test(a) ? a : undefined), notAVariable)
      tokenEnv ??= channelNow.tokenEnv ?? 'TELEGRAM_BOT_TOKEN'
      chatId = await question('Your Telegram chat id: the only chat it listens to', channelNow.chatId === undefined ? '' : String(channelNow.chatId))
    }
  }
  if (tokenEnv || chatId) {
    if (chatId === undefined && channelNow.chatId === undefined) notes.push(`Telegram is not switched on yet, because it needs your chat id. Add it with: ${next(paths, 'setup --telegram-chat <id>')}`)
    else {
      const env = tokenEnv ?? channelNow.tokenEnv ?? 'TELEGRAM_BOT_TOKEN'
      want(['channels', channel, 'kind'], 'telegram')
      want(['channels', channel, 'tokenEnv'], env)
      if (chatId !== undefined) want(['channels', channel, 'chatId'], chatId)
      if (!process.env[env]) notes.push(`Telegram needs the bot token in ${env}. Store it with: ${next(paths, `keys set ${env}`)}`)
    }
  }

  // --- when and how much --------------------------------------------------------------------------
  const quietBad = 'Write quiet hours as 23:00-08:00, or "none".'
  if (given.quiet !== undefined && parseQuietHours(given.quiet) === undefined) misuse(quietBad)
  const quiet = given.quiet !== undefined ? parseQuietHours(given.quiet) : await checked('Quiet hours, when messages you did not ask for wait until morning (or "none")', before.quietHours ? before.quietHours.join('-') : 'none', parseQuietHours, quietBad)
  if (quiet !== undefined) want(['quietHours'], quiet)

  const level = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 4 ? n : undefined)
  if (given.initiative !== undefined && level(given.initiative) === undefined) misuse('--initiative is 1, 2, 3 or 4.')
  if (!yes && !ended && given.initiative === undefined) out(`\nHow much should it do without being asked?\n${INITIATIVE.map((l) => `  ${l}`).join('\n')}`)
  const initiative = given.initiative ?? (await checked('Initiative', String(before.initiative), (a) => level(Number(a)), 'Answer 1, 2, 3 or 4.'))
  if (initiative !== undefined) want(['initiative'], initiative)

  const cost = (n: number) => (Number.isFinite(n) && n >= 0 ? n : undefined)
  for (const [key, flagValue, text] of [
    ['dailyCost', given.dailyCost, 'Most to spend on models in a day before unasked background work stops, in your provider\'s currency (0 for no limit)'],
    ['monthlyCost', given.monthlyCost, 'The same for a calendar month (0 for no limit)'],
  ] as const) {
    if (flagValue !== undefined && cost(flagValue) === undefined) misuse(`--${key === 'dailyCost' ? 'daily-cost' : 'monthly-cost'} is 0 or more.`)
    const value = flagValue ?? (await checked(text, String(before.limits[key]), (a) => cost(Number(a)), 'Answer a number, 0 or more.'))
    if (value !== undefined) want(['limits', key], value)
  }

  // --- save ---------------------------------------------------------------------------------------
  if (fresh) initHome(paths)
  const changed: string[] = []
  const found = changeConfig(paths, (file) => {
    let now = inForce(paths)
    // The presets go in first: an answer is compared with what is in force under the new ones,
    // so "--preset autopilot --initiative 2" keeps the 2 even though 2 is the plain default.
    if (presets && !same(presets, now.presets)) {
      changed.push('presets')
      if (presets.length) file.presets = presets
      else delete file.presets
      now = inForceWith(paths, file)
    }
    // What the settings are when config.json says nothing about a value: the defaults under the presets.
    let unsaid = defaults
    for (const preset of presetLayers(paths, now.presets)) unsaid = layered(unsaid, preset.config)
    for (const { parts, value } of wanted) {
      if (same(getAt(now, parts), value)) continue
      changed.push(showPath(parts))
      // A value the file need not say is taken out of it, so the file names only what differs.
      if (same(getAt(unsaid, parts), value) && unsetAt(file, parts)) continue
      setAt(file, parts, value)
    }
  })
  if (found.length) fail(`Not saved, because the settings would not pass their check:\n${found.map((p) => `  ${p}`).join('\n')}`)
  // The rest of the level: policy.json says nothing about the rules mode, and turns the guard off only for "no-guard".
  if (power) {
    let moved = false
    const wrong = updatePolicyFile(paths, (file) => {
      const was = JSON.stringify(file)
      policyFor(power, file)
      moved = JSON.stringify(file) !== was
    })
    if (wrong.length) fail(`Not saved, because the rules would not pass their check:\n${wrong.map((p) => `  ${p}`).join('\n')}`)
    if (moved && !changed.includes('presets')) changed.push('power')
  }
  writeSchemas(paths)
  const after = inForce(paths)
  const powerAfter = powerOf(paths, after.presets)
  if (power && powerAfter.level !== power) notes.push(`It is ${labelOf(powerAfter.level).toLowerCase()}, not ${labelOf(power).toLowerCase()}: ${powerAfter.from} asks for that.${powerAfter.level === 'careful' ? ' Choose a character that does not build on "careful" to change it.' : ''}`)
  if (presets && !same(after.presets, presets)) notes.push(`The presets in force are still ${after.presets.join(', ') || 'none'}: config.local.json or ASSISTANT_CONFIG names them over config.json.`)
  for (const { parts, value } of wanted) if (!same(getAt(after, parts), value)) notes.push(`${showPath(parts)} is still ${JSON.stringify(getAt(after, parts))}: config.local.json or ASSISTANT_CONFIG sets it over config.json.`)

  // --- can the models that were named be used? ----------------------------------------------------
  // The files passing their check says nothing about the model: only the engine knows whether it exists
  // and whether a login or key for it is here. Asked for every model named in this run.
  const config = loadConfig(paths)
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
  } else if (!config.profiles.main?.model && (yes || ended || !models.length)) {
    const got = await engineModels()
    if (!got.error && !got.usable.length) notes.push((blocked = `${engine} has no login or API key yet, so it cannot answer. ${signInHelp(paths)}`))
  }

  // --- say what happened and what is next ---------------------------------------------------------
  out()
  if (fresh) out(`Created ${paths.root}.`)
  out(changed.length ? `Set: ${changed.join(', ')}.` : fresh ? 'Everything is on its default.' : 'Nothing was changed.')
  out(`Power: ${labelOf(powerAfter.level).toLowerCase()}${powerAfter.level === 'full' ? ', with the outside-text guard on' : ''}.`)
  out(`The settings and rules files pass their check.${blocked ? ' The model does not: see below.' : ''}`)
  for (const note of notes) out(paint.yellow(note))
  // Commands find this home by themselves when it is the usual one or ASSISTANT_HOME names it.
  const elsewhere = paths.root !== resolvePaths().root
  out(
    [
      '',
      blocked ? `Once the model is sorted out, start ${config.name}:` : `Start ${config.name}:`,
      `  ${next(paths, 'start')}`,
      '',
      `The dashboard is at http://${config.host}:${config.port}/ once it runs. It needs a key: "start" prints the link that signs you in, and so does "${next(paths, 'open')}".`,
      '',
      'Also useful:',
      table([
        [`  ${next(paths, 'doctor')}`, 'check the models, keys, channels, presets and extensions'],
        [`  ${next(paths, 'service install')}`, 'keep it running in the background'],
        [`  ${next(paths, 'chat')}`, 'talk to it from this terminal'],
      ]),
      ...(elsewhere ? ['', `This home is not the usual ~/.assistant. Instead of adding --home each time, you can set ASSISTANT_HOME=${paths.root} in your shell profile.`] : []),
    ].join('\n'),
  )
}
