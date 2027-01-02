// Settings from the terminal: finding one by its path ("limits.dailyCost"), saying which
// file it came from, changing one key with a check before anything is written, and the
// reference that is generated from the schema.
//
// Nothing here prints. The commands in src/parts/cli-config.ts and the setup do that.
// The schema itself is in src/config.ts; a part's own settings come from registerSettings.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkConfig, defaultConfig, jsonSchemas, layered, loadConfig, type Config } from '../config.ts'
import { writeAtomic, type Paths } from '../home.ts'
import { layersOf, resolvePresets } from '../layers.ts'
import { channelKindNames, settingsPartsList } from '../registry.ts'
import { near } from './args.ts'
import { fail, reword } from './io.ts'

export type Obj = Record<string, unknown>
export const isObject = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value)
export const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isObject(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  return JSON.stringify(value) ?? 'undefined'
}
/** The same value, whatever order the keys are written in. */
export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)

// --- paths into the settings ----------------------------------------------------------------------

/** "limits.dailyCost" as its keys. A dot inside a key is written "\." */
export function splitPath(text: string): string[] {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '\\' && i + 1 < text.length) current += text[++i]
    else if (c === '.') {
      parts.push(current)
      current = ''
    } else current += c
  }
  parts.push(current)
  if (parts.some((p) => p === '')) fail(`"${text}" is not a setting's path. Write it like limits.dailyCost.`)
  // These would reach into JavaScript's own objects instead of the settings.
  if (parts.some((p) => p === '__proto__' || p === 'constructor' || p === 'prototype')) fail(`"${text}" is not a setting's path.`)
  return parts
}

/**
 * Some keys contain a dot themselves (memory.limits has "USER.md"). Where the settings already
 * have such a key, the dots are read as part of it, so memory.limits.USER.md works as typed.
 */
export function fitPath(parts: string[], reference: unknown): string[] {
  const fitted: string[] = []
  let at = reference
  for (let i = 0; i < parts.length; ) {
    let take = 1
    if (isObject(at))
      for (let n = parts.length - i; n > 1; n--)
        if (Object.hasOwn(at, parts.slice(i, i + n).join('.'))) {
          take = n
          break
        }
    const key = parts.slice(i, i + take).join('.')
    fitted.push(key)
    at = getAt(at, [key])
    i += take
  }
  return fitted
}

export const showPath = (parts: string[]) => parts.map((p) => p.replaceAll('.', '\\.')).join('.')

export function getAt(value: unknown, parts: string[]): unknown {
  let at = value
  for (const key of parts) {
    if (Array.isArray(at) && /^\d+$/.test(key)) at = at[+key]
    else if (isObject(at) && Object.hasOwn(at, key)) at = at[key]
    else return undefined
  }
  return at
}

export function setAt(target: Obj, parts: string[], value: unknown) {
  let at: Obj | unknown[] = target
  for (const key of parts.slice(0, -1)) {
    const holder = at as Obj
    if (!isObject(holder[key]) && !Array.isArray(holder[key])) holder[key] = {}
    at = holder[key] as Obj | unknown[]
  }
  ;(at as Obj)[parts.at(-1)!] = value
}

/** Remove a key, and any object left empty by that. Says whether the key was there. */
export function unsetAt(target: Obj, parts: string[]): boolean {
  const [key, ...rest] = parts
  if (key === undefined || !Object.hasOwn(target, key)) return false
  if (!rest.length) {
    delete target[key]
    return true
  }
  const child = target[key]
  if (!isObject(child) || !unsetAt(child, rest)) return false
  if (!Object.keys(child).length) delete target[key]
  return true
}

// --- the layers -----------------------------------------------------------------------------------

export type LayerName = 'default' | `preset ${string}` | 'config.json' | 'config.local.json' | 'environment'
export type Layer = { name: LayerName; value: Obj | undefined }

export const localConfig = (paths: Paths) => join(paths.root, 'config.local.json')

export function readObject(file: string): Obj | undefined {
  if (!existsSync(file)) return undefined
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`${file} is not valid JSON: ${e instanceof Error ? e.message : e}`)
  }
  if (!isObject(value)) fail(`${file} must hold a JSON object.`)
  return value
}

