// "doctor": look at the whole setup and say, line by line, what is fine, what deserves a
// look and what is broken, then name the one most useful thing to do next.
//
// examine() returns the findings; the command in src/cli.ts prints them. Each finding is
// "ok", "warning" (it runs, but not the way you probably want) or "problem" (something will
// not work), and may carry the command that fixes it. To add a check: push a finding.
//
// The layers (presets, modes, the home's own prompts and words) get their own lines, because
// "my preset is not used" nearly always has one of four causes: the preset is missing or
// broken, a mode names one that is, a file in the home hides the preset's, or words.json has a
// line nothing reads. Each of those is said here with its one next step.
//
// How much it may do by itself (full power, full power with the outside-text guard, careful,
// locked down) is one ok line (src/cli/power.ts). With the guard off (the default) and a
// mailbox, a watched web page or feed, or a webhook bringing other people's text in, one more
// ok line says so and how to switch the guard on. It is not a warning: full power without
// asks is what the owner chose, and a warning on every run would only teach them to skip it.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Assistant } from '../assistant.ts'
import { checkPreset, ConfigError, loadConfig, loadPolicy, type Config } from '../config.ts'
import { builtinPrompts, type Paths } from '../home.ts'
import { findPreset, layersOf, listPresets, resolvePresets } from '../layers.ts'
import { channelKindNames, cliCommand, engineNames, use } from '../registry.ts'
import { wordProblems } from '../words.ts'
import { isRunning } from './client.ts'
import { envNames, namedInSettings } from './envfile.ts'
import { inspectExtensions, registeredLine, wallFor } from './extensions.ts'
import { next } from './io.ts'
import { askEngine, modelState, profileUses, providerOf, type AskEngine, type EngineModels } from './models.ts'
import { hidingBuiltin } from './presets.ts'
import { labelOf, levelOf, type PowerState } from './power.ts'
import { explainProblems, fullDefaults, isObject, readObject, type Obj } from './settings.ts'

export type Finding = { level: 'ok' | 'warning' | 'problem'; text: string; /** What to type to fix it. */ fix?: string }
export type Examination = { findings: Finding[]; /** The single most useful next step, as a sentence. */ next: string; running: boolean }
export type DoctorDeps = { models: AskEngine; running(paths: Paths): Promise<boolean> }

const realDeps: DoctorDeps = { models: askEngine, running: (paths) => isRunning(paths) }

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''))

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true

/** A settings file as it is on disk, or nothing when it is missing or cannot be read. Never throws: the settings check reports a broken file. */
function rawFile(file: string): Obj | undefined {
  try {
    return readObject(file)
  } catch {
    return undefined
  }
}

/**
 * The presets and modes the settings name, read from the files themselves, so they can be
 * looked at even when the settings as a whole do not load (which is exactly what a missing
 * preset causes). Lists are replaced whole by a later file, groups are merged, as loading does.
 */
function namedLayers(paths: Paths): { presets: string[]; where: string; modes: Record<string, { presets: string[]; from: string }> } {
  let presets: string[] = []
  let where = 'config.json'
  const files: { from: string; value: Obj | undefined }[] = [
    { from: 'config.json', value: rawFile(paths.config) },
    { from: 'config.local.json', value: rawFile(join(paths.root, 'config.local.json')) },
  ]
  try {
    const env = process.env.ASSISTANT_CONFIG ? (JSON.parse(process.env.ASSISTANT_CONFIG) as unknown) : undefined
    if (isObject(env)) files.push({ from: 'ASSISTANT_CONFIG', value: env })
  } catch {
    // The settings check says so.
  }
  for (const { from, value } of files)
    if (Array.isArray(value?.presets)) {
      presets = value.presets.filter((n): n is string => typeof n === 'string')
      where = from
    }
  // A preset can define modes too (the built-in "everyday-modes" does), so its settings are read first.
  const modes: Record<string, { presets: string[]; from: string }> = {}
  const sources = [...resolvePresets(paths.root, presets).stack.map((p) => ({ from: `the preset "${p.name}"`, value: p.config as Obj | undefined })), ...files]
  for (const { from, value } of sources)
    if (isObject(value?.modes))
      for (const [name, mode] of Object.entries(value.modes))
        if (isObject(mode) && Array.isArray(mode.presets)) modes[name] = { presets: mode.presets.filter((n): n is string => typeof n === 'string'), from }
  return { presets, where, modes }
}

