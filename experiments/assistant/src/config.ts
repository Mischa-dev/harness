// Settings. One schema describes every setting: it gives the types, checks config.json,
// feeds the dashboard's settings form and the reference in docs/configuration.md.
//
// What is loaded, later layers winning:
//   the defaults below  <  config.json  <  config.local.json  <  ASSISTANT_CONFIG (a JSON object)
// Objects merge key by key, so a file only names what it changes. Lists are replaced whole.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Type, type Static, type TSchema } from 'typebox'
import { Value } from 'typebox/value'
import type { Paths } from './home.ts'
import { settingsPartsList } from './registry.ts'

const closed = { additionalProperties: false } as const
const text = (description: string, extra: Record<string, unknown> = {}) => Type.String({ description, ...extra })
const flag = (description: string) => Type.Boolean({ description })
const whole = (description: string, minimum = 0, maximum = 1_000_000) => Type.Integer({ description, minimum, maximum })
const list = (description: string) => Type.Array(Type.String(), { description })

export const ProfileSchema = Type.Object(
  {
    use: text('Engine that runs the turn. "pi" ships with the assistant.'),
    model: Type.Optional(text('Model as provider/id, as "node main.ts models" lists them. Left out: the engine\'s own default.')),
    effort: Type.Optional(text('Thinking effort, where the model has one: off, minimal, low, medium, high or xhigh.')),
    fallback: Type.Optional(list('Other profiles to try, in order, when this one cannot be reached: a rate limit, a used-up quota, an outage.')),
    options: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: 'Passed to the engine as they are.' })),
  },
  { ...closed, description: 'A named model setup.' },
)

export const LaneSchema = Type.Object(
  {
    profile: text('The profile this lane uses.'),
    concurrency: whole('How many turns may run in this lane at once.', 1, 16),
    withoutTools: Type.Optional(list('Names of the assistant\'s own tools this lane does not get.')),
  },
  { ...closed, description: 'A queue of work with its own model and its own number of workers.' },
)

export const RoutineSchema = Type.Object(
  {
    prompt: text('A file in prompts/ (the home\'s prompts/ folder wins over the built-in one).'),
    cron: Type.Optional(text('When to run, as "minute hour day month weekday" in the owner\'s timezone.')),
    everyMinutes: Type.Optional(whole('Or: run every this many minutes.', 1)),
    when: Type.Union([Type.Literal('due'), Type.Literal('always')], { description: '"due": skip the model call when there is nothing to look at. "always": run every time.' }),
    inQuietHours: flag('Run during quiet hours too.'),
    minInitiative: whole('Skip unless the initiative setting is at least this.', 1, 4),
    enabled: flag('Off switches the routine off without deleting it.'),
    lane: text('The lane it runs in.'),
    profile: Type.Optional(text('A profile to use instead of the lane\'s.')),
  },
  { ...closed, description: 'Something the assistant does on its own, on a timer.' },
)

export const McpServerSchema = Type.Object(
  {
    url: Type.Optional(text('For a server reached over HTTP.')),
    command: Type.Optional(text('For a server started as a local program.')),
    args: Type.Optional(list('Arguments for command.')),
    headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'HTTP headers. A value may name a host environment variable as ${NAME}, so no secret is written in this file.' })),
    env: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'Environment for command. Values may use ${NAME} too.' })),
    exposure: Type.Optional(text('How the engine shows the tools to the model, where it has a choice. Pi: "direct" (default) or "deferred".')),
    enabled: Type.Optional(flag('Off disconnects the server without deleting its entry.')),
  },
  { ...closed, description: 'A connected tool server (MCP).' },
)

export const ChannelSchema = Type.Object(
  { kind: text('Which kind of channel: one of the registered kinds, such as "telegram" or "ntfy".'), enabled: Type.Optional(flag('Off switches it off.')) },
  { additionalProperties: true, description: 'A way to reach the owner other than the dashboard. The other keys depend on the kind.' },
)

export const SourceSchema = Type.Object(
  {
    kind: text('Which kind of source: one of the registered kinds, such as "url", "command", "file", "feed" or "mcp".'),
    everyMinutes: whole('How often to check.', 1),
    prompt: Type.Optional(text('What to tell the assistant when it changes. Left out: a general "decide whether this needs anything".')),
    trusted: Type.Optional(flag('True for a source only the owner can write to. Its content then does not make the turn distrust what follows.')),
    enabled: Type.Optional(flag('Off stops checking it.')),
    lane: Type.Optional(text('The lane the wake runs in. Default: background.')),
  },
  { additionalProperties: true, description: 'Something checked on a timer with no model call. The assistant is woken only when it changes. The other keys depend on the kind.' },
)

