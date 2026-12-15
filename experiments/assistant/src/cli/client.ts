// Talking to the running assistant from the terminal. It uses the same HTTP API as the
// dashboard (src/routes.ts) at the address in the settings, and proves it is the owner with
// the dashboard key from the home folder, sent as a bearer token (see src/server.ts).
//
// A command that needs the running assistant calls connect(), then get/post/stream.
// When nothing answers, the command ends with exit code 3 and says how to start it.

import type { Assistant, Card, Live } from '../assistant.ts'
import { loadConfig } from '../config.ts'
import { dashboardKey, type Paths } from '../home.ts'
import { numberOption, option } from './args.ts'
import { CliError, EXIT, fail, needHome, next } from './io.ts'

/** What GET /api/state returns: everything the dashboard's first screen shows. */
export type State = ReturnType<Assistant['snapshot']>
export type { Card, Live }

/**
 * The assistant answered, and the answer was a refusal. `status` is the HTTP status, so a
 * command can tell "this assistant has no such route" (404) from "it said no" and word each.
 */
export class HttpError extends CliError {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export type Stream = {
  /** Stop listening. */
  close(): void
  /** Settles when the stream is over: closed here, or the assistant stopped. */
  ended: Promise<void>
}

export type Client = {
  /** The dashboard's address, without the key. */
  url: string
  /** The link that signs a browser in. Printed only when the owner asks for it. */
  link: string
  name: string
  /** A command to type next that reaches this same assistant: with --home, --host and --port when they were needed to get here. */
  next(command: string): string
  get<T = unknown>(path: string): Promise<T>
  post<T = unknown>(path: string, body?: unknown): Promise<T>
  /** Everything the assistant tells its screens, as it happens. Resolves once it is listening. */
  stream(onLive: (live: Live) => void): Promise<Stream>
}

/** The address comes from the settings; --host and --port say otherwise for an assistant started with them. */
export function connect(paths: Paths, args: string[] = []): Client {
  // Without this, asking after an assistant that was never set up would create its key file.
  needHome(paths)
  const config = loadConfig(paths)
  const givenHost = option(args, 'host')
  const givenPort = numberOption(args, 'port')
  const host = givenHost ?? config.host
  const port = givenPort ?? config.port
  const hint = (command: string) => next(paths, `${command}${givenHost !== undefined && givenHost !== config.host ? ` --host ${givenHost}` : ''}${givenPort !== undefined && givenPort !== config.port ? ` --port ${givenPort}` : ''}`)
  // An assistant that listens on every address is reached on this machine's own.
  const reach = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const url = `http://${reach.includes(':') ? `[${reach}]` : reach}:${port}/`
  const key = dashboardKey(paths)
  const auth = { authorization: `Bearer ${key}` }
  const notRunning = () => new CliError(`${config.name} is not running: nothing answers at ${url}\nStart it with: ${hint('start')}`, EXIT.notRunning)

  const call = async (method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> => {
    let response: Response
    try {
      response = await fetch(url + path.replace(/^\//, ''), {
        method,
        headers: { ...auth, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      })
    } catch (e) {
      if (e instanceof Error && e.name === 'TimeoutError') throw new CliError(`${config.name} did not answer within 30 seconds at ${url}`)
      throw notRunning()
    }
    if (response.status === 401 || response.status === 403)
      fail(`Something answers at ${url} but does not accept this home's key.\nAnother program may be using port ${port}, or the assistant there runs from a different home folder (this one is ${paths.root}).`)
    return response
  }
  const data = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await call(method, path, body, AbortSignal.timeout(30_000))
    const value = (await response.json().catch(() => ({}))) as { error?: string }
    if (!response.ok) throw new HttpError(value.error ?? `The assistant answered ${response.status} to ${method} ${path.split('?')[0]}.`, response.status)
    return value as T
  }

  return {
    url,
    link: `${url}?key=${key}`,
    name: config.name,
    next: hint,
    get: (path) => data('GET', path),
    post: (path, body) => data('POST', path, body ?? {}),
    async stream(onLive) {
      const stop = new AbortController()
      const response = await call('GET', 'api/stream', undefined, stop.signal)
      if (!response.ok || !response.body) fail(`The assistant answered ${response.status} to the live stream.`)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const ended = (async () => {
        let buffer = ''
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) return
            buffer += decoder.decode(value, { stream: true })
            // One event per blank-line-separated block; lines that start with ":" are keep-alives.
            for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
              const block = buffer.slice(0, end)
              buffer = buffer.slice(end + 2)
              for (const line of block.split('\n')) {
                if (!line.startsWith('data: ')) continue
                try {
                  onLive(JSON.parse(line.slice(6)) as Live)
                } catch {
                  // One line this client cannot read must not end the stream.
                }
              }
            }
          }
        } catch {
          // Closed from here, or the assistant went away: either way the stream is over.
        }
      })()
      return { close: () => stop.abort(), ended }
    },
  }
}

/** True when an assistant answers for this home right now. Never throws. */
export async function isRunning(paths: Paths, args: string[] = []): Promise<boolean> {
  try {
    await connect(paths, args).get('api/state')
    return true
  } catch {
    return false
  }
}
