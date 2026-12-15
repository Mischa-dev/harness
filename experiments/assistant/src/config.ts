// Settings. One schema describes every setting: it gives the types, checks config.json,
// feeds the dashboard's settings form and the reference in docs/configuration.md.
//
// What is loaded, later layers winning:
//   the defaults below  <  the home's presets  <  config.json  <  config.local.json
//     <  the modes that are on  <  ASSISTANT_CONFIG (a JSON object)
// Objects merge key by key, so a file only names what it changes. Lists are replaced whole.
// Presets and modes are how one assistant becomes a different one per person: src/layers.ts.

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Type, type Static, type TSchema } from 'typebox'
import { Value } from 'typebox/value'
import { parseCron } from './clock.ts'
import type { Paths } from './home.ts'
import { layersOf, resolvePresets, setLayers, type Preset } from './layers.ts'
import { configCheckList, settingsPartsList } from './registry.ts'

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
    kind: text('Which kind of source: "url", "feed", "file", "command" or "mcp", or a kind an extension registered. docs/sources.md has an example of each.'),
    everyMinutes: Type.Optional(whole('Check every this many minutes. Give this or cron, not both.', 1)),
    cron: Type.Optional(text('Or: when to check, as "minute hour day month weekday" in the owner\'s timezone.')),
    note: Type.Optional(text('Your words to the assistant about this source: why you watch it and what you want done when it brings something.')),
    prompt: Type.Optional(text('A file in prompts/ to use for this source instead of source.md.')),
    trusted: Type.Optional(flag('True for a source only the owner can write to. Its content then does not make the turn distrust what follows.')),
    enabled: Type.Optional(flag('Off stops checking it.')),
    lane: Type.Optional(text('The lane the wake runs in. Default: background.')),
    profile: Type.Optional(text('A profile to use for the wake instead of the lane\'s.')),
    triage: Type.Optional(flag('False: skip the triage step, so everything new gets a full turn. Left out: the triage profile, when one is set, may decide it needs nothing.')),
    inQuietHours: Type.Optional(flag('True: wake the assistant during quiet hours too. Left out: what is found then waits until they end.')),
    wakeOnFirst: Type.Optional(flag('True: the very first check wakes the assistant with everything it finds. Left out: the first check only records what is already there.')),
    maxWakesPerDay: Type.Optional(whole('Most wakes a day from this source. What is found after that waits for the next day. Left out: settings.sources.maxWakesPerDay.', 1, 1000)),
    maxItems: Type.Optional(whole('Most items shown in full in one wake. Left out: settings.sources.maxItems.', 1, 200)),
    timeoutSeconds: Type.Optional(whole('A check is given up after this long. Left out: settings.sources.timeoutSeconds.', 1, 600)),
    url: Type.Optional(text('url and feed: the address to fetch (http or https).')),
    headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'url and feed: HTTP headers to send. A value may name a host environment variable as ${NAME}, so no secret is written in this file.' })),
    select: Type.Optional(text('url: watch only part of the answer. A JSON path such as "data.version", or a pattern written /like this/ whose first group (or whole match) is watched.')),
    path: Type.Optional(text('file: the file or folder to watch. It must be inside the folders the assistant may work in.')),
    glob: Type.Optional(text('file: for a folder, which files count, such as "*.md" or "**/*.pdf". Left out: every file directly in the folder.')),
    command: Type.Optional(text('command: the program to run. It is started directly, never through a shell.')),
    args: Type.Optional(list('command: its arguments, one per entry.')),
    cwd: Type.Optional(text('command: the folder to run it in. Left out: the workspace.')),
    env: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'command: extra environment for the program. Values may use ${NAME}. Without this it gets PATH, HOME and the like, and nothing else of the assistant\'s own environment.' })),
    json: Type.Optional(flag('command: the output is JSON holding a list of items, and each new item counts. Left out: any change in the output counts.')),
    server: Type.Optional(text('mcp: the name of a server under "mcp" in this file. It must be one reached by url.')),
    tool: Type.Optional(text('mcp: the tool to call on it.')),
    arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: 'mcp: arguments sent with every call.' })),
    cursor: Type.Optional(
      Type.Object(
        {
          arg: text('The argument that takes the place the last check stopped at.'),
          result: Type.Optional(text('JSON path, in the result, of the place to continue from next time, such as "nextCursor". Give this or item.')),
          item: Type.Optional(text('Or: JSON path, inside an item, of the value to continue from, such as "id" or "createdAt".')),
          pick: Type.Optional(Type.Union([Type.Literal('last'), Type.Literal('first'), Type.Literal('max')], { description: 'With item: which item gives the value. "last" (the default) or "first" in the list, or "max" for the largest value.' })),
          initial: Type.Optional(Type.Union([Type.String(), Type.Number()], { description: 'The value for the first call. Left out: the argument is not sent the first time.' })),
        },
        { ...closed, description: 'mcp: how to ask only for what is new since the last check.' },
      ),
    ),
    map: Type.Optional(
      Type.Object(
        {
          items: Type.Optional(text('Where the list of items is in the result, such as "events". "$" when the result itself is the list. Left out: the result itself, or its "items", "events", "results", "entries" or "data".')),
          id: Type.Optional(text('Inside an item: what makes it the same item next time. Left out: "id", or else everything in it.')),
          title: Type.Optional(text('Inside an item: its headline. Left out: "title", "summary", "subject", "name", "type" or "kind".')),
          text: Type.Optional(text('Inside an item: its text. Left out: "text", "body", "description", "content" or "message", or else the whole item as JSON.')),
          url: Type.Optional(text('Inside an item: its address. Left out: "url", "link" or "href".')),
          at: Type.Optional(text('Inside an item: its time, as a date text or a number of seconds or milliseconds. Left out: the usual names.')),
        },
        { ...closed, description: 'mcp, command with json, and url: where the items are in a JSON result, as JSON paths such as "data.events" or "author.name". For url, giving this makes each new item count instead of any change.' },
      ),
    ),
    options: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: 'Settings for a kind added by an extension. The kind checks them itself.' })),
  },
  { ...closed, description: 'Something checked on a timer by plain code, with no model call. The assistant is woken only when it has something new. Which keys apply depends on the kind.' },
)