export const ConfigSchema = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    name: text('What the assistant is called.'),
    owner: text('What it calls you.'),
    timezone: text('IANA timezone for every time it shows or is given, such as America/Denver.'),
    host: text('Address the dashboard listens on. Leave it on 127.0.0.1 unless a private network (such as Tailscale) should reach it.'),
    port: whole('Port for the dashboard and API.', 0, 65535),
    initiative: whole('How much it does unasked. 1: only answers. 2: also proposes work and waits for a yes. 3: also does small things inside its own folders and reports. 4: acts wherever the rules allow. The words the model sees are in prompts/initiative.md.', 1, 4),
    profiles: Type.Record(Type.String(), ProfileSchema, { description: 'Named model setups. Lanes, routines and reviews refer to them by name.' }),
    lanes: Type.Record(Type.String(), LaneSchema, { description: 'Queues of work. "chat" answers you, "background" runs routines and wakes, "worker" runs delegated tasks.' }),
    quietHours: Type.Union([Type.Tuple([Type.String(), Type.String()]), Type.Null()], { description: 'Start and end as "HH:MM". Unprompted messages wait until it ends. null: never quiet.' }),
    routines: Type.Record(Type.String(), RoutineSchema, { description: 'By name. To change one, name only the keys that differ. To add one, add a prompt file and an entry.' }),
    limits: Type.Object(
      {
        unaskedTurnsPerDay: whole('Most background turns a day that nobody asked for: routines, outside events, source changes.'),
        notifyPerDay: whole('Most unprompted messages a day. Urgent ones are not counted out.'),
        approvalWaitSeconds: whole('How long a turn waits at a card for your answer before carrying on without it.'),
        approvalExpiryHours: whole('A card nobody answered is withdrawn after this long.', 1),
        turnMinutes: whole('A turn is stopped after this long.', 1),
        dailyCost: Type.Number({ description: 'Stop unasked background work for the day once the day\'s model cost reaches this, in the provider\'s currency. 0: no limit.', minimum: 0 }),
        monthlyCost: Type.Number({ description: 'The same, for the calendar month. 0: no limit.', minimum: 0 }),
      },
      closed,
    ),
    mcp: Type.Record(Type.String(), McpServerSchema, { description: 'Connected tool servers, by name. Their tools are called mcp__<name>__<tool>.' }),
    channels: Type.Record(Type.String(), ChannelSchema, { description: 'Other ways to reach you, by name.' }),
    sources: Type.Record(Type.String(), SourceSchema, { description: 'Things to check on a timer with no model call, by name.' }),
    search: Type.Object(
      {
        provider: text('Web search provider: "none", "brave", "tavily", "exa", "searxng" or "duckduckgo".'),
        keyEnv: text('Name of the environment variable that holds the provider\'s API key.'),
        url: text('Base address, for a provider you host yourself (searxng).'),
        maxResults: whole('Results per search.', 1, 50),
      },
      closed,
    ),
    memory: Type.Object(
      {
        recall: flag('Before each turn, look up notes that bear on it and put the best few in front of the model.'),
        recallMax: whole('How many recalled pieces at most.', 0, 20),
        history: flag('Keep every version of the memory files and the workspace, so a change can be looked at and undone.'),
        limits: Type.Record(Type.String(), Type.Integer({ minimum: 200 }), { description: 'Most characters for a memory file that is shown every session, by file name.' }),
      },
      closed,
    ),
    sandbox: Type.Object(
      {
        mode: Type.Union([Type.Literal('off'), Type.Literal('auto'), Type.Literal('require')], { description: 'Run shell commands inside an operating-system sandbox. "auto": when the machine has one. "require": refuse to run commands without it.' }),
        network: flag('Whether sandboxed commands may use the network.'),
        hide: list('Extra folders sandboxed commands cannot see, on top of the usual credential folders.'),
        writable: list('Extra folders sandboxed commands may write to, on top of its own.'),
      },
      closed,
    ),
    chat: Type.Object(
      {
        whileBusy: Type.Union([Type.Literal('steer'), Type.Literal('queue')], { description: 'A message that arrives while it is answering: "steer" hands it to the running turn, "queue" answers it afterwards.' }),
        session: Type.Union([Type.Literal('day'), Type.Literal('continuous')], { description: '"day": a new conversation each day, started from memory and the handoff. "continuous": one conversation, compacted by the engine.' }),
      },
      closed,
    ),
    pitches: Type.Object(
      {
        maxOpen: whole('Most ideas waiting for your answer at once.', 1, 50),
        review: text('A profile that reads each idea against your past answers before you see it, and may stop it. Empty: no review.'),
      },
      closed,
    ),
    triage: Type.Object({ profile: text('A (cheap) profile that decides whether an outside event is worth a full turn. Empty: every event gets a turn.') }, closed),
    secondOpinion: Type.Object({ profile: text('The profile behind the second_opinion tool. Empty: the tool is not offered.') }, closed),
    tools: Type.Object({ disabled: list('Names of the assistant\'s own tools to switch off everywhere.') }, closed),
    prompt: Type.Object({ without: list('Names of prompt sections to leave out, such as "areas" or "conversation". "node main.ts prompt" lists them.') }, closed),
    parts: Type.Object({ without: list('File names (without .ts) in src/parts/ not to load at all.') }, closed),
    settings: Type.Record(Type.String(), Type.Record(Type.String(), Type.Unknown()), { description: 'Settings of add-on parts and extensions, by the part\'s name. Each part checks its own.' }),
  },
  closed,
)