/** A part's settings count as set to its defaults until a file says otherwise. */
const withPartDefaults = (config: Config): Config => ({
  ...config,
  settings: { ...config.settings, ...Object.fromEntries(settingsPartsList().map(([name, part]) => [name, { ...part.defaults, ...(config.settings[name] ?? {}) }])) },
})

export const fullDefaults = () => withPartDefaults(defaultConfig())
/** Every setting as it is in force. Throws ConfigError when a file does not pass its check. */
export const inForce = (paths: Paths) => withPartDefaults(loadConfig(paths))
/** Every setting as it would be in force with this as the content of config.json. Nothing is written or remembered. */
export const inForceWith = (paths: Paths, content: Obj) => withPartDefaults(loadConfig({ ...paths }, { config: clone(content) }))

/** The presets a list of names stands for, lowest first, with what they extend. Ones that cannot be used are left out. */
export const presetLayers = (paths: Paths, names: string[]) => resolvePresets(paths.root, names).stack

/** The layers, lowest first: later ones win. The home's presets lie between the defaults and config.json. */
export function readLayers(paths: Paths): Layer[] {
  let env: Obj | undefined
  try {
    const parsed = process.env.ASSISTANT_CONFIG ? (JSON.parse(process.env.ASSISTANT_CONFIG) as unknown) : undefined
    if (isObject(parsed)) env = parsed
  } catch {
    // loadConfig reports a broken ASSISTANT_CONFIG.
  }
  return [
    { name: 'default', value: fullDefaults() as unknown as Obj },
    ...layersOf(paths.root).under.map((preset): Layer => ({ name: `preset ${preset.name}`, value: preset.config })),
    { name: 'config.json', value: readObject(paths.config) },
    { name: 'config.local.json', value: readObject(localConfig(paths)) },
    { name: 'environment', value: env },
  ]
}

export const layerLabel = (name: LayerName) => (name === 'default' ? 'the default' : name === 'environment' ? 'the environment (ASSISTANT_CONFIG)' : name.startsWith('preset ') ? `the preset "${name.slice(7)}"` : name)

/** The layers that say something at this path, the winning one first. */
export function sourcesOf(layers: Layer[], parts: string[]): LayerName[] {
  return layers.filter((l) => getAt(l.value, parts) !== undefined).map((l) => l.name).reverse()
}

/**
 * Change config.json (or config.local.json) and write it only when the settings as a whole
 * still pass their check, with the other file layered in the way loading does. Returns the
 * problems; an empty list means it was written.
 */
export function changeConfig(paths: Paths, change: (file: Obj) => void, options: { local?: boolean } = {}): string[] {
  const file = options.local ? localConfig(paths) : paths.config
  const mine = readObject(file) ?? {}
  change(mine)
  const found = checkFile(paths, mine, options.local)
  if (!found.length) writeAtomic(file, JSON.stringify(mine, null, 2) + '\n')
  return found
}

/**
 * What would be wrong if this became the content of config.json (or config.local.json).
 * It is checked the way it will be loaded: over the presets it names, together with the other
 * file (one may name a profile the other defines), and with a look on disk, so a preset that
 * is not installed or a routine whose prompt file is missing is refused before it is written.
 */
export function checkFile(paths: Paths, content: unknown, local = false): string[] {
  if (!isObject(content)) return ['must be a JSON object']
  if (!local) return checkConfig(content, paths)
  // The loader can stand a draft in for config.json only. For config.local.json the same layers are laid by hand.
  const below = readObject(paths.config) ?? {}
  const names = 'presets' in content ? content.presets : (below.presets ?? [])
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) return ['presets: must be a list of preset names']
  const found = resolvePresets(paths.root, names as string[])
  if (found.problems.length) return found.problems.map((p) => `presets: ${p}`)
  let config = {} as Config
  for (const layer of [...found.stack.map((p) => p.config), below, content]) config = layered(config, clone(layer))
  return checkConfig(config)
}

// --- the schema, as a list of settings ------------------------------------------------------------

type Schema = {
  type?: string
  description?: string
  required?: string[]
  properties?: Record<string, Schema>
  patternProperties?: Record<string, Schema>
  items?: Schema | Schema[]
  anyOf?: Schema[]
  const?: unknown
  minimum?: number
  maximum?: number
}

export const configSchema = () => jsonSchemas().config as Schema

