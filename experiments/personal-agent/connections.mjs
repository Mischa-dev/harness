import { systemClock } from './clock.mjs'
import Ajv2020 from 'ajv/dist/2020.js'
import Ajv2019 from 'ajv/dist/2019.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import Ajv from 'ajv'
import { createHash } from 'node:crypto'
import { unwrap, Runner } from './sdk/index.ts'
import { clip } from './store.mjs'
export function secret(key) {
  if (!key || !process.env[key]) throw Error('Missing account setting ' + key)
  return process.env[key]
}
export function endpoint(address) {
  let u = new URL(address)
  if (
    u.protocol !== 'https:' &&
    !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
  )
    throw Error('Use HTTPS or loopback')
  return u
}
export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export class Connections {
  constructor(config = {}) {
    this.config = config
    this.pool = new Map()
  }
  async open(name) {
    if (!Object.hasOwn(this.config, name)) throw Error('Unknown MCP server')
    if (!this.pool.has(name)) {
      const invalidate = () => {
        if (this.pool.get(name) === pending) this.pool.delete(name)
      }
      let pending = this.connect(name, invalidate).catch((e) => {
        invalidate()
        throw e
      })
      this.pool.set(name, pending)
    }
    const entry = await this.pool.get(name)
    try {
      await entry.refresh?.()
    } catch (error) {
      entry.invalidate()
      await entry.client.close().catch(() => {})
      throw error
    }
    return entry
  }
  async connect(name, invalidate) {
    let spec = this.config[name]
    let headers = Object.fromEntries(Object.entries(spec.headers ?? {}).map(([k, v]) => [k, secret(v)]))
    if (spec.tokenEnv) headers.Authorization = 'Bearer ' + secret(spec.tokenEnv)
    let transport = spec.url
      ? new StreamableHTTPClientTransport(endpoint(spec.url), {
          requestInit: { headers, redirect: 'error' },
        })
      : new StdioClientTransport({
          command: spec.command,
          args: spec.args ?? [],
          stderr: 'ignore',
          env: Object.fromEntries(Object.entries(spec.env ?? {}).map(([k, v]) => [k, secret(v)])),
        })
    let client = new Client({ name: 'personal-agent', version: '0.2.0' })
    client.onclose = invalidate
    let revision = 0,
      loaded = -1
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      revision++
    })
    const entry = {
      client,
      invalidate,
      tools: [],
      refresh: async () => {
        if (loaded === revision) return
        const version = revision
        let tools = [],
          cursor
        do {
          let p = await client.listTools({ cursor }, { timeout: 15000 })
          tools.push(...p.tools.filter((t) => !spec.allow || spec.allow.includes(t.name)))
          cursor = p.nextCursor
        } while (cursor && tools.length < 1500)
        if (version !== revision) throw Error('Catalog changed during discovery')
        entry.tools = tools
        loaded = version
      },
    }
    try {
      await client.connect(transport, { timeout: 15000 })
      await entry.refresh()
      return entry
    } catch (e) {
      await client.close().catch(() => {})
      throw e
    }
  }
  async search(query, server) {
    let names = server ? [server] : Object.keys(this.config)
    let words = query.toLowerCase().split(/\s+/).filter(Boolean)
    let rows = await Promise.all(
      names.map(async (name) => {
        try {
          let { tools } = await this.open(name)
          return tools.map((t) => ({
            server: name,
            tool: t.name,
            description: clip(t.description, 300),
            input: t.inputSchema,
            permission: this.config[name].read?.includes(t.name) ? 'automatic' : 'approval',
          }))
        } catch {
          return [{ server: name, error: 'Connection unavailable' }]
        }
      }),
    )
    return rows
      .flat()
      .map((x) => ({
        ...x,
        score: words.filter((w) => [x.server, x.tool, x.description].join(' ').toLowerCase().includes(w))
          .length,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
  }
  async inspect(server, name, args) {
    const { client, tools, invalidate } = await this.open(server)
    const tool = tools.find((t) => t.name === name)
    if (!tool) throw Error('Tool unavailable')
    const dialect = tool.inputSchema.$schema ?? ''
    const Validator = dialect.includes('2020-12') ? Ajv2020 : dialect.includes('2019-09') ? Ajv2019 : Ajv
    const validate = new Validator({
      strict: false,
      validateFormats: false,
      addUsedSchema: false,
    }).compile(tool.inputSchema)
    if (!validate(args)) throw Error('Arguments do not match schema: ' + clip(validate.errors, 500))
    const spec = this.config[server]
    return {
      client,
      invalidate,
      approved: spec.read?.includes(name),
      version: digest([spec, tool.name, tool.inputSchema]),
    }
  }
  async invoke(action, signal) {
    const { client, version, invalidate } = await this.inspect(action.server, action.name, action.args)
    if (action.version !== version) throw Error('Connection changed. Request a fresh review.')
    const result = await client
      .callTool({ name: action.name, arguments: action.args }, undefined, {
        signal,
        timeout: 30000,
      })
      .catch(async (error) => {
        invalidate()
        await client.close().catch(() => {})
        throw error
      })
    if (result.isError) throw Error('Tool failed. Check the external service before retrying.')
    return result.structuredContent ?? result.content
  }
  async close() {
    await Promise.allSettled([...this.pool.values()].map(async (p) => (await p).client.close()))
  }
}

export class Workspace {
  constructor(config, handler, clock = systemClock) {
    this.c = config
    this.runner = new Runner({
      mcpUrl: endpoint(config.url).href,
      token: secret(config.tokenEnv),
      fetch: (url, opts) =>
        fetch(url, {
          ...opts,
          signal: AbortSignal.any([clock.timeout(60000), ...(opts?.signal ? [opts.signal] : [])]),
        }),
      harness: 'custom',
      onRequest: handler,
      onError: (e) => console.error('Workspace', e.name),
    })
  }
  async call(name, args = {}) {
    return unwrap(await this.runner.tools.mcp.callTool(name, args))
  }
  async verify() {
    const { you } = await this.call('briefing_get')
    const { conversation, messages } = await this.call('conversation_get', {
      conversationId: this.c.dm,
      markRead: false,
      limit: 50,
    })
    if (
      you.kind !== 'agent' ||
      you.access === 'read' ||
      conversation.id !== this.c.dm ||
      conversation.kind !== 'dm' ||
      !messages.some((m) => m.authorId === this.c.owner && !m.removed)
    )
      throw Error('Check agent account and owner DM')
    return you.accountId
  }
  async space(key) {
    const id = this.c.projects?.[key]
    if (!Object.hasOwn(this.c.projects ?? {}, key) || typeof id !== 'string')
      throw Error('Unknown project')
    let cursor
    for (let i = 0; i < 5; i++) {
      const p = await this.call('people_search', {
        spaceId: id,
        limit: 200,
        ...(cursor ? { cursor } : {}),
      })
      if (p.people.some((x) => x.id === this.c.owner && x.kind === 'person')) return id
      cursor = p.nextCursor
      if (!cursor) break
    }
    throw Error('Owner membership unavailable')
  }
  async project(key, topic = '') {
    let spaceId = await this.space(key)
    let p = await this.call('space_overview_get', { spaceId })
    if (p.project.id !== spaceId) throw Error('Project mismatch')
    let { page } = await this.call('memory_page_get', { space: spaceId })
    if (page && page.spaceId !== spaceId) throw Error('Memory mismatch')
    function extract(record) {
      if (!record) return
      const { pageId, version, updatedAt, stale, body } = record
      const lines = body.split('\n'),
        match = topic && lines.filter((l) => l.toLowerCase().includes(topic.toLowerCase())).join('\n')
      return { pageId, version, updatedAt, stale, excerpt: clip(match || body, 2500) }
    }
    return {
      project: p.project,
      guide: extract(p.guide),
      memory: extract(page),
      next: p.tasks.next.slice(0, 5),
      blocked: p.tasks.blocked?.slice(0, 5),
    }
  }
  async tasks(key, blocked, query) {
    const spaceId = await this.space(key)
    return this.call('task_list', {
      spaceId,
      limit: 30,
      includeDone: false,
      ...(blocked ? { blocked: true } : {}),
      ...(query ? { query } : {}),
    })
  }
  async task(key, taskId) {
    const spaceId = await this.space(key)
    const { task } = await this.call('task_get', { taskId })
    if (task.spaceId !== spaceId) throw Error('Task outside project')
    return task
  }
  async send(text, id) {
    return this.runner.channel.send(this.c.dm, clip(text, 7000), { clientMessageId: id })
  }
  async upload(name, bytes, type, id) {
    const file = await this.runner.channel.upload(this.c.dm, name, bytes, type)
    return this.runner.channel.send(this.c.dm, name, { attachmentIds: [file], clientMessageId: id })
  }
}