export const ModeSchema = Type.Object(
  {
    description: Type.Optional(text('What this mode is for, in a line.')),
    presets: Type.Optional(list('Presets that lie over your own settings, prompts and rules while this mode is on.')),
    config: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: 'Settings that apply while this mode is on, shaped like config.json. Only what differs.' })),
  },
  closed,
)

export const ConfigSchema = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    presets: list('Presets this assistant is built from, by name: each lies over the one before, and your own settings lie over all of them. A preset is a folder in presets/ (yours, or the built-in ones) with settings, rules, prompts and a character. "assistant preset list" shows them.'),
    modes: Type.Record(Type.String(), ModeSchema, { description: 'Named ways of behaving that are switched on for a while ("focus", "holiday", "night"). While one is on, its settings and presets lie over your own. In chat: /mode <name>.' }),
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
        unaskedTurnsPerDay: whole('Most turns a day that you did not ask for: routines, outside events, source changes, schedules it set, and tasks and ideas that grew out of those. Checked again when each is about to run. A schedule or task over the limit waits for the next day; an outside event or routine is dropped.'),
        dailyTurns: whole('A ceiling on all model calls in a day, of any kind, your own messages included, so that no loop of any shape can run without end. At the ceiling your message gets a note saying so, and other work waits for the next day. 0: no ceiling.'),
        notifyPerDay: whole('Most unprompted messages a day. Results of work you asked for are not counted.'),
        urgentPerDay: whole('Most messages a day that may come through quiet hours because the assistant called them urgent. After that an urgent one is treated like any other.'),
        failureRepeatHours: whole('A failure that keeps happening is told once, then again at most every this many hours, with a count of how often it happened in between.', 1),
        approvalWaitSeconds: whole('How long a turn waits at a card for your answer before carrying on without it.'),
        approvalExpiryHours: whole('A card nobody answered is withdrawn after this long. A yes that nothing used lapses after this long too.', 1),
        unattendedApprovalMinutes: whole('A card raised by work nobody is watching (anything outside the chat) is withdrawn this long after it was sent to you, and the action does not run. 0: only approvalExpiryHours applies.'),
        pauseAfterAbsentDays: whole('When you have not written or answered anything for this many days, routines stop running until you send /resume. 0: never pause.'),
        turnMinutes: whole('A turn is stopped after this long, and counts as failed.', 1),
        dailyCost: Type.Number({ description: 'Stop unasked background work for the day once the day\'s model cost reaches this, in the provider\'s currency. 0: no limit. Where the provider reports no cost (a local model, a deployment\'s endpoint) this never trips: use dailyTokens.', minimum: 0 }),
        monthlyCost: Type.Number({ description: 'The same, for the calendar month. 0: no limit.', minimum: 0 }),
        dailyTokens: whole('Stop unasked background work for the day once this many tokens were used that day. Works whatever the provider says about cost. 0: no limit.', 0, 1_000_000_000_000),
        monthlyTokens: whole('The same, for the calendar month. 0: no limit.', 0, 1_000_000_000_000),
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
export type Mode = Static<typeof ModeSchema>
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
    taintedMemory: Type.Union([Type.Literal('ask'), Type.Literal('allow'), Type.Literal('deny')], {
      description: 'What happens when a turn that read outside content writes to a file every later session is shown (its memory folder, SOUL.md, prompts, skills). "ask": you see the change on a card first. "deny": refused. "allow": written like any other file.',
    }),
  },
  closed,
)
export type Policy = Static<typeof PolicySchema>

