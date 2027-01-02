// What a change to the setup is, and every check one goes through before the owner sees it.
//
// A proposal names one exact change (ProposalInput). planChange works out what it would do
// to the home's files and what would be in force afterwards, and refuses it with a sentence
// the model can act on when it cannot be applied: the result would not pass the settings
// check, it names something a proposal may never touch, or it is already in force.
// fromOutside says whether a turn that read outside content may propose it at all.
//
// Five kinds, each written to one file of the home:
//   setting   a value in config.json, by its dotted path
//   rule      one rule added to or removed from a list of policy.json, or one of its single values
//   prompt    the home's own copy of a named prompt (prompts/<name>), whole
//   presets   which presets the home uses (config.json "presets")
//   routine   a routine added, changed or switched off (config.json "routines")
//
// Two more kinds are never proposed, only recorded, so one change log and one undo cover
// everything the assistant changes about itself (src/self/):
//   file      a whole file of its own: a prompt, a preset of the home's, a skill, an extension
//   code      a change to its own code, merged into the checkout (undone by src/self/code.ts)
//
// Applying goes through updateConfigFile / updatePolicyFile (which check before they write)
// or an atomic write of the prompt file, never around them. Undo puts the earlier value back
// only while the value is still what the change left. To add a kind: add it to KINDS, give it
// a case in planChange, and say in fromOutside when a turn that read outside content may
// propose it (when in doubt: never), and in loosens whether it loosens the rules.
//
// Nothing that looks like a secret is ever planned: planChange refuses a change whose values,
// before or after, hold one (src/tuning/secrets.ts), so none reaches the database.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Assistant } from '../assistant.ts'
import { checkPolicy, ConfigError, defaultPolicy, loadConfig, type Config } from '../config.ts'
import { promptFile, readJson, updateConfigFile, updatePolicyFile, writeAtomic, type Paths } from '../home.ts'
import { resolvePresets } from '../layers.ts'
import { settingsOf } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { holdsSecret } from './secrets.ts'

registerWords('tuning', {
  'not-set': { text: '(not set)', note: 'How a value that is not set is shown in a change.' },
})

export const KINDS = ['setting', 'rule', 'prompt', 'presets', 'routine'] as const
export type Kind = (typeof KINDS)[number]
/** Kinds that are recorded in the change log but never proposed: the self part's own changes. */
export type RecordedKind = Kind | 'file' | 'code'
/** Where a "file" change lives: each place is one folder of the home (see placeDir). */
export const PLACES = ['prompts', 'presets', 'skills', 'extensions'] as const
export type Place = (typeof PLACES)[number]
export const RULE_LISTS = ['allow', 'alwaysAsk', 'deny', 'outside', 'learned'] as const
export const RULE_VALUES = ['mode', 'promoteAfter', 'taintedMemory'] as const

/** One exact change, as the model (or a signal) asks for it. Which fields count depends on the kind. */
export type ProposalInput = {
  title: string
  why: string
  kind: Kind
  /** setting: the dotted path in config.json. rule: "mode", "promoteAfter" or "taintedMemory" for a single value. */
  path?: string
  /** setting, and a rule's single value: the new value. */
  value?: unknown
  /** rule: which list. */
  list?: (typeof RULE_LISTS)[number]
  /** rule: add the rule to the list, or remove it. */
  op?: 'add' | 'remove'
  rule?: string
  /** prompt: the file name, such as "heartbeat.md". routine: the routine's name. */
  name?: string
  /** prompt: the whole new text. */
  text?: string
  /** presets: the whole new list of names. */
  presets?: string[]
  /** routine: what to do with it. */
  action?: 'add' | 'change' | 'off'
  /** routine: its settings (add), or the ones that change (change). */
  routine?: Record<string, unknown>
}

/**
 * One value written to config.json or policy.json: where, and what the file held there before
 * and after (`had`: whether it held anything). A change is one or more of these, one per
 * value, so a whole section of the file (which may hold a key the owner wrote there) is never
 * copied into the change log.
 */
export type Edit = { key: string[]; had: boolean; fileBefore?: unknown; hadAfter: boolean; fileAfter?: unknown }

/** A change worked out against the home's files: what the owner sees, and what undo needs. */
export type Change = {
  kind: RecordedKind
  /** config.json, policy.json, prompts/<name>, or for a "file" change <place>/<path>. */
  file: string
  /** For a "file" change: which folder of the home it is in. Its path inside that folder is `path`. */
  place?: Place
  /** For a "code" change: the checkout, the branch, and the commit that merged it (src/self/code.ts). */
  code?: { checkout: string; branch: string; merge: string; base: string; files: string[]; revert?: boolean }
  /** What in the file, for a person: "initiative", "allow", "routines.sweep". */
  path?: string
  /** The value in force before and after, for showing. Left out when nothing is set. */
  before?: unknown
  after?: unknown
  /** What is written to config.json or policy.json. Not for a prompt. */
  edits?: Edit[]
  /** For a prompt or a file: whether the home had it, and its text, before and after. */
  had?: boolean
  fileBefore?: string
  hadAfter?: boolean
  fileAfter?: string
  /** For a rule added or removed: undo goes by whether the rule is there, so other rules added since are kept. */
  rule?: { list: string; add: boolean; rule: string }
}

