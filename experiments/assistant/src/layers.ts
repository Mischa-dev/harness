// Layers: how one assistant becomes a different one for each person.
//
// A preset is a folder that reshapes the assistant: settings, rules, the words it is given
// (prompts), its character, the sentences it says. Presets ship in the checkout's presets/
// folder; a home's own presets/ folder holds the owner's, and wins by name.
//
//   presets/<name>/
//     preset.json    { "description", "extends": [...], "config": { ...settings... }, "policy": { ...rules... } }
//     prompts/*.md   prompt files that replace the built-in ones of the same name
//     SOUL.md        the character, used while the home's own is untouched
//     words.json     sentences the assistant says itself (src/words.ts)
//     skills/        skills that come with it
//
// A home names its presets in config.json ("presets": ["chief-of-staff", "short-answers"]).
// They stack: each lies over the one before it, and all lie under the home's own files, so
// whatever the owner wrote themselves always wins. A mode (settings "modes") is the same
// thing switched on for a while: its presets lie over the home's files until it ends.
//
// Every lookup that can be layered goes through this file, so "where does this come from"
// has one answer: `places(root)` lists the folders in the order they win.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const builtinPresets = fileURLToPath(new URL('../presets/', import.meta.url))

export type Preset = {
  name: string
  dir: string
  /** Ships with the assistant, as opposed to one in the home's presets/ folder. */
  builtin: boolean
  description: string
  extends: string[]
  /** A partial config.json. */
  config: Record<string, unknown>
  /** A partial policy.json. Its lists are added to the rules in force, never replace them. */
  policy: Record<string, unknown>
  /** Any other keys of preset.json, kept for parts that give them a meaning. */
  extra: Record<string, unknown>
  /** What is wrong with the file itself. A preset with problems is never applied. */
  problems: string[]
}

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** The home's own presets come first: a preset of the owner's replaces a built-in one of the same name. */
export const presetFolders = (root: string): { dir: string; builtin: boolean }[] => [
  { dir: join(root, 'presets'), builtin: false },
  { dir: builtinPresets, builtin: true },
]

function read(dir: string, name: string, builtin: boolean): Preset {
  const preset: Preset = { name, dir, builtin, description: '', extends: [], config: {}, policy: {}, extra: {}, problems: [] }
  const file = join(dir, 'preset.json')
  // A folder with only prompts or a SOUL.md in it is a preset too.
  if (!existsSync(file)) return preset
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    preset.problems.push(`preset.json is not valid JSON: ${e instanceof Error ? e.message : e}`)
    return preset
  }
  if (!isObject(value)) {
    preset.problems.push('preset.json must be a JSON object')
    return preset
  }
  const { description, extends: base, config, policy, $schema: _schema, name: _name, ...extra } = value
  if (typeof description === 'string') preset.description = description
  else if (description !== undefined) preset.problems.push('description must be text')
  if (Array.isArray(base) && base.every((b) => typeof b === 'string')) preset.extends = base as string[]
  else if (typeof base === 'string') preset.extends = [base]
  else if (base !== undefined) preset.problems.push('extends must be a list of preset names')
  if (isObject(config)) preset.config = config
  else if (config !== undefined) preset.problems.push('config must be an object, shaped like config.json')
  if (isObject(policy)) preset.policy = policy
  else if (policy !== undefined) preset.problems.push('policy must be an object, shaped like policy.json')
  // Which presets a home uses is the home's to say. A preset builds on others with "extends".
  if ('presets' in preset.config) preset.problems.push('config.presets is not allowed in a preset: use "extends"')
  preset.extra = extra
  return preset
}

export function findPreset(root: string, name: string): Preset | undefined {
  if (!NAME.test(name)) return undefined
  for (const { dir, builtin } of presetFolders(root)) if (isDir(join(dir, name))) return read(join(dir, name), name, builtin)
  return undefined
}

