// The assistant's door. It serves the dashboard, keeps the live stream open, checks the key,
// and hands every other request to the route registry (src/routes.ts, and whatever parts add).
// It listens on this machine only unless the settings say otherwise.
//
// Who is let in: every route needs the owner's key (the dashboard key as a cookie or a bearer
// token, or a deployment's control key for /agentos/). There are exactly two exceptions, both
// written out in handle() below, each with its own door that a part hands over:
//   - POST /hook/<name> may also come in on that hook's own token or signature, which opens that
//     one route and nothing else (src/parts/hooks.ts, useHookDoor).
//   - /aw/<path> may also come in from the Agent Workspace this assistant is installed in as a
//     connected module, signed with the secret that workspace gave it (src/parts/workspace.ts,
//     useModuleDoor). It opens the /aw/ routes and nothing else.
// Without the part, its paths need the key like everything else. To change who may pass, change
// allowed() and those two branches; do not add another exception somewhere else.
//
// Bodies: a route reads its body with ctx.body(maxBytes) (a JSON object) or readRaw(req, maxBytes)
// (the exact bytes). A body over the limit is answered with 413 and is not kept in memory.

import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Assistant, Live } from './assistant.ts'
import { dashboardKey } from './home.ts'
import { findRoute, Refusal, refuse } from './registry.ts'

export type Running = { url: string; key: string; port: number; close(): Promise<void> }

/** What this file answers itself, before the route registry is asked. /api/config lists them with the registered routes. */
export const SERVER_ROUTES = [
  { method: 'GET', pattern: '/' },
  { method: 'GET', pattern: '/web/:file' },
  { method: 'GET', pattern: '/api/stream' },
]

const web = (name: string) => fileURLToPath(new URL(`./web/${name}`, import.meta.url))
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' }
// The page gets its scripts and styles from this server's own files only: nothing inline, nothing from elsewhere.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
// An API answer is data. If a browser is ever pointed straight at one, it may load nothing and sit in no frame.
const DATA_CSP = "default-src 'none'; frame-ancestors 'none'"

const KEY_NEEDED = 'This needs the key. Open the link printed when the assistant started.'

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

// --- the one door that is not the owner's key -------------------------------------------------------

/** The only path that something other than the owner's key can open. The name's shape is checked here, so nothing odd reaches the hook's own check. */
const HOOK_PATH = /^\/hook\/([\w-]{1,64})$/

/** What the server tells a hook's check: whether the request already showed the owner's key, and how to read the body (a signature is over the exact bytes). */
export type HookPass = { owner: boolean; read(maxBytes: number): Promise<Buffer> }
/** Decides whether a request may reach POST /hook/<name>. True lets it in to that route only. */
export type HookDoor = (assistant: Assistant, name: string, req: IncomingMessage, pass: HookPass) => boolean | Promise<boolean>
let hookDoor: HookDoor | undefined
/** The hooks part hands over its check here. There is one, for the one path above; this is not a way to open other routes. */
export function useHookDoor(door: HookDoor) {
  hookDoor = door
}

// --- the door for the Agent Workspace module ---------------------------------------------------------

/** The paths the workspace module answers. Its door decides who may reach them; no other path gets to it. */
const MODULE_PATH = /^\/aw\/([\w./-]{1,80})$/

/** Decides whether a request may reach /aw/<sub>. True lets it in to that route only. */
export type ModuleDoor = (assistant: Assistant, method: string, sub: string, req: IncomingMessage, pass: HookPass) => boolean | Promise<boolean>
let moduleDoor: ModuleDoor | undefined
/** The workspace part hands over its check here. One door, for the /aw/ paths; not a way to open other routes. */
export function useModuleDoor(door: ModuleDoor) {
  moduleDoor = door
}

// --- reading a body ---------------------------------------------------------------------------------

/** After a refusal the rest of the body is read and thrown away for a moment, so the answer arrives before the line is cut. */
const LINGER_BYTES = 8_000_000
const LINGER_MS = 5_000

/** More than any route's own limit (the largest is a message with attachments). */
const LARGEST_BODY = 64_000_000

const bodies = new WeakMap<IncomingMessage, Promise<Buffer>>()

/** Stop keeping what arrives. Read on a little so the sender can hear the answer, then hang up on one that keeps sending. */
function discard(req: IncomingMessage) {
  if (req.complete || req.destroyed) return
  let left = LINGER_BYTES
  const timer = setTimeout(() => req.destroy(), LINGER_MS)
  timer.unref()
  req.on('data', (chunk: Buffer) => {
    left -= chunk.length
    if (left < 0) req.destroy()
  })
  req.once('close', () => clearTimeout(timer))
  req.once('end', () => clearTimeout(timer))
  req.resume()
}

/**
 * The exact bytes of a request's body, at most maxBytes of them. More than that is refused with
 * 413: at once when the sender said how much is coming, otherwise as soon as the limit is passed.
 * Asking twice gives the same bytes.
 */