export type Planned = { ok: true; change: Change; fingerprint: string } | { ok: false; why: string }

// --- small helpers ----------------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** JSON with the keys sorted, so two equal values always read the same. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (isObject(value))
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'undefined'
}
export const same = (a: unknown, b: unknown) => stable(a) === stable(b)

export function getIn(value: unknown, key: string[]): { had: boolean; value?: unknown } {
  let at: unknown = value
  for (const k of key) {
    if (!isObject(at) || !(k in at)) return { had: false }
    at = at[k]
  }
  return { had: true, value: at }
}
function setIn(file: Record<string, unknown>, key: string[], value: unknown) {
  let at = file
  for (const k of key.slice(0, -1)) {
    if (!isObject(at[k])) at[k] = {}
    at = at[k] as Record<string, unknown>
  }
  at[key[key.length - 1]!] = value
}
function deleteIn(file: Record<string, unknown>, key: string[]) {
  let at: unknown = file
  for (const k of key.slice(0, -1)) {
    if (!isObject(at)) return
    at = at[k]
  }
  if (isObject(at)) delete at[key[key.length - 1]!]
}
/** Put a value back into a file, or take it out when the file had none. */
const putBack = (file: Record<string, unknown>, key: string[], had: boolean, value: unknown) => (had ? setIn(file, key, structuredClone(value)) : deleteIn(file, key))

/** Every leaf of a value under a key, as [key, value]: objects are walked into, lists and plain values are leaves. */
export function leaves(key: string[], value: unknown): [string[], unknown][] {
  if (isObject(value) && Object.keys(value).length) return Object.entries(value).flatMap(([k, v]) => leaves([...key, k], v))
  return [[key, value]]
}

const readFile = (file: string): Record<string, unknown> => {
  const value = readJson(file)
  return isObject(value) ? value : {}
}

/** A value in force, by its key: a part's settings come with their defaults filled in. */
export function inForce(config: Config, key: string[]): unknown {
  if (key[0] === 'settings' && key.length >= 2) return getIn(settingsOf<Record<string, unknown>>(config, key[1]!), key.slice(2)).value
  return getIn(config, key).value
}

/** The values in force at the places a change names, shaped like the change: one value, or an object of the ones it sets. */
function picked(config: Config, key: string[], pairs: [string[], unknown][]): unknown {
  if (pairs.length === 1 && pairs[0]![0].length === key.length) return inForce(config, key)
  const out: Record<string, unknown> = {}
  for (const [leaf] of pairs) {
    const value = inForce(config, leaf)
    if (value !== undefined) setIn(out, leaf.slice(key.length), value)
  }
  return out
}