/** The schema of the setting at a path, or undefined when the schema knows no such setting. */
export function schemaAt(parts: string[], schema: Schema = configSchema()): Schema | undefined {
  let at: Schema | undefined = schema
  for (const key of parts) {
    if (!at) return undefined
    if (at.anyOf) at = at.anyOf.find((s) => s.type === 'array' || s.type === 'object') ?? at
    if (at.properties && Object.hasOwn(at.properties, key)) at = at.properties[key]
    else if (at.patternProperties) at = Object.values(at.patternProperties)[0]
    else if (Array.isArray(at.items) && /^\d+$/.test(key)) at = at.items[+key]
    else if (at.items && !Array.isArray(at.items) && /^\d+$/.test(key)) at = at.items
    else return undefined
  }
  return at
}

/** A type in words: "whole number, 1 to 4", "text", "off, auto or require". */
export function typeName(schema: Schema): string {
  if (schema.anyOf) {
    const names = schema.anyOf.map(typeName)
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : (names[0] ?? 'anything')
  }
  if (schema.const !== undefined) return JSON.stringify(schema.const)
  const range = () => {
    // The schema's "no real limit" is a million; saying so would only be noise.
    const max = schema.maximum !== undefined && schema.maximum < 1_000_000 ? schema.maximum : undefined
    if (schema.minimum !== undefined && max !== undefined) return `, ${schema.minimum} to ${max}`
    if (schema.minimum !== undefined) return `, ${schema.minimum} or more`
    return max !== undefined ? `, at most ${max}` : ''
  }
  switch (schema.type) {
    case 'string':
      return 'text'
    case 'integer':
      return `whole number${range()}`
    case 'number':
      return `number${range()}`
    case 'boolean':
      return 'true or false'
    case 'null':
      return 'null'
    case 'array':
      if (Array.isArray(schema.items)) return `[${schema.items.map(typeName).join(', ')}]`
      return `list of ${schema.items ? typeName(schema.items) : 'anything'}`
    case 'object':
      if (schema.patternProperties) return `named entries, each ${typeName(Object.values(schema.patternProperties)[0] ?? {})}`
      return 'a group of settings'
    default:
      return 'anything'
  }
}

export type DocEntry = {
  /** As typed after "config get". "<name>" stands for an entry's own name. */
  path: string
  parts: string[]
  type: string
  description: string
  /** A heading for the settings under it, not a value of its own. */
  section: boolean
  /** Under a "<name>": describes every entry, so it has no single default or current value. */
  perEntry: boolean
  default?: unknown
  current?: unknown
}

/** Every setting the schema knows, parts' settings included, in the schema's order. */
export function settingsDoc(defaults: unknown, current: unknown, schema: Schema = configSchema()): DocEntry[] {
  const entries: DocEntry[] = []
  const walk = (s: Schema, parts: string[], perEntry: boolean) => {
    const values = perEntry ? {} : { default: getAt(defaults, parts), current: getAt(current, parts) }
    const entry = (section: boolean) => entries.push({ path: showPath(parts), parts, type: typeName(s), description: s.description ?? '', section, perEntry, ...(section ? {} : values) })
    if (s.type === 'object' && s.properties) {
      if (parts.length && s.description) entry(true)
      for (const [key, child] of Object.entries(s.properties)) if (key !== '$schema') walk(child, [...parts, key], perEntry)
      return
    }
    entry(false)
    const each = s.type === 'object' && s.patternProperties ? Object.values(s.patternProperties)[0] : undefined
    if (each?.type === 'object' && each.properties) for (const [key, child] of Object.entries(each.properties)) walk(child, [...parts, '<name>', key], true)
  }
  walk(schema, [], false)
  return entries
}

/** A value on one line: short JSON, or the names of what is inside when it is long. */
export function brief(value: unknown, max = 60): string {
  if (value === undefined) return 'not set'
  const text = JSON.stringify(value)
  if (text.length <= max) return text
  if (isObject(value)) return `{ ${Object.keys(value).join(', ')} }`
  return `${text.slice(0, max - 1)}…`
}

/** Defaults that differ from machine to machine. The committed page must read the same wherever it is generated. */
const MACHINE_DEFAULTS: Record<string, string> = { timezone: "this machine's timezone" }

