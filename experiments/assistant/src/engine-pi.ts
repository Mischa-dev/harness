// The Pi engine: runs a turn on Pi's agent loop (https://github.com/earendil-works/pi).
// Pi brings the model providers (a ChatGPT/Codex login, API keys, local models), the
// shell and file tools, sessions, compaction, skills and MCP. This file only connects
// those to the assistant: its prompt, its tools and, above all, its gate.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Provider } from '@earendil-works/pi-ai'
import {
  createAgentSession,
  createBashToolDefinition,
  createEditToolDefinition,
  createMcpExtension,
  createWriteToolDefinition,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI,
} from '@earendil-works/pi-coding-agent'
import { access, constants, mkdir, readFile } from 'node:fs/promises'
import type { Config } from './config.ts'
import { classify, withUnread, type Engine, type EngineChoice, type TurnRequest, type TurnResult } from './engine.ts'
import { replaceFile, type Paths } from './home.ts'

type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

export type PiEngineOptions = {
  /** Extra model providers, such as a scripted one in tests. */
  providers?: Provider[]
  /** Where Pi keeps logins and its model list. Default: Pi's own (~/.pi/agent), shared with the pi command. */
  runtime?: { authPath: string; modelsPath: string }
}

/** Environment variables a shell command must not see. */
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i

export class PiEngine implements Engine {
  paths: Paths
  config: Config
  options: PiEngineOptions
  private runtime?: Promise<ModelRuntime>

  constructor(ctx: { paths: Paths; config: Config }, options: PiEngineOptions = {}) {
    this.paths = ctx.paths
    this.config = ctx.config
    this.options = options
  }

  /** Pi's own login and model list (~/.pi/agent), so `pi` then `/login` is all the setup there is. */
  private models(): Promise<ModelRuntime> {
    this.runtime ??= (async () => {
      const runtime = await ModelRuntime.create(this.options.runtime)
      for (const provider of this.options.providers ?? []) runtime.registerNativeProvider(provider)
      return runtime
    })()
    return this.runtime
  }

  private async model(choice: EngineChoice) {
    const runtime = await this.models()
    const broker = choice.options as { baseUrl?: string; keyFile?: string; protocol?: string } | undefined
    if (broker?.baseUrl && choice.model) {
      // A deployment (Agent OS) hands over one endpoint and a key file instead of a login.
      runtime.registerProvider('deployment', {
        name: 'Deployment',
        baseUrl: broker.baseUrl,
        apiKey: broker.keyFile ? readFileSync(broker.keyFile, 'utf8').trim() : 'none',
        api: broker.protocol === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions',
        models: [{ id: choice.model, name: choice.model, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 16_384 }],
      })
      return runtime.getModel('deployment', choice.model)
    }
    if (!choice.model) return undefined // Pi's own default
    const slash = choice.model.indexOf('/')
    if (slash < 1) throw Error(`Write the model as provider/id, for example openai-codex/gpt-5.5. Got "${choice.model}".`)
    const model = runtime.getModel(choice.model.slice(0, slash), choice.model.slice(slash + 1))
    if (!model) throw Error(`Pi doesn't know the model "${choice.model}". Run "node main.ts models" to list the ones you can use.`)
    return model
  }