export type Profile = Static<typeof ProfileSchema>
export type LaneSettings = Static<typeof LaneSchema>
export type Routine = Static<typeof RoutineSchema>
export type McpServer = Static<typeof McpServerSchema>
export type SourceSettings = Static<typeof SourceSchema> & Record<string, unknown>
export type ChannelSettings = Static<typeof ChannelSchema> & Record<string, unknown>
export type Config = Static<typeof ConfigSchema>

export const PolicySchema = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    mode: Type.Union([Type.Literal('careful'), Type.Literal('trusted')], { description: '"careful": shell commands and writes outside its folders ask until a rule allows them. "trusted": they run unless a rule says ask.' }),
    allow: list('Rules that run without asking, such as "Bash(git commit)" or "mcp__tasks__*".'),
    alwaysAsk: list('Rules that ask every time, and are never offered as "always allow".'),
    deny: list('Rules that are refused outright.'),
    learned: list('Rules you added by tapping "Always allow". Only your answer on a card writes here.'),
    outside: list('Tools whose results come from outside. After one runs, actions with effects ask for the rest of the turn.'),
    promoteAfter: whole('Offer "always allow" after this many approvals in a row of the same kind.', 0, 1000),
  },
  closed,
)
export type Policy = Static<typeof PolicySchema>

const routine = (over: Partial<Routine> & { prompt: string }): Routine => ({ when: 'always', inQuietHours: false, minInitiative: 1, enabled: true, lane: 'background', ...over })

export const defaultConfig = (): Config => ({
  name: 'Assistant',
  owner: 'you',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  host: '127.0.0.1',
  port: 7450,
  initiative: 2,
  profiles: { main: { use: 'pi' } },
  lanes: {
    chat: { profile: 'main', concurrency: 1 },
    background: { profile: 'main', concurrency: 1 },
    worker: { profile: 'main', concurrency: 2, withoutTools: ['delegate'] },
  },
  quietHours: ['23:00', '08:00'],
  routines: {
    heartbeat: routine({ prompt: 'heartbeat.md', everyMinutes: 30, when: 'due' }),
    morning: routine({ prompt: 'morning.md', cron: '15 8 * * *', inQuietHours: true }),
    sweep: routine({ prompt: 'sweep.md', cron: '0 14 * * *', minInitiative: 2 }),
    reflection: routine({ prompt: 'reflection.md', cron: '30 21 * * *', inQuietHours: true }),
    improve: routine({ prompt: 'improve.md', cron: '0 10 * * 6', minInitiative: 2 }),
  },
  limits: { unaskedTurnsPerDay: 40, notifyPerDay: 8, approvalWaitSeconds: 180, approvalExpiryHours: 24, turnMinutes: 30, dailyCost: 0, monthlyCost: 0 },
  mcp: {},
  channels: {},
  sources: {},
  search: { provider: 'none', keyEnv: '', url: '', maxResults: 8 },
  memory: { recall: true, recallMax: 5, history: true, limits: { 'USER.md': 6000, 'MEMORY.md': 6000 } },
  sandbox: { mode: 'auto', network: true, hide: [], writable: [] },
  chat: { whileBusy: 'steer', session: 'day' },
  pitches: { maxOpen: 5, review: '' },
  triage: { profile: '' },
  secondOpinion: { profile: '' },
  tools: { disabled: [] },
  prompt: { without: [] },
  parts: { without: [] },
  settings: {},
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
  outside: ['web_fetch', 'web_search', 'mcp__*'],
  promoteAfter: 3,
})

