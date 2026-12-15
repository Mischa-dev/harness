// Reading a preset for people: what it changes, which files it has, what is wrong with it.
//
// A preset is a folder (src/layers.ts reads it and config.ts applies it). This file answers
// the questions the dashboard, the chat command and the command line ask about one: "what
// does it change", worked out from the folder itself rather than from its description, so
// the answer is true even for a preset someone wrote by hand.
//
// To show one more kind of thing a preset can bring: add it to Changes and changesOf(), and
// to the sentence in changeWords().

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { checkPreset } from '../config.ts'
import { builtinPrompts, type Paths } from '../home.ts'
import { flatSettings, listPresets, resolvePresets, type Preset } from '../layers.ts'

/** The rule lists of policy.json. A preset's lists are added to the rules in force. */
export const RULE_LISTS = ['allow', 'alwaysAsk', 'deny', 'learned', 'outside'] as const
/** The single values of policy.json. A preset's sit under policy.json. */
export const RULE_VALUES = ['mode', 'promoteAfter', 'taintedMemory', 'afterOutside'] as const

export type Changes = {
  /** Every setting it sets, as a path and the value. A list is one value, because a layer replaces a list whole. */
  settings: { path: string; value: unknown }[]
  /** Every rule it adds, by list. */
  rules: { list: string; rule: string }[]
  /** The single rule values it sets (mode, promoteAfter, taintedMemory, afterOutside). */
  policy: { path: string; value: unknown }[]
  /** Prompt files it brings, by name. */
  prompts: string[]
  /** It has a SOUL.md of its own. */
  soul: boolean
  /** How many sentences its words.json rewords. */
  words: number
  /** Skills it brings, by folder name. */
  skills: string[]
  /** Modes it defines, by name. */
  modes: string[]
}

const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** The names in a folder that pass a test, sorted. Nothing when the folder is not there. */
const namesIn = (dir: string, wanted: (name: string) => boolean) => (isDir(dir) ? readdirSync(dir).filter(wanted).sort() : [])

/** How many sentences a words.json rewords. A file that cannot be read counts as none: the words check names it. */
function wordCount(dir: string): number {
  const file = join(dir, 'words.json')
  if (!isFile(file)) return 0
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return isObject(value) ? Object.entries(value).filter(([key, text]) => key !== '$schema' && typeof text === 'string').length : 0
  } catch {
    return 0
  }
}

/** What one preset changes, read from its own folder. What it extends is not counted here: that preset says it itself. */
export function changesOf(preset: Preset): Changes {
  const rules: Changes['rules'] = []
  for (const list of RULE_LISTS) {
    const value = preset.policy[list]
    if (Array.isArray(value)) for (const rule of value) if (typeof rule === 'string') rules.push({ list, rule })
  }
  const modes = isObject(preset.config.modes) ? Object.keys(preset.config.modes) : []
  return {
    settings: flatSettings(preset.config),
    rules,
    policy: RULE_VALUES.filter((key) => preset.policy[key] !== undefined).map((key) => ({ path: key, value: preset.policy[key] })),
    prompts: namesIn(join(preset.dir, 'prompts'), (name) => name.endsWith('.md')),
    soul: isFile(join(preset.dir, 'SOUL.md')),
    words: wordCount(preset.dir),
    skills: namesIn(join(preset.dir, 'skills'), (name) => isFile(join(preset.dir, 'skills', name, 'SKILL.md'))),
    modes,
  }
}

/**
 * The sentences that say what a preset changes, by key. The chat command registers them as
 * words (presets.change-<key>), so a home or a preset can reword them; the command line uses
 * them as they are.
 */
export const CHANGE_WORDS: Record<string, string> = {
  extends: 'Builds on {{names}}, which apply first.',
  settings: 'Settings: {{list}}.',
  more: '{{list}} and {{count}} more',
  modes: 'Adds the modes {{names}}.',
  policy: 'Rules: {{list}}.',
  rules: 'Adds to {{list}}: {{rules}}.',
  prompts: 'Its own words for {{names}}.',
  soul: 'A character of its own (SOUL.md), used while your own SOUL.md is untouched.',
  words: 'Rewords {{count}} of the sentences the assistant says itself.',
  skills: 'Comes with the skills {{names}}.',
  empty: 'It changes nothing: its folder has no settings, rules, prompts or character yet.',
}
export type Wording = (key: string, values?: Record<string, string | number>) => string
/** The sentences above, filled in as they are. */
export const plainWording: Wording = (key, values = {}) => (CHANGE_WORDS[key] ?? key).replace(/\{\{(\w+)\}\}/g, (all, name: string) => (name in values ? String(values[name]) : all))

const show = (value: unknown) => (typeof value === 'string' ? `"${value}"` : JSON.stringify(value))

/**
 * What a preset changes, in sentences, most telling first. `full` lists every setting and rule;
 * without it, a long list is cut to the first few and a count.
 */
