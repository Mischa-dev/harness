// Where the assistant lives on disk, and its settings.
//
// The layout follows Agent OS's portable state (Agentos docs/HARNESS.md, section 4),
// so the same memory folder works when the assistant is deployed there:
//
//   <home>/config.json  policy.json  SOUL.md  prompts/  extensions/  areas/
//   <home>/state/       MEMORY.md USER.md handoff.md journal/ skills/<name>/SKILL.md
//                       taste/*.jsonl trust/ledger.jsonl notes/      (portable, belongs to the agent)
//   <home>/private/     state.db, dashboard key                       (this runtime only)
//   <home>/activity/    YYYY-MM-DD.jsonl                              (what it did, one line per event)
//   <home>/workspace/   where it works on files

import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkConfig, checkPolicy, defaultConfig, jsonSchemas } from './config.ts'
import { layersOf, listPresets, places } from './layers.ts'

export type Paths = {
  root: string
  config: string
  policy: string
  soul: string
  prompts: string
  extensions: string
  /** The owner's direction pages, one per area the assistant looks after. */
  areas: string
  state: string
  private: string
  activity: string
  workspace: string
  db: string
  key: string
}

export const builtinPrompts = fileURLToPath(new URL('../prompts/', import.meta.url))

export function resolvePaths(root?: string): Paths {
  const base = resolve(root ?? process.env.ASSISTANT_HOME ?? join(homedir(), '.assistant'))
  const env = process.env
  // Under Agent OS the launcher says where each folder is.
  const agentos = env.AGENTOS_CONTRACT === '1'
  const state = agentos && env.AGENTOS_STATE_DIR ? env.AGENTOS_STATE_DIR : join(base, 'state')
  // Under Agent OS the private folder holds everything that isn't portable, so the runtime's own files go one level down.
  const root_ = agentos && env.AGENTOS_PRIVATE_DIR ? env.AGENTOS_PRIVATE_DIR : base
  const priv = agentos && env.AGENTOS_PRIVATE_DIR ? join(root_, 'runtime') : join(base, 'private')
  const activity = agentos && env.AGENTOS_ACTIVITY_DIR ? env.AGENTOS_ACTIVITY_DIR : join(base, 'activity')
  return {
    root: root_,
    config: join(root_, 'config.json'),
    policy: join(root_, 'policy.json'),
    soul: join(root_, 'SOUL.md'),
    prompts: join(root_, 'prompts'),
    extensions: join(root_, 'extensions'),
    areas: join(root_, 'areas'),
    state,
    private: priv,
    activity,
    workspace: join(root_, 'workspace'),
    db: join(priv, 'state.db'),
    key: join(priv, 'key'),
  }
}

/**
 * The home folders of everyone in the household file, read the way src/handoff/household.ts
 * reads it (ASSISTANT_HOUSEHOLD, or ~/.assistant-household.json). The rules use this list to
 * keep other people's homes off limits. A missing or unreadable file names nobody; the reason
 * comes back so it can be shown. Kept small and separate from the household part, so the rules
 * hold even when that part is not loaded.
 */
export function householdHomes(): { homes: string[]; problem?: string } {
  const file = resolve(process.env.ASSISTANT_HOUSEHOLD ?? join(homedir(), '.assistant-household.json'))
  const stat = statSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile()) return { homes: [] }
  if (seenHousehold?.file === file && seenHousehold.mtime === stat.mtimeMs && seenHousehold.size === stat.size) return seenHousehold.found
  let found: { homes: string[]; problem?: string }
  try {
    const people = (JSON.parse(readFileSync(file, 'utf8')) as { people?: unknown }).people
    if (!Array.isArray(people)) throw Error('it must hold { "people": [ ... ] }')
    found = { homes: people.flatMap((p) => (p && typeof (p as { home?: unknown }).home === 'string' && (p as { home: string }).home ? [resolve((p as { home: string }).home)] : [])) }
  } catch (e) {
    found = { homes: [], problem: `The household file ${file} cannot be read, so other people's homes are not known to the rules: ${e instanceof Error ? e.message : String(e)}` }
  }
  seenHousehold = { file, mtime: stat.mtimeMs, size: stat.size, found }
  return found
}
/** The household file as last read, so a rules check per tool call does not parse it every time. */
let seenHousehold: { file: string; mtime: number; size: number; found: { homes: string[]; problem?: string } } | undefined

