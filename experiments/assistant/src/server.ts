// The assistant's door: a dashboard for the owner, a hook for outside events, and the
// control API a deployment (Agent OS) uses. It listens on this machine only, and every
// route needs the key.

import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Assistant, Live } from './assistant.ts'
import { dashboardKey, listSkills, readText } from './home.ts'
import type { EventRow } from './store.ts'

export type Running = { url: string; key: string; port: number; close(): Promise<void> }

const page = () => readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8')

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

class Refusal extends Error {
  status: number
  constructor(status: number, text: string) {
    super(text)
    this.status = status
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 1_000_000) throw new Refusal(413, 'Too large.')
    chunks.push(chunk as Buffer)
  }
  if (!chunks.length) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  if ((req.headers['content-type'] ?? '').includes('json')) {
    try {
      const value = JSON.parse(text) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
    } catch {
      // fall through
    }
    throw new Refusal(400, 'The body must be a JSON object.')
  }
  return { text }
}

export async function startServer(assistant: Assistant, options: { host?: string; port?: number } = {}): Promise<Running> {
  const host = options.host ?? '127.0.0.1'
  const key = dashboardKey(assistant.paths)
  // A deployment delivers its own key for the control API.
  const controlKeyFile = process.env.AGENTOS_CONTRACT === '1' ? process.env.AGENTOS_CONTROL_KEY_FILE : undefined
  const controlKey = controlKeyFile && existsSync(controlKeyFile) ? readFileSync(controlKeyFile, 'utf8').trim() : undefined
  const streams = new Set<ServerResponse>()

  const unsubscribe = assistant.subscribe((live: Live) => {
    const line = `data: ${JSON.stringify(live)}\n\n`
    for (const res of streams) res.write(line)
  })
  const beat = setInterval(() => {
    for (const res of streams) res.write(': still here\n\n')
  }, 25_000)
  beat.unref()

  const json = (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(value))
  }

  /** Who is asking: the owner (dashboard key, as a cookie or a bearer token) or the deployment (control key). */
  const allowed = (req: IncomingMessage, url: URL): boolean => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (bearer) return same(bearer, key) || (!!controlKey && url.pathname.startsWith('/agentos/') && same(bearer, controlKey))
    const cookie = /(?:^|;\s*)assistant_key=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
    if (!cookie || !same(cookie, key)) return false
    // A cookie is sent by the browser on its own, so a write must come from this page and no other site.
    if (req.method !== 'GET') {
      const origin = req.headers.origin
      if (origin && new URL(origin).host !== req.headers.host) return false
    }
    return true
  }

  const turnAnswer = (event: EventRow) => {
    const state = event.status === 'done' ? 'finished' : event.status === 'failed' ? 'failed' : event.status === 'cancelled' ? 'cancelled' : 'running'
    const output = state === 'finished' ? (event.result ?? '') : state === 'failed' ? (event.error ?? '') : undefined
    return { turn_id: `t${event.id}`, state, ...(output === undefined ? {} : { output: output.slice(0, 900_000) }) }
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const path = url.pathname
    const method = req.method ?? 'GET'

    // On loopback, a page on another site can still aim a browser at this port under its own name: refuse those.
    if (host === '127.0.0.1' && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) throw new Refusal(403, 'Wrong host.')

    // Opening the link with the key sets the cookie, then drops the key from the address bar.
    if (method === 'GET' && path === '/' && url.searchParams.has('key')) {
      if (!same(url.searchParams.get('key') ?? '', key)) throw new Refusal(401, 'Wrong key.')
      res.writeHead(302, { 'set-cookie': `assistant_key=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, location: '/' })
      return res.end()
    }
    if (!allowed(req, url)) throw new Refusal(401, 'This needs the key. Open the link printed when the assistant started.')

    if (method === 'GET' && path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'" })
      return res.end(page())
    }
    if (method === 'GET' && path === '/api/state') return json(res, 200, assistant.snapshot())
    if (method === 'GET' && path === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      res.write(': connected\n\n')
      streams.add(res)
      req.on('close', () => streams.delete(res))
      return
    }
    if (method === 'GET' && path === '/api/memory') {
      const state = assistant.paths.state
      return json(res, 200, {
        files: ['USER.md', 'MEMORY.md', 'handoff.md', 'notes/watchlist.md'].map((name) => ({ name, text: readText(join(state, name)) })),
        skills: listSkills(assistant.paths).map((s) => ({ name: s.name, description: s.description })),
        soul: readText(assistant.paths.soul),
      })
    }
    if (method === 'POST' && path === '/api/message') {
      const text = String((await body(req)).text ?? '').trim()
      if (!text) throw new Refusal(400, 'Say something.')
      return json(res, 200, { event: assistant.receive(text) })
    }
    if (method === 'POST' && path === '/api/stop') return json(res, 200, { stopped: assistant.cancel(url.searchParams.get('lane') === 'background' ? 'background' : 'chat') })

    const approval = /^\/api\/approvals\/(\d+)$/.exec(path)
    if (method === 'POST' && approval) {
      const input = await body(req)
      const decision = String(input.decision)
      if (decision !== 'approve' && decision !== 'decline' && decision !== 'always') throw new Refusal(400, 'decision is approve, decline or always.')
      return json(res, 200, assistant.decide(+approval[1]!, decision, String(input.note ?? '')))
    }
    const pitch = /^\/api\/pitches\/(\d+)$/.exec(path)
    if (method === 'POST' && pitch) {
      const input = await body(req)
      const verdict = String(input.verdict)
      if (verdict !== 'do' && verdict !== 'later' && verdict !== 'no' && verdict !== 'less') throw new Refusal(400, 'verdict is do, later, no or less.')
      return json(res, 200, assistant.judge(+pitch[1]!, verdict, String(input.note ?? '')))
    }

    // Outside events. What arrives here is never trusted to give instructions.
    const hook = /^\/hook\/([\w-]{1,64})$/.exec(path)
    if (method === 'POST' && hook) {
      const input = await body(req)
      const text = typeof input.text === 'string' ? input.text : JSON.stringify(input)
      const event = assistant.hook(hook[1]!, text)
      return json(res, event ? 202 : 429, event ? { event } : { error: "Today's limit for unasked background work is reached." })
    }

    // --- the control API of the Agent OS harness contract (docs/HARNESS.md, sections 5 and 7) ---
    if (method === 'GET' && path === '/agentos/v1/health') {
      const drain = assistant.drainRequest()
      return json(res, 200, {
        contract: 1,
        pid: process.pid,
        status: 'ready',
        admission: drain ? 'draining' : 'accepting',
        active_work: assistant.working().length,
        drain: drain ? { request_id: drain.request_id, acknowledged_at: drain.acknowledged_at } : null,
        updated_at: new Date().toISOString(),
      })
    }
    if (method === 'POST' && path === '/agentos/v1/turns') {
      const input = await body(req)
      const text = String(input.input ?? '')
      const idem = String(input.idempotency_key ?? '')
      if (!text.trim() || !idem) throw new Refusal(400, 'input and idempotency_key are required.')
      const known = assistant.store.kv(`turn:${idem}`)
      if (known) return json(res, 200, { turn_id: `t${known}`, acceptance: 'accepted' })
      if (assistant.drainRequest()) throw new Refusal(503, 'Draining.')
      const event = assistant.receive(text, 'api')
      assistant.store.setKv(`turn:${idem}`, String(event))
      return json(res, 200, { turn_id: `t${event}`, acceptance: 'accepted' })
    }
    const turn = /^\/agentos\/v1\/turns\/t(\d+)(\/cancel)?$/.exec(path)
    if (turn) {
      const event = assistant.store.event(+turn[1]!)
      if (!event || event.kind !== 'chat') throw new Refusal(404, 'No such turn.')
      if (method === 'GET' && !turn[2]) return json(res, 200, turnAnswer(event))
      if (method === 'POST' && turn[2]) return json(res, 200, { cancelled: assistant.cancelEvent(event.id) })
    }
    throw new Refusal(404, 'Not found.')
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      const status = e instanceof Refusal ? e.status : 500
      if (!res.headersSent) json(res, status, { error: e instanceof Error ? e.message : String(e) })
      else res.end()
    })
  })
  const port = options.port ?? assistant.config.port
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  const bound = (server.address() as { port: number }).port
  return {
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${bound}/`,
    key,
    port: bound,
    close: () =>
      new Promise((resolve) => {
        clearInterval(beat)
        unsubscribe()
        for (const res of streams) res.end()
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