export function changeWords(preset: Preset, options: { full?: boolean; word?: Wording } = {}): string[] {
  const word = options.word ?? plainWording
  const c = changesOf(preset)
  const most = 6
  const some = (items: string[]) => (options.full || items.length <= most ? items.join(', ') : word('more', { list: items.slice(0, most).join(', '), count: items.length - most }))
  const lines: string[] = []
  if (preset.extends.length) lines.push(word('extends', { names: preset.extends.join(', ') }))
  // Modes are shown on their own, not as a dozen setting paths under "modes.".
  const settings = c.settings.filter((s) => !s.path.startsWith('modes.'))
  if (settings.length) lines.push(word('settings', { list: some(settings.map((s) => `${s.path} = ${show(s.value)}`)) }))
  if (c.modes.length) lines.push(word('modes', { names: c.modes.join(', ') }))
  if (c.policy.length) lines.push(word('policy', { list: c.policy.map((p) => `${p.path} = ${show(p.value)}`).join(', ') }))
  for (const name of RULE_LISTS) {
    const rules = c.rules.filter((r) => r.list === name).map((r) => r.rule)
    if (rules.length) lines.push(word('rules', { list: name, rules: some(rules) }))
  }
  if (c.prompts.length) lines.push(word('prompts', { names: c.prompts.join(', ') }))
  if (c.soul) lines.push(word('soul'))
  if (c.words) lines.push(word('words', { count: c.words }))
  if (c.skills.length) lines.push(word('skills', { names: c.skills.join(', ') }))
  if (!lines.length) lines.push(word('empty'))
  return lines
}

/** Every file in a preset's folder with its text, for showing it whole. Hidden files and anything that is not text are left out. */
export function presetFiles(preset: Preset, most = 200): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith('.') || out.length >= most) continue
      const full = join(dir, name)
      if (isDir(full)) walk(full)
      else if (/\.(md|json|txt)$/i.test(name) && statSync(full).size <= 200_000) out.push({ path: relative(preset.dir, full), text: readFileSync(full, 'utf8') })
    }
  }
  if (isDir(preset.dir)) walk(preset.dir)
  return out
}

// --- the values a prompt may fill in ---------------------------------------------------------------

/** Values every prompt is given (promptValues in src/prompt.ts), and the ones routines and the system prompt add. */
export const COMMON_VALUES = ['name', 'owner', 'timezone', 'state', 'workspace', 'home', 'areas', 'taste']
export const ROUTINE_VALUES = ['day', 'today', 'area']
export const SYSTEM_VALUES = ['initiative']

const VALUE = /\{\{(\w+)\}\}/g
export const valuesIn = (text: string) => [...new Set([...text.matchAll(VALUE)].map((m) => m[1]!))]

/**
 * The {{names}} in a preset's prompt that nothing fills in, so the model would see the braces.
 * A prompt that replaces a built-in one may use what the built-in uses; any prompt may use the
 * common values and the ones routines are given.
 */
export function unknownValues(name: string, text: string): string[] {
  const builtin = join(builtinPrompts, name)
  const known = new Set([...COMMON_VALUES, ...ROUTINE_VALUES, ...SYSTEM_VALUES, ...(isFile(builtin) ? valuesIn(readFileSync(builtin, 'utf8')) : [])])
  return valuesIn(text).filter((v) => !known.has(v))
}

/**
 * What is wrong with a preset: its own check (file, settings, rules, over the defaults), and
 * prompts that would show the model a value nothing fills in.
 */
export function presetProblems(root: string, preset: Preset): string[] {
  const found = checkPreset(root, preset.name)
  for (const file of namesIn(join(preset.dir, 'prompts'), (n) => n.endsWith('.md'))) {
    const unknown = unknownValues(file, readFileSync(join(preset.dir, 'prompts', file), 'utf8'))
    if (unknown.length) found.push(`prompts/${file}: nothing fills in ${unknown.map((v) => `{{${v}}}`).join(', ')}, so the model would see the braces`)
  }
  return found
}

export type PresetInfo = {
  name: string
  description: string
  builtin: boolean
  extends: string[]
  /** The home uses it: it names it, or a preset it names builds on it. */
  inUse: boolean
  problems: string[]
  changes: Changes
}

/** The presets a home names, and every preset that applies because of them, lowest first. */
export function presetsInForce(root: string, names: string[]): string[] {
  return resolvePresets(root, names).stack.map((p) => p.name)
}

/** Everything the dashboard shows about one preset. */
export function presetInfo(root: string, preset: Preset, inForce: string[]): PresetInfo {
  return {
    name: preset.name,
    description: preset.description,
    builtin: preset.builtin,
    extends: preset.extends,
    inUse: inForce.includes(preset.name),
    problems: presetProblems(root, preset),
    changes: changesOf(preset),
  }
}

/** Every preset a home can use, with what each changes. */
export function presetList(paths: Paths, names: string[]): { inUse: string[]; presets: PresetInfo[] } {
  const inForce = presetsInForce(paths.root, names)
  return { inUse: names, presets: listPresets(paths.root).map((preset) => presetInfo(paths.root, preset, inForce)) }
}

/** The names a home's config.json gives, read from the file (not the settings in force, which a mode or the environment may cover). */
export function namedInFile(paths: Paths): string[] {
  if (!existsSync(paths.config)) return []
  try {
    const value = JSON.parse(readFileSync(paths.config, 'utf8')) as { presets?: unknown }
    return Array.isArray(value.presets) ? value.presets.filter((n): n is string => typeof n === 'string') : []
  } catch {
    return []
  }
}