export function readJson(file: string): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}

/**
 * Change a settings file, keeping it a file that names only what differs from the defaults.
 * Nothing is written unless the result passes its check: the problems come back instead.
 */
function updateFile(file: string, check: (value: unknown) => string[], change: (file: Record<string, unknown>) => void): string[] {
  const value = (readJson(file) as Record<string, unknown> | undefined) ?? {}
  change(value)
  const found = check(value)
  if (!found.length) writeAtomic(file, JSON.stringify(value, null, 2) + '\n')
  return found
}
export const updatePolicyFile = (paths: Paths, change: (file: Record<string, unknown>) => void) => updateFile(paths.policy, checkPolicy, change)
// config.json is checked together with the layers over it (config.local.json, ASSISTANT_CONFIG), the way it
// will be loaded: a change that is fine alone but breaks the result is refused before it is written.
export const updateConfigFile = (paths: Paths, change: (file: Record<string, unknown>) => void) => updateFile(paths.config, (value) => checkConfig(value, paths), change)

/** The schemas beside the settings files, so an editor can complete and check them. */
export function writeSchemas(paths: Paths) {
  const schemas = jsonSchemas()
  writeAtomic(join(paths.root, 'config.schema.json'), JSON.stringify(schemas.config, null, 2) + '\n')
  writeAtomic(join(paths.root, 'policy.schema.json'), JSON.stringify(schemas.policy, null, 2) + '\n')
}

export function readText(file: string, fallback = ''): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : fallback
}

/** Whole files are replaced by rename, so a crash never leaves half a file. */
export function writeAtomic(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = join(dirname(file), `.${randomBytes(6).toString('hex')}.tmp`)
  writeFileSync(tmp, text, { mode: 0o600 })
  renameSync(tmp, file)
}

/**
 * Replace a file that may already exist, for the model's own write and edit tools: a kill
 * halfway leaves the old file or the new one, never half of one. Unlike writeAtomic it keeps
 * the file's permissions and, when the path is a link, changes the file the link points at.
 */
