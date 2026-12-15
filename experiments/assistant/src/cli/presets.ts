// Presets at the command line: reading the names a person typed, refusing one that cannot be
// used with the list of the ones that can, and saying in a few lines what a preset changes.
//
// A preset is a folder that reshapes the assistant (src/layers.ts): settings, rules, prompt
// files, a character, reworded sentences, skills. `setup`, `init`, `household add` and
// `doctor` all use this file, so they say the same thing about the same preset.
//
// Nothing here prints or writes. To show one more kind of thing a preset can bring, add it
// to changesOf() and to the sentence in changeLines().

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { checkConfig, checkPreset } from '../config.ts'
import type { Paths } from '../home.ts'
import { builtinPresets, listPresets, resolvePresets, type Preset } from '../layers.ts'
import { clone, isObject, showPath, type Obj } from './settings.ts'

/** What a person types for "no preset at all". */
const PLAIN = /^(none|plain|no|off|0)$/i

const RULE_LISTS = ['allow', 'alwaysAsk', 'deny', 'learned', 'outside']

const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
const filesIn = (dir: string, wanted: (name: string) => boolean) => (isDir(dir) ? readdirSync(dir).filter(wanted).sort() : [])
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''))
/** The first few, and how many more there are. */
const some = (items: string[], most = 5) => (items.length > most ? `${items.slice(0, most).join(', ')} and ${items.length - most} more` : list(items))

/** The presets a home can use, by name, with the line that says what each is. Broken ones are listed too, so they can be named. */
export const installed = (root: string): Preset[] => listPresets(root)

/** "a, b" as typed after --preset or at the question, as a list of names. "none" or "plain" is the empty list. */
export function presetNames(typed: string[]): string[] {
  const names = typed.flatMap((t) => t.split(/[\s,]+/)).map((n) => n.trim()).filter(Boolean)
  return names.every((n) => PLAIN.test(n)) ? [] : [...new Set(names.filter((n) => !PLAIN.test(n)))]
}

/** One line that lists what can be chosen, for a refusal. */
export function knownLine(root: string): string {
  const known = installed(root).map((p) => p.name)
  return known.length ? `The presets here are: ${known.join(', ')}. For none of them: --preset none.` : `No presets are installed here: there is no presets/ folder in the checkout or in ${root}.`
}

/**
 * What stops these presets from being used in this home, or an empty list. A name nobody
 * knows comes first, with the ones there are. Then the real settings check runs over the
 * settings as they would be with these presets, so a preset that clashes with what config.json
 * already says is caught before anything is written.
 */
export function presetProblems(paths: Paths, names: string[], file: Obj | undefined): string[] {
  const unknown = names.filter((name) => !installed(paths.root).some((p) => p.name === name))
  if (unknown.length) return [`There is no preset called ${list(unknown.map((n) => `"${n}"`))}. ${knownLine(paths.root)}`]
  const broken = names.flatMap((name) => checkPreset(paths.root, name).map((p) => (p.startsWith('preset "') || p.startsWith('presets ') ? p : `preset "${name}": ${p}`)))
  if (broken.length) return [...new Set(broken)]
  const content: Obj = { ...clone(file ?? {}) }
  if (names.length) content.presets = names
  else delete content.presets
  return checkConfig(content, paths)
}

export type PresetChanges = {
  /** Settings it sets, as paths ("limits.notifyPerDay"). */
  settings: string[]
  /** How many rules it adds, over all the lists. */
  rules: number
  /** The rules mode it asks for ("careful", "trusted"), when it names one. */
  mode?: string
  /** Prompt files it brings. */
  prompts: string[]
  /** It has a SOUL.md of its own. */
  soul: boolean
  /** Sentences it rewords (words.json). */
  words: number
  skills: string[]
  /** Modes it defines, by name. */
  modes: string[]
}

/** The leaves of a partial config.json, as paths. A list or a null is one leaf. */
function leaves(value: unknown, parts: string[] = []): string[] {
  if (!isObject(value) || !Object.keys(value).length) return parts.length ? [showPath(parts)] : []
  return Object.entries(value).flatMap(([key, child]) => leaves(child, [...parts, key]))
}

/** What one preset brings, read from its folder. */
export function changesOf(preset: Preset): PresetChanges {
  const { modes, ...config } = preset.config
  let words = 0
  try {
    const file = join(preset.dir, 'words.json')
    if (existsSync(file)) words = Object.keys(JSON.parse(readFileSync(file, 'utf8')) as Obj).filter((k) => k !== '$schema').length
  } catch {
    // An unreadable words file is doctor's to report (wordProblems). Here it counts as none.
  }
  return {
    settings: leaves(config),
    rules: RULE_LISTS.reduce((n, key) => n + (Array.isArray(preset.policy[key]) ? (preset.policy[key] as unknown[]).length : 0), 0),
    ...(typeof preset.policy.mode === 'string' ? { mode: preset.policy.mode } : {}),
    prompts: filesIn(join(preset.dir, 'prompts'), (f) => f.endsWith('.md')),
    soul: existsSync(join(preset.dir, 'SOUL.md')),
    words,
    skills: filesIn(join(preset.dir, 'skills'), (f) => isDir(join(preset.dir, 'skills', f))),
    modes: isObject(modes) ? Object.keys(modes) : [],
  }
}

/** What a preset changes, as one sentence. */
export function changeSentence(preset: Preset): string {
  const c = changesOf(preset)
  const pieces = [
    ...(c.settings.length ? [`sets ${plural(c.settings.length, 'setting')} (${some(c.settings)})`] : []),
    ...(c.modes.length ? [`adds the ${c.modes.length === 1 ? 'mode' : 'modes'} ${list(c.modes)}`] : []),
    ...(c.mode ? [`asks for the "${c.mode}" rules mode`] : []),
    ...(c.rules ? [`adds ${plural(c.rules, 'rule')}`] : []),
    ...(c.prompts.length ? [`brings its own words for ${some(c.prompts, 4)}`] : []),
    ...(c.soul ? ['has a character of its own (SOUL.md)'] : []),
    ...(c.words ? [`rewords ${plural(c.words, 'sentence')}`] : []),
    ...(c.skills.length ? [`comes with the ${c.skills.length === 1 ? 'skill' : 'skills'} ${some(c.skills, 4)}`] : []),
  ]
  if (!pieces.length) return 'It changes nothing yet: its folder is empty.'
  const text = pieces.length > 1 ? `${pieces.slice(0, -1).join(', ')}, and ${pieces.at(-1)}` : pieces[0]!
  return `It ${text}.`
}

/**
 * What a list of presets does to an assistant, two lines each: what it is, and what it
 * changes. A preset that a named one extends is listed too, before it, because it applies first.
 */
export function changeLines(root: string, names: string[]): string[] {
  const lines: string[] = []
  const { stack } = resolvePresets(root, names)
  for (const preset of stack) {
    const on = stack.find((p) => p.extends.includes(preset.name))
    const pulled = names.includes(preset.name) || !on ? '' : ` (which ${on.name} builds on)`
    lines.push(`  ${preset.name}${pulled}: ${preset.description || 'no description'}`, `    ${changeSentence(preset)}`)
  }
  return lines
}

/** The names of the home's own presets that stand in for a built-in one of the same name. */
export function hidingBuiltin(root: string): string[] {
  return filesIn(join(root, 'presets'), (name) => isDir(join(root, 'presets', name)) && isDir(join(builtinPresets, name)))
}
