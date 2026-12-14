import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { Assistant } from '../assistant.mjs'
import { day } from '../store.mjs'
import { Connections } from '../connections.mjs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

function dir() {
  return mkdtempSync('/tmp/pa-test-')
}
async function listen(t, fn) {
  const server = createServer(fn)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return 'http://127.0.0.1:' + server.address().port
}
test('Pi streams Chat Completions, executes tools and sees the result before answering', async (t) => {
  let received = []
  const url = await listen(t, async (req, res) => {
    let raw = ''
    for await (const b of req) raw += b
    const data = JSON.parse(raw)
    received.push(data)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const part = (delta, finish_reason = null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'chat',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'local',
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      )
    if (received.length === 1) {
      part({ role: 'assistant', content: '["A scanned report"]' })
      part({}, 'stop')
    } else if (received.length === 2) {
      part({
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call1',
            type: 'function',
            function: {
              name: 'write_file',
              arguments: JSON.stringify({ name: 'report.txt', text: 'checked' }),
            },
          },
        ],
      })
      part({}, 'tool_calls')
    } else {
      part({ role: 'assistant', content: 'Finished' })
      part({}, 'stop')
    }
    res.end('data: [DONE]\n\n')
  })
  const a = new Assistant(
    {
      name: 'test',
      model: 'local',
      provider: 'compatible',
      baseUrl: url,
      capabilities: { input: ['text', 'image'], contextWindow: 32000 },
    },
    dir(),
  )
  assert.equal(
    await a.chat('write report', { files: [a.saveFile('image.png', Buffer.alloc(150000))] }),
    'Finished',
  )
  assert.equal(received.length, 3)
  assert.ok(!received[0].tools?.length)
  assert.ok(!JSON.stringify(received[1]).includes('image_url'))
  assert.ok(received[1].tools.some((t) => t.function.name === 'find_tools'))
  const msg = received[2].messages.find((m) => m.role === 'tool')
  assert.equal(a.file(JSON.parse(msg.content).file).toString(), 'checked')
  assert.equal(a.db.one('SELECT calls FROM usage').calls, 3)
  assert.equal(a.db.history('private', 'report').length, 1)
})
test('stdio discovery, validation, immutable approval and restart', async () => {
  const path = dir(),
    config = { servers: { local: { command: process.execPath, args: ['test/server.mjs'] } } }
  let a = new Assistant(config, path, {})
  let tools = a.tools('private', 'test', false, '')
  const call = async (name, args) =>
    JSON.parse((await tools.find((t) => t.name === name).execute('id', args)).content[0].text)
  try {
    assert.equal((await call('find_tools', { query: 'length' }))[0].tool, 'length')
    await assert.rejects(call('use_tool', { server: 'local', name: 'length', json: '{}' }))
    let action = await call('use_tool', { server: 'local', name: 'length', json: '{"text":"abcd"}' })
    assert.equal(a.db.job(action.id).status, 'approval')
    await a.connections.close()
    a.db.db.close()
    a = new Assistant(config, path, {})
    a.decide(action.id, 'approve')
    await a.tick()
    assert.equal(a.db.job(action.id).status, 'done')
    assert.match(a.db.job(action.id).result, /4/)
    assert.throws(() => a.decide(action.id, 'approve'))
  } finally {
    await a.connections.close()
  }
})
test('Streamable HTTP MCP', async (t) => {
  const url = await listen(t, async (req, res) => {
    const server = new McpServer({ name: 'http', version: '1' })
    server.registerTool('length', { inputSchema: { text: z.string() } }, ({ text }) => ({
      content: [{ type: 'text', text: String(text.length) }],
    }))
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    await server.connect(transport)
    await transport.handleRequest(req, res)
  })
  const c = new Connections({ http: { url, read: ['length'] } })
  try {
    const args = { text: 'test' }
    const { approved, version } = await c.inspect('http', 'length', args)
    assert.ok(approved)
    assert.equal((await c.invoke({ server: 'http', name: 'length', args, version }))[0].text, '4')
  } finally {
    await c.close()
  }
})
test('separate owners, no project memory exposure, skill revision, daily limit', async () => {
  let a = new Assistant({}, dir(), {}),
    b = new Assistant({}, dir(), {})
  await a.chat('/remember person = detail')
  assert.equal(a.db.recall('person').length, 1)
  assert.equal(b.db.recall('person').length, 0)
  assert.equal(a.tools('project').length, 0)
  a.db.reserve('background', 1)
  assert.throws(() => a.db.reserve('background', 1))
  assert.equal(a.db.one('select * from usage').d, day())
  await a.chat('/forget person')
  assert.equal(a.db.recall('person').length, 0)
  const { id } = a.propose({ type: 'skill', name: 'planning', value: 'Review calendar' }, 'turn')
  a.decide(id, 'approve')
  await a.tick()
  assert.equal(a.db.recall('planning')[0].kind, 'skill')
})