export function replaceFile(file: string, text: string) {
  let target = file
  let mode: number | undefined
  try {
    target = realpathSync(file)
    mode = statSync(target).mode & 0o777
  } catch {
    // A new file: it goes where it was asked for, with the usual permissions.
  }
  mkdirSync(dirname(target), { recursive: true })
  const tmp = join(dirname(target), `.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(tmp, text, mode === undefined ? {} : { mode })
    if (mode !== undefined) chmodSync(tmp, mode) // the mode given at creation is cut down by the umask
    renameSync(tmp, target)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

export function appendLine(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 })
}

/**
 * A prompt by file name. The winner, first to last: a preset of a mode that is on, the home's
 * own prompts/ folder, the home's presets, then the one that ships with the assistant. So
 * prompts can be changed without touching the code, and a preset can bring its own.
 */
export function readPrompt(paths: Paths, name: string): string {
  return readFileSync(promptFile(paths, name).file, 'utf8')
}

/** Where a prompt comes from: the file, and in words which layer it is ("home", "preset coach", "built in"). */
export function promptFile(paths: Paths, name: string): { file: string; from: string } {
  for (const place of places(paths.root)) {
    // The home's prompt folder can be somewhere else than <root>/prompts (a deployment), a preset's never is.
    const file = place.from === 'home' ? join(paths.prompts, name) : join(place.dir, 'prompts', name)
    if (statSync(file, { throwIfNoEntry: false })?.isFile()) return { file, from: place.from }
  }
  const builtin = join(builtinPrompts, name)
  if (existsSync(builtin)) return { file: builtin, from: 'built in' }
  throw Error(`No prompt named ${name}`)
}

/**
 * The character in force, and where it comes from. The home's own SOUL.md wins once the owner
 * has made it their own. While it is missing, or still word for word the starting text or the
 * SOUL.md of some installed preset (so nobody wrote it for this home), the top layer that has
 * one applies: a preset of a mode that is on, then the home's presets (the last named wins),
 * then the built-in text. So choosing a preset changes the character of a home that never
 * edited its own, and never overwrites one that did.
 */
export function soulOf(paths: Paths): { text: string; from: string; file: string } {
  const read = (file: string) => (statSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file, 'utf8') : undefined)
  const builtin = join(builtinPrompts, 'SOUL.md')
  const own = read(paths.soul)
  if (own !== undefined) {
    const untouched = own === read(builtin) || listPresets(paths.root).some((preset) => read(join(preset.dir, 'SOUL.md')) === own)
    if (!untouched) return { text: own, from: 'home', file: paths.soul }
  }
  const { under, over } = layersOf(paths.root)
  for (const preset of [...over.slice().reverse(), ...under.slice().reverse()]) {
    const text = read(join(preset.dir, 'SOUL.md'))
    if (text !== undefined) return { text, from: `preset ${preset.name}`, file: join(preset.dir, 'SOUL.md') }
  }
  return { text: read(builtin) ?? '', from: 'built in', file: builtin }
}

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (all, key: string) => values[key] ?? all)
}

export type Skill = { name: string; description: string; file: string }

/** Skills are folders with a SKILL.md whose front matter gives a name and a description. */
export function listSkills(paths: Paths): Skill[] {
  const dir = join(paths.state, 'skills')
  if (!existsSync(dir)) return []
  const out: Skill[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = join(dir, entry.name, 'SKILL.md')
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8')
    const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
    const description = /^description:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? ''
    out.push({ name: entry.name, description, file })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export function dashboardKey(paths: Paths): string {
  if (!existsSync(paths.key)) {
    mkdirSync(dirname(paths.key), { recursive: true })
    writeFileSync(paths.key, randomBytes(24).toString('base64url'), { mode: 0o600 })
  }
  return readFileSync(paths.key, 'utf8').trim()
}

/** Create a new home with editable defaults. Never overwrites what is already there. */
export function initHome(paths: Paths, over: Record<string, unknown> = {}): string[] {
  const made: string[] = []
  const put = (file: string, text: string) => {
    if (existsSync(file)) return
    writeAtomic(file, text)
    made.push(file)
  }
  for (const dir of [paths.state, paths.private, paths.activity, paths.workspace, paths.prompts, paths.extensions, paths.areas])
    mkdirSync(dir, { recursive: true })
  // The database, the dashboard key and the engine's sessions live here: nobody else on the machine should read them.
  chmodSync(paths.private, 0o700)
  for (const dir of ['journal', 'skills', 'taste', 'trust', 'notes']) mkdirSync(join(paths.state, dir), { recursive: true })
  // The files name only what differs from the defaults, so new defaults reach an existing home.
  const defaults = defaultConfig()
  put(paths.config, JSON.stringify({ $schema: './config.schema.json', name: defaults.name, owner: defaults.owner, timezone: defaults.timezone, ...over }, null, 2) + '\n')
  // No mode is written: the default (full power) or a preset such as "careful" decides, and policy.json can still say otherwise.
  put(paths.policy, JSON.stringify({ $schema: './policy.schema.json', allow: [], learned: [] }, null, 2) + '\n')
  writeSchemas(paths)
  put(paths.soul, readFileSync(join(builtinPrompts, 'SOUL.md'), 'utf8'))
  put(join(paths.state, 'USER.md'), readFileSync(join(builtinPrompts, 'USER.md'), 'utf8'))
  put(join(paths.state, 'MEMORY.md'), readFileSync(join(builtinPrompts, 'MEMORY.md'), 'utf8'))
  dashboardKey(paths)
  return made
}

