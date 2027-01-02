// The smallest MCP client that can call one tool on a server reached over HTTP
// ("streamable HTTP"): initialize, say initialized, tools/call, and read the answer whether
// the server sends it as JSON or as an event stream. It opens a session for one call and
// closes it again, which is plenty for a check every few minutes.
//
// It does not start local programs (stdio servers), list tools, or keep a stream open for
// server messages. The engine's own MCP support does those for the model; this is only for
// checking a source without a model.

import { readCapped, unreachable, type Fetch } from './core.ts'

export type McpTarget = { url: string; headers?: Record<string, string> }
export type McpOptions = { fetch: Fetch; signal: AbortSignal; maxBytes: number }
/** value is the tool's answer as data: its structured content, or its text read as JSON, or the text itself. */
export type McpAnswer = { value: unknown; text: string }

type Reply = { id?: unknown; result?: any; error?: { code?: number; message?: string } }

const PROTOCOL = '2025-06-18'

/** The reply with this id out of an event stream. Reading stops as soon as it has arrived. */
async function replyFromStream(res: Response, id: number, maxBytes: number): Promise<Reply | undefined> {
  if (!res.body) return undefined
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (value) {
      size += value.length
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        throw Error(`the answer was larger than ${maxBytes} bytes`)
      }
      buffer += decoder.decode(value, { stream: true })
    }
    if (done) buffer += '\n\n' // a last event with no blank line after it still counts
    for (let end = buffer.search(/\r?\n\r?\n/); end >= 0; end = buffer.search(/\r?\n\r?\n/)) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, '')
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n')
      if (!data) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(data)
      } catch {
        continue
      }
      // The server may send its own notices and requests first. Only the reply matters here.
      for (const message of (Array.isArray(parsed) ? parsed : [parsed]) as Reply[]) {
        if (message && message.id === id && ('result' in message || 'error' in message)) {
          await reader.cancel().catch(() => {})
          return message
        }
      }
    }
    if (done) return undefined
  }
}

export async function mcpCallTool(target: McpTarget, tool: string, args: Record<string, unknown>, options: McpOptions): Promise<McpAnswer> {
  let host: string
  try {
    const url = new URL(target.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw Error('not http')
    host = url.host
  } catch {
    throw Error('the MCP server address is not an http or https address')
  }
  const own: Record<string, string> = {}
  for (const [name, value] of Object.entries(target.headers ?? {})) own[name.toLowerCase()] = value
  let session: string | undefined
  let version: string | undefined
  let nextId = 0

  /** Send one message. With an id it is a request, and the reply is returned. */
  const send = async (method: string, params: unknown, expectReply: boolean): Promise<Reply | undefined> => {
    const id = expectReply ? ++nextId : undefined
    const headers = { ...own, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}), ...(version ? { 'mcp-protocol-version': version } : {}) }
    let res: Response
    try {
      // A redirect is never followed: the headers hold the login, and it is for this address only.
      res = await options.fetch(target.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, ...(params === undefined ? {} : { params }) }), redirect: 'manual', signal: options.signal })
    } catch (e) {
      throw Error(`could not reach the MCP server at ${host} (${unreachable(e, options.signal)})`)
    }
    if (res.status >= 300 && res.status < 400) throw Error(`the MCP server at ${host} answered with a redirect, which is not followed`)
    if (res.status === 401 || res.status === 403) throw Error(`the MCP server at ${host} refused the login (${res.status}). Check its headers in the settings and the environment variable they name.`)
    // The body of a failed answer is not repeated: a server may echo what it was sent.
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw Error(`the MCP server at ${host} answered ${res.status} to ${method}`)
    }
    session ??= res.headers.get('mcp-session-id') ?? undefined
    if (id === undefined) {
      await res.body?.cancel().catch(() => {})
      return undefined
    }
    let reply: Reply | undefined
    if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) reply = await replyFromStream(res, id, options.maxBytes)
    else {
      const { text, truncated } = await readCapped(res, options.maxBytes)
      if (truncated) throw Error(`the answer was larger than ${options.maxBytes} bytes`)
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        throw Error(`the MCP server at ${host} did not answer ${method} with JSON`)
      }
      reply = (Array.isArray(parsed) ? parsed : [parsed]).find((message: Reply) => message && message.id === id) as Reply | undefined
    }
    if (!reply) throw Error(`the MCP server at ${host} gave no answer to ${method}`)
    if (reply.error) throw Error(`the MCP server said: ${String(reply.error.message ?? 'error').slice(0, 300)}${reply.error.code === undefined ? '' : ` (${reply.error.code})`}`)
    return reply
  }

  const hello = await send('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'assistant-sources', version: '1' } }, true)
  version = typeof hello?.result?.protocolVersion === 'string' ? hello.result.protocolVersion : PROTOCOL
  try {
    await send('notifications/initialized', undefined, false)
    const reply = await send('tools/call', { name: tool, arguments: args }, true)
    const result = (reply?.result ?? {}) as { content?: { type?: string; text?: string }[]; structuredContent?: unknown; isError?: boolean }
    const text = (result.content ?? [])
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
    if (result.isError) throw Error(`the tool "${tool}" failed: ${text.slice(0, 300) || 'no reason given'}`)
    if (result.structuredContent !== undefined) return { value: result.structuredContent, text }
    try {
      return { value: JSON.parse(text), text }
    } catch {
      return { value: text, text }
    }
  } finally {
    // Tell the server the session is over. It may not support that, and nothing depends on it.
    if (session && !options.signal.aborted)
      await options
        .fetch(target.url, { method: 'DELETE', headers: { ...own, 'mcp-session-id': session, ...(version ? { 'mcp-protocol-version': version } : {}) }, redirect: 'manual', signal: options.signal })
        .then((res) => res.body?.cancel())
        .catch(() => {})
  }
}
