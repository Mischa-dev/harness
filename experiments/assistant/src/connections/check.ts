// Testing a connection: one real request to the service, run only when the owner presses Test
// (POST /api/connections/:id/test) or asks for it. A tool server is sent an MCP "initialize";
// a calendar is read; Home Assistant is asked for /api/; a notes folder is looked at; a feed is
// fetched; gh is asked "gh auth status". The answer says what happened in one or two sentences,
// with no key, header or private address in it.
//
// `checkNet` holds the fetch and the program runner, so a test replaces both and nothing
// reaches the network or runs.

import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Assistant } from '../assistant.ts'
import { activeCalendars, syncOne } from '../calendar/store.ts'
import { haRequest } from '../parts/home-assistant.ts'
import type { Connection } from './catalogue.ts'

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>
type Run = (program: string, args: string[]) => Promise<{ code: number; output: string }>

export const checkNet: { fetch: Fetch; run: Run } = {
  fetch: (url, init) => fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(15_000) }),
  run: (program, args) =>
    new Promise((resolve) => {
      execFile(program, args, { timeout: 15_000 }, (error, stdout, stderr) => {
        const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : 1) : 0
        resolve({ code, output: `${stdout}${stderr}` })
      })
    }),
}

export type CheckResult = { ok: boolean; text: string }

/** ${NAME} in a header, from the environment. A missing one is said by name. */
function headersFor(values: Record<string, string> | undefined, env: Record<string, string | undefined>): { headers: Record<string, string>; missing: string[] } {
  const missing: string[] = []
  const headers = Object.fromEntries(
    Object.entries(values ?? {}).map(([k, v]) => [
      k,
      v.replace(/\$\{(\w+)\}/g, (_all, name: string) => {
        if (!env[name]) missing.push(name)
        return env[name] ?? ''
      }),
    ]),
  )
  return { headers, missing }
}

/** An MCP "initialize" to a server reached by address. */
async function checkMcp(url: string, given: Record<string, string> | undefined, env: Record<string, string | undefined>): Promise<CheckResult> {
  const { headers, missing } = headersFor(given, env)
  if (missing.length) return { ok: false, text: `The key ${missing.join(' and ')} is not stored. Store it with: keys set ${missing[0]}` }
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'assistant', version: '0.7' } } })
  const res = await checkNet.fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body })
  const text = await res.text().catch(() => '')
  if (res.status >= 200 && res.status < 300) {
    const name = /"serverInfo"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]{1,80})"/.exec(text)?.[1]
    return { ok: true, text: `The tool server answered${name ? ` (${name})` : ''}.` }
  }
  if (res.status === 401 || res.status === 403) return { ok: false, text: given?.Authorization ? `The tool server refused the key (HTTP ${res.status}). Make a new one and store it again.` : `The tool server is there and wants a sign-in (HTTP ${res.status}). Sign in once: docs/connections.md.` }
  return { ok: false, text: `The tool server answered HTTP ${res.status}.` }
}

const expand = (path: string) => (path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)

/** Run the test of one connection. Never throws: a failure is a result. */
export async function checkConnection(assistant: Assistant, c: Connection, env: Record<string, string | undefined> = process.env): Promise<CheckResult> {
  const { config } = assistant
  try {
    const w = c.wiring
    if (w.kind === 'mcp') {
      const server = config.mcp[w.server]
      if (!server) return { ok: false, text: 'It is not set up yet.' }
      if (!server.url) return { ok: true, text: `It runs as the program "${server.command}" when a turn starts; there is nothing to call before that.` }
      return await checkMcp(server.url, server.headers, env)
    }
    if (w.kind === 'native' && w.part === 'calendar') {
      const calendars = activeCalendars(config)
      if (!calendars.length) return { ok: false, text: 'No calendar is set up yet.' }
      const said: string[] = []
      let ok = true
      for (const [name] of calendars) {
        try {
          const n = await syncOne(assistant, name)
          said.push(`${name}: read, ${n} item${n === 1 ? '' : 's'}`)
        } catch (e) {
          ok = false
          said.push(`${name}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
      return { ok, text: said.join('. ') + '.' }
    }
    if (w.kind === 'native' && w.part === 'homeAssistant') {
      const got = (await haRequest(config, assistant.paths, 'GET', '/api/')) as { message?: string } | null
      return { ok: true, text: `Home Assistant answered${got?.message ? `: ${got.message}` : '.'}` }
    }
    if (w.kind === 'source') {
      const sources = Object.entries(config.sources).filter(([name, s]) => s.kind === w.sourceKind && (w.source.endsWith('*') || name === w.source) && s.enabled !== false)
      if (!sources.length) return { ok: false, text: 'It is not set up yet.' }
      if (w.sourceKind === 'file') {
        const path = expand(String(sources[0]![1].path ?? ''))
        if (!existsSync(path) || !statSync(path).isDirectory()) return { ok: false, text: `There is no folder at ${sources[0]![1].path}.` }
        const count = readdirSync(path, { recursive: true }).filter((f) => String(f).endsWith('.md')).length
        return { ok: true, text: `The folder is there, with ${count} Markdown file${count === 1 ? '' : 's'}.` }
      }
      const said: string[] = []
      let ok = true
      for (const [name, s] of sources.slice(0, 10)) {
        const res = await checkNet.fetch(String(s.url), { method: 'GET', headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } })
        const text = await res.text().catch(() => '')
        const feed = res.status === 200 && /<(rss|feed|rdf:RDF)\b/i.test(text)
        ok &&= feed
        said.push(`${name}: ${feed ? 'a feed' : res.status === 200 ? 'answered, but not with a feed' : `HTTP ${res.status}`}`)
      }
      return { ok, text: said.join('. ') + '.' }
    }
    if (w.kind === 'program') {
      const got = await checkNet.run(w.program, ['auth', 'status'])
      return got.code === 0 ? { ok: true, text: `${w.program} is signed in.` } : { ok: false, text: `${w.program} is not signed in, or could not be run. At your terminal: ${w.program} auth login.` }
    }
    return { ok: false, text: 'This connection has no test.' }
  } catch (e) {
    const said = e instanceof Error ? e.message : String(e)
    return { ok: false, text: `It could not be reached: ${said}` }
  }
}
