// Making a preset: an empty one to fill in by hand ("preset new"), or one that holds how this
// home differs from a fresh one ("preset save"), so a person can hand their setup to someone else.
//
// Saving copies only what is safe to give away. It never reads private/ (the database, the
// dashboard key, engine sessions). It leaves out what points at the owner's own accounts,
// machines and people (channels, tool servers, sources, the household, hooks), the rules that
// let things run without asking (those are each person's own to give), and any value or file
// that looks like a key or a token. Everything left out is named in the answer, with the reason.
//
// To carry one more kind of thing over: add it in savePreset(), and say in `left` what is not.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { checkPreset, defaultPolicy } from '../config.ts'
import { builtinPrompts, soulOf, writeAtomic, type Paths } from '../home.ts'
import { builtinPresets, findPreset } from '../layers.ts'
import { applyRules, RULES } from '../parts/redact.ts'

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
type Obj = Record<string, unknown>
const isObject = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value)
const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true
const looksSecret = (text: string) => applyRules(text, RULES) !== text

function readObject(file: string): Obj | undefined {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Why a name cannot be used for a new preset folder here, or undefined. */
export function newNameProblem(paths: Paths, name: string, dir: string): string | undefined {
  if (!NAME.test(name)) return `"${name}" cannot be a preset's name. Use lowercase letters, digits and "-", such as "my-setup".`
  if (existsSync(dir)) return `There is already a folder at ${dir}. Pick another name, or remove that folder first.`
  if (isDir(join(builtinPresets, name)) && dir.startsWith(join(paths.root, 'presets'))) return `"${name}" is the name of a built-in preset, and yours would be used in its place. Pick another name.`
  return undefined
}

/** The preset.json of a new, empty preset, with a line on each part. JSON has no comments, so the notes are under "//", which the assistant ignores. */
export function scaffoldText(name: string): string {
  const file = {
    '//': [
      `The preset "${name}". Add it to a home with: preset add ${name}. Check it with: preset check ${name}.`,
      'description: one line on who it is for and what it changes.',
      'extends: other presets it builds on, by name. They apply first.',
      'config: settings, shaped like config.json, naming only what differs. "config doc" lists every setting.',
      'policy: rules, shaped like policy.json. Its lists (allow, alwaysAsk, deny, outside) are added to the rules in force and never remove one.',
      'Next to this file: prompts/<name>.md replaces the built-in prompt of that name, SOUL.md gives a character, words.json rewords what the assistant says itself, skills/<name>/SKILL.md adds a skill.',
    ],
    description: '',
    extends: [],
    config: {},
    policy: {},
  }
  return JSON.stringify(file, null, 2) + '\n'
}

/** Make an empty preset in the home's presets/ folder. Returns its folder. */
export function scaffoldPreset(paths: Paths, name: string): { dir: string; problem?: string } {
  const dir = join(paths.root, 'presets', name)
  const problem = newNameProblem(paths, name, dir)
  if (problem) return { dir, problem }
  mkdirSync(join(dir, 'prompts'), { recursive: true })
  writeAtomic(join(dir, 'preset.json'), scaffoldText(name))
  return { dir }
}

export type Saved = {
  dir: string
  /** Files written, relative to the preset's folder. */
  wrote: string[]
  /** What was left out, each with the reason. */
  left: string[]
  /** What is wrong with the new preset, when it was saved into this home and can be checked here. */
  problems: string[]
  problem?: string
}

/** Settings that point at the owner's own accounts, machines or people, with the reason, by top-level key. */
const PERSONAL: Record<string, string> = {
  owner: 'your name',
  timezone: 'your timezone',
  host: 'the address the dashboard listens on, which belongs to this machine',
  port: 'the port, which belongs to this machine',
  channels: 'your channels, which point at your own chats and accounts',
  mcp: 'your tool servers, which point at your own accounts',
  sources: 'your sources, which watch your own feeds, files and accounts',
}
/** Part settings that hold people or addresses. */
const PERSONAL_PARTS: Record<string, string> = {
  handoff: 'the household, which names your people',
  hooks: 'your webhooks, which name your own services',
}

/** Drop every text value that looks like a key or a token, and say where it was. */
function dropSecrets(value: unknown, path: string, left: string[]): unknown {
  if (typeof value === 'string') {
    if (!looksSecret(value)) return value
    left.push(`${path}: it looks like a key or a token`)
    return undefined
  }
  if (Array.isArray(value)) return value.map((v, i) => dropSecrets(v, `${path}[${i}]`, left)).filter((v) => v !== undefined)
  if (isObject(value)) {
    const out: Obj = {}
    for (const [k, v] of Object.entries(value)) {
      const kept = dropSecrets(v, path ? `${path}.${k}` : k, left)
      if (kept !== undefined) out[k] = kept
    }
    return out
  }
  return value
}

/**
 * Write how this home differs from a fresh one as a new preset: its config.json (less what is
 * personal), the rules it adds that only ever ask or refuse, its own prompt files, its SOUL.md
 * when it was changed, and its words.json. It builds on the presets the home uses, by name.
 * `to` puts the folder somewhere else than the home's presets/, to hand it over.
 */
export function savePreset(paths: Paths, name: string, options: { description?: string; to?: string } = {}): Saved {
  const dir = join(options.to ?? join(paths.root, 'presets'), name)
  const saved: Saved = { dir, wrote: [], left: [], problems: [] }
  const problem = newNameProblem(paths, name, dir)
  if (problem) return { ...saved, problem }
  const left = saved.left
  const files: { path: string; text: string }[] = []

  // --- settings ---
  const own = readObject(paths.config) ?? {}
  const { $schema: _schema, presets, ...rest } = own
  const base = Array.isArray(presets) ? presets.filter((n): n is string => typeof n === 'string') : []
  for (const n of base) if (findPreset(paths.root, n) && !findPreset(paths.root, n)!.builtin) left.push(`It builds on your own preset "${n}", which is not copied: hand that folder over too.`)
  const config: Obj = {}
  for (const [key, value] of Object.entries(rest)) {
    if (PERSONAL[key]) left.push(`${key}: ${PERSONAL[key]}.`)
    else config[key] = structuredClone(value)
  }
  // Which models to use is part of a setup, but a profile's engine options may name key files and addresses.
  if (isObject(config.profiles))
    for (const [profile, value] of Object.entries(config.profiles))
      if (isObject(value) && 'options' in value) {
        delete value.options
        left.push(`profiles.${profile}.options: engine options can name key files and addresses on this machine.`)
      }
  if (isObject(config.settings))
    for (const part of Object.keys(config.settings))
      if (PERSONAL_PARTS[part]) {
        delete config.settings[part]
        left.push(`settings.${part}: ${PERSONAL_PARTS[part]}.`)
      }
  const cleanConfig = dropSecrets(config, '', left) as Obj

  // --- rules: only those that ask or refuse; a rule that lets something run is each person's own to give ---
  const policyFile = readObject(paths.policy) ?? {}
  const defaults = defaultPolicy()
  const policy: Obj = {}
  for (const list of ['alwaysAsk', 'deny', 'outside'] as const) {
    const mine = Array.isArray(policyFile[list]) ? (policyFile[list] as unknown[]).filter((r): r is string => typeof r === 'string') : []
    const added = mine.filter((r) => !(defaults[list] as string[]).includes(r))
    if (added.length) policy[list] = added
  }
  for (const list of ['allow', 'learned'] as const) {
    const mine = Array.isArray(policyFile[list]) ? (policyFile[list] as unknown[]) : []
    if (mine.length) left.push(`${mine.length} ${list === 'allow' ? 'allow' : '"always allow"'} rule${mine.length === 1 ? '' : 's'} of policy.json: rules that let things run without asking are each person's own to give.`)
  }
  // Asking more is a setup worth sharing; asking less is each person's own choice.
  if (policyFile.mode === 'careful' && defaults.mode !== 'careful') policy.mode = 'careful'
  if (policyFile.mode === 'trusted' && defaults.mode !== 'trusted') left.push('The "trusted" rules mode: whoever uses the preset decides that for themselves.')
  // The outside-text guard is off by default; a home that switched it on (afterOutside, taintedMemory "ask") asks more, and that travels.
  if (policyFile.afterOutside === 'ask' && defaults.afterOutside !== 'ask') policy.afterOutside = 'ask'
  if (policyFile.taintedMemory === 'deny') policy.taintedMemory = 'deny'
  else if (policyFile.taintedMemory === 'ask' && defaults.taintedMemory === 'allow') policy.taintedMemory = 'ask'
  if (typeof policyFile.promoteAfter === 'number' && policyFile.promoteAfter > defaults.promoteAfter) policy.promoteAfter = policyFile.promoteAfter

  // --- prompts, character, wording ---
  if (isDir(paths.prompts))
    for (const file of readdirSync(paths.prompts).filter((f) => f.endsWith('.md')).sort()) {
      const text = readFileSync(join(paths.prompts, file), 'utf8')
      const shipped = join(builtinPrompts, file)
      if (isFile(shipped) && readFileSync(shipped, 'utf8') === text) continue
      if (looksSecret(text)) left.push(`prompts/${file}: it holds something that looks like a key or a token.`)
      else files.push({ path: join('prompts', file), text })
    }
  const soul = soulOf(paths)
  if (soul.from === 'home') {
    if (looksSecret(soul.text)) left.push('SOUL.md: it holds something that looks like a key or a token.')
    else files.push({ path: 'SOUL.md', text: soul.text })
  }
  const words = readObject(join(paths.root, 'words.json'))
  if (words && Object.keys(words).some((k) => k !== '$schema')) {
    const kept = dropSecrets(words, 'words.json', left) as Obj
    files.push({ path: 'words.json', text: JSON.stringify(kept, null, 2) + '\n' })
  }

  // --- what stays with this home ---
  const skills = join(paths.state, 'skills')
  if (isDir(skills) && readdirSync(skills).some((s) => isFile(join(skills, s, 'SKILL.md')))) left.push('Skills in the memory folder: they may hold personal details. Copy one by hand into the preset\'s skills/ folder if you want to share it.')
  if (isDir(paths.areas) && readdirSync(paths.areas).some((f) => f.endsWith('.md'))) left.push('Area pages: they are your own direction for your own work.')
  left.push('Memory (USER.md, MEMORY.md, notes, journal) and everything under private/ are never copied.')

  const file: Obj = {
    description: options.description ?? `Saved from the setup of the assistant called ${typeof own.name === 'string' ? own.name : 'Assistant'}.`,
    ...(base.length ? { extends: base } : {}),
    config: cleanConfig,
    ...(Object.keys(policy).length ? { policy } : {}),
  }
  mkdirSync(dir, { recursive: true })
  writeAtomic(join(dir, 'preset.json'), JSON.stringify(file, null, 2) + '\n')
  saved.wrote.push('preset.json')
  for (const f of files) {
    writeAtomic(join(dir, f.path), f.text)
    saved.wrote.push(f.path)
  }
  // A preset saved into this home can be checked as it will be used.
  if (!options.to) saved.problems = checkPreset(paths.root, name)
  return saved
}