export function readRaw(req: IncomingMessage, maxBytes = 1_000_000): Promise<Buffer> {
  const tooLarge = () => refuse(413, 'Too large.')
  const known = bodies.get(req)
  if (known)
    return known.then((bytes) => {
      if (bytes.length > maxBytes) throw tooLarge()
      return bytes
    })
  const reading = new Promise<Buffer>((resolve, reject) => {
    if (Number(req.headers['content-length']) > maxBytes) {
      discard(req)
      return reject(tooLarge())
    }
    // Already gone: the events below will not come any more.
    if (req.destroyed && !req.complete) return reject(refuse(400, 'The request ended before its body did.'))
    const chunks: Buffer[] = []
    let size = 0
    const done = () => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onGone)
      req.off('close', onGone)
    }
    const onData = (chunk: Buffer) => {
      size += chunk.length
      if (size <= maxBytes) return void chunks.push(chunk)
      done()
      discard(req)
      reject(tooLarge())
    }
    const onEnd = () => {
      done()
      resolve(Buffer.concat(chunks))
    }
    // The sender went away halfway: nobody is left to answer, and the route must not wait forever.
    const onGone = () => {
      done()
      reject(refuse(400, 'The request ended before its body did.'))
    }
    req.on('data', onData)
    req.once('end', onEnd)
    req.once('error', onGone)
    req.once('close', onGone)
  })
  // The route that asked gets the refusal. This keeps a second asker, or nobody, from being an unhandled failure.
  reading.catch(() => {})
  bodies.set(req, reading)
  return reading
}

async function readBody(req: IncomingMessage, maxBytes = 1_000_000): Promise<Record<string, unknown>> {
  const bytes = await readRaw(req, maxBytes)
  if (!bytes.length) return {}
  const text = bytes.toString('utf8')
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
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': DATA_CSP })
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
      if (origin) {
        // An origin that cannot be read ("null", from a sandboxed frame) is not this page.
        let from: string | undefined
        try {
          from = new URL(origin).host
        } catch {
          from = undefined
        }
        if (from !== req.headers.host) return false
      }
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
    // On every answer, whatever writes it: never guess a type, never pass this address on to another site.
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')

    const hookName = method === 'POST' ? HOOK_PATH.exec(path)?.[1] : undefined
    const moduleSub = MODULE_PATH.exec(path)?.[1]

    // On loopback, a page on another site can still aim a browser at this port under its own name: refuse those.
    // That danger is a browser handing over what it holds for this address (the cookie). A hook's own token is
    // held by a service, not a browser, so a hook path is judged by its token below even under another name:
    // a tunnel or a reverse proxy in front of a loopback bind is the usual way a webhook gets here, and it
    // arrives with the public name. The owner's key under another name stays refused, also on a hook path.
    const foreign = (host === '127.0.0.1' || host === 'localhost' || host === '::1') && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')
    // The workspace module's paths come in the same way, from a server through a tunnel or a proxy, and are
    // judged by their signature below.
    if (foreign && hookName === undefined && moduleSub === undefined) throw refuse(403, 'Wrong host.')

    // Opening the link with the key sets the cookie, then drops the key from the address bar.
    if (method === 'GET' && path === '/' && url.searchParams.has('key')) {
      if (!same(url.searchParams.get('key') ?? '', key)) throw refuse(401, 'Wrong key.')
      res.writeHead(302, { 'set-cookie': `assistant_key=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, location: '/', 'referrer-policy': 'no-referrer' })
      return res.end()
    }

    const owner = !foreign && allowed(req, url)
    if (hookName !== undefined) {
      // The one exception to "every route needs the key". The hook's check sees only headers and the body,
      // never the address, so a token in a query string opens nothing. What it lets in reaches
      // POST /hook/<name> and no other route, because no other path gets to this branch.
      const letIn = hookDoor ? await hookDoor(assistant, hookName, req, { owner, read: (maxBytes) => readRaw(req, maxBytes) }) : owner
      if (!letIn) throw foreign ? refuse(403, 'Wrong host.') : refuse(401, KEY_NEEDED)
    } else if (moduleSub !== undefined) {
      // The second exception: what the workspace this assistant is installed in sends, checked by the
      // workspace part's door. What it lets in reaches the /aw/ routes and no other.
      const letIn = moduleDoor ? await moduleDoor(assistant, method, moduleSub, req, { owner, read: (maxBytes) => readRaw(req, maxBytes) }) : owner
      if (!letIn) throw foreign ? refuse(403, 'Wrong host.') : refuse(401, KEY_NEEDED)
    } else if (!owner) throw refuse(401, KEY_NEEDED)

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

    let found: ReturnType<typeof findRoute>
    try {
      found = findRoute(method, path)
    } catch {
      // A path with a broken %-escape names nothing.
      throw refuse(400, 'That address cannot be read.')
    }
    if (!found) throw refuse(404, 'Not found.')
    // Whatever the owner does through any route (a card of a part, prepared work, a handoff) counts as the owner being
    // here, so routines do not pause for absence while they are using it. Reading does not: an open dashboard reads all day.
    if (method !== 'GET' && method !== 'HEAD' && hookName === undefined && moduleSub === undefined && !path.startsWith('/agentos/')) assistant.ownerPresent()
    // No route takes more than this, so a sender that says so up front is refused before anything is read or done.
    if (Number(req.headers['content-length']) > LARGEST_BODY) throw refuse(413, 'Too large.')
    const result = await found.route.handler({ assistant, req, res, url, params: found.params, body: (maxBytes) => readBody(req, maxBytes) })
    if (result !== undefined && !res.writableEnded) json(res, res.statusCode || 200, result)
  }

  const server: Server = createServer((req, res) => {
    handle(req, res)
      .catch((e) => {
        const status = e instanceof Refusal ? e.status : 500
        if (!(e instanceof Refusal)) assistant.store.log('error', `Request ${req.method} ${(req.url ?? '').split('?')[0]} failed: ${e instanceof Error ? e.message : String(e)}`)
        if (!res.headersSent) json(res, status, { error: e instanceof Error ? e.message : String(e) })
        else res.end()
      })
      // A body nobody asked for (a refused request, a route that takes none) is not read without end.
      .finally(() => {
        if (!bodies.has(req)) discard(req)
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
