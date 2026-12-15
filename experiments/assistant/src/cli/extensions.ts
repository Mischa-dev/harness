// Looking at the home's extensions without starting the assistant. Each file in the home's
// extensions/ folder is loaded and handed a stand-in for the registry that only writes down
// what the file registers. Nothing is added to the real registry, no hook runs and nothing
// is started, so "doctor" can say what an extension brings, or where it fails, at any time.
//
// The stand-in wraps whatever extensionApi() hands out, so a plug point added to the registry
// later is listed here without a change. To give a new plug point a nicer name in the list,
// add it to WHAT below.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Assistant } from '../assistant.ts'
import { classify } from '../engine.ts'
import { decide, type Verdict } from '../policy.ts'
import { buildTools, extensionApi, type ToolContext, type ToolFactory } from '../registry.ts'

/** One kind of thing an extension registered, with the names of what it registered. */
export type Registered = { what: string; names: string[] }
export type ExtensionReport = {
  file: string
  ok: boolean
  registered: Registered[]
  /** The names of the tools it adds. */
  tools: string[]
  /** Why it could not be loaded, and where in the file when that is known. */
  error?: string
  at?: string
}

/** What each registering function adds, in the words the report uses. */
const WHAT: Record<string, string> = {
  registerEngine: 'engine',
  registerTool: 'tool',
  registerWake: 'wake',
  registerChannelKind: 'channel kind',
  registerChannel: 'channel',
  registerCommand: 'chat command',
  registerSection: 'prompt section',
  registerHook: 'hook',
  registerShellWrapper: 'shell wrapper',
  registerResultFilter: 'result filter',
  registerRoute: 'route',
  registerSettings: 'settings',
  registerCli: 'terminal command',
  registerIncoming: 'reader of incoming messages',
  registerCards: 'cards',
  registerSnapshot: 'state for the dashboard',
  registerConfigCheck: 'settings check',
}

/** What a tool factory is handed, for looking at a tool without running a turn. */
export function toolContext(assistant: Assistant): ToolContext {
  const { store, clock, config, paths } = assistant
  return { assistant, store, clock, config, paths, lane: 'chat', event: null, session: () => undefined, tainted: () => false, asked: false, signal: new AbortController().signal, deliver: () => '', changed() {} }
}

/** The assistant's own tools by name, as a chat turn would get them. */
export const ownTools = (assistant: Assistant) => buildTools(toolContext(assistant)).map((t) => t.name)

const nameOf = (fn: string, args: unknown[]): string => {
  const [first, second] = args
  if (fn === 'registerRoute') return `${String(first)} ${String(second)}`
  if (fn === 'registerCommand' && first && typeof first === 'object') return `/${String((first as { name?: unknown }).name)}`
  if (typeof first === 'string') return first
  if (first && typeof first === 'object') {
    const named = first as { name?: unknown; part?: unknown; kind?: unknown }
    const name = named.name ?? named.part ?? named.kind
    if (typeof name === 'string') return name
  }
  return ''
}

/** "weather.ts:12" from an error's stack, when the stack names the file. */
function placeIn(error: unknown, file: string): string | undefined {
  const stack = error instanceof Error ? `${error.stack ?? ''}` : ''
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  for (const needle of [pathToFileURL(file).href, file]) {
    const found = new RegExp(`${escape(needle)}(?:\\?[^:\\s)]*)?:(\\d+)`).exec(stack)
    if (found) return `${basename(file)}:${found[1]}`
  }
  return undefined
}

/** Load every extension of the home with a registry that only takes notes. Never throws. */
export async function inspectExtensions(assistant: Assistant): Promise<ExtensionReport[]> {
  const dir = assistant.paths.extensions
  if (!existsSync(dir)) return []
  const reports: ExtensionReport[] = []
  for (const name of readdirSync(dir).sort()) {
    if (!/\.(ts|mjs|js)$/.test(name)) continue
    const file = join(dir, name)
    const seen = new Map<string, string[]>()
    const tools: string[] = []
    const settings = new Map<string, Record<string, unknown>>()
    const note = (what: string, label: string) => void seen.set(what, [...(seen.get(what) ?? []), label])
    const real = extensionApi(assistant) as unknown as Record<string, unknown>
    const api = new Proxy(real, {
      get(target, key) {
        if (typeof key !== 'string') return target[key as never]
        if (key === 'settingsOf') return (config: { settings: Record<string, Record<string, unknown>> }, part: string) => ({ ...(settings.get(part) ?? {}), ...(config.settings[part] ?? {}) })
        // Offering something to other extensions is written down, not done.
        if (key === 'provide') return (name: unknown) => note('offer to other extensions', String(name))
        // A part's own plug point (a source kind, a search provider) comes through use(). Its register function only takes notes here too.
        if (key === 'use') {
          return (name: string) => {
            const offered = (target.use as (name: string) => unknown)(name)
            const registers = typeof offered === 'function' && (/register/i.test(name) || /^register/.test(offered.name))
            return registers ? (...args: unknown[]) => note(name, nameOf(name, args)) : offered
          }
        }
        if (!key.startsWith('register') || typeof target[key] !== 'function') return target[key]
        return (...args: unknown[]) => {
          if (key === 'registerSettings') settings.set(String(args[0]), (args[1] as { defaults?: Record<string, unknown> } | undefined)?.defaults ?? {})
          if (key !== 'registerTool') return note(WHAT[key] ?? key.replace(/^register/, '').toLowerCase(), nameOf(key, args))
          // A tool's name is only known once its factory has been asked for the tool.
          const made = (args[0] as ToolFactory)(toolContext(assistant)) ?? []
          const list = Array.isArray(made) ? made : [made]
          if (!list.length) note('tool', '(none with these settings)')
          for (const tool of list) {
            tools.push(tool.name)
            note('tool', tool.name)
          }
        }
      },
    })
    try {
      // The file's time in the address makes Node read an edited file again instead of answering from memory.
      const mod = (await import(`${pathToFileURL(file).href}?seen=${statSync(file).mtimeMs}`)) as { default?: (api: unknown) => unknown }
      if (typeof mod.default !== 'function') throw Error('it has no default export. An extension is "export default (api) => { ... }".')
      await mod.default(api)
      reports.push({ file: name, ok: true, registered: [...seen].map(([what, names]) => ({ what, names })), tools })
    } catch (e) {
      reports.push({ file: name, ok: false, registered: [], tools: [], error: (e instanceof Error ? e.message : String(e)).split('\n')[0]!, at: placeIn(e, file) })
    }
  }
  return reports
}

/** What the wall does with a call to one of the assistant's own tools, as things stand. */
export function wallFor(assistant: Assistant, tool: string): Verdict {
  return decide(classify(tool, {}, new Set([tool])), { ...assistant.policyContext(), policy: assistant.policy(), tainted: false })
}

/** "2 tools (weather, tides), 1 chat command (/weather)" */
export const registeredLine = (registered: Registered[]) =>
  registered.map((r) => `${r.names.length} ${r.what}${r.names.length === 1 || r.what.endsWith('s') ? '' : 's'}${r.names.some(Boolean) ? ` (${r.names.filter(Boolean).join(', ')})` : ''}`).join(', ') || 'nothing'