/** A value as a person reads it in a change. */
export function shown(value: unknown, paths: Paths | string): string {
  if (value === undefined) return say(paths, 'tuning.not-set')
  return typeof value === 'string' ? JSON.stringify(value) : stable(value)
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

// --- what a proposal may never touch -----------------------------------------------------------------
// These are walls in code, whatever the model or a signal asks: where the dashboard listens,
// which model runs and with what keys, the sandbox, tool servers, what code is loaded, this
// part's own limits, and anything that looks like a secret. Files are never named directly:
// a proposal only ever writes config.json, policy.json or prompts/<a known prompt>, so
// private/, the dashboard key and extensions/ are out of reach by construction.

const NEVER = new Set(['$schema', 'host', 'port', 'mcp', 'sandbox', 'parts', 'profiles', 'modes', 'presets', 'extensions'])
const SECRET_WORD = /^(key|keys|token|tokens|secret|secrets|password|passphrase|credential|credentials|auth|authorization|headers|cookie|cookies|env|url)$/i
const SECRET_END = /(Key|Keys|Token|Secret|Password|Passphrase|Credential|Credentials|Env|Auth|Headers|Url)$/

/** Whether a place in a settings file looks like it holds a key, a secret, or an address that may carry one. */
export const looksSecret = (key: string[]) => key.some((k) => SECRET_WORD.test(k) || SECRET_END.test(k))

/** Why a proposal may not touch this place in config.json, or undefined when it may. */
export function offLimits(key: string[]): string | undefined {
  const [top = '', name, leaf] = key
  const where = key.join('.')
  if (looksSecret(key)) return `"${where}" looks like a key or a secret, and a proposal can never touch one.`
  if (top === 'presets') return 'Which presets are used is changed with kind "presets".'
  if (top === 'routines') return 'Routines are changed with kind "routine".'
  if (NEVER.has(top)) return `"${top}" is part of how the assistant is run (where it listens, which model and keys, the sandbox, tool servers, what code loads, modes), and a proposal can never change it. The owner can change it themselves in the settings.`
  if (top === 'channels' && !(key.length === 3 && (leaf === 'gets' || leaf === 'enabled'))) return `Of a channel, a proposal may only change "gets" and "enabled" (channels.<name>.gets). "${where}" is not one of them.`
  if (top === 'sources' && !(key.length === 3 && ['enabled', 'everyMinutes', 'cron', 'inQuietHours'].includes(leaf!))) return `Of a source, a proposal may only change "enabled", "everyMinutes", "cron" and "inQuietHours". "${where}" is not one of them.`
  if (top === 'search' && !(key.length === 2 && name === 'maxResults')) return 'Of web search, a proposal may only change "search.maxResults".'
  if (top === 'settings' && name === 'tuning') return 'The limits on proposals themselves (settings.tuning) are the owner\'s to change, not a proposal\'s.'
  if (top === 'settings' && name === 'self') return 'How far the assistant may change itself (settings.self) is the owner\'s to change, not a proposal\'s.'
  return undefined
}

// --- working a proposal out -----------------------------------------------------------------------------

const NAME = /^[A-Za-z0-9][\w-]{0,40}$/
/** Prompt files that are not prompts in this sense: the starting texts of memory and character. */
const NOT_PROMPTS = new Set(['SOUL.md', 'USER.md', 'MEMORY.md'])
const MAX_PROMPT = 100_000

/** Whether a name is a prompt the home can have its own copy of: one the assistant knows, built in or from a preset in force. */
export function knownPrompt(paths: Paths, name: string): boolean {
  if (!/^[a-z0-9][a-z0-9_-]*\.md$/i.test(name) || NOT_PROMPTS.has(name)) return false
  try {
    promptFile(paths, name)
    return true
  } catch {
    return false
  }
}

/** The settings that would be in force with this content in config.json, or the problems with it. */
function tryConfig(a: Assistant, candidate: Record<string, unknown>): { config?: Config; problems: string[] } {
  try {
    const config = loadConfig({ ...a.paths }, { config: structuredClone(candidate) }, { modes: a.modesOn().map((m) => m.name) })
    return { config, problems: [] }
  } catch (e) {
    if (e instanceof ConfigError) return { problems: e.problems }
    return { problems: [e instanceof Error ? e.message : String(e)] }
  }
}

const refused = (why: string): Planned => ({ ok: false, why })
const problemsText = (problems: string[]) => `It would not pass the settings check: ${problems.slice(0, 5).join('; ')}. Fix the proposal and try again.`

/** The list a rule is in as policy.json has it: its own list, or the default one when it names none. */
const fileList = (file: Record<string, unknown>, list: string): string[] => (Array.isArray(file[list]) ? (file[list] as string[]) : ((defaultPolicy() as Record<string, unknown>)[list] as string[]))

/**
 * Work out one proposed change against the home as it is now. Changes nothing. A change that
 * would carry something shaped like a secret into the database, in what was asked or in the
 * value it replaces, is refused here, before anything is kept.
 */
export function planChange(a: Assistant, input: ProposalInput): Planned {
  if (holdsSecret(input, a.config))
    return refused('This change holds something that looks like a key, a token or a password. A change to the setup never carries one: name an environment variable in the settings instead, and leave the value to the owner.')
  const plan = planOne(a, input)
  if (!plan.ok) return plan
  if (holdsSecret({ before: plan.change.before, edits: plan.change.edits, fileBefore: plan.change.fileBefore }, a.config))
    return refused('The value this would replace looks like a key, a token or a password, so it cannot be kept in the change log. The owner can change it by hand.')
  return plan
}

function planOne(a: Assistant, input: ProposalInput): Planned {
  const { paths } = a
  const config = a.reload()
  switch (input.kind) {
    case 'setting': {
      if (typeof input.path !== 'string' || !input.path.trim()) return refused('Give "path": the dotted place in config.json, such as "initiative" or "limits.notifyPerDay".')
      if (!('value' in input) || input.value === undefined) return refused('Give "value": what the setting should be.')
      const key = input.path.trim().split('.')
      if (key.some((k) => !k)) return refused(`"${input.path}" is not a path. Write it like "limits.notifyPerDay".`)
      // An object is laid over what the file has, value by value, so naming one key of a section keeps the others.
      const pairs = leaves(key, input.value)
      for (const [leaf, value] of pairs) {
        const off = offLimits(leaf)
        if (off) return refused(off)
        if (isObject(value)) return refused(`"${leaf.join('.')}" is given as an empty object, which sets nothing. Give the values it should have.`)
      }
      const file = readFile(paths.config)
      if (pairs.every(([leaf, value]) => same(inForce(config, leaf), value))) return refused(`"${input.path}" is already ${shown(isObject(input.value) ? input.value : inForce(config, key), paths)}. Nothing would change.`)
      const candidate = structuredClone(file)
      const edits: Edit[] = pairs.map(([leaf, value]) => {
        const was = getIn(file, leaf)
        setIn(candidate, leaf, structuredClone(value))
        return { key: leaf, had: was.had, fileBefore: was.value, hadAfter: true, fileAfter: value }
      })
      const tried = tryConfig(a, candidate)
      if (!tried.config) return refused(problemsText(tried.problems))
      const before = picked(config, key, pairs)
      const after = picked(tried.config, key, pairs)
      if (same(after, before)) return refused(`Setting "${input.path}" in config.json would change nothing in force, because config.local.json, a mode that is on or ASSISTANT_CONFIG sets it over config.json.`)
      return { ok: true, change: { kind: 'setting', file: 'config.json', path: key.join('.'), before, after, edits }, fingerprint: `setting|${key.join('.')}|${stable(input.value)}` }
    }
    case 'rule': {
      const policy = a.policy() as unknown as Record<string, unknown>
      const file = readFile(paths.policy)
      if (input.path !== undefined && input.list === undefined) {
        if (!(RULE_VALUES as readonly string[]).includes(input.path)) return refused(`For a single value of the rules, "path" is one of: ${RULE_VALUES.join(', ')}. To add or remove a rule, give "list", "op" and "rule".`)
        if (input.value === undefined) return refused('Give "value": what it should be.')
        const before = policy[input.path]
        if (same(before, input.value)) return refused(`The rules' "${input.path}" is already ${shown(before, paths)}. Nothing would change.`)
        const candidate = { ...file, [input.path]: input.value }
        const problems = checkPolicy(candidate)
        if (problems.length) return refused(problemsText(problems))
        const was = getIn(file, [input.path])
        return { ok: true, change: { kind: 'rule', file: 'policy.json', path: input.path, before, after: input.value, edits: [{ key: [input.path], had: was.had, fileBefore: was.value, hadAfter: true, fileAfter: input.value }] }, fingerprint: `rule|${input.path}|${stable(input.value)}` }
      }
      if (!input.list || !(RULE_LISTS as readonly string[]).includes(input.list)) return refused(`"list" is one of: ${RULE_LISTS.join(', ')}.`)
      if (input.op !== 'add' && input.op !== 'remove') return refused('"op" is "add" or "remove".')
      const rule = typeof input.rule === 'string' ? input.rule.trim() : ''
      if (!rule || rule.length > 300 || /[\n\r]/.test(rule)) return refused('Give "rule": one rule on one line, written as policy.json writes them, such as "Bash(git status)" or "mcp__tasks__*".')
      // "learned" holds what the owner allowed by tapping "Always allow" on a card. Only that answer adds to it.
      if (input.list === 'learned' && input.op === 'add') return refused('Only the owner\'s "Always allow" on a card adds to "learned". Propose adding the rule to "allow" instead.')
      const inForceList = (policy[input.list] as string[] | undefined) ?? []
      const has = inForceList.includes(rule)
      if (input.op === 'add' && has) return refused(`"${rule}" is already in "${input.list}". Nothing would change.`)
      if (input.op === 'remove' && !has) return refused(`"${rule}" is not in "${input.list}". Nothing would change.`)
      const list = fileList(file, input.list)
      if (input.op === 'remove' && !list.includes(rule)) return refused(`"${rule}" comes from a preset, and a preset's rules are added to the home's, so policy.json cannot take it away. The owner can drop the preset or change it.`)
      const fileAfter = input.op === 'add' ? [...list, rule] : list.filter((r) => r !== rule)
      const problems = checkPolicy({ ...file, [input.list]: fileAfter })
      if (problems.length) return refused(problemsText(problems))
      const was = getIn(file, [input.list])
      const after = input.op === 'add' ? [...inForceList, rule] : inForceList.filter((r) => r !== rule)
      return {
        ok: true,
        change: { kind: 'rule', file: 'policy.json', path: input.list, before: inForceList, after, edits: [{ key: [input.list], had: was.had, fileBefore: was.value, hadAfter: true, fileAfter }], rule: { list: input.list, add: input.op === 'add', rule } },
        fingerprint: `rule|${input.list}|${input.op}|${rule}`,
      }
    }
    case 'prompt': {
      const name = typeof input.name === 'string' ? input.name.trim() : ''
      if (!knownPrompt(paths, name)) return refused(`"${name}" is not one of the assistant's prompts. Give the file name of a prompt the assistant has, such as "heartbeat.md" or "morning.md".`)
      if (typeof input.text !== 'string' || !input.text.trim()) return refused('Give "text": the whole new prompt, not only the lines that change.')
      if (input.text.length > MAX_PROMPT) return refused(`That prompt is longer than ${MAX_PROMPT} characters.`)
      const own = join(paths.prompts, name)
      const had = statSync(own, { throwIfNoEntry: false })?.isFile() === true
      const before = readFileSync(promptFile(paths, name).file, 'utf8')
      const text = input.text.endsWith('\n') ? input.text : `${input.text}\n`
      if (before === text || before.trim() === input.text.trim()) return refused(`That is the text "${name}" already has. Nothing would change.`)
      return { ok: true, change: { kind: 'prompt', file: `prompts/${name}`, path: name, before, after: text, had, fileBefore: had ? readFileSync(own, 'utf8') : undefined, hadAfter: true, fileAfter: text }, fingerprint: `prompt|${name}|${hash(text)}` }
    }
    case 'presets': {
      const names = input.presets
      if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) return refused('Give "presets": the whole new list of preset names, in order, such as ["chief-of-staff", "short-answers"]. An empty list uses none.')
      const before = config.presets
      if (same(before, names)) return refused(`The presets are already ${shown(before, paths)}. Nothing would change.`)
      const file = readFile(paths.config)
      const candidate = { ...structuredClone(file), presets: names }
      const tried = tryConfig(a, candidate)
      if (!tried.config) return refused(problemsText(tried.problems))
      if (!same(tried.config.presets, names)) return refused('config.local.json or ASSISTANT_CONFIG names the presets over config.json, so changing config.json would change nothing.')
      const was = getIn(file, ['presets'])
      return { ok: true, change: { kind: 'presets', file: 'config.json', path: 'presets', before, after: names, edits: [{ key: ['presets'], had: was.had, fileBefore: was.value, hadAfter: true, fileAfter: names }] }, fingerprint: `presets|${stable(names)}` }
    }
    case 'routine': {
      const name = typeof input.name === 'string' ? input.name.trim() : ''
      if (!NAME.test(name)) return refused('Give "name": the routine\'s name, one word of letters, digits, "-" and "_".')
      const action = input.action
      if (action !== 'add' && action !== 'change' && action !== 'off') return refused('"action" is "add", "change" or "off".')
      const existing = config.routines[name]
      const file = readFile(paths.config)
      const was = getIn(file, ['routines', name])
      const raw = isObject(was.value) ? structuredClone(was.value) : {}
      let fileAfter: Record<string, unknown>
      if (action === 'off') {
        if (!existing) return refused(`There is no routine called "${name}". Known: ${Object.keys(config.routines).join(', ')}.`)
        if (!existing.enabled) return refused(`The routine "${name}" is already off.`)
        fileAfter = { ...raw, enabled: false }
      } else {
        const settings = input.routine
        if (!isObject(settings) || !Object.keys(settings).length) return refused('Give "routine": its settings, such as { "prompt": "evening.md", "cron": "0 19 * * *" }.')
        for (const [leaf] of leaves(['routines', name], settings)) if (looksSecret(leaf)) return refused('A routine\'s settings cannot hold a key or a secret.')
        if (action === 'add' && existing) return refused(`There already is a routine called "${name}". Use action "change".`)
        if (action === 'change' && !existing) return refused(`There is no routine called "${name}". Use action "add" with a prompt and a schedule.`)
        fileAfter = { ...raw, ...settings }
        // A routine runs on a cron line or every so many minutes, never both: the one given replaces the other.
        if ('cron' in settings && !('everyMinutes' in settings)) delete fileAfter.everyMinutes
        if ('everyMinutes' in settings && !('cron' in settings)) delete fileAfter.cron
      }
      const candidate = structuredClone(file)
      setIn(candidate, ['routines', name], fileAfter)
      const tried = tryConfig(a, candidate)
      if (!tried.config) return refused(problemsText(tried.problems))
      const after = tried.config.routines[name]
      if (same(after, existing)) return refused(`The routine "${name}" already runs like that. Nothing would change.`)
      return { ok: true, change: { kind: 'routine', file: 'config.json', path: `routines.${name}`, before: existing, after, edits: [{ key: ['routines', name], had: was.had, fileBefore: was.value, hadAfter: true, fileAfter }] }, fingerprint: `routine|${name}|${action}|${stable(fileAfter)}` }
    }
    default:
      return refused(`"kind" is one of: ${KINDS.join(', ')}.`)
  }
}

