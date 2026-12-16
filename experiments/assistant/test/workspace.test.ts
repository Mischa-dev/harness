// The assistant as an Agent Workspace module: the door (key, signature, time), the install that
// trades its code only at the workspace's own address, that only listed accounts see anything,
// that a press does what the dashboard's button does, and that every panel is a well-formed
// aw-panel/1 answer. A real server on a free port, a fake workspace, a scripted model.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Script } from '../src/engine.ts'
import { PANELS, signature } from '../src/parts/workspace.ts'
import '../src/parts/workspace.ts'
import { startServer } from '../src/server.ts'
import { world, type Settings } from './support.ts'

const open = new Set<{ close(): Promise<void> }>()
after(async () => {
  for (const s of open) await s.close()
})

const script: Script = () => 'ok'
const SECRET = `whsec_${randomBytes(32).toString('base64')}`
const OWNER = '0190f000-0000-7000-8000-00000000aaaa'
/** Everything any answer said, to look for the secret in at the end. */
const said: string[] = []

/** A fake workspace: it answers the token exchange for one code with the signing secret. */
async function fakeWorkspace(code: string): Promise<{ url: string; asked: () => number }> {
  let asked = 0
  const server: Server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      asked++
      const ok = req.url === '/api/v1/connected-modules/token' && JSON.parse(body).code === code
      res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' })
      res.end(JSON.stringify(ok ? { moduleId: 'mod-1', workspaceId: 'ws-1', accountId: 'acct-1', clientSecret: 'not-kept', tokenUrl: 'x', outboundSigningSecret: SECRET, inboundSigningSecret: 'whsec_in' } : { error: 'invalid_grant' }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  open.add({ close: () => new Promise<void>((r) => server.close(() => r())) })
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, asked: () => asked }
}

async function serve(workspace: Record<string, unknown>) {
  const w = world(script, { config: { name: 'Nyx', settings: { workspace: { enabled: true, publicUrl: 'https://assistant.example.com', owners: [OWNER], ...workspace } } } as Settings })
  const server = await startServer(w.assistant, { port: 0 })
  open.add(server)
  const base = server.url.replace(/\/$/, '')
  const send = async (path: string, init: { body?: unknown; headers?: Record<string, string>; method?: string } = {}) => {
    const body = init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body)
    const res = await fetch(base + path, { method: init.method ?? (body === undefined ? 'GET' : 'POST'), headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...init.headers }, body })
    const text = await res.text()
    said.push(text)
    let data: any = text
    try {
      data = JSON.parse(text)
    } catch {}
    return { status: res.status, data }
  }
  /** A panel request as Workspace sends it, signed with `secret` at `at` (seconds). */
  const panel = (id: string, request: Record<string, unknown> = {}, secret = SECRET, at = Math.floor(w.clock.now() / 1000)) => {
    const body = JSON.stringify({ format: 'agent-workspace-panel/1', install: 'mod-1', workspace: { id: 'ws-1' }, space: { id: 's1', name: 'Me' }, viewer: { account: OWNER }, context: { slot: 'space.tab', panel: id }, state: null, action: null, requestId: 'r1', ...request })
    const msg = `msg_${randomBytes(6).toString('hex')}`
    return send(`/aw/panels/${id}`, { body, headers: { 'webhook-id': msg, 'webhook-timestamp': String(at), 'webhook-signature': signature(secret, msg, at, body) } })
  }
  return { w, server, send, panel }
}

async function installed() {
  const ws = await fakeWorkspace('awmi_code')
  const s = await serve({ url: ws.url })
  const r = await s.send('/aw/install', { body: { format: 'agent-workspace-install/1', code: 'awmi_code', exchange: `${ws.url}/api/v1/connected-modules/token` } })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  return { ...s, ws }
}

test('the manifest lists every panel, under the public address, without the key', async () => {
  const { send } = await serve({ url: 'https://workspace.example.com' })
  const { status, data } = await send('/aw/manifest.json')
  assert.equal(status, 200)
  assert.equal(data.format, 'agent-workspace-module/1')
  assert.equal(data.baseUrl, 'https://assistant.example.com/aw/')
  assert.deepEqual(data.panels.map((p: { id: string }) => p.id), Object.keys(PANELS))
  for (const p of data.panels) assert.equal(p.entry, `panels/${p.id}`)
})

test('switched off, the /aw/ paths need the key like every other', async () => {
  const w = world(script, {})
  const server = await startServer(w.assistant, { port: 0 })
  open.add(server)
  const res = await fetch(`${server.url}aw/manifest.json`)
  assert.equal(res.status, 401)
})

test('an install code is traded only at the workspace in the settings', async () => {
  const ws = await fakeWorkspace('awmi_code')
  const { send, w } = await serve({ url: ws.url })
  const elsewhere = await send('/aw/install', { body: { code: 'awmi_code', exchange: 'https://evil.example.com/api/v1/connected-modules/token' } })
  assert.equal(elsewhere.status, 400)
  assert.equal(ws.asked(), 0)
  const ok = await send('/aw/install', { body: { code: 'awmi_code', exchange: `${ws.url}/api/v1/connected-modules/token` } })
  assert.equal(ok.status, 200)
  const file = join(w.paths.private, 'workspace-module.json')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(!(w.assistant.store.kv('workspace:install') ?? '').includes('whsec_'), 'the kv row holds ids only')
})

