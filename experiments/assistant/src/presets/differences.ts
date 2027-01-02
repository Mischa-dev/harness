// How this home differs from a fresh one, and where each difference comes from.
//
// A fresh home is the defaults: the built-in settings, rules, prompts, character and wording.
// Everything else was put there by one of the layers, which win in this order (src/layers.ts):
//
//   the presets the home names  <  the home's own files (config.json, policy.json, prompts/,
//   SOUL.md, words.json)  <  config.local.json  <  the modes that are on  <  ASSISTANT_CONFIG
//
// Each difference is named with the layer that decided it: "home", "preset <name>",
// "mode <name>", "local" or "environment". The answer is worked out here from the layers in
// order, the same way loading does, so it stays true when someone edits a file by hand.
//
// To report one more kind of difference: add a list to Differences and fill it in differences().

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defaultConfig, defaultPolicy, loadConfig, loadPolicy, merge, type Config } from '../config.ts'
import { builtinPrompts, promptFile, soulOf, type Paths } from '../home.ts'
import { layersOf, places, resolvePresets } from '../layers.ts'
import { settingsPartsList } from '../registry.ts'
import { wordsOf } from '../words.ts'
import { RULE_LISTS, RULE_VALUES } from './read.ts'

export type Differences = {
  /** Settings whose value in force is not the default. */
  settings: { path: string; value: unknown; default: unknown; from: string }[]
  /** Prompt files that do not come with the assistant, or that replace one that does. */
  prompts: { name: string; from: string }[]
  /** Rules that are not among the defaults, and default rules that a policy.json list left out (removed: true). */
  rules: { list: string; rule: string; from: string; removed?: boolean }[]
  /** The single rule values (mode, promoteAfter, taintedMemory, afterOutside) that are not the default. */
  policy: { path: string; value: unknown; default: unknown; from: string }[]
  /** Sentences the assistant says in other words than its own. */
  words: { key: string; text: string; default: string; from: string }[]
  /** Where the character comes from: "built in" when nothing changed it. */
  soul: { from: string }
  /** The presets in force, lowest first, and the modes that are on. */
  presets: string[]
  modes: string[]
}

type Obj = Record<string, unknown>
const isObject = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true

