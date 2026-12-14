import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { openResponses } from './responses.mjs'

function config(url, model) {
  return `model = ${JSON.stringify(model)}
model_provider = "harness"
web_search = "disabled"
approval_policy = "never"
sandbox_mode = "read-only"
history.persistence = "none"
analytics.enabled = false
feedback.enabled = false

[features]
shell_tool = false
unified_exec = false
plugins = false
shell_snapshot = false
multi_agent = false
skip_host_skill_discovery = true

[model_providers.harness]
name = "Harness"
wire_api = "responses"
base_url = ${JSON.stringify(url)}
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0
`
}

async function invoke(msg, bridge, options) {
  const { store, job, signal, onProgress } = options
  signal.throwIfAborted()
  const t = bridge.take(msg)
  store.event(job, 'Using ' + t.name)
  await onProgress?.(t.name)
  try {
    const { content } = await t.execute(msg.callId, msg.arguments, signal)
    return { success: true, contentItems: content.map(({ text }) => ({ type: 'inputText', text })) }
  } catch (e) {
    signal.throwIfAborted()
    if (e.message !== 'Tool unavailable or blocked') throw e
    return { success: false, contentItems: [{ type: 'inputText', text: e.message }] }
  }
}

async function session(child, cwd, bridge, opts) {
  const { engine, instructions, catalog, question, onDelta, signal } = opts
  const write = (packet) => {
    signal.throwIfAborted()
    child.stdin.write(JSON.stringify(packet) + '\n')
  }
  const rpc = (method, params, id) => write({ method, params, id })
  const dynamicTools = Array.from(catalog, ([name, t]) => ({
    type: 'function',
    name,
    description: t.description,
    inputSchema: t.parameters,
    deferLoading: false,
  }))
  let threadId, turnId, answer
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  rpc(
    'initialize',
    {
      clientInfo: { name: 'harness_personal', version: '0.0.1' },
      capabilities: { experimentalApi: true },
    },
    1,
  )
  for await (const line of lines) {
    signal.throwIfAborted()
    const { method, params, id, result, error } = JSON.parse(line)
    if (error) throw Error('Model turn incomplete: Codex protocol error')
    if (!method) {
      if (id === 1) {
        rpc('initialized', {})
        rpc(
          'thread/start',
          {
            model: engine.model.id,
            modelProvider: 'harness',
            allowProviderModelFallback: false,
            cwd,
            environments: [],
            ephemeral: true,
            sandbox: 'read-only',
            approvalPolicy: 'never',
            baseInstructions: instructions,
            dynamicTools,
          },
          2,
        )
      } else if (id === 2) {
        if (
          result.modelProvider !== 'harness' ||
          result.model !== engine.model.id ||
          !result.thread?.id
        )
          throw Error('Model turn incomplete: unexpected provider')
        threadId = result.thread.id
        rpc(
          'turn/start',
          { threadId, environments: [], input: [{ type: 'text', text: question }] },
          3,
        )
      } else if (id === 3) {
        turnId = result.turn.id
      }
      continue
    }
    if (id != null) {
      // Never grant an approval, filesystem access, another process or credentials.
      if (
        method !== 'item/tool/call' ||
        !turnId ||
        params.threadId !== threadId ||
        params.turnId !== turnId
      )
        throw Error('Model turn incomplete: unexpected Codex request')
      write({ id, result: await invoke(params, bridge, opts) })
      continue
    }
    if (params?.threadId !== threadId || !turnId) continue
    if (
      method === 'item/completed' &&
      params.turnId === turnId &&
      params.item?.type === 'agentMessage'
    ) {
      if (bridge.complete) answer = params.item.text.trim()
    }
    if (method === 'turn/completed' && params.turn?.id === turnId) {
      if (params.turn.status !== 'completed' || !bridge.complete || !answer) break
      onDelta?.(answer)
      return answer
    }
  }
  throw Error('Model turn incomplete')
}

export async function runCodex(options) {
  const cli = fileURLToPath(import.meta.resolve('@openai/codex/bin/codex.js'))
  const stop = new AbortController()
  const signal = AbortSignal.any([options.signal, stop.signal])
  const opts = { ...options, signal }
  const home = mkdtempSync(join(tmpdir(), 'harness-codex-'))
  const cwd = join(home, 'empty'),
    codexHome = join(home, '.codex')
  let bridge, child, closed
  const abort = () => {
    child?.stdin.end()
    child?.kill('SIGTERM')
  }
  try {
    mkdirSync(cwd, { mode: 0o700 })
    mkdirSync(codexHome, { mode: 0o700 })
    bridge = await openResponses(opts, (e) => stop.abort(e))
    writeFileSync(join(codexHome, 'config.toml'), config(bridge.url, opts.engine.model.id), {
      mode: 0o600,
      flag: 'wx',
    })
    signal.throwIfAborted()
    child = spawn(process.execPath, [cli, 'app-server', '--stdio'], {
      cwd,
      env: { HOME: home, CODEX_HOME: codexHome, TMPDIR: home, PATH: process.env.PATH },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    closed = new Promise((resolve) => child.once('close', resolve))
    child.on('error', () => stop.abort(Error('Model turn incomplete: Codex CLI unavailable')))
    child.stdin.on('error', () => stop.abort(Error('Model turn incomplete: Codex pipe closed')))
    signal.addEventListener('abort', abort, { once: true })
    return await session(child, cwd, bridge, opts)
  } catch (e) {
    signal.throwIfAborted()
    throw e
  } finally {
    signal.removeEventListener('abort', abort)
    stop.abort()
    bridge?.close()
    if (child) {
      abort()
      const timer = setTimeout(() => child.kill('SIGKILL'), 1500)
      timer.unref()
      await closed
      clearTimeout(timer)
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 2 })
  }
}