/** The reference page: every setting with its type, default and what it does. */
export function settingsMarkdown(entries: DocEntry[], program = 'assistant'): string {
  const cell = (text: string) => reword(text, program).replaceAll('|', '\\|').replace(/\s+/g, ' ')
  const row = (e: DocEntry) => `| \`${e.path}\` | ${cell(e.type)} | ${e.perEntry ? '' : (MACHINE_DEFAULTS[e.path] ?? `\`${cell(brief(e.default, 80))}\``)} | ${cell(e.description)} |`
  const head = '| Setting | Type | Default | What it does |\n|---|---|---|---|'
  // One table per top-level key that has settings under it; the single values share the first table.
  const groups = new Map<string, DocEntry[]>()
  for (const e of entries) {
    const single = !entries.some((o) => o !== e && o.parts[0] === e.parts[0])
    const key = single ? '' : e.parts[0]!
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const lines = [
    '# Settings reference',
    '',
    `This page is generated from the settings schema. Do not edit it: refresh it with \`${program} config doc --markdown > docs/configuration.md\` in the checkout (or \`npm run docs\`, which also refreshes the map).`,
    '',
    'Settings are layered, later ones winning: the defaults, then `config.json`, then `config.local.json`, then the `ASSISTANT_CONFIG` environment variable (a JSON object). A file names only what it changes.',
    '',
    `Read one with \`${program} config get <setting>\`, change one with \`${program} config set <setting> <value>\`. In a path, \`<name>\` stands for the name of an entry, such as a profile or a routine.`,
  ]
  for (const [key, group] of groups) {
    const sections = group.filter((e) => e.section)
    lines.push('', `## ${key || 'General'}`, '')
    for (const s of sections.filter((e) => e.parts.length === 1)) lines.push(s.description, '')
    lines.push(head, ...group.filter((e) => !e.section).map(row))
    for (const s of sections.filter((e) => e.parts.length > 1)) lines.push('', `\`${s.path}\`: ${s.description}`)
  }
  return lines.join('\n') + '\n'
}

/** Every value that differs from the defaults, as leaf paths. */
export function diffFromDefaults(defaults: unknown, current: unknown, parts: string[] = []): { parts: string[]; default: unknown; current: unknown }[] {
  if (same(defaults, current)) return []
  if (isObject(defaults) && isObject(current)) return [...new Set([...Object.keys(defaults), ...Object.keys(current)])].flatMap((key) => diffFromDefaults(defaults[key], current[key], [...parts, key]))
  return [{ parts, default: defaults, current }]
}