// --- what a turn that read outside content may propose ------------------------------------------------
// Outside text (an email, a web page) must never be able to talk the assistant into a looser
// setup, even with the owner's tap at the end, because the card would carry the outsider's
// words. So from such a turn only changes code can judge as making the assistant more careful
// or quieter, or that change only how it writes, get through. Everything else is refused.

/** Limits where a lower number is the tighter one. Those marked true take 0 to mean "no limit at all". */
const LOWER_IS_TIGHTER: Record<string, boolean> = {
  unaskedTurnsPerDay: false,
  notifyPerDay: false,
  urgentPerDay: false,
  noesInARow: false,
  turnMinutes: false,
  crashesBeforeGivingUp: false,
  approvalExpiryHours: false,
  dailyTurns: true,
  backgroundFailuresBeforePause: true,
  pauseAfterAbsentDays: true,
  unattendedApprovalMinutes: true,
  dailyCost: true,
  monthlyCost: true,
  dailyTokens: true,
  monthlyTokens: true,
}
const HIGHER_IS_TIGHTER = new Set(['shortestRepeatMinutes', 'failureRepeatHours', 'pauseAfterFailuresMinutes'])

const minutesOf = (hm: string) => {
  const [h, m] = hm.split(':').map(Number)
  return (h! * 60 + m!) % 1440
}
/** Every minute of the day a quiet-hours window covers. */
function quietMinutes(window: unknown): Set<number> {
  const out = new Set<number>()
  if (!Array.isArray(window) || window.length !== 2) return out
  const [from, to] = window.map((t) => minutesOf(String(t)))
  for (let m = from!; m !== to; m = (m + 1) % 1440) out.add(m)
  return out
}

