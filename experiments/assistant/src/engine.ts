// An engine runs one turn: it takes a prompt, lets the model use tools, and returns the answer.
// Everything else in the assistant is engine-neutral, so an engine is a small adapter.
// To add one: implement Engine, then call registerEngine("name", factory) (see registry.ts).

import type { McpServer } from './config.ts'
import type { Call } from './policy.ts'
import type { ShellSpawn } from './registry.ts'

/** Which model to use, and how. A profile from the settings without its fallbacks. */
export type EngineChoice = { use: string; model?: string; effort?: string; options?: Record<string, unknown> }

/** A tool the assistant itself provides, in a form any engine can offer to its model. */
export type ToolSpec = {
  name: string
  description: string
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>
  run(args: any): Promise<string | object> | string | object
  /**
   * Asked only in a turn that has read outside content: a reason to put this call to the owner
   * first, or nothing to let it run. For calls that are harmless from the owner's own turn but
   * should not happen on the word of a web page: closing a loop the owner opened, say.
   */
  outsideAsks?(args: any): string | undefined
}

export type EngineEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; call: Call }
  | { type: 'tool_done'; tool: string; ok: boolean }

export type GateAnswer = { allow: true } | { allow: false; message: string }

/** What can be done to a turn while it runs. */
export type TurnControls = {
  /** Hand the model a new message from the owner before its next step. */
  steer(text: string): Promise<void>
}

export type TurnRequest = {
  lane: string
  system: string
  prompt: string
  cwd: string
  /** An opaque handle from an earlier turn. Passing it continues that conversation. */
  session?: string
  choice: EngineChoice
  tools: ToolSpec[]
  mcp: Record<string, McpServer>
  skillDirs: string[]
  /** Pictures that came with the message. */
  images?: { path: string; mimeType: string }[]
  /** Called before every tool call. The engine must obey the answer. */
  gate(call: Call): Promise<GateAnswer>
  onEvent(event: EngineEvent): void
  /** Called once the turn can be steered. An engine that cannot steer never calls it. */
  controls?(controls: TurnControls): void
  /** How to start a shell command: the engine passes each one through this (a sandbox lives here). */
  shell?(spawn: ShellSpawn): ShellSpawn
  /** Passes every tool result's text through this before the model sees it (redaction lives here). */
  filterResult?(tool: string, text: string): string
  signal: AbortSignal
}

export type TurnResult = {
  text: string
  session?: string
  tokens: number
  cost: number
  /** The model that answered, as provider/id, when the engine knows. */
  model?: string
  /** Steering messages the turn ended without reading. The assistant answers them as new messages. */
  undelivered?: string[]
}

export interface Engine {
  /**
   * Run one turn. When it throws after messages were steered in, the error should say which
   * of them the model never read, as `undelivered` (see notRead): those are answered as
   * messages of their own, the others are not repeated.
   */
  run(request: TurnRequest): Promise<TurnResult>
  /** Say whether it can reach a model, for `doctor`. */
  check?(choice: EngineChoice): Promise<{ ok: boolean; detail: string }>
  /** The models it can use right now, as provider/id. */
  listModels?(): Promise<string[]>
  /** Every model it knows of, as provider/id, whether or not a login or key for it is present. */
  knownModels?(): Promise<string[]>
}

/** Mark an error from a turn with the steered messages the model never read. */
export function withUnread<E>(error: E, undelivered: string[]): E {
  if (error && typeof error === 'object') (error as { undelivered?: string[] }).undelivered = undelivered
  return error
}
/** The steered messages a failed turn never read, or undefined when the engine did not say. */
export function notRead(error: unknown): string[] | undefined {
  const list = (error as { undelivered?: unknown } | null)?.undelivered
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : undefined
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
  /** Messages the owner sent while this turn was running. */
  steered: string[]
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
    if (request.signal.aborted) throw Error('Stopped.')
    this.requests.push(request)
    const host = new Map(request.tools.map((t) => [t.name, t]))
    const names = new Set(host.keys())
    const steered: string[] = []
    let read = 0
    request.controls?.({ steer: async (text) => void steered.push(text) })
    const api: ScriptApi = {
      request,
      // A script that looks at what was steered has read it, as a model would at its next step.
      get steered() {
        read = steered.length
        return steered
      },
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
    let text: string
    try {
      text = await this.script(api)
    } catch (e) {
      throw withUnread(e, steered.slice(read))
    }
    return { text, session: request.session ?? 'scripted-session', tokens: 0, cost: 0, model: request.choice.model ?? 'scripted', undelivered: steered.slice(read) }
  }
  async check() {
    return { ok: true, detail: 'scripted' }
  }
}
