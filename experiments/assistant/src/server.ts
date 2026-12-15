// The assistant's door. It serves the dashboard, keeps the live stream open, checks the key,
// and hands every other request to the route registry (src/routes.ts, and whatever parts add).
// It listens on this machine only unless the settings say otherwise, and every route needs the key.

import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Assistant, Live } from './assistant.ts'
import { dashboardKey } from './home.ts'
import { findRoute, Refusal, refuse } from './registry.ts'

export type Running = { url: string; key: string; port: number; close(): Promise<void> }

const web = (name: string) => fileURLToPath(new URL(`./web/${name}`, import.meta.url))
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' }
// The page gets its scripts and styles from this server's own files only: nothing inline, nothing from elsewhere.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

async function readBody(req: IncomingMessage, maxBytes = 1_000_000): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > maxBytes) throw refuse(413, 'Too large.')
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
    throw refuse(400, 'The body must be a JSON object.')
  }
  return { text }
}

export async function startServer(assistant: Assistant, options: { host?: string; port?: number } = {}): Promise<Running> {
  const host = options.host ?? assistant.config.host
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
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin
      if (origin && new URL(origin).host !== req.headers.host) return false
      // Without an Origin header, the browser's own word on where the request came from decides.
      const site = req.headers['sec-fetch-site']
      if (!origin && site && site !== 'same-origin' && site !== 'none') return false
    }
    return true
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const path = url.pathname
    const method = req.method ?? 'GET'

    // On loopback, a page on another site can still aim a browser at this port under its own name: refuse those.
    if ((host === '127.0.0.1' || host === 'localhost' || host === '::1') && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) throw refuse(403, 'Wrong host.')

    // Opening the link with the key sets the cookie, then drops the key from the address bar.
    if (method === 'GET' && path === '/' && url.searchParams.has('key')) {
      if (!same(url.searchParams.get('key') ?? '', key)) throw refuse(401, 'Wrong key.')
      res.writeHead(302, { 'set-cookie': `assistant_key=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, location: '/', 'referrer-policy': 'no-referrer' })
      return res.end()
    }
    if (!allowed(req, url)) throw refuse(401, 'This needs the key. Open the link printed when the assistant started.')

    // The dashboard: one page and whatever files it brings, all from src/web/.
    const asset = path === '/' ? 'index.html' : /^\/web\/([\w.-]+)$/.exec(path)?.[1]
    if (method === 'GET' && asset && !asset.includes('..') && existsSync(web(asset)) && TYPES[extname(asset)]) {
      res.writeHead(200, { 'content-type': TYPES[extname(asset)], 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
      return res.end(readFileSync(web(asset)))
    }
    if (method === 'GET' && path === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      res.write(': connected\n\n')
      streams.add(res)
      req.on('close', () => streams.delete(res))
      return
    }

    const found = findRoute(method, path)
    if (!found) throw refuse(404, 'Not found.')
    const result = await found.route.handler({ assistant, req, res, url, params: found.params, body: (maxBytes) => readBody(req, maxBytes) })
    if (result !== undefined && !res.writableEnded) json(res, res.statusCode || 200, result)
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      const status = e instanceof Refusal ? e.status : 500
      if (!(e instanceof Refusal)) assistant.store.log('error', `Request ${req.method} ${(req.url ?? '').split('?')[0]} failed: ${e instanceof Error ? e.message : String(e)}`)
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
    url: `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${bound}/`,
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