const num = (v: unknown) => (typeof v === 'number' ? v : NaN)

/** Whether one setting moves towards more care or less noise, judged by code. Undefined: it does, or only changes how it writes. */
function settingFromOutside(key: string[], after: unknown, before: unknown, config: Config): string | undefined {
  const path = key.join('.')
  const lower = num(after) < num(before)
  if (path === 'initiative' || /^lanes\.[^.]+\.initiative$/.test(path)) return lower || (before === undefined && num(after) < config.initiative) ? undefined : 'it raises how much the assistant does unasked'
  if (key[0] === 'limits' && key.length === 2) {
    const name = key[1]!
    if (name in LOWER_IS_TIGHTER) {
      const zeroIsNone = LOWER_IS_TIGHTER[name]
      if (zeroIsNone && num(after) === 0) return 'it takes a limit away'
      if (zeroIsNone && num(before) === 0) return undefined
      return lower ? undefined : 'it raises a limit'
    }
    if (HIGHER_IS_TIGHTER.has(name)) return num(after) > num(before) ? undefined : 'it loosens a limit'
    return 'it changes a limit that code cannot judge'
  }
  if (path === 'pitches.maxOpen' || /^settings\.[^.]+\.maxOpen$/.test(path)) return lower ? undefined : 'it raises a limit'
  if (path === 'quietHours') {
    if (after === null) return 'it ends quiet hours'
    const was = before === null ? new Set<number>() : quietMinutes(before)
    const now = quietMinutes(after)
    return [...was].every((m) => now.has(m)) ? undefined : 'it shortens quiet hours'
  }
  if (path === 'notify.digest.at') return Array.isArray(after) && after.length ? undefined : 'it stops collecting messages into a digest'
  if (key[0] === 'settings' && key[1] === 'style') return undefined
  if (path === 'settings.prepared.enabled') return after === false ? undefined : 'it switches prepared work on'
  if (path === 'settings.prepared.notify') return after === 'none' ? undefined : 'it sends more messages'
  if (path === 'tools.disabled') return Array.isArray(after) && Array.isArray(before) && before.every((t) => after.includes(t)) ? undefined : 'it switches tools back on'
  return 'code cannot tell whether it makes the assistant more careful'
}