/** Settings that failed their check, with one line per problem. */
export class ConfigError extends Error {
  problems: string[]
  file: string
  constructor(file: string, problems: string[]) {
    super(`${file} has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}:\n${problems.map((p) => `  ${p}`).join('\n')}`)
    this.problems = problems
    this.file = file
  }
}

export function merge<T>(base: T, over: unknown): T {
  if (over === undefined) return base
  if (over === null || Array.isArray(over) || typeof over !== 'object') return over as T
  if (base === null || Array.isArray(base) || typeof base !== 'object') return over as T
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) out[k] = merge(out[k], v)
  return out as T
}

/** What is wrong with a value, in words a person can act on. One line per place. */
export function problems(schema: TSchema, value: unknown): string[] {
  const seen = new Map<string, string>()
  for (const e of Value.Errors(schema, value)) {
    const error = e as { keyword: string; instancePath: string; message: string; params?: { additionalProperties?: string[]; requiredProperties?: string[] } }
    if (error.keyword === 'boolean') continue // the same problem is reported on the parent as an unknown key
    const where = error.instancePath.replace(/^\//, '').replaceAll('/', '.') || '(top level)'
    let message = error.message
    if (error.keyword === 'additionalProperties') message = `unknown setting${(error.params?.additionalProperties?.length ?? 0) > 1 ? 's' : ''}: ${error.params?.additionalProperties?.join(', ')}`
    else if (error.keyword === 'required') message = `missing: ${error.params?.requiredProperties?.join(', ')}`
    else if (error.keyword === 'const' || error.keyword === 'anyOf') message = 'is not one of the allowed values'
    if (!seen.has(where)) seen.set(where, `${where}: ${message}`)
  }
  return [...seen.values()]
}

function readObject(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new ConfigError(file, [`not valid JSON: ${e instanceof Error ? e.message : e}`])
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConfigError(file, ['must be a JSON object'])
  return value as Record<string, unknown>
}

/** Fill in what a new routine entry leaves out, and check what the schema cannot say. */
function finish(config: Config, file: string): Config {
  const base = routine({ prompt: '' })
  for (const [name, r] of Object.entries(config.routines)) config.routines[name] = { ...base, ...r }
  for (const [name, lane] of Object.entries(config.lanes)) config.lanes[name] = { ...{ profile: 'main', concurrency: 1 }, ...lane }
  const found = problems(ConfigSchema, config)
  const profile = (name: string, where: string) => {
    if (name && !config.profiles[name]) found.push(`${where}: there is no profile called "${name}"`)
  }
  for (const name of ['chat', 'background', 'worker']) if (!config.lanes[name]) found.push(`lanes: the "${name}" lane is needed`)
  for (const [name, lane] of Object.entries(config.lanes)) profile(lane.profile, `lanes.${name}.profile`)
  for (const [name, p] of Object.entries(config.profiles)) for (const f of p.fallback ?? []) profile(f, `profiles.${name}.fallback`)
  for (const [name, r] of Object.entries(config.routines)) {
    if (!r.cron === !r.everyMinutes) found.push(`routines.${name}: give exactly one of cron and everyMinutes`)
    if (!config.lanes[r.lane]) found.push(`routines.${name}.lane: there is no lane called "${r.lane}"`)
    if (r.profile) profile(r.profile, `routines.${name}.profile`)
  }
  profile(config.pitches.review, 'pitches.review')
  profile(config.triage.profile, 'triage.profile')
  profile(config.secondOpinion.profile, 'secondOpinion.profile')
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: config.timezone })
  } catch {
    found.push(`timezone: "${config.timezone}" is not a timezone this machine knows`)
  }
  for (const [name, part] of settingsPartsList()) {
    const value = { ...part.defaults, ...(config.settings[name] ?? {}) }
    for (const line of problems(part.schema as TSchema, value)) found.push(`settings.${name}${line.startsWith('(top level)') ? line.slice('(top level)'.length) : `.${line}`}`)
  }
  for (const t of config.quietHours ?? []) if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(t)) found.push(`quietHours: "${t}" is not a time written HH:MM`)
  if (found.length) throw new ConfigError(file, found)
  return config
}

