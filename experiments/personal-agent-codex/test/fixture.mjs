// Only the model endpoint is scripted. Codex, Harness, SQLite and the
// personal-policy subprocess are the same code used by npm start.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Assistant } from '../.runtime/assistant.mjs'

export const profile = { name: 'Demo', provider: 'codex', model: 'harness-local-test' }
export const say = (text) => ({
  type: 'message',
  id: 'msg_1',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
})
export const call = (name, args = {}, id = '1') => ({
  type: 'function_call',
  name: 'harness_' + name,
  id: 'fc_' + id,
  call_id: 'call_' + id,
  status: 'completed',
  arguments: JSON.stringify(args),
})
export const reply = (...output) => ({
  id: 'resp_local',
  status: 'completed',
  output,
  usage: {
    input_tokens: 40,
    input_tokens_details: { cached_tokens: 10 },
    output_tokens: 20,
    total_tokens: 60,
  },
})
export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 2 }))
  return dir
}
export async function serve(t, respond) {
  const trace = []
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const bytes of req) data += bytes
    const body = JSON.parse(data)
    trace.push({ body, path: req.url, headers: req.headers })
    const result = await respond(body, trace.length, res)
    if (result !== undefined) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(result))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return { baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', trace }
}
export async function fixture(t, respond, c = {}) {
  const dir = scratch(t)
  const { baseUrl, trace } = await serve(t, respond)
  const a = new Assistant({ ...profile, baseUrl, ...c }, dir)
  t.after(async () => {
    await a.connections.close()
    a.gateway.process?.kill()
    a.db.db.close()
  })
  return { a, trace }
}