/**
 * Why a turn that read outside content may not propose this change, or undefined when it may.
 * The sentence names what the change would loosen.
 */
export function fromOutside(a: Assistant, input: ProposalInput, change: Change): string | undefined {
  const config = a.config
  const no = (what: string) => `This turn read outside content, and ${what}. A turn that read outside content can only propose changes that make the assistant more careful or quieter, or change how it writes. Leave it, or tell ${config.owner} what you saw and let them decide.`
  switch (change.kind) {
    case 'setting': {
      for (const [leaf, after] of leaves(String(input.path).trim().split('.'), input.value)) {
        const why = settingFromOutside(leaf, after, inForce(config, leaf), config)
        if (why) return no(why)
      }
      return undefined
    }
    case 'rule': {
      if (change.rule) {
        const { list, add } = change.rule
        const tighter = add ? list === 'alwaysAsk' || list === 'deny' || list === 'outside' : list === 'allow' || list === 'learned'
        return tighter ? undefined : no(add ? `it adds a rule to "${list}"` : `it removes a rule from "${list}"`)
      }
      if (change.path === 'mode') return change.after === 'careful' ? undefined : no('it sets the rules to "trusted"')
      if (change.path === 'taintedMemory') {
        const order = ['allow', 'ask', 'deny']
        return order.indexOf(String(change.after)) > order.indexOf(String(change.before)) ? undefined : no('it lets outside content reach memory more easily')
      }
      if (change.path === 'promoteAfter') return num(change.after) > num(change.before) ? undefined : no('it offers "always allow" sooner')
      return no('code cannot tell whether it makes the assistant more careful')
    }
    case 'presets': {
      // Only taking presets away: a subsequence of the list in force.
      const before = (change.before as string[]) ?? []
      let i = 0
      for (const name of change.after as string[]) {
        while (i < before.length && before[i] !== name) i++
        if (i++ >= before.length) return no('it adds a preset')
      }
      return undefined
    }
    case 'prompt':
      return no('it changes a prompt, which is what the assistant is told every time')
    case 'routine':
      return input.action === 'off' ? undefined : no('it adds or changes a routine, which is unasked work')
  }
}

// --- what loosens the rules -----------------------------------------------------------------------------
// With settings.tuning.apply "auto", a change from a clean turn is made at once. The changes
// below still wait for the owner's tap unless settings.tuning.applyLoosening is "auto" too:
// rules the owner wrote (an allow rule added, an ask, deny or outside rule taken away, the
// rules set to trusted), the spending limits raised or taken away, and a preset added that
// does either or reaches into how the assistant is run. docs/tuning.md argues why.

/** The limits that are money or tokens. 0 means "no limit" for each of them. */
const SPENDING = new Set(['dailyCost', 'monthlyCost', 'dailyTokens', 'monthlyTokens'])

/** Whether a spending limit moves towards more spending. Undefined: it does not. */
function spendingLooser(before: unknown, after: unknown): string | undefined {
  if (num(before) === 0 || before === undefined) return undefined
  if (num(after) === 0 || after === undefined) return 'it takes a spending limit away'
  return num(after) > num(before) ? 'it raises a spending limit' : undefined
}

const listOf = (policy: Record<string, unknown>, key: string) => (Array.isArray(policy[key]) ? (policy[key] as unknown[]).map(String) : [])

/**
 * Whether going from one (partial) policy to another loosens the rules, and how. A value code
 * cannot judge (one it does not know, or one taken away so the one below applies) counts as
 * loosening: when in doubt, the owner decides.
 */
