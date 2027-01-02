// What every source kind is built from: the registry of kinds, the context a check is
// handed, and the shared tools (HTTP with care, running a program, finding items in JSON,
// keeping secrets out of errors). The scheduler that calls the kinds is src/parts/sources.ts,
// and the kinds that ship with the assistant are in src/sources/kinds.ts.
//
// To add a kind: registerSourceKind('name', { check(source, ctx) { ... } }). Use ctx.http,
// ctx.run and ctx.kv instead of fetch, spawn and the store, so the timeout, the size caps,
// test checks (which save nothing) and the scrubbing of secrets apply to your kind too.

import { spawn } from 'node:child_process'
import type { Clock } from '../clock.ts'
import type { Config, SourceSettings } from '../config.ts'
import type { Paths } from '../home.ts'
import { describeChange, excerpt, pathGet, sha, stable } from './text.ts'

/** One source's entry in config.sources. */
export type Source = SourceSettings

/** One new thing a source found. id is what makes it "the same thing" next time. at is a time in milliseconds. */
export type SourceItem = { id: string; title: string; text: string; url?: string; at?: number }

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
export type RunResult = { code: number | null; stdout: string; stderr: string; truncated: boolean }
export type RunOptions = { cwd: string; env: Record<string, string>; maxBytes: number; signal: AbortSignal }
/** Starts a program with its arguments as a list. There is no shell anywhere on this path. */
export type Runner = (command: string, args: string[], options: RunOptions) => Promise<RunResult>

export type HttpOptions = { method?: string; headers?: Record<string, string>; body?: string }
export type HttpResult = { status: number; headers: Headers; text: string; truncated: boolean }

export type SourceContext = {
  /** The source's name in the settings. */
  name: string
  config: Config
  paths: Paths
  clock: Clock
  /** Folders the assistant may work in, and the ones it must never touch, as the policy has them. */
  roots: string[]
  protected: string[]
  /**
   * Small state for this source: a cursor, a hash, validators. It is kept in the store's kv
   * table under "source:<name>:data:<key>", and only when the check succeeds. A test check
   * reads it and saves nothing.
   */
  kv: { get(key: string): string | undefined; set(key: string, value: string): void; del(key: string): void }
  /** Aborted when the check runs out of time or the assistant stops. */
  signal: AbortSignal
  /** The most bytes to read from an answer or a program. */
  maxBytes: number
  /** The raw fetch (a stand-in in tests). Prefer http(). */
  fetch: Fetch
  /** GET or POST with redirects checked, the body capped and errors that name only the host. */
  http(url: string, options?: HttpOptions): Promise<HttpResult>
  /** Run a program with an argument list. */
  run: Runner
  /** Keep only the items not seen in an earlier check, and remember all of them. */
  unseen(items: SourceItem[]): SourceItem[]
  /** For a source that is one text: nothing when it is the same as last time, else one item saying what changed. */
  changed(text: string, about: { title: string; url?: string }): SourceItem[]
  /** Fill "${NAME}" from the host environment. The value is then kept out of every error. */
  expand(value: string): string
  /** Keep this value out of every error the check reports. */
  secret(value: string): void
  /**
   * Why the rules (policy.json) do not let a source call this tool, or undefined when they do.
   * A kind that calls a tool on another system asks this first, so a source is held to the same
   * wall as the model. Tools on a connected server are named "mcp__<server>__<tool>".
   */
  refusal(tool: string, input: unknown): string | undefined
  /** A few words on what the check found, shown in the list of sources. */
  note(text: string): void
}

export type SourceKind = {
  /** What is new since the last check. Throw to report a check that failed. */
  check(source: Source, ctx: SourceContext): Promise<SourceItem[]> | SourceItem[]
  /** What is wrong with a source's settings, one line per problem. Checked before every check. */
  problems?(source: Source, config: Config): string[]
}

const kinds = new Map<string, SourceKind>()
export function registerSourceKind(kind: string, definition: SourceKind) {
  kinds.set(kind, definition)
}
export const sourceKind = (kind: string) => kinds.get(kind)
export const sourceKindNames = () => [...kinds.keys()]

// --- what tests replace -----------------------------------------------------------------------

let fetcher: Fetch | undefined
let runner: Runner | undefined
/** Use this fetch for every source (tests pass a stand-in). undefined puts the real one back. Returns what was set before. */
export function setSourceFetch(next?: Fetch): Fetch | undefined {
  const before = fetcher
  fetcher = next
  return before
}
/** The same for the program runner. */
export function setSourceRunner(next?: Runner): Runner | undefined {
  const before = runner
  runner = next
  return before
}
export const sourceFetch = (): Fetch => fetcher ?? ((url, init) => fetch(url, init))
export const sourceRunner = (): Runner => runner ?? spawnRunner