/** Where other people's text comes in without the owner asking for it: a mailbox, a watched web page or feed, a webhook. Ones marked trusted are the owner's own. */
export function outsideDoors(config: Config): string[] {
  const doors: string[] = []
  for (const [name, source] of Object.entries(config.sources)) {
    if (source.enabled === false || source.trusted === true) continue
    if (source.kind === 'imap') doors.push(`the mailbox "${name}"`)
    else if (source.kind === 'url' || source.kind === 'feed') doors.push(`the ${source.kind === 'url' ? 'web page' : 'feed'} "${name}"`)
  }
  const hooks = isObject(config.settings.hooks) ? config.settings.hooks : {}
  for (const [name, hook] of Object.entries(hooks)) if (isObject(hook) && hook.enabled !== false && hook.trusted !== true) doors.push(`the webhook "${name}"`)
  return doors
}

/** The power level as one line. */
function powerLine(power: PowerState, paths: Paths): string {
  if (power.level === 'full') return `Power: full. It acts without asking, also after reading someone else's text; the dashboard's "What it did" shows what it did, with undo. To have it ask after such text: ${next(paths, 'rules guard on')}. To have it ask before every effect: ${next(paths, 'preset add careful')}`
  if (power.level === 'guarded') return `Power: full, with the outside-text guard on, from ${power.from}. It acts without asking, except after reading someone else's text: then effects beyond its own folders ask first.`
  return `Power: ${labelOf(power.level).toLowerCase()}, from ${power.from}. It asks before every action with an effect until a rule allows it${power.level === 'locked-down' ? ', and has no network' : ''}.${power.guard ? '' : ' The outside-text guard is off.'}`
}

/** How to give the engine a login or a key, in one sentence. */
export const signInHelp = (paths: Paths) => `Sign Pi in with your ChatGPT/Codex login (run "npx pi" in the checkout, type /login), or store an API key with: ${next(paths, 'keys set <NAME>')}`