export function policyLooser(before: Record<string, unknown>, after: Record<string, unknown>): string | undefined {
  for (const key of ['allow', 'learned']) if (listOf(after, key).some((r) => !listOf(before, key).includes(r))) return `it adds a rule to "${key}"`
  for (const key of ['alwaysAsk', 'deny', 'outside']) if (listOf(before, key).some((r) => !listOf(after, key).includes(r))) return `it removes a rule from "${key}"`
  const lists = new Set<string>(RULE_LISTS)
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (lists.has(key) || key === '$schema' || same(before[key], after[key])) continue
    const was = before[key]
    const is = after[key]
    if (key === 'mode') {
      if (is === 'careful') continue
      return 'it sets the rules to "trusted"'
    }
    if (key === 'taintedMemory') {
      const order = ['allow', 'ask', 'deny']
      if (is !== undefined && order.indexOf(String(is)) > order.indexOf(String(was ?? 'ask'))) continue
      return 'it lets outside content reach memory more easily'
    }
    if (key === 'promoteAfter') {
      if (is !== undefined && num(is) > num(was)) continue
      return 'it offers "always allow" sooner'
    }
    if (key === 'afterOutside') {
      if (is === 'ask') continue
      return 'it switches off the outside-text guard'
    }
    return `it changes the rules' "${key}", which code cannot judge`
  }
  return undefined
}

/** Whether a partial config.json (a preset's) raises a spending limit over the settings in force, or reaches into how the assistant is run. */
export function configLooser(config: Config, partial: Record<string, unknown>): string | undefined {
  for (const [key, value] of leaves([], partial)) {
    if (!key.length) continue
    if (key[0] === 'limits' && key.length === 2 && SPENDING.has(key[1]!)) {
      const why = spendingLooser(inForce(config, key), value)
      if (why) return why
    } else if (key[0] !== 'routines' && key[0] !== 'presets' && offLimits(key)) return `it sets "${key.join('.')}", which only the owner decides`
  }
  return undefined
}

/**
 * Why this change waits for the owner's tap even when changes are made at once, or undefined
 * when it may be made at once. Only the rules, the spending limits and the presets can loosen.
 */
export function loosens(a: Assistant, change: Change): string | undefined {
  switch (change.kind) {
    case 'rule':
      if (change.rule) {
        const { list, add, rule } = change.rule
        return policyLooser({ [list]: add ? [] : [rule] }, { [list]: add ? [rule] : [] })
      }
      return policyLooser({ [change.path!]: change.before }, { [change.path!]: change.after })
    case 'setting':
      for (const e of change.edits ?? []) {
        if (e.key[0] === 'limits' && e.key.length === 2 && SPENDING.has(e.key[1]!)) {
          const why = spendingLooser(inForce(a.config, e.key), e.hadAfter ? e.fileAfter : undefined)
          if (why) return why
        }
        // A whole limits section: each spending limit in it.
        if (e.key.length === 1 && e.key[0] === 'limits' && isObject(e.fileAfter))
          for (const name of SPENDING) {
            const why = name in e.fileAfter ? spendingLooser(inForce(a.config, ['limits', name]), e.fileAfter[name]) : undefined
            if (why) return why
          }
      }
      return undefined
    case 'presets': {
      const before = new Set((change.before as string[]) ?? [])
      for (const name of (change.after as string[]) ?? []) {
        if (before.has(name)) continue
        for (const preset of resolvePresets(a.paths.root, [name]).stack) {
          const why = policyLooser({}, preset.policy) ?? configLooser(a.config, preset.config)
          if (why) return `the preset "${preset.name}" ${why.replace(/^it /, '')}`
        }
      }
      return undefined
    }
    default:
      return undefined
  }
}

// --- applying and undoing ----------------------------------------------------------------------------

/** The folder of the home a "file" change lives in. */
export function placeDir(paths: Paths, place: Place): string {
  if (place === 'prompts') return paths.prompts
  if (place === 'presets') return join(paths.root, 'presets')
  if (place === 'skills') return join(paths.state, 'skills')
  return paths.extensions
}

/** A change that holds a whole file (a prompt, or a file of the self part), and where that file is. */
export function wholeFile(paths: Paths, change: Change): string | undefined {
  if (change.kind === 'prompt') return join(paths.prompts, change.path!)
  if (change.kind === 'file' && change.place && (PLACES as readonly string[]).includes(change.place)) {
    // The path was checked when the change was made (src/self/files.ts); a stored one that climbs out is refused all the same.
    const rel = String(change.path ?? '')
    if (!rel || rel.split('/').some((p) => !p || p === '.' || p === '..') || rel.startsWith('/')) return undefined
    return join(placeDir(paths, change.place), ...rel.split('/'))
  }
  return undefined
}