/** The real runner: the program is started directly, its output is capped, and it is killed when time runs out. */
export const spawnRunner: Runner = (command, args, options) =>
  new Promise((resolve, reject) => {
    if (options.signal.aborted) return reject(Error('stopped before it started'))
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    let errSize = 0
    let truncated = false
    const kill = () => void child.kill('SIGKILL')
    options.signal.addEventListener('abort', kill, { once: true })
    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return
      size += chunk.length
      if (size <= options.maxBytes) return void out.push(chunk)
      // Enough: keep what fits and stop the program, so a runaway one cannot fill memory.
      out.push(chunk.subarray(0, chunk.length - (size - options.maxBytes)))
      truncated = true
      kill()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (errSize < 8000) err.push(chunk)
      errSize += chunk.length
    })
    child.on('error', (e) => {
      options.signal.removeEventListener('abort', kill)
      reject(Error(`could not start "${command}" (${(e as NodeJS.ErrnoException).code ?? 'error'})`))
    })
    child.on('close', (code) => {
      options.signal.removeEventListener('abort', kill)
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8').slice(0, 8000), truncated })
    })
  })

// --- secrets ----------------------------------------------------------------------------------

/**
 * Collects values that must not show up in an error, and cleans a text of them. Any address
 * in the text is also cut down to its host, because a path or a query can carry a key.
 */
export function scrubber() {
  const secrets = new Set<string>()
  return {
    add(value: string) {
      if (value.length >= 4) secrets.add(value)
    },
    clean(text: string): string {
      let out = text
      for (const secret of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(secret).join('***')
      return out.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s"'<>]+)/gi, (_all, scheme: string, rest: string) => {
        const host = rest.replace(/^[^/?#]*@/, '').split(/[/?#]/)[0]!
        return `${scheme}${host}${rest.length > host.length ? '/…' : ''}`
      })
    },
  }
}

/** "${NAME}" filled from the host environment. A variable that is not set is an error, not an empty value. */
export function expandEnv(value: string, secret: (value: string) => void): string {
  return value.replace(/\$\{(\w+)\}/g, (_all, name: string) => {
    const found = process.env[name]
    if (!found) throw Error(`the environment variable ${name} is not set`)
    secret(found)
    return found
  })
}

// --- HTTP -------------------------------------------------------------------------------------

const AGENT = 'assistant-sources/1'
const MAX_REDIRECTS = 5

/** Why a request did not get an answer, without repeating the address. */
export function unreachable(e: unknown, signal?: AbortSignal): string {
  if (signal?.aborted) return 'no answer in time'
  const code = (e as { cause?: { code?: unknown }; code?: unknown })?.cause?.code ?? (e as { code?: unknown })?.code
  return typeof code === 'string' ? code : 'network error'
}

/** Read an answer's body up to a size, then stop reading. */
export async function readCapped(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: '', truncated: false }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let truncated = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > maxBytes) {
      chunks.push(value.subarray(0, value.length - (size - maxBytes)))
      truncated = true
      await reader.cancel().catch(() => {})
      break
    }
    chunks.push(value)
  }
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1] ?? 'utf-8'
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(charset)
  } catch {
    decoder = new TextDecoder()
  }
  return { text: decoder.decode(Buffer.concat(chunks)), truncated }
}

/**
 * One request, with the care a watcher needs. The address is the owner's own, so a private
 * one is fine. What is not fine: following a redirect to anything but http or https,
 * carrying the owner's headers to another site, reading an endless body, or putting the
 * address (which may hold a key) into an error.
 */
export async function httpRequest(
  fetchWith: Fetch,
  address: string,
  options: HttpOptions & { signal: AbortSignal; maxBytes: number; secret?: (value: string) => void },
): Promise<HttpResult> {
  let current: URL
  try {
    current = new URL(address)
  } catch {
    throw Error('the address is not a full address (it should start with http:// or https://)')
  }
  if (current.protocol !== 'http:' && current.protocol !== 'https:') throw Error(`only http and https addresses are fetched, not "${current.protocol}"`)
  const own: Record<string, string> = {}
  for (const [name, value] of Object.entries(options.headers ?? {})) own[name.toLowerCase()] = value
  // fetch refuses an address with a name and password in it, so they go in a header instead.
  if (current.username || current.password) {
    const login = `${decodeURIComponent(current.username)}:${decodeURIComponent(current.password)}`
    if (current.password) options.secret?.(decodeURIComponent(current.password))
    own.authorization ??= `Basic ${Buffer.from(login).toString('base64')}`
    options.secret?.(own.authorization)
    current.username = ''
    current.password = ''
  }
  const origin = current.origin
  for (let hop = 0; ; hop++) {
    // Another site gets none of the owner's headers: they may hold a login meant for the first one.
    const headers = { 'user-agent': AGENT, accept: '*/*', ...(current.origin === origin ? own : {}) }
    let res: Response
    try {
      res = await fetchWith(current.href, { method: options.method ?? 'GET', headers, body: options.body, redirect: 'manual', signal: options.signal })
    } catch (e) {
      throw Error(`could not reach ${current.host} (${unreachable(e, options.signal)})`)
    }
    const location = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get('location') : null
    if (!location) return { status: res.status, headers: res.headers, ...(await readCapped(res, options.maxBytes)) }
    await res.body?.cancel().catch(() => {})
    if (hop >= MAX_REDIRECTS) throw Error(`${current.host} redirected more than ${MAX_REDIRECTS} times`)
    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      throw Error(`${current.host} redirected to an address that cannot be read`)
    }
    if (next.protocol !== 'http:' && next.protocol !== 'https:') throw Error(`${current.host} redirected to a "${next.protocol}" address, and only http and https are followed`)
    current = next
  }
}