/** Every preset this home can use, by name. The home's own hide built-in ones of the same name. */
export function listPresets(root: string): Preset[] {
  const seen = new Map<string, Preset>()
  for (const { dir, builtin } of presetFolders(root)) {
    if (!isDir(dir)) continue
    for (const name of readdirSync(dir).sort()) if (NAME.test(name) && !seen.has(name) && isDir(join(dir, name))) seen.set(name, read(join(dir, name), name, builtin))
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The presets to apply for a list of names, lowest first: what a preset extends comes before
 * it, and each is applied once, at its first place. Problems name what cannot be used.
 */
export function resolvePresets(root: string, names: string[]): { stack: Preset[]; problems: string[] } {
  const stack: Preset[] = []
  const problems: string[] = []
  const done = new Set<string>()
  const visit = (name: string, path: string[]) => {
    if (done.has(name)) return
    if (path.includes(name)) {
      problems.push(`presets extend each other in a circle: ${[...path, name].join(' > ')}`)
      return
    }
    const preset = findPreset(root, name)
    if (!preset) {
      const known = listPresets(root).map((p) => p.name)
      problems.push(`no preset called "${name}"${path.length ? ` (extended by "${path[path.length - 1]}")` : ''}. ${known.length ? `Known: ${known.join(', ')}` : 'None are installed'}`)
      return
    }
    for (const base of preset.extends) visit(base, [...path, name])
    done.add(name)
    if (preset.problems.length) problems.push(...preset.problems.map((p) => `preset "${name}": ${p}`))
    else stack.push(preset)
  }
  for (const name of names) visit(name, [])
  return { stack, problems }
}

// --- which layers are in force for a home ---

export type Layers = {
  /** Presets under the home's own files, lowest first. */
  under: Preset[]
  /** Presets of the modes that are on, over the home's own files, lowest first. */
  over: Preset[]
  /** The modes that are on, in the order they were applied. */
  modes: string[]
}

// Recorded by loadConfig every time the settings load, so that prompts, rules and words
// follow the same presets as the settings without each reader working them out again.
const inForce = new Map<string, Layers>()

export function setLayers(root: string, layers: Layers) {
  inForce.set(root, layers)
}

/** The layers of a home. Before its settings were ever loaded in this process: its presets as config.json names them, with no mode on. */
export function layersOf(root: string): Layers {
  const known = inForce.get(root)
  if (known) return known
  let names: string[] = []
  for (const file of ['config.json', 'config.local.json']) {
    try {
      const value = JSON.parse(readFileSync(join(root, file), 'utf8')) as { presets?: unknown }
      if (Array.isArray(value.presets)) names = value.presets.filter((n): n is string => typeof n === 'string')
    } catch {
      // No file, or one that cannot be read: loading the settings reports that.
    }
  }
  return { under: resolvePresets(root, names).stack, over: [], modes: [] }
}

// Which modes are on is known to the running assistant (it keeps them in its store). It says so
// here, so that a part that loads the settings itself, with loadConfig(paths), gets the settings
// in force and does not take the modes' presets away from prompts and rules by loading them.
const modeSources = new Map<string, () => string[]>()

/** The running assistant of a home says where to read which modes are on. Undefined: it no longer does. */
export function setModeSource(root: string, read: (() => string[]) | undefined) {
  if (read) modeSources.set(root, read)
  else modeSources.delete(root)
}

/** Who says which modes are on for a home, if anyone. */
export const modeSourceOf = (root: string) => modeSources.get(root)

/** The modes that are on for a home, as its running assistant says; none when no assistant for it runs in this process. */
export function modesInForce(root: string): string[] {
  try {
    return modeSources.get(root)?.() ?? []
  } catch {
    // The assistant was closed: nothing is on as far as this process knows.
    return []
  }
}

export type Place = { dir: string; from: string }

/**
 * Where a layered file is looked for, the winner first: the presets of the modes that are on,
 * then the home itself, then the home's presets. What ships with the assistant comes after
 * all of these and is the caller's to add, because it lives somewhere else for each kind of file.
 */
export function places(root: string): Place[] {
  const { under, over } = layersOf(root)
  const preset = (p: Preset): Place => ({ dir: p.dir, from: `preset ${p.name}` })
  return [...over.map(preset).reverse(), { dir: root, from: 'home' }, ...under.map(preset).reverse()]
}

/** The first of the places that has this file (a path relative to a home or a preset folder), or undefined. */
export function findLayered(root: string, relative: string): (Place & { file: string }) | undefined {
  for (const place of places(root)) {
    const file = join(place.dir, relative)
    if (statSync(file, { throwIfNoEntry: false })?.isFile()) return { ...place, file }
  }
  return undefined
}

/** Every place that has this file, the lowest first: for files that are merged (words.json) instead of replaced. */
export function allLayered(root: string, relative: string): (Place & { file: string })[] {
  return places(root)
    .map((place) => ({ ...place, file: join(place.dir, relative) }))
    .filter((p) => statSync(p.file, { throwIfNoEntry: false })?.isFile())
    .reverse()
}

/**
 * A partial settings object as a flat list, one line for each value it sets: "limits.notifyPerDay" = 2.
 * Lists count as one value, because a layer replaces a list whole. For showing what a preset or a mode changes.
 */
export function flatSettings(config: Record<string, unknown>, prefix = ''): { path: string; value: unknown }[] {
  return Object.entries(config).flatMap(([key, value]) => (isObject(value) && Object.keys(value).length ? flatSettings(value, `${prefix}${key}.`) : [{ path: `${prefix}${key}`, value }]))
}
