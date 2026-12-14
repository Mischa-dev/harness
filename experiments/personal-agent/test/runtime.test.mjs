import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { Assistant } from '../assistant.mjs'
import { dashboard } from '../main.mjs'
import { google } from '../google.mjs'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'

const bot = (config = {}) => new Assistant(config, mkdtempSync('/tmp/profile-'), {})

test('queued Workspace launch resolves later and records done once', async () => {
  const a = bot()
  const calls = []
  a.aw = {
    c: { projects: {} },
    space: async () => 'S',
    call: async (name) =>
      name === 'launch_list'
        ? { queued: [], recent: [{ id: 'L', runId: 'R' }] }
        : { spaceId: 'S', state: 'done', url: '/runs/R' },
    send: async (t) => calls.push(t),
  }
  const id = a.db.enqueue('monitor', { goal: 'AWD', key: 'AWD', launchId: 'L' })
  await a.tick()
  await a.tick()
  assert.equal(a.db.job(id).status, 'done')
  assert.deepEqual(calls, ['AWD · done /runs/R\n\nActivity · ' + id])
})
test('review, pause and scheduling create one cancellable job', async () => {
  const a = bot({ timezone: 'America/Denver' })
  const { id } = a.propose({ type: 'schedule', goal: 'check', cron: '0 8 * * 1' }, 'request')
  await a.tick()
  assert.equal(a.db.job(id).status, 'approval')
  await a.chat('/pause')
  await a.chat('/approve ' + id)
  await a.tick()
  assert.equal(a.db.job(id).status, 'queued')
  await a.chat('/resume')
  await a.tick()
  const job = a.db.one("SELECT * FROM jobs WHERE kind='scheduled'")
  assert.ok(job.due > Date.now())
  await a.chat('/cancel ' + job.id)
  assert.equal(a.db.job(job.id).status, 'cancelled')
})
test('MCP feed stays quiet until change and coalesces identical values', async () => {
  const a = bot({
    feeds: { inbox: { name: 'search', server: 'mail', args: {}, goal: 'Look for follow-ups' } },
  })
  let value = 1
  a.connections = { inspect: async () => ({ version: '1', approved: true }), invoke: async () => value }
  for (const n of [1, 1, 2, 2, 1, 2]) {
    value = n
    a.db.set('feed:inbox:due', '0')
    await a.checkFeeds()
  }
  assert.equal(a.db.one("SELECT count(*) n FROM jobs WHERE kind='change'").n, 3)
})
test('dashboard scopes files, activity and approvals to profile key', async (t) => {
  const a = bot(),
    b = bot()
  const f = a.saveFile('text', Buffer.from('note'))
  const { id } = a.propose({ type: 'skill', name: 'private', value: 'value' }, 'q')
  a.db.say('private', 'user', 'message')
  const srv = dashboard(
    new Map([
      ['Bearer a', a],
      ['Bearer b', b],
    ]),
  )
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  t.after(() => srv.close())
  const call = (k, path = 'state', body) =>
    fetch('http://127.0.0.1:' + srv.address().port + '/' + path, {
      headers: { authorization: 'Bearer ' + k },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    })
  assert.equal((await call('c')).status, 401)
  assert.equal((await (await call('b')).json()).jobs.length, 0)
  assert.equal((await (await call('b')).json()).history.length, 0)
  assert.equal((await call('b', 'download', { id: f })).status, 400)
  assert.equal((await call('b', 'decision', { id, choice: 'approve' })).status, 400)
  assert.equal(a.db.job(id).status, 'approval')
  assert.equal(await (await call('a', 'download', { id: f })).text(), 'note')
})
test('Google connector issues a draft request and bounds calendar query', async () => {
  const requests = []
  const server = google({ ACCESS_TOKEN: 'local' }, async (url, opts) => {
    requests.push([url, opts])
    return Response.json({ items: [] })
  })
  const client = new Client({ name: 'check', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  await client.callTool({
    name: 'email_draft',
    arguments: { to: 'test@example.org', subject: 'Test', text: 'body' },
  })
  assert.ok(requests[0][0].endsWith('/drafts'))
  assert.match(Buffer.from(JSON.parse(requests[0][1].body).message.raw, 'base64url').toString(), /body/)
  await client.callTool({
    name: 'calendar_list',
    arguments: { start: '2026-05-03T00:00:00Z', end: '2026-05-04T00:00:00Z' },
  })
  assert.ok(requests[1][0].includes('timeMax='))
  await client.close()
  await server.close()
})
test('depleted budget preserves research and allows approved work', async () => {
  const a = bot({ backgroundCalls: 1 })
  a.db.reserve('background', 1)
  const job = a.db.enqueue('research', { goal: 'test' })
  const action = a.propose({ type: 'skill', name: 'test', value: 'procedure' }, job)
  a.decide(action.id, 'approve')
  await a.tick()
  await a.tick()
  assert.equal(a.db.job(job).status, 'queued')
  assert.equal(a.db.job(action.id).status, 'done')
})
test('deduplicate within a scheduled run but require new approval next time', () => {
  const a = bot(),
    job = a.db.enqueue('scheduled', { goal: 'daily' }, { cron: '0 8 * * *' })
  const propose = () => a.propose({ type: 'skill', name: 'test', value: 'procedure' }, job).id
  const first = propose()
  assert.equal(first, propose())
  a.db.run('UPDATE jobs SET due=due+86400000 WHERE id=?', job)
  assert.notEqual(first, propose())
})

test('Rust executor denies protected paths, cross-scope calls and unapproved launches before dispatch', async () => {
  const a = bot()
  let invoked = false
  const run = () => {
    invoked = true
  }
  for (const [grant, name, args] of [
    ['private', 'write_file', { name: '.env' }],
    ['project', 'recall', {}],
    ['private', 'launch', {}],
    ['private', 'unknown', {}],
  ]) {
    await assert.rejects(
      a.gateway.dispatch(
        grant,
        name,
        { properties: { name: { type: 'string' } } },
        args,
        undefined,
        run,
      ),
      /Blocked/,
    )
  }
  assert.equal(invoked, false)
})
test('Stop aborts an active follow-up even after its parent finishes', async () => {
  const { Runner } = await import('../sdk/index.ts')
  const ready = Promise.withResolvers(),
    started = Promise.withResolvers(),
    finish = Promise.withResolvers()
  const runner = new Runner({
    mcpUrl: 'http://localhost',
    token: 'unused',
    onRequest: async (ctx) => {
      ctx.onFollowup(async (child) => {
        started.resolve(child)
        await new Promise((resolve) => child.signal.addEventListener('abort', resolve, { once: true }))
      })
      ready.resolve()
      await finish.promise
    },
  })
  runner.tools.claim = async (requestId) => ({
    request: { requestId, messageExcerpt: 'test' },
    recentMessages: [],
  })
  const parent = runner.dispatch({ requestId: 'parent' })
  await ready.promise
  const child = runner.dispatch({ requestId: 'child', followsRequestId: 'parent' })
  const ctx = await started.promise
  finish.resolve()
  await parent
  await runner.dispatch({ requestId: 'child', cancelled: true })
  assert.ok(ctx.signal.aborted)
  await child
})
test('modern MCP schemas and expired sessions', async () => {
  const { Connections } = await import('../connections.mjs')
  const c = new Connections({ example: {} })
  let count = 0
  c.connect = async (name, invalidate) => {
    count++
    return {
      invalidate,
      client: {
        callTool: async () => {
          throw Error('session expired')
        },
        close: async () => {},
      },
      tools: [
        {
          name: 'read',
          inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' },
        },
      ],
    }
  }
  const { version } = await c.inspect('example', 'read', {})
  await assert.rejects(c.invoke({ version, server: 'example', name: 'read', args: {} }))
  await c.open('example')
  assert.equal(count, 2)
})

test('one profile clock controls the Rust breaker, cron, approval expiry and daily usage', async () => {
  const { Clock } = await import('../clock.mjs')
  let now = Date.parse('2030-01-01T12:00:00Z')
  const a = new Assistant(
    { timezone: 'UTC', backgroundCalls: 1 },
    mkdtempSync('/tmp/profile-'),
    {},
    new Clock(() => now),
  )
  const send = () => a.gateway.operation('owner', 'notify', {}, undefined, () => true)
  for (let i = 0; i < 30; i++) assert.ok(await send())
  await assert.rejects(send(), /Blocked/)
  now += 3600001
  await assert.rejects(send(), /Blocked/)
  await a.chat('/resume')
  assert.ok(await send())
  const { id } = a.propose({ type: 'schedule', goal: 'later', cron: '0 14 * * *' }, 'parent')
  a.decide(id, 'approve')
  await a.tick()
  assert.equal(
    a.db.one("select due from jobs where kind='scheduled'").due,
    Date.parse('2030-01-01T14:00:00Z'),
  )
  const stale = a.propose({ type: 'skill', name: 'test', value: 'example' }, 'q')
  a.db.reserve('background', 1)
  assert.ok(a.db.exhausted(a.c, 'background'))
  now += 86400001
  assert.throws(() => a.decide(stale.id, 'approve'), /expired/)
  assert.ok(!a.db.exhausted(a.c, 'background'))
})
test('MCP schema exposes constraints and strips annotations without losing named fields', async () => {
  const { catalogShape } = await import('../assistant.mjs')
  const schema = {
    $defs: { option: { enum: ['one', 'two'] } },
    properties: { title: { oneOf: [{ const: 'x' }, { $ref: '#/$defs/option' }] } },
  }
  assert.deepEqual(catalogShape({ ...schema, description: 'external prose' }), schema)
})
test('compatible provider accepts model-specific capabilities', async () => {
  const { provider } = await import('../harness.mjs')
  const { model } = provider({
    provider: 'compatible',
    model: 'test',
    baseUrl: 'http://localhost:8000',
    capabilities: { input: ['text'], reasoning: true, maxTokens: 777, contextWindow: 16000 },
  })
  assert.equal(model.reasoning, true)
  assert.equal(model.maxTokens, 777)
  assert.equal(model.contextWindow, 16000)
  assert.deepEqual(model.input, ['text'])
})
test('a job that repeatedly consumes its entire budget stops retrying', async () => {
  const a = bot()
  const id = a.db.enqueue('research', { goal: 'test' })
  a.run = async () => {
    throw Error('Daily call budget reached')
  }
  await a.tick()
  assert.equal(a.db.job(id).status, 'queued')
  await a.tick()
  assert.equal(a.db.job(id).status, 'failed')
})
