// Every pluggable part of the assistant registers here. A module adds a part by calling one
// of these functions when it is loaded; src/builtin.ts loads the parts that ship with it, and
// a file in the home's extensions folder can call the same functions.
//
// This file imports only types, so anything may import it without a cycle.

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Assistant, Attachment, Card, PartCard, Plan } from './assistant.ts'
import type { Config, Profile } from './config.ts'
import type { Engine, ToolSpec, TurnRequest, TurnResult } from './engine.ts'
import type { Paths } from './home.ts'
import type { Clock } from './clock.ts'
import type { EventRow, MessageRow, Store } from './store.ts'

// --- engines: what runs a turn -------------------------------------------------------------------

export type EngineFactory = (ctx: { paths: Paths; config: Config }) => Engine | Promise<Engine>
const engines = new Map<string, EngineFactory>()
export function registerEngine(name: string, factory: EngineFactory) {
  engines.set(name, factory)
}
export const engineNames = () => [...engines.keys()]
export async function createEngine(name: string, ctx: { paths: Paths; config: Config }): Promise<Engine> {
  const factory = engines.get(name)
  if (!factory) throw Error(`No engine named "${name}". Known: ${engineNames().join(', ') || 'none'}`)
  return factory(ctx)
}

// --- tools: what the assistant itself gives the model --------------------------------------------

export type ToolContext = {
  assistant: Assistant
  store: Store
  clock: Clock
  config: Config
  paths: Paths
  lane: string
  /** The event this turn is handling. */
  event: number | null
  /** The engine session this turn runs in, once known. */
  session(): string | undefined
  /** True once this turn has read outside content. Work it starts for later should carry that along. */
  tainted(): boolean
  /** True when the owner directly asked for this turn's work (their message, their yes, their answer). Work it hands on should carry that along. */
  asked: boolean
  /** Aborted when the turn is stopped. A tool that waits for something must stop waiting then. */
  signal: AbortSignal
  /** Send the owner a message. The assistant decides whether it goes now or waits for morning. */
  deliver(text: string, urgency: 'low' | 'normal' | 'urgent'): string
  /** Tell the owner's screens that a list changed. */
  changed(what: string): void
}
export type ToolFactory = (ctx: ToolContext) => ToolSpec | ToolSpec[] | undefined
const tools: ToolFactory[] = []
export function registerTool(factory: ToolFactory) {
  tools.push(factory)
}
/**
 * The assistant's own tools for one turn. Left out: those switched off everywhere
 * (tools.disabled), those the lane does without (lanes.<name>.withoutTools), all but the lane's
 * own list when it names one (lanes.<name>.onlyTools), and those the initiative level in force
 * for the lane does not offer (initiativeLevels.<level>.withoutTools).
 */
export function buildTools(ctx: ToolContext): ToolSpec[] {
  const { config } = ctx
  const lane = config.lanes[ctx.lane]
  const level = lane?.initiative ?? config.initiative
  const off = new Set([...config.tools.disabled, ...(lane?.withoutTools ?? []), ...(config.initiativeLevels?.[String(level)]?.withoutTools ?? [])])
  const only = lane?.onlyTools ? new Set(lane.onlyTools) : undefined
  return tools.flatMap((f) => f(ctx) ?? []).filter((t) => !off.has(t.name) && (!only || only.has(t.name)))
}

// --- wakes: what the model is told for each kind of event ----------------------------------------

export type Wake = (assistant: Assistant, event: EventRow, body: any) => Plan
const wakes = new Map<string, Wake>()
export function registerWake(kind: string, wake: Wake) {
  wakes.set(kind, wake)
}
export const wakeFor = (kind: string) => wakes.get(kind)
export const wakeKinds = () => [...wakes.keys()]

// --- channels: ways to reach the owner other than the dashboard ----------------------------------

export type Channel = {
  name: string
  start?(assistant: Assistant): void | Promise<void>
  stop?(): void | Promise<void>
  /** A message for the owner. push is true when they did not just ask for it. */
  message?(message: MessageRow, push: boolean): void | Promise<void>
  /** Something needs an answer. */
  card?(card: Card | PartCard): void | Promise<void>
}
/** Makes a channel from its entry in config.channels. */
export type ChannelFactory = (settings: Record<string, unknown>, name: string) => Channel
const channelKinds = new Map<string, ChannelFactory>()
export function registerChannelKind(kind: string, factory: ChannelFactory) {
  channelKinds.set(kind, factory)
}
export const channelKind = (kind: string) => channelKinds.get(kind)
export const channelKindNames = () => [...channelKinds.keys()]

// --- commands: "/name" in chat, answered by the assistant's own code with no model call ----------

