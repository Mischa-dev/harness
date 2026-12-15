// An engine runs one turn: it takes a prompt, lets the model use tools, and returns the answer.
// Everything else in the assistant is engine-neutral, so an engine is a small adapter.
// To add one: implement Engine, then call registerEngine("name", factory) (see README).

import type { Config, EngineChoice, Lane, Paths } from './home.ts'
import type { Call } from './policy.ts'

/** A tool the assistant itself provides, in a form any engine can offer to its model. */
export type ToolSpec = {
  name: string
  description: string
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>
  run(args: any): Promise<string | object> | string | object
}

export type EngineEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; call: Call }
  | { type: 'tool_done'; tool: string; ok: boolean }

export type GateAnswer = { allow: true } | { allow: false; message: string }

export type TurnRequest = {
  lane: Lane
  system: string
  prompt: string
  cwd: string
  /** An opaque handle from an earlier turn. Passing it continues that conversation. */
  session?: string
  choice: EngineChoice
  tools: ToolSpec[]
  mcp: Config['mcp']
  skillDirs: string[]
  /** Called before every tool call. The engine must obey the answer. */
  gate(call: Call): Promise<GateAnswer>
  onEvent(event: EngineEvent): void
  signal: AbortSignal
}

export type TurnResult = {
  text: string
  session?: string
  tokens: number
  cost: number
}

export interface Engine {
  run(request: TurnRequest): Promise<TurnResult>
  /** Say whether it can reach a model, for `doctor`. */
  check?(choice: EngineChoice): Promise<{ ok: boolean; detail: string }>
}

export type EngineFactory = (ctx: { paths: Paths; config: Config }) => Engine | Promise<Engine>

const factories = new Map<string, EngineFactory>()
export function registerEngine(name: string, factory: EngineFactory) {
  factories.set(name, factory)
}
export function engineNames() {
  return [...factories.keys()]
}
export async function createEngine(name: string, ctx: { paths: Paths; config: Config }): Promise<Engine> {
  const factory = factories.get(name)
  if (!factory) throw Error(`No engine named "${name}". Known: ${engineNames().join(', ') || 'none'}`)
  return factory(ctx)
}

/** Turn an engine's tool call into a Call the policy understands. Names follow the common coding-agent set. */
export function classify(tool: string, input: unknown, hostTools: ReadonlySet<string>): Call {
  const args = (input ?? {}) as Record<string, unknown>
  const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : undefined)
  const name = tool.toLowerCase()
  if (hostTools.has(tool)) return { tool, kind: 'host', input }
  if (name === 'bash' || name === 'shell' || name === 'powershell') return { tool: 'Bash', kind: 'shell', command: text('command') ?? '', input }
  if (name === 'read' || name === 'grep' || name === 'find' || name === 'ls' || name === 'glob')
    return { tool: 'Read', kind: 'read', path: text('path') ?? text('file_path') ?? '.', input }
  if (name === 'write' || name === 'edit' || name === 'notebookedit')
    return { tool: 'Write', kind: 'write', path: text('path') ?? text('file_path') ?? '', input }
  if (tool.startsWith('mcp__')) return { tool, kind: 'mcp', input }
  return { tool, kind: 'other', input }
}

// --- a scripted engine, for tests and demos -----------------------------------------------------

export type ScriptApi = {
  request: TurnRequest
  /** Ask to use a tool, as a model would. Host tools really run; others only pass the gate. */
  use(tool: string, input: unknown): Promise<{ ok: boolean; text: string }>
  say(text: string): void
}
export type Script = (api: ScriptApi) => Promise<string> | string

export class ScriptedEngine implements Engine {
  script: Script
  requests: TurnRequest[] = []
  constructor(script: Script) {
    this.script = script
  }
  async run(request: TurnRequest): Promise<TurnResult> {
    this.requests.push(request)
    const host = new Map(request.tools.map((t) => [t.name, t]))
    const names = new Set(host.keys())
    const api: ScriptApi = {
      request,
      say: (delta) => request.onEvent({ type: 'text', delta }),
      use: async (tool, input) => {
        const call = classify(tool, input, names)
        request.onEvent({ type: 'tool', call })
        const answer = await request.gate(call)
        if (!answer.allow) {
          request.onEvent({ type: 'tool_done', tool, ok: false })
          return { ok: false, text: answer.message }
        }
        const spec = host.get(tool)
        try {
          const out = spec ? await spec.run(input) : 'ran'
          request.onEvent({ type: 'tool_done', tool, ok: true })
          return { ok: true, text: typeof out === 'string' ? out : JSON.stringify(out) }
        } catch (e) {
          request.onEvent({ type: 'tool_done', tool, ok: false })
          return { ok: false, text: e instanceof Error ? e.message : String(e) }
        }
      },
    }
    const text = await this.script(api)
    return { text, session: request.session ?? 'scripted-session', tokens: 0, cost: 0 }
  }
  async check() {
    return { ok: true, detail: 'scripted' }
  }
}