export async function examine(paths: Paths, deps: DoctorDeps = realDeps): Promise<Examination> {
  const findings: Finding[] = []
  const ok = (text: string) => void findings.push({ level: 'ok', text })
  const warning = (text: string, fix?: string) => void findings.push({ level: 'warning', text, fix })
  const problem = (text: string, fix?: string) => void findings.push({ level: 'problem', text, fix })
  const done = (running = false): Examination => {
    const first = findings.find((f) => f.level === 'problem' && f.fix) ?? findings.find((f) => f.level === 'warning' && f.fix)
    const broken = findings.some((f) => f.level === 'problem')
    const then = first?.fix ?? (broken ? 'Fix the problem above, then run this again.' : running ? `Nothing needs fixing. It is running: ${next(paths, 'status')}` : `Nothing needs fixing. Start it: ${next(paths, 'start')}`)
    return { findings, next: then, running }
  }

  const node = process.versions.node
  if (node.localeCompare('22.18.0', undefined, { numeric: true }) >= 0) ok(`Node ${node}`)
  else problem(`Node ${node} is too old: this needs 22.18 or newer.`, 'Install a current Node, or point ASSISTANT_NODE at one.')

  // --- presets and modes: looked at before the settings, because a missing one stops the settings from loading ---
  const named = namedLayers(paths)
  const known = listPresets(paths.root).map((p) => p.name)
  const knownText = known.length ? `The presets here: ${known.join(', ')}.` : 'No presets are installed here.'
  const presetsLine = (keep: string[]) => next(paths, keep.length ? `config set presets '${JSON.stringify(keep)}'` : 'config unset presets')
  /**
   * What is wrong with one preset's own files, as a sentence, or undefined when it can be read:
   * it is missing, its preset.json is broken, or it extends one that is. Whether its settings
   * fit this home is the settings check's to say, further down: a preset may lean on a profile
   * the home defines, so judging it alone here would call a working one broken.
   */
  const wrongWith = (name: string): string | undefined => {
    if (!findPreset(paths.root, name)) return 'there is no preset of that name'
    const found = resolvePresets(paths.root, [name]).problems
    return found.length ? found.map((p) => p.replace(`preset "${name}": `, '').replace(/\. Known: .*$/, '')).join('; ') : undefined
  }
  let layersBroken = false
  for (const name of named.presets) {
    const wrong = wrongWith(name)
    if (!wrong) continue
    layersBroken = true
    const rest = named.presets.filter((n) => n !== name)
    const missing = !findPreset(paths.root, name)
    problem(
      missing ? `Preset "${name}" is named in ${named.where} and is not installed. ${knownText}\n  Until this is fixed the settings do not load, and the assistant keeps the last ones that did.` : `Preset "${name}" (${findPreset(paths.root, name)!.dir}) cannot be used: ${wrong}\n  Until this is fixed the settings do not load.`,
      missing ? `Take "${name}" out of the presets, or put its folder in ${join(paths.root, 'presets')}: ${presetsLine(rest)}` : `Fix that file, or take "${name}" out of the presets: ${presetsLine(rest)}`,
    )
  }
  for (const [mode, { presets, from }] of Object.entries(named.modes)) {
    const bad = presets.filter((name) => wrongWith(name))
    if (!bad.length) continue
    layersBroken = true
    const keep = presets.filter((name) => !bad.includes(name))
    problem(
      `Mode "${mode}" (from ${from}) names ${bad.length === 1 ? 'a preset' : 'presets'} that cannot be used: ${bad.map((name) => `"${name}" (${wrongWith(name)})`).join(', ')}. ${knownText}\n  A mode is checked whether it is on or not, so until this is fixed the settings do not load.`,
      `Give the "${mode}" mode presets that exist: ${next(paths, `config set modes.${mode}.presets '${JSON.stringify(keep)}'`)}`,
    )
  }

  let config: Config
  try {
    config = loadConfig(paths)
    ok(`Settings: ${config.name} for ${config.owner}, timezone ${config.timezone}, initiative ${config.initiative}`)
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e
    // What the lines above already said about presets is not said again.
    const others = layersBroken ? e.problems.filter((p) => !/^(presets|modes\.[^:]+\.presets): /.test(p)) : e.problems
    const shown = explainProblems(others, readObject(paths.config) ?? {}, fullDefaults(), (line) => next(paths, line))
    if (shown.length) problem(`Settings: ${e.file} does not pass its check:\n${shown.map((p) => `  ${p}`).join('\n')}`, `Fix the settings (${next(paths, 'config edit')} checks them as you save), then run this again.`)
    else problem('Settings: not loaded, because of the preset above. Everything else is checked once that is fixed.')
    // When a preset in use does not pass on its own either, the fault is most likely in the preset, not in config.json.
    if (!layersBroken)
      for (const name of [...new Set([...named.presets, ...Object.values(named.modes).flatMap((m) => m.presets)])]) {
        const own = checkPreset(paths.root, name)
        if (own.length) warning(`Preset "${name}" does not pass the check on its own, which may be the cause of the line above:\n${own.map((p) => `  ${p}`).join('\n')}`, `Look at ${join(findPreset(paths.root, name)?.dir ?? name, 'preset.json')}, or take "${name}" out of the presets: ${presetsLine(named.presets.filter((n) => n !== name))}`)
      }
    // Everything below reads the settings, so it waits until they load.
    return done()
  }
  const layers = layersOf(paths.root)
  if (layers.under.length) ok(`Presets: ${layers.under.map((p) => `${p.name}${p.builtin ? '' : ' (yours)'}`).join(', then ')}. Your own settings, prompts and rules lie over them.`)
  else ok(`Presets: none, this is the plain assistant.${known.length && cliCommand('preset') ? ` "${next(paths, 'preset list')}" shows the ${known.length} there are.` : ''}`)
  const modeNames = Object.keys(config.modes)
  if (modeNames.length) ok(`Modes: ${modeNames.join(', ')}${cliCommand('mode') ? `. Switch one on for a while: ${next(paths, `mode ${modeNames[0]} 2h`)}` : ''}`)
  // A note, not a fault: this is how an owner changes a built-in preset. It only surprises when it was not meant.
  const hiding = hidingBuiltin(paths.root)
  if (hiding.length) ok(`Your own ${hiding.length === 1 ? 'preset' : 'presets'} ${list(hiding.map((n) => `"${n}"`))} in ${join(paths.root, 'presets')} ${hiding.length === 1 ? 'is' : 'are'} used in place of the built-in one${hiding.length === 1 ? '' : 's'} of the same name. For the built-in one back, rename or remove the folder.`)
  try {
    const policy = loadPolicy(paths)
    const power = levelOf(paths.root, config.presets, policy)
    ok(powerLine(power, paths))
    ok(`Rules: "${policy.mode}" mode, ${policy.allow.length + policy.learned.length} allowed, ${policy.alwaysAsk.length} always ask, ${policy.deny.length} refused`)
    // Said once, plainly, as information: without the guard, a stranger who writes to one of these could steer what runs.
    const doors = power.guard ? [] : outsideDoors(config)
    if (doors.length)
      ok(
        `Other people's text comes in through ${list(doors)}, and the outside-text guard is off, so anyone who can write there (send you an email, change a page it watches, post to the hook) could steer what it does without a card. To have it ask after such text: ${next(paths, 'rules guard on')}`,
      )
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e
    problem(`Rules: ${e.message}\n  Until this is fixed the careful defaults apply.`, `Fix the rules: ${next(paths, 'rules edit')}`)
  }

  // --- models: every profile, with where it is used ---
  const uses = profileUses(config)
  const asked = new Map<string, EngineModels>()
  for (const [name, profile] of Object.entries(config.profiles)) {
    const where = uses.get(name) ?? []
    const used = where.length > 0
    const label = `Profile "${name}" (${used ? `used by ${list(where)}` : 'not used'})`
    // A profile nothing uses cannot break anything, so what is wrong with it is a warning.
    const bad = used ? problem : warning
    if (!engineNames().includes(profile.use)) {
      bad(`${label}: there is no engine called "${profile.use}". Known: ${engineNames().join(', ')}.`, `Set its engine: ${next(paths, `config set profiles.${name}.use ${engineNames()[0] ?? 'pi'}`)}`)
      continue
    }
    if (profile.options?.baseUrl) {
      ok(`${label}: ${profile.model ?? 'a model'} at the address the deployment handed over`)
      continue
    }
    if (!asked.has(profile.use)) asked.set(profile.use, await deps.models(profile.use, paths, config))
    const models = asked.get(profile.use)!
    if (models.error) {
      bad(`${label}: could not ask the "${profile.use}" engine about its models: ${models.error}`)
      continue
    }
    if (!profile.model) {
      if (!models.usable.length) bad(`${label}: no model is chosen, and ${profile.use} has no login or API key yet.`, signInHelp(paths))
      else warning(`${label}: no model is chosen, so ${profile.use} picks one itself. It can use ${models.usable.length} from ${list([...new Set(models.usable.map(providerOf))])}; "${next(paths, 'models')}" lists them.`, `Choose the model: ${next(paths, `config set profiles.${name}.model <provider/id>`)}`)
      continue
    }
    const state = modelState(profile.model, models)
    if (state === 'usable') ok(`${label}: ${profile.model}`)
    else if (state === 'unknown') bad(`${label}: ${profile.use} does not know the model "${profile.model}". "${next(paths, 'models')}" lists the ones it knows.`, `Give "${name}" a model that exists: ${next(paths, `config set profiles.${name}.model <provider/id>`)}`)
    else bad(`${label}: ${profile.model} cannot be used yet, because there is no login or API key for ${providerOf(profile.model)}.`, signInHelp(paths))
  }

  // --- keys the settings name ---
  const stored = envNames(paths)
  const missing = [...new Set(namedInSettings(config).filter((w) => !stored.includes(w.name) && !process.env[w.name]).map((w) => `${w.name} (${w.where})`))]
  if (missing.length) problem(`Keys: the settings name ${list(missing)}, and ${missing.length === 1 ? 'it is' : 'they are'} not set.`, `Store it: ${next(paths, `keys set ${missing[0]!.split(' ')[0]}`)}`)
  else if (stored.length) ok(`Keys: ${stored.length} stored, and every one the settings name is set`)

  for (const [name, server] of Object.entries(config.mcp)) ok(`Connected tool server "${name}": ${server.url ?? server.command ?? 'no address'}${server.enabled === false ? ' (switched off)' : ''}`)
  // One line per connection that is set up (src/parts/connections.ts), when that part is loaded.
  type ConnectionLine = { level: 'ok' | 'warning'; text: string; fix?: string }
  for (const line of use<(c: Config, p: Paths, env?: Record<string, string | undefined>, command?: (line: string) => string) => ConnectionLine[]>('connections.doctor')?.(config, paths, process.env, (line) => next(paths, line)) ?? []) findings.push(line)
  for (const [name, channel] of Object.entries(config.channels)) {
    if (channel.enabled === false) ok(`Channel "${name}": ${channel.kind} (switched off)`)
    else if (!channelKindNames().includes(channel.kind)) problem(`Channel "${name}": there is no kind of channel called "${channel.kind}". Known: ${channelKindNames().join(', ')}. An extension can add one.`)
    else ok(`Channel "${name}": ${channel.kind}`)
  }

  // --- the home's own code and words ---
  // The home's file always wins. That is the point of it, and also the usual reason "my preset's prompt is not used".
  const changedPrompts = existsSync(paths.prompts) ? readdirSync(paths.prompts).filter((f) => f.endsWith('.md')).sort() : []
  if (changedPrompts.length) {
    const hides = (file: string) => {
      const preset = [...layers.under].reverse().find((p) => isFile(join(p.dir, 'prompts', file)))
      return preset ? `hides the one of preset "${preset.name}"` : isFile(join(builtinPrompts, file)) ? 'hides the built-in one' : 'only here'
    }
    const overPreset = changedPrompts.filter((f) => hides(f).includes('preset'))
    ok(
      `Prompts in this home: ${changedPrompts.map((f) => `${f} (${hides(f)})`).join(', ')}. The home's file wins over a preset's and the built-in one of the same name.` +
        (overPreset.length ? `\n  To use the preset's ${overPreset.length === 1 ? 'file' : 'files'} instead, remove ${overPreset.map((f) => join(paths.prompts, f)).join(' and ')}.` : ''),
    )
  }
  let assistant: Assistant | undefined
  try {
    assistant = new Assistant({ paths })
    const extensions = await inspectExtensions(assistant)
    for (const report of extensions) {
      if (!report.ok) {
        problem(`Extension ${report.file} does not load: ${report.error}${report.at ? ` (${report.at})` : ''}`, `Fix ${report.at ?? report.file} in ${paths.extensions}, then run this again.`)
        continue
      }
      ok(`Extension ${report.file}: ${registeredLine(report.registered)}`)
      for (const tool of report.tools) {
        const verdict = wallFor(assistant, tool)
        if (verdict.action === 'allow') ok(`  Its tool "${tool}" runs without asking: ${verdict.reason} To make it ask every time: ${next(paths, `rules ask "${tool}"`)}`)
        else if (verdict.action === 'ask') warning(`  Its tool "${tool}" asks on every call: ${verdict.reason}`, verdict.promotable ? `Let the tool run without asking: ${next(paths, `rules allow "${verdict.rule}"`)}` : undefined)
        else warning(`  Its tool "${tool}" is refused: ${verdict.reason}`)
      }
    }
    if (!extensions.length) ok(`Extensions: none in ${paths.extensions}`)
  } catch (e) {
    problem(`The assistant could not be opened: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    assistant?.store.close()
  }

  // words.json: a file that cannot be read changes nothing, and a key that names no sentence is never said. Both are silent otherwise.
  // Looked at after the extensions were loaded above, because an extension may register sentences of its own.
  const words = wordProblems(paths)
  if (words.length) warning(`Words: ${words.length === 1 ? 'a line' : `${words.length} lines`} in words.json will not be used:\n${words.map((w) => `  ${w}`).join('\n')}`, cliCommand('words') ? `See the sentences there are and their keys: ${next(paths, 'words')}` : `Fix or remove those lines in ${join(paths.root, 'words.json')} (a preset's words.json sits in its own folder).`)

  const running = await deps.running(paths)
  ok(running ? `Running at http://${config.host}:${config.port}/` : 'Not running right now')
  return done(running)
}