export type Command = {
  name: string
  /** One line for /help. */
  description: string
  usage?: string
  run(assistant: Assistant, args: string, channel: string): string | Promise<string>
}
const commands = new Map<string, Command>()
export function registerCommand(command: Command) {
  commands.set(command.name, command)
}
export const commandFor = (name: string) => commands.get(name)
export const commandList = () => [...commands.values()].sort((a, b) => a.name.localeCompare(b.name))

// --- prompt sections: extra blocks in what the model is told -------------------------------------

export type SectionContext = { assistant: Assistant; config: Config; paths: Paths; store: Store; clock: Clock; lane?: string; event?: EventRow; fresh?: boolean }
export type Section = {
  name: string
  /** "system": the stable part, a few changes a day at most. "state": the block that opens every turn. */
  where: 'system' | 'state'
  /** Lower comes first. Built-in sections use 100 to 900. */
  order?: number
  render(ctx: SectionContext): string | undefined
}
const sections: Section[] = []
export function registerSection(section: Section) {
  const at = sections.findIndex((s) => s.name === section.name)
  if (at >= 0) sections[at] = section
  else sections.push(section)
}
export const sectionList = () => [...sections].sort((a, b) => a.where.localeCompare(b.where) || (a.order ?? 500) - (b.order ?? 500)).map((s) => ({ name: s.name, where: s.where, order: s.order ?? 500 }))
export function renderSections(where: Section['where'], ctx: SectionContext, without: string[] = []): string[] {
  return sections
    .filter((s) => s.where === where && !without.includes(s.name))
    .sort((a, b) => (a.order ?? 500) - (b.order ?? 500))
    .map((s) => {
      try {
        return s.render(ctx)?.trim()
      } catch (e) {
        // One broken section must not cost the whole prompt.
        ctx.store.log('error', `Prompt section "${s.name}" failed: ${e instanceof Error ? e.message : String(e)}`)
        return undefined
      }
    })
    .filter((text): text is string => !!text)
}

// --- hooks: code that runs at fixed moments ------------------------------------------------------

export type Hooks = {
  /** Once, when the assistant starts. */
  start: (assistant: Assistant) => void | Promise<void>
  stop: (assistant: Assistant) => void | Promise<void>
  /** Every few seconds. Anything time-based belongs here, and must be quick. */
  tick: (assistant: Assistant, now: number) => void
  /** Before a turn runs. May change the plan (for example, add to the prompt). */
  'turn:before': (assistant: Assistant, turn: { event: EventRow; plan: Plan; body: any }) => void | Promise<void>
  /** After a turn, whether it worked or not. */
  'turn:after': (assistant: Assistant, turn: { event: EventRow; plan?: Plan; result?: TurnResult; error?: string }) => void | Promise<void>
  /** Every message stored in the conversation. */
  message: (assistant: Assistant, message: MessageRow) => void
  /** Last look at an engine request before it is sent. May change it. */
  request: (assistant: Assistant, request: TurnRequest, event: EventRow) => void | Promise<void>
}
const hooks: { [K in keyof Hooks]: Hooks[K][] } = { start: [], stop: [], tick: [], 'turn:before': [], 'turn:after': [], message: [], request: [] }
/** Every moment a hook can run at, with how many are registered for it. */
export const hookList = () => Object.entries(hooks).map(([name, list]) => ({ name, count: list.length }))
export function registerHook<K extends keyof Hooks>(name: K, fn: Hooks[K]) {
  hooks[name].push(fn)
}
/** Run every hook of a kind. A hook that throws is reported and does not stop the others. */
export async function runHooks<K extends keyof Hooks>(name: K, onError: (text: string) => void, ...args: Parameters<Hooks[K]>): Promise<void> {
  for (const fn of hooks[name]) {
    try {
      await (fn as (...a: unknown[]) => unknown)(...args)
    } catch (e) {
      onError(`Hook ${name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
export function runHooksSync<K extends 'tick' | 'message'>(name: K, onError: (text: string) => void, ...args: Parameters<Hooks[K]>): void {
  for (const fn of hooks[name]) {
    try {
      ;(fn as (...a: unknown[]) => unknown)(...args)
    } catch (e) {
      onError(`Hook ${name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

// --- shell wrappers: change how a shell command is started (a sandbox, for one) ------------------

export type ShellSpawn = { command: string; cwd: string; env: Record<string, string | undefined> }
export type ShellWrapper = (spawn: ShellSpawn, ctx: { config: Config; paths: Paths; roots: string[]; protected: string[] }) => ShellSpawn
const shellWrappers: ShellWrapper[] = []
export function registerShellWrapper(wrapper: ShellWrapper) {
  shellWrappers.push(wrapper)
}
export function wrapShell(spawn: ShellSpawn, ctx: Parameters<ShellWrapper>[1]): ShellSpawn {
  return shellWrappers.reduce((s, wrap) => wrap(s, ctx), spawn)
}

// --- result filters: change a tool's result before the model sees it (redaction, for one) --------

export type ResultFilter = (tool: string, text: string, ctx: { config: Config; paths: Paths }) => string
const resultFilters: ResultFilter[] = []
export function registerResultFilter(filter: ResultFilter) {
  resultFilters.push(filter)
}
export const hasResultFilters = () => resultFilters.length > 0
export function filterResult(tool: string, text: string, ctx: { config: Config; paths: Paths }): string {
  return resultFilters.reduce((t, f) => f(tool, t, ctx), text)
}

// --- routes: the HTTP API behind the dashboard ---------------------------------------------------

export type RouteContext = {
  assistant: Assistant
  req: IncomingMessage
  res: ServerResponse
  url: URL
  /** The parts of the path matched by ":name" pieces of the route's pattern. */
  params: Record<string, string>
  /** The JSON body, or { text } for a plain one. Empty for GET. maxBytes raises the usual 1 MB limit. */
  body(maxBytes?: number): Promise<Record<string, unknown>>
}
/** Return a value to answer 200 with it as JSON. Throw refuse(status, text) to refuse. Return undefined after answering by hand. */
export type RouteHandler = (ctx: RouteContext) => unknown | Promise<unknown>
export type Route = { method: string; pattern: string; handler: RouteHandler; match: RegExp; names: string[] }
const routes: Route[] = []
export function registerRoute(method: string, pattern: string, handler: RouteHandler) {
  const names: string[] = []
  const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_all, name: string) => {
    names.push(name)
    return '([^/]+)'
  })
  const route = { method, pattern, handler, match: new RegExp(`^${source}$`), names }
  const at = routes.findIndex((r) => r.method === method && r.pattern === pattern)
  if (at >= 0) routes[at] = route
  else routes.push(route)
}
export function findRoute(method: string, path: string): { route: Route; params: Record<string, string> } | undefined {
  for (const route of routes) {
    if (route.method !== method) continue
    const m = route.match.exec(path)
    if (m) return { route, params: Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(m[i + 1]!)])) }
  }
  return undefined
}
export class Refusal extends Error {
  status: number
  constructor(status: number, text: string) {
    super(text)
    this.status = status
  }
}
export const refuse = (status: number, text: string) => new Refusal(status, text)

