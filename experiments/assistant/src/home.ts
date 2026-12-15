// Where the assistant lives on disk, and its settings.
//
// The layout follows Agent OS's portable state (Agentos docs/HARNESS.md, section 4),
// so the same memory folder works when the assistant is deployed there:
//
//   <home>/config.json  policy.json  SOUL.md  prompts/  extensions/
//   <home>/state/       MEMORY.md USER.md handoff.md journal/ skills/<name>/SKILL.md
//                       taste/*.jsonl trust/ledger.jsonl notes/      (portable, belongs to the agent)
//   <home>/private/     state.db, dashboard key                       (this runtime only)
//   <home>/activity/    YYYY-MM-DD.jsonl                              (what it did, one line per event)
//   <home>/workspace/   where it works on files

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Lane = 'chat' | 'background'

export type EngineChoice = { use: string; model?: string; effort?: string; options?: Record<string, unknown> }

/** Something the assistant does on its own, on a timer. Adding one is a prompt file plus an entry here. */
export type Routine = {
  name: string
  /** A file in prompts/ (the home's prompts/ folder wins over the built-in one). */
  prompt: string
  cron?: string
  everyMinutes?: number
  /** "due": skip the model when nothing changed and nothing is due. "always": run every time. */
  when?: 'due' | 'always'
  /** Run during quiet hours too. Default false. */
  inQuietHours?: boolean
  /** Skip unless the initiative setting is at least this. */
  minInitiative?: number
  enabled?: boolean
}

export type McpServer = {
  url?: string
  command?: string
  args?: string[]
  /** Header and env values may name host environment variables as ${NAME}, so no secret is written in this file. */
  headers?: Record<string, string>
  env?: Record<string, string>
  /** How the engine shows the tools to the model, where it has a choice. Pi: "direct" (default here) or "deferred". */
  exposure?: string
}

export type Config = {
  name: string
  owner: string
  timezone: string
  port: number
  /**
   * How much it does unasked. 1: only answers. 2: also suggests work and waits for a yes.
   * 3: also does small things inside its own folders and reports. 4: acts wherever the rules allow.
   * The words the model sees for each level are in prompts/initiative.md.
   */
  initiative: 1 | 2 | 3 | 4
  engines: Record<Lane, EngineChoice>
  quietHours: [string, string] | null
  routines: Routine[]
  limits: {
    backgroundTurnsPerDay: number
    notifyPerDay: number
    approvalWaitSeconds: number
    turnMinutes: number
  }
  mcp: Record<string, McpServer>
  /** Chat with it from Telegram. tokenEnv names the environment variable that holds the bot token. */
  telegram?: { tokenEnv: string; chatId: string }
}

export type Policy = {
  /** "careful": shell commands ask until a rule allows them. "trusted": they run unless a rule says ask. */
  mode: 'careful' | 'trusted'
  allow: string[]
  /** Always ask, and never offered as "always allow". */
  alwaysAsk: string[]
  deny: string[]
  /** Rules the owner added by tapping "Always allow". Only the owner writes these. */
  learned: string[]
  /** Tools whose results come from outside. After one runs, actions with effects ask for the rest of the turn. */
  outside: string[]
  /** Offer "always allow" after this many approvals in a row of the same kind. */
  promoteAfter: number
}

export type Paths = {
  root: string
  config: string
  policy: string
  soul: string
  prompts: string
  extensions: string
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
    state,
    private: priv,
    activity,
    workspace: join(root_, 'workspace'),
    db: join(priv, 'state.db'),
    key: join(priv, 'key'),
  }
}

export const defaultConfig = (): Config => ({
  name: 'Assistant',
  owner: 'you',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  port: 7450,
  initiative: 2,
  engines: { chat: { use: 'pi' }, background: { use: 'pi' } },
  quietHours: ['23:00', '08:00'],
  routines: [
    { name: 'heartbeat', prompt: 'heartbeat.md', everyMinutes: 30, when: 'due' },
    { name: 'morning', prompt: 'morning.md', cron: '15 8 * * *', when: 'always', inQuietHours: true },
    { name: 'sweep', prompt: 'sweep.md', cron: '0 14 * * *', when: 'always', minInitiative: 2 },
    { name: 'reflection', prompt: 'reflection.md', cron: '30 21 * * *', when: 'always', inQuietHours: true },
  ],
  limits: { backgroundTurnsPerDay: 40, notifyPerDay: 8, approvalWaitSeconds: 180, turnMinutes: 30 },
  mcp: {},
})

export const defaultPolicy = (): Policy => ({
  mode: 'careful',
  allow: [],
  alwaysAsk: [
    'Bash(rm *)',
    'Bash(sudo *)',
    'Bash(git push*)',
    'Bash(ssh *)',
    'Bash(scp *)',
    'Bash(npm publish*)',
    'Bash(complex)',
    'mcp__*__send*',
    'mcp__*__delete*',
    'mcp__*__trash*',
    'mcp__*__pay*',
    'mcp__*__share*',
  ],
  deny: [],
  learned: [],
  outside: ['web_fetch', 'mcp__*'],
  promoteAfter: 3,
})