  async check(choice: EngineChoice) {
    try {
      const runtime = await this.models()
      const available = await runtime.getAvailable()
      const model = await this.model(choice)
      if (model) {
        const ok = available.some((m) => m.provider === model.provider && m.id === model.id) || model.provider === 'deployment'
        return { ok, detail: ok ? `${model.provider}/${model.id}` : `No login or key for ${model.provider}. Run "npx pi", then /login.` }
      }
      const providers = [...new Set(available.map((m) => m.provider))]
      return available.length
        ? { ok: true, detail: `no model chosen, so Pi picks its default. Logins or keys found for: ${providers.join(', ')}. Better to choose one in config.json (see "node main.ts models").` }
        : { ok: false, detail: 'Pi has no login or API key yet. Run "npx pi", then /login.' }
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) }
    }
  }

  async listModels(): Promise<string[]> {
    const runtime = await this.models()
    return (await runtime.getAvailable()).map((m) => `${m.provider}/${m.id}`)
  }

  async knownModels(): Promise<string[]> {
    return (await this.models()).getModels().map((m) => `${m.provider}/${m.id}`)
  }

  async run(request: TurnRequest): Promise<TurnResult> {
    const { paths } = this
    const hostNames = new Set(request.tools.map((t) => t.name))
    const model = await this.model(request.choice)
    const modelRuntime = await this.models()

    const connect = (pi: ExtensionAPI) => {
      // The assistant's own tools.
      for (const spec of request.tools)
        pi.registerTool({
          name: spec.name,
          label: spec.name,
          description: spec.description,
          parameters: spec.parameters as never,
          execute: async (_id, params) => {
            const out = await spec.run(params)
            return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }], details: undefined }
          },
        })
      // Shell commands run without the host's secrets in their environment.
      pi.registerTool(
        createBashToolDefinition(request.cwd, {
          exposeSessionEnvironment: false,
          spawnHook: (ctx) => {
            const clean = { ...ctx, env: Object.fromEntries(Object.entries(ctx.env).filter(([name]) => !SECRET_ENV.test(name))) }
            return request.shell ? (request.shell(clean) as typeof ctx) : clean
          },
        }),
      )
      // Pi's write and edit tools, with one change: a file is replaced whole (written beside itself, then
      // renamed), so a kill in the middle of a write never leaves half a memory file.
      const writeFile = async (path: string, content: string) => replaceFile(path, content)
      pi.registerTool(createWriteToolDefinition(request.cwd, { operations: { writeFile, mkdir: async (dir) => void (await mkdir(dir, { recursive: true })) } }))
      pi.registerTool(createEditToolDefinition(request.cwd, { operations: { writeFile, readFile: (path) => readFile(path), access: (path) => access(path, constants.R_OK | constants.W_OK) } }))
      for (const [name, { enabled: _enabled, ...server }] of Object.entries(request.mcp)) pi.registerMcpServer(name, { exposure: 'direct', ...server } as never)
      // The gate: nothing runs until the policy has said yes.
      pi.on('tool_call', async (event) => {
        const call = classify(event.toolName, event.input, hostNames)
        request.onEvent({ type: 'tool', call })
        const answer = await request.gate(call)
        if (!answer.allow) return { block: true, reason: answer.message }
        return undefined
      })
      pi.on('tool_result', async (event) => {
        request.onEvent({ type: 'tool_done', tool: event.toolName, ok: !event.isError })
        if (!request.filterResult) return undefined
        let changed = false
        const content = event.content.map((part) => {
          if (part.type !== 'text') return part
          const text = request.filterResult!(event.toolName, part.text)
          changed ||= text !== part.text
          return { ...part, text }
        })
        return changed ? { content } : undefined
      })
    }

    const agentDir = join(paths.private, 'pi')
    const loader = new DefaultResourceLoader({
      cwd: request.cwd,
      agentDir,
      systemPrompt: request.system,
      additionalSkillPaths: request.skillDirs,
      noContextFiles: true,
      noPromptTemplates: true,
      noThemes: true,
      extensionFactories: [connect, ...(Object.keys(request.mcp).length ? [createMcpExtension()] : [])],
    })
    await loader.reload()

    const sessionDir = join(paths.private, 'sessions')
    let manager: SessionManager
    try {
      manager = request.session ? SessionManager.open(request.session, sessionDir) : SessionManager.create(request.cwd, sessionDir)
    } catch {
      manager = SessionManager.create(request.cwd, sessionDir)
    }

    const { session } = await createAgentSession({
      cwd: request.cwd,
      agentDir,
      model,
      thinkingLevel: request.choice.effort as ThinkingLevel | undefined,
      modelRuntime,
      resourceLoader: loader,
      sessionManager: manager,
      settingsManager: SettingsManager.inMemory({}),
    })

    let tokens = 0
    let cost = 0
    let failure: string | undefined
    const unsubscribe = session.subscribe((event) => {
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') request.onEvent({ type: 'text', delta: event.assistantMessageEvent.delta })
      else if (event.type === 'message_end' && event.message.role === 'assistant') {
        tokens += event.message.usage?.totalTokens ?? 0
        cost += event.message.usage?.cost?.total ?? 0
        failure = event.message.stopReason === 'error' ? (event.message.errorMessage ?? 'The model call failed.') : undefined
      }
    })
    const abort = () => void session.abort()
    request.signal.addEventListener('abort', abort, { once: true })
    /** What was steered in, so a turn that fails can say which of it was never read. */
    const steered: string[] = []
    try {
      await session.bindExtensions({})
      if (request.signal.aborted) throw Error('Stopped.')
      const images = await Promise.all((request.images ?? []).map(async (image) => ({ type: 'image' as const, data: (await readFile(image.path)).toString('base64'), mimeType: image.mimeType })))
      request.controls?.({
        steer: async (text) => {
          steered.push(text)
          await session.steer(text)
        },
      })
      await session.prompt(request.prompt, images.length ? { images } : undefined)
      if (request.signal.aborted) throw Error('Stopped.')
      if (failure) throw Error(failure)
      const used = session.model
      // A message steered in at the very end may not have been read: hand it back so it is answered next.
      const undelivered = [...session.clearQueue().steering]
      return { text: session.getLastAssistantText() ?? '', session: manager.getSessionFile(), tokens, cost, model: used ? `${used.provider}/${used.id}` : undefined, undelivered }
    } catch (e) {
      // A failed or stopped turn still says which steered messages were left unread, so only those are answered afterwards.
      let unread = steered
      try {
        unread = [...session.clearQueue().steering]
      } catch {
        // The session is past telling: treat everything steered as unread, so no message is lost.
      }
      throw withUnread(e, unread)
    } finally {
      request.signal.removeEventListener('abort', abort)
      unsubscribe()
      session.dispose()
    }
  }
}