// --- items in JSON ----------------------------------------------------------------------------

export type ItemMap = { items?: string; id?: string; title?: string; text?: string; url?: string; at?: string }

const asText = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : typeof value === 'object' ? stable(value) : String(value))

/**
 * The list of items in a JSON result. With a path it must be there. Without one, the result
 * itself when it is a list, or the list under a usual name. undefined: there is no list.
 */
export function listIn(result: unknown, path?: string): unknown[] | undefined {
  if (path !== undefined) {
    const found = pathGet(result, path)
    if (!Array.isArray(found)) throw Error(`the result has no list at "${path}"`)
    return found
  }
  if (Array.isArray(result)) return result
  if (result && typeof result === 'object') for (const key of ['items', 'events', 'results', 'entries', 'data']) if (Array.isArray((result as Record<string, unknown>)[key])) return (result as Record<string, unknown>)[key] as unknown[]
  return undefined
}

function timeOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value // seconds or milliseconds
  if (typeof value === 'string' && value) {
    const at = Date.parse(value)
    return Number.isNaN(at) ? undefined : at
  }
  return undefined
}

/** One entry of a JSON list as an item. Paths in the map win; without them the usual field names are tried. */
export function toItem(raw: unknown, map: ItemMap = {}): SourceItem {
  const pick = (path: string | undefined, usual: string[]) => {
    if (path) return pathGet(raw, path)
    if (raw && typeof raw === 'object') for (const key of usual) if ((raw as Record<string, unknown>)[key] !== undefined && (raw as Record<string, unknown>)[key] !== null) return (raw as Record<string, unknown>)[key]
    return undefined
  }
  const whole = raw && typeof raw === 'object' ? stable(raw) : asText(raw)
  const id = asText(pick(map.id, ['id', 'uid', 'guid', 'key'])) || sha(whole).slice(0, 24)
  const title = asText(pick(map.title, ['title', 'summary', 'subject', 'name', 'type', 'kind'])) || (raw && typeof raw === 'object' ? id : whole)
  // With nothing that reads as text, the whole entry is shown, so ids and kinds are not lost.
  const text = asText(pick(map.text, ['text', 'body', 'description', 'content', 'message'])) || (raw && typeof raw === 'object' ? whole : '')
  const url = asText(pick(map.url, ['url', 'link', 'href']))
  const at = timeOf(pick(map.at, ['at', 'time', 'timestamp', 'created', 'createdAt', 'date', 'updatedAt']))
  return { id, title, text, ...(/^https?:\/\//i.test(url) ? { url } : {}), ...(at === undefined ? {} : { at }) }
}

// --- remembering what was seen ----------------------------------------------------------------

const SEEN_MAX = 2000
/** How much of the last version of a text is kept to compare the next one with. */
const KEPT_TEXT = 60_000

export function unseen(kv: SourceContext['kv'], items: SourceItem[]): SourceItem[] {
  const seen = JSON.parse(kv.get('seen') ?? '[]') as string[]
  const known = new Set(seen)
  const current = new Set<string>()
  const fresh: SourceItem[] = []
  for (const item of items) {
    const key = sha(item.id).slice(0, 16)
    if (current.has(key)) continue
    current.add(key)
    if (!known.has(key)) fresh.push(item)
  }
  // What the source still lists stays remembered however old it is, so a long feed never
  // "finds" its own tail again. Older ids fall off the far end.
  if (fresh.length) kv.set('seen', JSON.stringify([...seen.filter((key) => !current.has(key)), ...current].slice(-Math.max(SEEN_MAX, current.size * 2))))
  return fresh
}

export function changedText(kv: SourceContext['kv'], text: string, about: { title: string; url?: string }): SourceItem[] {
  const hash = sha(text)
  if (kv.get('hash') === hash) return []
  const before = kv.get('text')
  kv.set('hash', hash)
  kv.set('text', text.slice(0, KEPT_TEXT))
  const said = before === undefined ? excerpt(text, 3000) : describeChange(before, text.slice(0, KEPT_TEXT))
  return [{ id: hash.slice(0, 24), title: about.title, text: said, ...(about.url ? { url: about.url } : {}) }]
}

/** Put a context together. The scheduler does this for every check. */
export function makeContext(given: Pick<SourceContext, 'name' | 'config' | 'paths' | 'clock' | 'roots' | 'protected' | 'kv' | 'signal' | 'maxBytes' | 'note' | 'secret' | 'refusal'>): SourceContext {
  const fetchWith = sourceFetch()
  return {
    ...given,
    fetch: fetchWith,
    run: sourceRunner(),
    http: (url, options = {}) => httpRequest(fetchWith, url, { ...options, signal: given.signal, maxBytes: given.maxBytes, secret: given.secret }),
    unseen: (items) => unseen(given.kv, items),
    changed: (text, about) => changedText(given.kv, text, about),
    expand: (value) => expandEnv(value, given.secret),
  }
}
