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
  for (const n of [1, 1, 2, 2]) {
    value = n
    a.db.set('feed:inbox:due', '0')
    await a.checkFeeds()
  }
  assert.equal(a.db.one("SELECT count(*) n FROM jobs WHERE kind='change'").n, 1)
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