export const routeList = () => routes.map((r) => ({ method: r.method, pattern: r.pattern }))

// --- settings: a part's own section of config.json -----------------------------------------------
// A part that needs settings registers a schema and defaults under a name. They live at
// config.settings.<name>, are checked with everything else, and show up in the settings editor.

export type SettingsPart = { schema: Record<string, unknown>; defaults: Record<string, unknown>; description?: string }
const settingsParts = new Map<string, SettingsPart>()
export function registerSettings(name: string, part: SettingsPart) {
  settingsParts.set(name, part)
}
export const settingsPartsList = () => [...settingsParts.entries()]
/** A part's settings, typed by the caller, with its defaults filled in. */
export function settingsOf<T>(config: Config, name: string): T {
  return { ...(settingsParts.get(name)?.defaults ?? {}), ...((config.settings[name] as Record<string, unknown> | undefined) ?? {}) } as T
}

// --- settings checks: problems only a part can know about -----------------------------------------
// The settings check (src/config.ts) calls every registered check once the settings have the
// right shape. A check returns one line per problem, starting with where it is, such as
// "sources.blog.url: must start with http". `paths` is there when the check is for a real home,
// so a check may look on disk; without it, only say what the settings alone show.

export type ConfigCheck = (config: Config, ctx: { paths?: Paths }) => string[]
const configChecks: ConfigCheck[] = []
export function registerConfigCheck(check: ConfigCheck) {
  configChecks.push(check)
}
export const configCheckList = () => [...configChecks]

// --- things parts offer each other by name --------------------------------------------------------
// A part that has a plug point of its own (a new kind of source, a search provider) offers
// its register function under a name with provide(). An extension picks it up with use(), so
// it never has to import a file of the assistant by path.

const provided = new Map<string, unknown>()
export function provide(name: string, value: unknown) {
  provided.set(name, value)
}
/** What was offered under this name, or undefined when the part that offers it is not loaded. */
export function use<T>(name: string): T | undefined {
  return provided.get(name) as T | undefined
}
export const providedNames = () => [...provided.keys()]

// --- command line: "node main.ts <name>" ---------------------------------------------------------