function merge<T>(base: T, over: unknown): T {
  if (over === undefined || over === null) return base
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over as T
  if (typeof over !== 'object' || Array.isArray(over)) return over as T
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) out[k] = merge(out[k], v)
  return out as T
}

export function readJson(file: string): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}

export function loadConfig(paths: Paths): Config {
  const config = merge(defaultConfig(), readJson(paths.config))
  return applyAgentOs(config, paths)
}

export function loadPolicy(paths: Paths): Policy {
  return merge(defaultPolicy(), readJson(paths.policy))
}

export function savePolicy(paths: Paths, policy: Policy) {
  writeAtomic(paths.policy, JSON.stringify(policy, null, 2) + '\n')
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

export function appendLine(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 })
}

/** A prompt by file name: the home's own copy wins, so prompts can be changed without touching the code. */
export function readPrompt(paths: Paths, name: string): string {
  const own = join(paths.prompts, name)
  if (existsSync(own)) return readFileSync(own, 'utf8')
  const builtin = join(builtinPrompts, name)
  if (existsSync(builtin)) return readFileSync(builtin, 'utf8')
  throw Error(`No prompt named ${name}`)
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
export function initHome(paths: Paths, over: Partial<Config> = {}): string[] {
  const made: string[] = []
  const put = (file: string, text: string) => {
    if (existsSync(file)) return
    writeAtomic(file, text)
    made.push(file)
  }
  for (const dir of [paths.state, paths.private, paths.activity, paths.workspace, paths.prompts, paths.extensions])
    mkdirSync(dir, { recursive: true })
  for (const dir of ['journal', 'skills', 'taste', 'trust', 'notes']) mkdirSync(join(paths.state, dir), { recursive: true })
  put(paths.config, JSON.stringify({ ...defaultConfig(), ...over }, null, 2) + '\n')
  put(paths.policy, JSON.stringify(defaultPolicy(), null, 2) + '\n')
  put(paths.soul, readFileSync(join(builtinPrompts, 'SOUL.md'), 'utf8'))
  put(join(paths.state, 'USER.md'), readFileSync(join(builtinPrompts, 'USER.md'), 'utf8'))
  put(join(paths.state, 'MEMORY.md'), readFileSync(join(builtinPrompts, 'MEMORY.md'), 'utf8'))
  dashboardKey(paths)
  return made
}

// --- Agent OS ---------------------------------------------------------------------------------

export type AgentOsDefinition = {
  agent?: { id?: string; name?: string }
  persona?: string | null
  instructions?: string[]
  models?: Record<string, { protocol: string; base_url: string; model: string; key_credential: string }>
  mcp_servers?: Record<string, { transport?: string; url?: string; command?: string; args?: string[]; headers?: Record<string, { from_env: string; prefix?: string }> }>
  workspaces?: Record<string, { path: string; access: string }>
  limits?: { max_turns?: number }
  extensions?: Record<string, unknown>
}

export function agentOsDefinition(): AgentOsDefinition | undefined {
  if (process.env.AGENTOS_CONTRACT !== '1' || !process.env.AGENTOS_DEFINITION) return undefined
  return JSON.parse(readFileSync(process.env.AGENTOS_DEFINITION, 'utf8')) as AgentOsDefinition
}

/** Under Agent OS the definition decides the name, the model and the MCP servers. */
function applyAgentOs(config: Config, paths: Paths): Config {
  const def = agentOsDefinition()
  if (!def) return config
  const out: Config = merge(config, (def.extensions ?? {}) as Partial<Config>)
  if (def.agent?.name) out.name = def.agent.name
  const main = def.models?.main
  if (main) {
    const options = { baseUrl: main.base_url, keyFile: join(process.env.CREDENTIALS_DIRECTORY ?? '', main.key_credential), protocol: main.protocol }
    out.engines = {
      chat: { ...out.engines.chat, model: main.model, options },
      background: { ...out.engines.background, model: main.model, options },
    }
  }
  for (const [name, server] of Object.entries(def.mcp_servers ?? {})) {
    const headers: Record<string, string> = {}
    for (const [h, v] of Object.entries(server.headers ?? {})) headers[h] = `${v.prefix ?? ''}\${${v.from_env}}`
    out.mcp[name] = { url: server.url, command: server.command, args: server.args, headers }
  }
  const workspace = Object.values(def.workspaces ?? {}).find((w) => w.access === 'read-write')
  if (workspace) paths.workspace = workspace.path
  if (process.env.AGENTOS_CONTROL_PORT) out.port = +process.env.AGENTOS_CONTROL_PORT
  return out
}