test('a panel needs the workspace signature, made within five minutes', async () => {
  const { panel, w } = await installed()
  assert.equal((await panel('now', {}, `whsec_${randomBytes(32).toString('base64')}`)).status, 401)
  assert.equal((await panel('now', {}, SECRET, Math.floor(w.clock.now() / 1000) - 600)).status, 401)
  const good = await panel('now')
  assert.equal(good.status, 200)
  assert.ok(good.data.panel.blocks.length > 0)
})

test('someone not listed sees one line on how to be added, and nothing of the assistant', async () => {
  const { panel, w } = await installed()
  w.assistant.store.run("INSERT INTO questions(lane, question, options, created) VALUES('chat', 'Secret dinner plans?', '[]', ?)", w.clock.now())
  const { data } = await panel('now', { viewer: { account: 'someone-else' } })
  const text = JSON.stringify(data)
  assert.ok(!text.includes('Secret dinner plans'))
  assert.match(text, /settings\.workspace\.owners/)
})

test('a press answers the card as the dashboard would', async () => {
  const { panel, w } = await installed()
  const id = Number(w.assistant.store.run("INSERT INTO questions(lane, question, options, created) VALUES('chat', 'Which evening?', '[\"Thursday\",\"Friday\"]', ?)", w.clock.now()).lastInsertRowid)
  const first = await panel('now')
  assert.match(JSON.stringify(first.data), /Which evening\?/)
  const after = await panel('now', { action: { id: `question:${id}:1`, values: { option: 'Friday' } } })
  assert.equal(w.assistant.store.get<{ answer: string }>('SELECT answer FROM questions WHERE id=?', id)?.answer, 'Friday')
  assert.ok(!JSON.stringify(after.data).includes('Which evening?'))
})

/** The shape Workspace checks (apps/server/src/modules/connected/blocks.rs), in short. */
const TYPES = new Set(['text', 'fields', 'form', 'list', 'table', 'buttons', 'status', 'chart', 'section'])
const ID = /^[\w.:-]{1,80}$/
function wellFormed(blocks: any[], where: string, depth = 0) {
  assert.ok(blocks.length <= 200, `${where}: too many blocks`)
  for (const b of blocks) {
    assert.ok(TYPES.has(b.type), `${where}: block type ${b.type}`)
    if (b.type === 'section') {
      assert.equal(depth, 0, `${where}: a section inside a section`)
      wellFormed(b.blocks, where, 1)
    }
    if (b.type === 'text') assert.ok(b.text.length >= 1 && b.text.length <= 4000, `${where}: text length ${b.text.length}`)
    for (const item of b.items ?? []) {
      if (item.action) assert.match(item.action.id, ID, `${where}: action id`)
      if (b.type === 'list') assert.match(item.id, ID, `${where}: list item id`)
      if (b.type === 'buttons') assert.ok(item.label.length >= 1 && item.label.length <= 60, `${where}: button label`)
    }
    if (b.type === 'form') {
      assert.match(b.id, ID)
      assert.match(b.submit.action.id, ID)
      for (const name of Object.keys(b.schema.properties)) assert.ok(!/key|secret|token|password/i.test(name), `${where}: a form field that asks for a secret`)
    }
  }
}

test('every panel is a well-formed aw-panel/1 answer under 64 KB', async () => {
  const { panel, w } = await installed()
  w.assistant.store.run("INSERT INTO questions(lane, question, options, created) VALUES('chat', 'Which evening?', '[\"Thursday\"]', ?)", w.clock.now())
  for (const id of Object.keys(PANELS)) {
    const { status, data } = await panel(id)
    assert.equal(status, 200, id)
    assert.deepEqual(Object.keys(data), ['panel'], id)
    assert.equal(data.panel.format, 'aw-panel/1', id)
    assert.ok(JSON.stringify(data.panel).length < 64 * 1024, `${id}: under 64 KB`)
    const refresh = data.panel.refresh?.afterSeconds
    if (refresh !== undefined) assert.ok(refresh >= 5 && refresh <= 3600, id)
    wellFormed(data.panel.blocks, id)
  }
})

test('a message sent from the chat panel goes in like one from the dashboard', async () => {
  const { panel, w } = await installed()
  const empty = await panel('chat', { action: { id: 'send', values: { message: '  ' } } })
  assert.ok(empty.data.errors?.message)
  await panel('chat', { action: { id: 'send', values: { message: 'Book the table for Friday.' } } })
  assert.ok(w.assistant.store.recentMessages(10).some((m: { text: string }) => m.text === 'Book the table for Friday.'))
})

test('no answer ever says the signing secret', () => {
  assert.ok(said.length > 10)
  for (const text of said) assert.ok(!text.includes(SECRET.slice(6, 30)), 'the secret leaked into an answer')
})