export type CliContext = {
  paths: Paths
  /** The words after the command, with flags already taken out by flag(). */
  args: string[]
  /** Take "--name value" out of the arguments. */
  flag(name: string): string | undefined
  /** Take "--name" out of the arguments. */
  has(name: string): boolean
  /** Stop with a hint when there is no home folder yet. */
  needHome(): void
}
export type CliCommand = {
  name: string
  usage: string
  summary: string
  /** The heading "help" lists it under, such as "Settings and rules". Left out: "More". */
  group?: string
  /** Lines "help <name>" shows as examples, each a full command without the program name. */
  examples?: string[]
  /** A few more sentences for "help <name>". */
  details?: string
  run(ctx: CliContext): void | Promise<void>
}
const cliCommands = new Map<string, CliCommand>()
export function registerCli(command: CliCommand) {
  cliCommands.set(command.name, command)
}
export const cliCommand = (name: string) => cliCommands.get(name)
export const cliList = () => [...cliCommands.values()]

// --- messages on their way in -----------------------------------------------------------------------

/** A message from the owner before the assistant has seen it. */
export type Incoming = { text: string; channel: string; files: Attachment[] }
/**
 * A reader looks at an incoming message first and may change it: turn a voice note into text,
 * read a picture, drop a file. Readers run in the order they were registered. Returning nothing
 * leaves the message as it is.
 */
export type IncomingReader = (assistant: Assistant, message: Incoming) => Incoming | void | Promise<Incoming | void>
const incomingReaders: IncomingReader[] = []
export function registerIncoming(reader: IncomingReader) {
  incomingReaders.push(reader)
}
/** A reader that throws is logged and skipped: a broken add-on must not eat the owner's message. */
export async function readIncoming(assistant: Assistant, message: Incoming, onError: (text: string) => void): Promise<Incoming> {
  for (const reader of incomingReaders) {
    try {
      message = (await reader(assistant, message)) ?? message
    } catch (e) {
      onError(`A reader of incoming messages failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return message
}

// --- cards a part puts in front of the owner ----------------------------------------------------------

/**
 * A card from an add-on part: a title, a few lines, and buttons. The dashboard, Telegram and the
 * command line all draw it the same way, so a part gets a place in front of the owner without
 * touching any of them. `id` is the part's own, and must stay the same while the card is open.
 */
export type PartCardInput = {
  id: string
  title: string
  text: string
  /** Longer text shown folded: a draft, a diff, the exact words that would be shared. */
  detail?: string
  actions: { id: string; label: string; primary?: boolean }[]
  /** True: show it on the dashboard only, never push it to a phone. */
  quiet?: boolean
  created: number
}
export type CardSource = {
  part: string
  cards(assistant: Assistant): PartCardInput[]
  /** The owner pressed a button. Return what to tell them. */
  act(assistant: Assistant, id: string, action: string, note: string): { ok: boolean; text: string } | Promise<{ ok: boolean; text: string }>
}
const cardSources = new Map<string, CardSource>()
export function registerCards(source: CardSource) {
  cardSources.set(source.part, source)
}
export const cardSource = (part: string) => cardSources.get(part)
export const cardSourceList = () => [...cardSources.values()]

// --- a part's own piece of the state the dashboard loads ------------------------------------------------

const snapshotParts = new Map<string, (assistant: Assistant) => unknown>()
/** Add `parts.<name>` to what `/api/state` returns, so a part's view can draw from the first load. Keep it small and quick. */
export function registerSnapshot(name: string, read: (assistant: Assistant) => unknown) {
  snapshotParts.set(name, read)
}
export const snapshotPartList = () => [...snapshotParts.entries()]

// --- what an extension file is handed -------------------------------------------------------------

export type ExtensionApi = {
  assistant: Assistant
  registerEngine: typeof registerEngine
  registerTool: typeof registerTool
  registerWake: typeof registerWake
  registerChannelKind: typeof registerChannelKind
  /** Add a ready-made channel directly. */
  registerChannel(channel: Channel): void
  registerCommand: typeof registerCommand
  registerSection: typeof registerSection
  registerHook: typeof registerHook
  registerShellWrapper: typeof registerShellWrapper
  registerResultFilter: typeof registerResultFilter
  registerRoute: typeof registerRoute
  registerSettings: typeof registerSettings
  registerCli: typeof registerCli
  registerIncoming: typeof registerIncoming
  registerCards: typeof registerCards
  registerSnapshot: typeof registerSnapshot
  registerConfigCheck: typeof registerConfigCheck
  /** Offer something to other extensions by name, and pick up what a part offers (see the comment at provide). */
  provide: typeof provide
  use: typeof use
  settingsOf: typeof settingsOf
}
export function extensionApi(assistant: Assistant): ExtensionApi {
  return {
    assistant,
    registerEngine,
    registerTool,
    registerWake,
    registerChannelKind,
    registerChannel: (channel) => assistant.addChannel(channel),
    registerCommand,
    registerSection,
    registerHook,
    registerShellWrapper,
    registerResultFilter,
    registerRoute,
    registerSettings,
    registerCli,
    registerIncoming,
    registerCards,
    registerSnapshot,
    registerConfigCheck,
    provide,
    use,
    settingsOf,
  }
}

export type { Profile }