function readObject(file: string): Obj | undefined {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Every value in a settings object, by path. Lists and empty objects are one value each. */
function leaves(value: Obj, prefix: string[] = [], out = new Map<string, unknown>()): Map<string, unknown> {
  for (const [key, child] of Object.entries(value)) {
    const path = [...prefix, key]
    if (isObject(child) && Object.keys(child).length) leaves(child, path, out)
    else out.set(path.join('.'), child)
  }
  return out
}

/** The defaults, with each part's own settings filled in, so "settings.style.length" has a default to compare with. */
function freshConfig(): Obj {
  const config = defaultConfig() as unknown as Obj
  config.settings = Object.fromEntries(settingsPartsList().map(([name, part]) => [name, structuredClone(part.defaults)]))
  return config
}

/** A mode cannot say which presets or modes there are (config.ts drops these from a mode's layers). */
const modeLayer = (value: unknown): Obj => {
  const { presets: _presets, modes: _modes, ...rest } = isObject(value) ? value : {}
  return rest
}

type Layer = { from: string; paths: string[] }

/** The layers of settings in the order they apply, each with the paths it sets. */
function settingLayers(paths: Paths, config: Config, modes: string[]): Layer[] {
  const out: Layer[] = []
  const add = (from: string, value: unknown) => {
    if (isObject(value)) out.push({ from, paths: [...leaves(value).keys()] })
  }
  for (const preset of layersOf(paths.root).under) add(`preset ${preset.name}`, preset.config)
  add('home', readObject(paths.config))
  add('local', readObject(join(paths.root, 'config.local.json')))
  for (const name of modes) {
    const mode = config.modes?.[name]
    if (!mode) continue
    for (const preset of resolvePresets(paths.root, mode.presets ?? []).stack) add(`mode ${name}`, modeLayer(preset.config))
    add(`mode ${name}`, modeLayer(mode.config))
  }
  try {
    if (process.env.ASSISTANT_CONFIG) add('environment', JSON.parse(process.env.ASSISTANT_CONFIG))
  } catch {
    // Loading the settings reports a broken ASSISTANT_CONFIG.
  }
  return out
}

/**
 * The layer that decided a value: the last one that sets it, a group it is in, or something
 * inside it. A value no layer names (a routine's "when", filled in because a preset added the
 * routine) belongs to the layer that made the group it is in.
 */
function decidedBy(layers: Layer[], path: string, fresh: Obj): string {
  const touches = (layer: Layer, p: string) => layer.paths.some((l) => l === p || p.startsWith(`${l}.`) || l.startsWith(`${p}.`))
  let at = path
  for (;;) {
    const found = [...layers].reverse().find((layer) => touches(layer, at))
    if (found) return found.from
    const cut = at.lastIndexOf('.')
    if (cut < 0) break
    at = at.slice(0, cut)
    // Walk up only through groups a fresh home does not have.
    if (getAt(fresh, at) !== undefined) break
  }
  // Nothing in the files says it: the environment (ASSISTANT_CONFIG, or a deployment's definition) did.
  return 'environment'
}

function getAt(value: unknown, path: string): unknown {
  let at = value
  for (const key of path.split('.')) {
    if (!isObject(at)) return undefined
    at = at[key]
  }
  return at
}

/**
 * How this home differs from a fresh one. `config` and `modes` are the running assistant's,
 * when there is one; without them the settings are loaded here with no mode on.
 */
export function differences(paths: Paths, options: { config?: Config; modes?: string[] } = {}): Differences {
  const modes = options.modes ?? (options.config ? layersOf(paths.root).modes : [])
  const config = options.config ?? loadConfig(paths, undefined, { modes })
  const { under, over } = layersOf(paths.root)

  // Presets that lie over the home because a mode is on are named by the mode: that is what the owner switches.
  const modeOf = new Map<string, string>()
  for (const name of modes) for (const preset of resolvePresets(paths.root, config.modes?.[name]?.presets ?? []).stack) if (!modeOf.has(preset.name)) modeOf.set(preset.name, name)
  const named = (from: string) => (from.startsWith('preset ') && modeOf.has(from.slice(7)) && over.some((p) => p.name === from.slice(7)) ? `mode ${modeOf.get(from.slice(7))}` : from)

  // --- settings ---
  const fresh = freshConfig()
  const full = merge(fresh, config) as Obj
  const before = leaves(fresh)
  const now = leaves(full)
  const layers = settingLayers(paths, config, modes)
  const settings: Differences['settings'] = []
  for (const path of new Set([...now.keys(), ...before.keys()])) {
    if (path === '$schema') continue
    const value = now.get(path)
    const fallback = before.get(path)
    if (same(value, fallback)) continue
    settings.push({ path, value: value ?? null, default: fallback ?? null, from: decidedBy(layers, path, fresh) })
  }

  // --- rules ---
  const policy = loadPolicy(paths)
  const builtin = defaultPolicy()
  const own = readObject(paths.policy) ?? {}
  const rules: Differences['rules'] = []
  const policyValues: Differences['policy'] = []
  for (const list of RULE_LISTS) {
    const mine = Array.isArray(own[list]) ? (own[list] as string[]) : []
    const defaults = builtin[list] as string[]
    const has = (rule: string) => (p: { policy: Obj }) => Array.isArray(p.policy[list]) && (p.policy[list] as unknown[]).includes(rule)
    for (const rule of policy[list] as string[]) {
      if (defaults.includes(rule)) continue
      // The home's own file first: a rule the owner wrote is theirs, even when a preset brings it too.
      const byMode = [...over].reverse().find(has(rule))
      const byPreset = [...under].reverse().find(has(rule))
      const from = mine.includes(rule) ? 'home' : byMode ? named(`preset ${byMode.name}`) : byPreset ? `preset ${byPreset.name}` : 'home'
      rules.push({ list, rule, from })
    }
    for (const rule of defaults) if (!(policy[list] as string[]).includes(rule)) rules.push({ list, rule, from: 'home', removed: true })
  }
  for (const key of RULE_VALUES) {
    if (same(policy[key], builtin[key])) continue
    // Single values: the home's presets, then policy.json, then the presets of modes that are on.
    const overFrom = [...over].reverse().find((p) => p.policy[key] !== undefined)
    const from = overFrom ? named(`preset ${overFrom.name}`) : own[key] !== undefined ? 'home' : `preset ${[...under].reverse().find((p) => p.policy[key] !== undefined)?.name ?? '?'}`
    policyValues.push({ path: key, value: policy[key], default: builtin[key], from })
  }

  // --- prompts ---
  const names = new Set<string>()
  const mdIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')) : [])
  for (const n of mdIn(builtinPrompts)) names.add(n)
  for (const n of mdIn(paths.prompts)) names.add(n)
  for (const place of places(paths.root)) if (place.from !== 'home') for (const n of mdIn(join(place.dir, 'prompts'))) names.add(n)
  const prompts: Differences['prompts'] = []
  for (const name of [...names].sort()) {
    const found = promptFile(paths, name)
    if (found.from === 'built in') continue
    // A copy of a built-in prompt in the home's folder, unchanged, is no difference.
    const shipped = join(builtinPrompts, name)
    if (found.from === 'home' && isFile(shipped) && readFileSync(shipped, 'utf8') === readFileSync(found.file, 'utf8')) continue
    prompts.push({ name, from: named(found.from) })
  }

  // --- words and character ---
  const words = wordsOf(paths)
    .filter((w) => w.from && w.text !== w.default)
    .map((w) => ({ key: w.key, text: w.text, default: w.default, from: named(w.from!) }))
  const soul = soulOf(paths)

  return { settings, prompts, rules, policy: policyValues, words, soul: { from: named(soul.from) }, presets: under.map((p) => p.name), modes }
}
