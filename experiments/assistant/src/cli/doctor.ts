// "doctor": look at the whole setup and say, line by line, what is fine, what deserves a
// look and what is broken, then name the one most useful thing to do next.
//
// examine() returns the findings; the command in src/cli.ts prints them. Each finding is
// "ok", "warning" (it runs, but not the way you probably want) or "problem" (something will
// not work), and may carry the command that fixes it. To add a check: push a finding.

import { existsSync, readdirSync } from 'node:fs'
import { Assistant } from '../assistant.ts'
import { ConfigError, loadConfig, loadPolicy, type Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { channelKindNames, engineNames } from '../registry.ts'
import { isRunning } from './client.ts'
import { envNames, namedInSettings } from './envfile.ts'
import { inspectExtensions, registeredLine, wallFor } from './extensions.ts'
import { next } from './io.ts'
import { askEngine, modelState, profileUses, providerOf, type AskEngine, type EngineModels } from './models.ts'
import { explainProblems, fullDefaults, readObject } from './settings.ts'

export type Finding = { level: 'ok' | 'warning' | 'problem'; text: string; /** What to type to fix it. */ fix?: string }
export type Examination = { findings: Finding[]; /** The single most useful next step, as a sentence. */ next: string; running: boolean }
export type DoctorDeps = { models: AskEngine; running(paths: Paths): Promise<boolean> }

const realDeps: DoctorDeps = { models: askEngine, running: (paths) => isRunning(paths) }

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''))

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

  let config: Config
  try {
    config = loadConfig(paths)
    ok(`Settings: ${config.name} for ${config.owner}, timezone ${config.timezone}, initiative ${config.initiative}`)
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e
    const shown = explainProblems(e.problems, readObject(paths.config) ?? {}, fullDefaults(), (line) => next(paths, line))
    problem(`Settings: ${e.file} does not pass its check:\n${shown.map((p) => `  ${p}`).join('\n')}`, `Fix the settings (${next(paths, 'config edit')} checks them as you save), then run this again.`)
    // Everything below reads the settings, so it waits until they load.
    return done()
  }
  try {
    const policy = loadPolicy(paths)
    ok(`Rules: "${policy.mode}" mode, ${policy.allow.length + policy.learned.length} allowed, ${policy.alwaysAsk.length} always ask, ${policy.deny.length} refused`)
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
  for (const [name, channel] of Object.entries(config.channels)) {
    if (channel.enabled === false) ok(`Channel "${name}": ${channel.kind} (switched off)`)
    else if (!channelKindNames().includes(channel.kind)) problem(`Channel "${name}": there is no kind of channel called "${channel.kind}". Known: ${channelKindNames().join(', ')}. An extension can add one.`)
    else ok(`Channel "${name}": ${channel.kind}`)
  }

  // --- the home's own code and words ---
  const changedPrompts = existsSync(paths.prompts) ? readdirSync(paths.prompts).filter((f) => f.endsWith('.md')) : []
  if (changedPrompts.length) ok(`Prompts changed in this home: ${changedPrompts.join(', ')} (each wins over the built-in file of the same name)`)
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

  const running = await deps.running(paths)
  ok(running ? `Running at http://${config.host}:${config.port}/` : 'Not running right now')
  return done(running)
}