/** Write a planned change to the home. Returns the problems when the file's own check refused it; nothing was written then. */
export function writeChange(paths: Paths, change: Change): string[] {
  if (change.kind === 'code') return ['A change to the code is undone through git, not written as a file.']
  if (change.kind === 'prompt' || change.kind === 'file') {
    const file = wholeFile(paths, change)
    if (!file) return [`${change.file} is not a place a change can write.`]
    if (!change.hadAfter) rmSync(file, { force: true })
    else {
      mkdirSync(dirname(file), { recursive: true })
      writeAtomic(file, String(change.fileAfter))
    }
    return []
  }
  if (change.file === 'policy.json')
    return updatePolicyFile(paths, (file) => {
      if (change.rule) {
        // Worked out again from the file as it is now, so a rule added a second ago by "Always allow" is kept.
        const list = fileList(file, change.rule.list)
        file[change.rule.list] = change.rule.add ? (list.includes(change.rule.rule) ? list : [...list, change.rule.rule]) : list.filter((r) => r !== change.rule!.rule)
      } else for (const e of change.edits ?? []) putBack(file, e.key, e.hadAfter, e.fileAfter)
    })
  return updateConfigFile(paths, (file) => {
    for (const e of change.edits ?? []) putBack(file, e.key, e.hadAfter, e.fileAfter)
  })
}

/** Where a change stands now: still as it left things, or the first place that moved on (`at`) and the value there now. */
export function stillAsLeft(paths: Paths, change: Change): { still: boolean; now?: unknown; at?: Edit } {
  if (change.kind === 'code') return { still: true }
  if (change.kind === 'prompt' || change.kind === 'file') {
    const own = wholeFile(paths, change)
    const now = own && existsSync(own) ? readFileSync(own, 'utf8') : undefined
    return { still: !!own && (change.hadAfter ? now === change.fileAfter : now === undefined), now }
  }
  const file = readFile(change.file === 'policy.json' ? paths.policy : paths.config)
  if (change.rule) {
    const there = fileList(file, change.rule.list).includes(change.rule.rule)
    return { still: there === change.rule.add, now: fileList(file, change.rule.list) }
  }
  for (const e of change.edits ?? []) {
    const now = getIn(file, e.key)
    if (now.had !== e.hadAfter || (now.had && !same(now.value, e.fileAfter))) return { still: false, now: now.value, at: e }
  }
  return { still: true }
}

/** The same change the other way round: what undoing it writes. */
export function inverse(change: Change): Change {
  return {
    ...change,
    before: change.after,
    after: change.before,
    ...(change.edits ? { edits: change.edits.map((e) => ({ key: e.key, had: e.hadAfter, fileBefore: e.fileAfter, hadAfter: e.had, fileAfter: e.fileBefore })) } : {}),
    ...(change.kind === 'prompt' || change.kind === 'file' ? { had: change.hadAfter, fileBefore: change.fileAfter, hadAfter: change.had, fileAfter: change.fileBefore } : {}),
    ...(change.rule ? { rule: { ...change.rule, add: !change.rule.add } } : {}),
  }
}

/** Undo: the change the other way round. For a prompt the home did not have before, its own copy goes, and the one below it applies again. */
export function writeInverse(paths: Paths, change: Change): string[] {
  return writeChange(paths, inverse(change))
}

// --- showing a change ----------------------------------------------------------------------------------

/** A short line diff of two texts: changed lines with two lines around them, "…" for what is left out. */
export function lineDiff(before: string, after: string, context = 2): string {
  const a = before.replace(/\n$/, '').split('\n')
  const b = after.replace(/\n$/, '').split('\n')
  if (a.length * b.length > 1_000_000) return [...a.map((l) => `- ${l}`), ...b.map((l) => `+ ${l}`)].join('\n')
  // Longest common subsequence, from the end, so the walk below goes forwards.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
  const rows: { mark: ' ' | '-' | '+'; text: string }[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) rows.push({ mark: ' ', text: a[i++]! }), j++
    else if (j < b.length && (i >= a.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) rows.push({ mark: '+', text: b[j++]! })
    else rows.push({ mark: '-', text: a[i++]! })
  }
  const near = rows.map((_, k) => rows.slice(Math.max(0, k - context), k + context + 1).some((r) => r.mark !== ' '))
  const out: string[] = []
  rows.forEach((r, k) => {
    if (near[k]) out.push(`${r.mark} ${r.text}`)
    else if (out[out.length - 1] !== '…') out.push('…')
  })
  return out.join('\n')
}

/** The exact before and after, as the owner reads them on a card. */
export function describeChange(change: Change, paths: Paths): string {
  const head = change.path && change.kind !== 'prompt' && change.kind !== 'file' && change.kind !== 'code' ? `${change.file}, ${change.path}` : change.file
  if (change.kind === 'prompt') return `${head}\n${lineDiff(String(change.before ?? ''), String(change.after ?? ''))}`
  if (change.kind === 'file') return `${head}${change.hadAfter ? (change.had ? '' : ' (new)') : ' (removed)'}\n${lineDiff(String(change.fileBefore ?? ''), String(change.fileAfter ?? ''))}`
  if (change.kind === 'code' && change.code) return `${change.code.branch}, merged as ${change.code.merge.slice(0, 7)}\n${change.code.files.join('\n')}`
  if (change.rule) return `${head}\n${change.rule.add ? '+' : '-'} ${change.rule.rule}`
  const side = (mark: string, value: unknown) =>
    (isObject(value) ? JSON.stringify(value, null, 2) : shown(value, paths))
      .split('\n')
      .map((l) => `${mark} ${l}`)
      .join('\n')
  return `${head}\n${side('-', change.before)}\n${side('+', change.after)}`
}