/**
 * One layer over another. A routine runs on a cron line or every so many minutes, never both,
 * so a layer that gives one of the two replaces whichever the layer below had.
 */
function layered(config: Config, layer: unknown): Config {
  const out = merge(config, layer)
  const routines = (layer as { routines?: Record<string, Record<string, unknown> | null> } | null)?.routines
  if (routines && typeof routines === 'object')
    for (const [name, r] of Object.entries(routines)) {
      const merged = out.routines[name]
      if (!r || !merged || ('cron' in r && 'everyMinutes' in r)) continue
      if ('cron' in r) delete merged.everyMinutes
      if ('everyMinutes' in r) delete merged.cron
    }
  return out
}

/** The settings in force. Throws ConfigError, naming each problem, when a file does not pass. */
export function loadConfig(paths: Paths): Config {
  let config = defaultConfig()
  let last = paths.config
  for (const file of [paths.config, join(paths.root, 'config.local.json')]) {
    const layer = readObject(file)
    if (layer) {
      config = layered(config, layer)
      last = file
    }
  }
  if (process.env.ASSISTANT_CONFIG) {
    try {
      config = layered(config, JSON.parse(process.env.ASSISTANT_CONFIG))
    } catch {
      throw new ConfigError('ASSISTANT_CONFIG', ['not valid JSON'])
    }
  }
  return finish(applyAgentOs(config, paths), last)
}

/** Check a config.json's content without loading it: what the dashboard's editor calls before saving. */
export function checkConfig(layer: unknown): string[] {
  if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return ['must be a JSON object']
  try {
    finish(layered(defaultConfig(), layer), 'config.json')
    return []
  } catch (e) {
    if (e instanceof ConfigError) return e.problems
    throw e
  }
}

export function loadPolicy(paths: Paths): Policy {
  const policy = merge(defaultPolicy(), readObject(paths.policy))
  const found = problems(PolicySchema, policy)
  if (found.length) throw new ConfigError(paths.policy, found)
  return policy
}
export function checkPolicy(layer: unknown): string[] {
  if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return ['must be a JSON object']
  return problems(PolicySchema, merge(defaultPolicy(), layer))
}

/** A profile by name, with the lane's as the fallback. */
export function profileOf(config: Config, name: string): Profile {
  const profile = config.profiles[name]
  if (!profile) throw Error(`There is no profile called "${name}".`)
  return profile
}

// --- Agent OS: a deployment's definition decides the name, the model and the tool servers ---------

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

function applyAgentOs(config: Config, paths: Paths): Config {
  const def = agentOsDefinition()
  if (!def) return config
  const out: Config = merge(config, def.extensions ?? {})
  if (def.agent?.name) out.name = def.agent.name
  const main = def.models?.main
  if (main) {
    const options = { baseUrl: main.base_url, keyFile: join(process.env.CREDENTIALS_DIRECTORY ?? '', main.key_credential), protocol: main.protocol }
    out.profiles = { ...out.profiles, main: { ...out.profiles.main, use: out.profiles.main?.use ?? 'pi', model: main.model, options } }
  }
  for (const [name, server] of Object.entries(def.mcp_servers ?? {})) {
    const headers: Record<string, string> = {}
    for (const [h, v] of Object.entries(server.headers ?? {})) headers[h] = `${v.prefix ?? ''}\${${v.from_env}}`
    out.mcp[name] = { ...(server.url ? { url: server.url } : {}), ...(server.command ? { command: server.command } : {}), ...(server.args ? { args: server.args } : {}), headers }
  }
  const workspace = Object.values(def.workspaces ?? {}).find((w) => w.access === 'read-write')
  if (workspace) paths.workspace = workspace.path
  if (process.env.AGENTOS_CONTROL_PORT) out.port = +process.env.AGENTOS_CONTROL_PORT
  return out
}

/** The schemas as plain JSON Schema, for editors and the dashboard. */
export function jsonSchemas() {
  const config = JSON.parse(JSON.stringify(ConfigSchema)) as { properties: { settings: Record<string, unknown> } } & Record<string, unknown>
  // Parts that registered their own settings appear under "settings", so an editor completes those too.
  const parts = Object.fromEntries(settingsPartsList().map(([name, part]) => [name, { ...part.schema, ...(part.description ? { description: part.description } : {}) }]))
  if (Object.keys(parts).length) config.properties.settings = { ...config.properties.settings, properties: parts }
  return { config: config as Record<string, unknown>, policy: JSON.parse(JSON.stringify(PolicySchema)) as Record<string, unknown> }
}