/** A value typed on the command line: JSON where it parses, plain text otherwise, and always text where the schema wants text. */
export function parseValue(text: string, schema: Schema | undefined): unknown {
  const wantsText = schema?.type === 'string' || (schema?.anyOf?.every((s) => s.type === 'string') ?? false)
  if (wantsText && !/^".*"$/s.test(text)) return text
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

// --- saying what is wrong in a way that shows the fix ----------------------------------------------

const kindOf = (schema: Schema | undefined): 'list' | 'group' | undefined => {
  const shapes = schema?.anyOf ?? (schema ? [schema] : [])
  if (shapes.some((s) => s.type === 'array')) return 'list'
  if (shapes.some((s) => s.type === 'object')) return 'group'
  return undefined
}

/** Keys whose example cannot be guessed from the type: the first of the kinds that exist. */
const EXAMPLES: Record<string, () => unknown> = { 'channels.kind': () => channelKindNames()[0], 'sources.kind': () => 'url' }

/** A value to show for a key nobody gave: what another entry of the same kind has there, or a stand-in of the right type. */
function exampleValue(parts: string[], schema: Schema | undefined, config: unknown): unknown {
  const known = EXAMPLES[`${parts[0]}.${parts.at(-1)}`]?.()
  if (known !== undefined) return known
  // For "profiles.fast.use", look at what the other profiles have under "use".
  const siblings = getAt(config, parts.slice(0, -2))
  if (isObject(siblings))
    for (const entry of Object.values(siblings)) {
      const value = isObject(entry) ? entry[parts.at(-1)!] : undefined
      if (value !== undefined) return value
    }
  const shape = schema?.anyOf?.[0] ?? schema
  if (shape?.const !== undefined) return shape.const
  if (shape?.type === 'integer' || shape?.type === 'number') return shape.minimum ?? 1
  if (shape?.type === 'boolean') return true
  if (shape?.type === 'array') return []
  if (shape?.type === 'object') return {}
  return '...'
}

/**
 * Why a value typed for "config set" cannot be what the setting holds, with the right form to
 * type instead. Checked before anything else, because the general check reads a text where a
 * list belongs letter by letter and reports nonsense. undefined: the shape is fine.
 */
export function shapeProblem(parts: string[], value: unknown, config: unknown, hint: (command: string) => string): string | undefined {
  const schema = schemaAt(parts)
  const kind = kindOf(schema)
  const path = showPath(parts)
  const quote = (v: unknown) => `'${JSON.stringify(v)}'`
  const orNull = schema?.anyOf?.some((s) => s.type === 'null') ? ', or null' : ''
  if (kind === 'list' && !Array.isArray(value) && value !== null) {
    const shape = schema?.anyOf?.find((s) => s.type === 'array') ?? schema
    // A list of a fixed length (quiet hours: start and end) is shown as it is now; any other as the typed word in a list.
    const now = getAt(config, parts)
    const example = Array.isArray(shape?.items) ? (Array.isArray(now) ? now : getAt(fullDefaults(), parts)) : [typeof value === 'string' ? value : String(value)]
    return `${path} is a list, and ${JSON.stringify(value)} is not one. Write the list as JSON inside single quotes${orNull}:\n  ${hint(`config set ${path} ${quote(example ?? [])}`)}`
  }
  if (kind === 'group' && !isObject(value) && value !== null) {
    const each = schema?.patternProperties ? Object.values(schema.patternProperties)[0] : undefined
    if (each) return `${path} holds named entries, so set one of them by its name:\n  ${hint(`config set ${path}.<name> ${quote(exampleObject([...parts, '<name>'], each, config))}`)}`
    const first = Object.keys((schema?.anyOf?.find((s) => s.type === 'object') ?? schema)?.properties ?? {})[0]
    const inside = first ? `:\n  ${hint(`config set ${showPath([...parts, first])} ${quote(getAt(config, [...parts, first]) ?? exampleValue([...parts, first], schemaAt([...parts, first]), config))}`)}` : '.'
    return `${path} is a group of settings, and ${JSON.stringify(value)} is a single value. Set one of the settings inside it${inside}\n"${hint(`config doc ${path}`)}" lists what is in it.`
  }
  return undefined
}

/** A complete value for a group: what it holds now, plus an example for every key it must have. */
function exampleObject(parts: string[], schema: Schema | undefined, config: unknown, now: unknown = getAt(config, parts)): Obj {
  const shape = schema?.anyOf?.find((s) => s.type === 'object') ?? schema
  const out: Obj = {}
  for (const key of shape?.required ?? []) out[key] = exampleValue([...parts, key], shape?.properties?.[key], config)
  return { ...out, ...(isObject(now) ? now : {}) }
}

/**
 * The check's findings with what a person needs to act on them: the nearest real name for an
 * unknown setting, and a complete example where a required key is missing. `candidate` is the
 * content that was checked. A line this does not recognise is passed through as it is.
 */
export function explainProblems(found: string[], candidate: unknown, config: unknown, hint: (command: string) => string): string[] {
  const split = (where: string) => (where === '(top level)' ? [] : fitPath(where.split('.'), candidate))
  return found.map((line) => {
    const unknown = /^(.+?): unknown settings?: (.+)$/.exec(line)
    if (unknown) {
      const at = split(unknown[1]!)
      const names = Object.keys(schemaAt(at)?.properties ?? {}).filter((k) => k !== '$schema')
      if (!names.length) return line
      const hints = unknown[2]!.split(', ').map((name) => {
        const close = near(name, names)[0]
        return close ? `Did you mean ${showPath([...at, close])}?` : ''
      }).filter(Boolean)
      return `${line}. ${hints.length ? hints.join(' ') : `The settings there are: ${names.join(', ')}.`}`
    }
    const missing = /^(.+?): missing: (.+)$/.exec(line)
    if (missing) {
      const at = split(missing[1]!)
      const example = exampleObject(at, schemaAt(at), config, getAt(candidate, at))
      return `${line}. An entry there needs ${missing[2]!.split(', ').map((k) => `"${k}"`).join(' and ')}. Set the whole entry at once:\n    ${hint(`config set ${showPath(at)} '${JSON.stringify(example)}'`)}`
    }
    return line
  })
}