const routine = (over: Partial<Routine> & { prompt: string }): Routine => ({ when: 'always', inQuietHours: false, minInitiative: 1, enabled: true, lane: 'background', ...over })

export const defaultConfig = (): Config => ({
  presets: [],
  modes: {},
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
  limits: {
    unaskedTurnsPerDay: 40,
    dailyTurns: 500,
    notifyPerDay: 8,
    urgentPerDay: 3,
    failureRepeatHours: 6,
    approvalWaitSeconds: 180,
    approvalExpiryHours: 24,
    unattendedApprovalMinutes: 30,
    pauseAfterAbsentDays: 7,
    turnMinutes: 30,
    dailyCost: 0,
    monthlyCost: 0,
    dailyTokens: 0,
    monthlyTokens: 0,
  },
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
  taintedMemory: 'ask',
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

/** The prompts that ship with the assistant. A home's own prompts/ folder is looked in first. */
const builtinPrompts = fileURLToPath(new URL('../prompts/', import.meta.url))
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true

/** Why a cron line cannot be used, or undefined when it can. A line that slips through would throw later, inside the timer. */
function cronProblem(line: string): string | undefined {
  try {
    parseCron(line)
    return undefined
  } catch (e) {
    return `"${line}" is not a schedule. ${e instanceof Error ? e.message : String(e)}. Write it as "minute hour day month weekday", such as "15 8 * * *"`
  }
}

/**
 * Fill in what a new routine entry leaves out, and check what the schema cannot say.
 * With `paths` the check can also look on disk (does a routine's prompt file exist).
 * Parts add their own checks with registerConfigCheck (src/registry.ts).
 */
function finish(config: Config, file: string, paths?: Paths, presets: Preset[] = []): Config {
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
    const cron = r.cron ? cronProblem(r.cron) : undefined
    if (cron) found.push(`routines.${name}.cron: ${cron}`)
    // Looked for only when there is a home to look in: the home's own prompts/ folder counts.
    if (paths && typeof r.prompt === 'string') {
      if (!r.prompt) found.push(`routines.${name}.prompt: name the file in prompts/ that says what this routine does`)
      else if (!isFile(join(paths.prompts, r.prompt)) && !isFile(join(builtinPrompts, r.prompt)) && !presets.some((p) => isFile(join(p.dir, 'prompts', r.prompt)))) found.push(`routines.${name}.prompt: there is no prompt file "${r.prompt}" in ${paths.prompts} or among the built-in prompts`)
    }
  }
  for (const [name, source] of Object.entries(config.sources)) {
    const cron = typeof source.cron === 'string' && source.cron ? cronProblem(source.cron) : undefined
    if (cron) found.push(`sources.${name}.cron: ${cron}`)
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
  // Checks that parts registered. They only run on settings whose shape is already right, so a check can trust the types.
  if (!found.length)
    for (const check of configCheckList()) {
      try {
        found.push(...check(config, { paths }))
      } catch (e) {
        found.push(`a settings check failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  if (found.length) throw new ConfigError(file, found)
  return config
}

/**
 * One layer over another. A routine runs on a cron line or every so many minutes, never both,
 * so a layer that gives one of the two replaces whichever the layer below had.
 */
export function layered(config: Config, layer: unknown): Config {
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

/** What a mode's own settings may not carry: which presets and modes exist is not something a mode changes. */
const modeConfig = (config: unknown): Record<string, unknown> => {
  const { presets: _presets, modes: _modes, ...rest } = (config ?? {}) as Record<string, unknown>
  return rest
}

/**
 * The settings in force. Throws ConfigError, naming each problem, when a file does not pass.
 * `instead` stands in for the content of config.json, to check a change before it is written.
 * `options.modes` names the modes that are on right now, in the order they were switched on.
 *
 * Loading also records which presets are in force for this home (src/layers.ts), so prompts,
 * rules and words come from the same ones. A check of a file that is not saved yet does not.
 */
export function loadConfig(paths: Paths, instead?: { config: Record<string, unknown> }, options: { modes?: string[] } = {}): Config {
  const files = [paths.config, join(paths.root, 'config.local.json')]
  const layers = files.map((file) => ({ file, layer: instead && file === paths.config ? instead.config : readObject(file) }))
  let last = paths.config
  let env: unknown
  if (process.env.ASSISTANT_CONFIG) {
    try {
      env = JSON.parse(process.env.ASSISTANT_CONFIG)
    } catch {
      throw new ConfigError('ASSISTANT_CONFIG', ['not valid JSON'])
    }
  }
  // Which presets: lists are replaced whole, so the last layer that names them decides.
  let names: unknown = []
  let namedIn = paths.config
  for (const { file, layer } of [...layers, { file: 'ASSISTANT_CONFIG', layer: env as Record<string, unknown> | undefined }])
    if (layer && typeof layer === 'object' && 'presets' in layer) {
      names = (layer as { presets: unknown }).presets
      namedIn = file
    }
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) throw new ConfigError(namedIn, ['presets: must be a list of preset names'])
  const under = resolvePresets(paths.root, names as string[])
  if (under.problems.length) throw new ConfigError(namedIn, under.problems.map((p) => `presets: ${p}`))

  let config = defaultConfig()
  for (const preset of under.stack) config = layered(config, preset.config)
  for (const { file, layer } of layers)
    if (layer) {
      config = layered(config, layer)
      last = file
    }
  // The modes that are on lie over the home's own settings. One that no longer exists is skipped.
  const over: Preset[] = []
  const on: string[] = []
  for (const name of options.modes ?? []) {
    const mode = config.modes?.[name]
    if (!mode || typeof mode !== 'object') continue
    const found = resolvePresets(paths.root, Array.isArray(mode.presets) ? mode.presets.filter((n): n is string => typeof n === 'string') : [])
    if (found.problems.length) throw new ConfigError(last, found.problems.map((p) => `modes.${name}.presets: ${p}`))
    for (const preset of found.stack) {
      config = layered(config, modeConfig(preset.config))
      if (!over.includes(preset)) over.push(preset)
    }
    config = layered(config, modeConfig(mode.config))
    on.push(name)
  }
  if (env !== undefined) config = layered(config, env)
  const out = finish(applyAgentOs(config, paths), last, paths, [...under.stack, ...over])
  // Every mode is checked, on or not: one that would break the settings is found now, not when it is switched on.
  for (const [name, mode] of Object.entries(out.modes)) {
    if (on.includes(name)) continue
    const found = resolvePresets(paths.root, mode.presets ?? [])
    if (found.problems.length) throw new ConfigError(last, found.problems.map((p) => `modes.${name}.presets: ${p}`))
    try {
      let tried = structuredClone(out)
      for (const preset of found.stack) tried = layered(tried, modeConfig(preset.config))
      finish(layered(tried, modeConfig(mode.config)), last, paths, [...under.stack, ...found.stack])
    } catch (e) {
      if (e instanceof ConfigError) throw new ConfigError(last, e.problems.map((p) => `modes.${name}: ${p}`))
      throw e
    }
  }
  if (!instead) setLayers(paths.root, { under: under.stack, over, modes: on })
  return out
}

/** What is wrong with a preset on its own, laid over the defaults: its file, its settings, its rules. */
export function checkPreset(root: string, name: string): string[] {
  const found = resolvePresets(root, [name])
  if (found.problems.length) return found.problems
  const out: string[] = []
  try {
    let config = defaultConfig()
    for (const preset of found.stack) config = layered(config, preset.config)
    finish(config, `preset ${name}`, undefined, found.stack)
  } catch (e) {
    if (e instanceof ConfigError) out.push(...e.problems.map((p) => `config.${p}`))
    else throw e
  }
  for (const preset of found.stack) out.push(...problems(PolicySchema, addRules(defaultPolicy(), [preset.policy])).map((p) => `${preset.name === name ? '' : `(from "${preset.name}") `}policy.${p}`))
  return out
}

/**
 * Check a config.json's content without loading it: what an editor calls before saving.
 * With `paths` it is checked the way it will be loaded: under config.local.json and
 * ASSISTANT_CONFIG, so a change that only breaks together with another layer is caught.
 * Without, it is checked alone over the defaults.
 */
export function checkConfig(layer: unknown, paths?: Paths): string[] {
  if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return ['must be a JSON object']
  try {
    // A copy is loaded, so that filling in defaults never writes into the caller's object.
    if (paths) loadConfig({ ...paths }, { config: structuredClone(layer) as Record<string, unknown> })
    else finish(layered(defaultConfig(), layer), 'config.json')
    return []
  } catch (e) {
    if (e instanceof ConfigError) return e.problems
    throw e
  }
}

const RULE_LISTS = ['allow', 'alwaysAsk', 'deny', 'learned', 'outside'] as const

/**
 * Rules from presets, laid onto the rules in force. A preset's lists are added, never put in
 * place of what is there: a preset can bring rules, and cannot quietly drop a deny rule or an
 * "always ask" the owner or the defaults have. Its single values (mode, promoteAfter,
 * taintedMemory) apply as given.
 */
function addRules(policy: Policy, layers: Record<string, unknown>[], singles = true): Policy {
  const out = { ...policy } as Policy & Record<string, unknown>
  for (const layer of layers)
    for (const [key, value] of Object.entries(layer)) {
      if ((RULE_LISTS as readonly string[]).includes(key)) {
        if (Array.isArray(value)) out[key] = [...new Set([...((out[key] as string[]) ?? []), ...value])]
        else out[key] = value // not a list: left for the check to name
      } else if (singles) out[key] = value
    }
  return out
}

/**
 * The rules in force: the defaults, the single values of the home's presets, then policy.json,
 * then the presets of the modes that are on. Every preset's lists are added at the end.
 * Which presets: the ones recorded when the settings last loaded (src/layers.ts).
 */
export function loadPolicy(paths: Paths): Policy {
  const { under, over } = layersOf(paths.root)
  let policy = defaultPolicy()
  // Single values first, so policy.json can still say otherwise.
  for (const preset of under) policy = addRules(policy, [Object.fromEntries(Object.entries(preset.policy).filter(([k]) => !(RULE_LISTS as readonly string[]).includes(k)))])
  policy = merge(policy, readObject(paths.policy))
  policy = addRules(policy, under.map((p) => p.policy), false)
  policy = addRules(policy, over.map((p) => p.policy))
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
