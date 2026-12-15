// What the onboarding reads a home through: the settings and the rules as they would be in force
// for a chosen character and power level, with the home's own files over them. Nothing here
// writes. The steps (steps.ts) read their current answer from a Ground, and the plan (plan.ts)
// builds the files to write against one.
//
// A Ground is always "the home's own files, under this base": the base is the character (the
// presets the owner picked) and the power level, which together decide the presets list and the
// level's values in policy.json (src/cli/power.ts). So when the owner picks another character,
// the later questions show what would be in force with it, and an answer that equals that writes
// nothing. To read something new for a step, add it here only if several steps need it.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { defaultPolicy, merge, type Config, type Policy } from '../config.ts'
import type { Paths } from '../home.ts'
import { readJson } from '../home.ts'
import { resolvePresets } from '../layers.ts'
import type { PolicyContext } from '../policy.ts'
import { levelOf, policyFor, presetsFor, type Power } from '../cli/power.ts'
import { clone, fullDefaults, inForceWith, isObject, type Obj } from '../cli/settings.ts'
import { layered } from '../config.ts'
import { settingsPartsList } from '../registry.ts'

/** The presets that carry a power level. They belong to the power step, never to the character. */
export const LEVEL_PRESETS = ['careful', 'locked-down']

export type Base = { character: string[]; level: Power }

export type Ground = {
  paths: Paths
  /** No config.json yet: a new home. */
  fresh: boolean
  base: Base
  /** The whole presets list for this base, level preset first. */
  presets: string[]
  /** config.json as it is on disk (empty for a new home). */
  file: Obj
  /** policy.json as it is on disk, with the level's values written. */
  rules: Obj
  /** Every setting in force for this base, a part's defaults filled in. */
  config: Config
  /** The rules in force for this base. */
  policy: Policy
  /** The settings config.json need not say: the defaults with the presets over them. */
  unsaid: Config
}

/** A part's settings count as set to its defaults until a file says otherwise (as src/cli/settings.ts does). */
const withPartDefaults = (config: Config): Config => ({
  ...config,
  settings: { ...config.settings, ...Object.fromEntries(settingsPartsList().map(([name, part]) => [name, { ...part.defaults, ...(config.settings[name] ?? {}) }])) },
})

const RULE_LISTS = ['allow', 'alwaysAsk', 'deny', 'learned', 'outside']

/**
 * The rules in force with these presets and this policy.json, the way loadPolicy lays them
 * (src/config.ts): the defaults, the presets' single values, the file, then every preset's lists
 * added. Modes that are on are left out: onboarding sets up the home, not the moment.
 */
export function rulesWith(root: string, presets: string[], file: Obj): Policy {
  const stack = resolvePresets(root, presets).stack
  let policy = defaultPolicy() as unknown as Obj
  for (const preset of stack) for (const [key, value] of Object.entries(preset.policy)) if (!RULE_LISTS.includes(key)) policy[key] = value
  policy = merge(policy, clone(file))
  for (const preset of stack)
    for (const [key, value] of Object.entries(preset.policy))
      if (RULE_LISTS.includes(key) && Array.isArray(value)) policy[key] = [...new Set([...((policy[key] as string[]) ?? []), ...(value as string[])])]
  return policy as unknown as Policy
}

/** Settings in force for a config.json content, or the defaults with the presets when the content does not load. */
export function settingsWith(paths: Paths, content: Obj): Config {
  return inForceWith(paths, content)
}

/** The settings config.json need not say for this list of presets. */
export function unsaidFor(root: string, presets: string[]): Config {
  let unsaid = fullDefaults()
  for (const preset of resolvePresets(root, presets).stack) unsaid = layered(unsaid, preset.config)
  return withPartDefaults(unsaid)
}

const readFile = (file: string): Obj => {
  const value = existsSync(file) ? readJson(file) : undefined
  return isObject(value) ? value : {}
}

/** The home's own list of presets, as config.json names it. */
export const homePresets = (paths: Paths): string[] => {
  const list = readFile(paths.config).presets
  return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : []
}

/**
 * The base a home has now: its character (its presets without the level ones, and without
 * what a level preset brought), and its power level. A rules mode of "careful" that policy.json
 * says by itself is not counted as the level: onboarding writes it for "commands ask me first"
 * (actions.ts), and the level stays what the presets and the guard say.
 */
export function homeBase(paths: Paths): Base {
  const presets = homePresets(paths)
  const file = readFile(paths.policy)
  const { mode: _mode, ...withoutMode } = file
  const level = levelOf(paths.root, presets, rulesWith(paths.root, presets, withoutMode)).level
  return { character: presets.filter((name) => !LEVEL_PRESETS.includes(name)), level }
}

/**
 * The home read under a base. `asIs` keeps the home's own list of presets in its own order (for
 * reading what a home has now); otherwise the list is the one the base writes.
 */
export function groundFor(paths: Paths, base: Base, options: { asIs?: boolean } = {}): Ground {
  const fresh = !existsSync(paths.config)
  const file = readFile(paths.config)
  const presets = options.asIs ? homePresets(paths) : presetsFor(paths.root, base.level, base.character)
  const rules = clone(readFile(paths.policy))
  if (!options.asIs) policyFor(base.level, rules)
  const content = { ...file }
  if (presets.length) content.presets = presets
  else delete content.presets
  return { paths, fresh, base, presets, file, rules, config: settingsWith(paths, content), policy: rulesWith(paths.root, presets, rules), unsaid: unsaidFor(paths.root, presets) }
}

/** What a fresh home has: the defaults, no presets, full power. For "what differs from the defaults". */
export function defaultGround(paths: Paths): Ground {
  return { paths, fresh: true, base: { character: [], level: 'full' }, presets: [], file: {}, rules: {}, config: withPartDefaults(fullDefaults()), policy: defaultPolicy(), unsaid: withPartDefaults(fullDefaults()) }
}

/**
 * What the rules judge a call against, for a home that may not be running: its own folders, its
 * protected files and its setup, as the running assistant names them (Assistant.policyContext).
 * Other people's homes and its checkout are left out: no answer here depends on them.
 */
export function judgeContext(paths: Paths): Omit<PolicyContext, 'policy' | 'tainted'> {
  const home = paths.root.split('/').pop() ?? ''
  return {
    roots: [paths.workspace, paths.state],
    protected: [paths.policy, paths.config, join(paths.root, 'config.local.json'), paths.areas, paths.db],
    protectedNames: ['policy.json', `${home}/config.json`, `${home}/config.local.json`, `${home}/areas`, 'state.db'],
    secrets: [paths.private, paths.key],
    others: [],
    setup: [paths.extensions, join(paths.root, 'presets'), join(paths.root, 'words.json')],
    setupNames: [`${home}/extensions`, `${home}/presets`, `${home}/words.json`],
    self: [],
    cwd: paths.workspace,
    memory: [paths.state, paths.soul, paths.prompts],
    env: {},
  }
}
