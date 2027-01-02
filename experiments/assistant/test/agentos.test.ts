// Launched by Agent OS, the assistant takes its folders, name, model endpoint and tool
// servers from the launch environment (Agentos docs/HARNESS.md, sections 2 to 4).

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Assistant } from '../src/assistant.ts'
import '../src/builtin.ts'
import { ScriptedEngine } from '../src/engine.ts'
import { loadConfig } from '../src/config.ts'
import { resolvePaths } from '../src/home.ts'

test('under Agent OS the launch environment decides folders, name, model and tool servers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agentos-'))
  for (const dir of ['state', 'private', 'activity', 'control', 'creds', 'work']) mkdirSync(join(root, dir))
  writeFileSync(join(root, 'creds', 'model-key'), 'grant-key\n')
  writeFileSync(
    join(root, 'definition.json'),
    JSON.stringify({
      agent: { id: 'a1', name: 'Vesper' },
      models: { main: { protocol: 'anthropic-messages', base_url: 'http://127.0.0.1:9/v1', model: 'main-model', key_credential: 'model-key' } },
      mcp_servers: { tasks: { transport: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: { from_env: 'TASKS_TOKEN', prefix: 'Bearer ' } } } },
      workspaces: { main: { path: join(root, 'work'), access: 'read-write' } },
      extensions: { initiative: 3 },
    }),
  )
  const env = {
    AGENTOS_CONTRACT: '1',
    AGENTOS_DEFINITION: join(root, 'definition.json'),
    AGENTOS_STATE_DIR: join(root, 'state'),
    AGENTOS_PRIVATE_DIR: join(root, 'private'),
    AGENTOS_ACTIVITY_DIR: join(root, 'activity'),
    AGENTOS_CONTROL_DIR: join(root, 'control'),
    AGENTOS_CONTROL_PORT: '7999',
    CREDENTIALS_DIRECTORY: join(root, 'creds'),
  }
  Object.assign(process.env, env)
  try {
    const paths = resolvePaths()
    const config = loadConfig(paths)
    assert.equal(paths.state, join(root, 'state'))
    assert.equal(paths.db, join(root, 'private', 'runtime', 'state.db'))
    assert.equal(paths.workspace, join(root, 'work'))
    assert.equal(config.name, 'Vesper')
    assert.equal(config.port, 7999)
    assert.equal(config.initiative, 3)
    assert.deepEqual(config.profiles.main, { use: 'pi', model: 'main-model', options: { baseUrl: 'http://127.0.0.1:9/v1', keyFile: join(root, 'creds', 'model-key'), protocol: 'anthropic-messages' } })
    assert.deepEqual(config.mcp.tasks, { url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer ${TASKS_TOKEN}' } })

    // It runs with nothing but those empty folders, and keeps memory and the report where the contract says.
    const engine = new ScriptedEngine(async ({ use, request }) => {
      await use('write', { path: join(root, 'state', 'handoff.md'), content: 'x' })
      writeFileSync(join(root, 'state', 'handoff.md'), 'Tomorrow: the report.')
      return request.system.includes('You are Vesper') ? 'ready' : 'wrong name'
    })
    const assistant = new Assistant({ paths, engines: { '*': engine } })
    await assistant.start({ tickSeconds: 3600 })
    assistant.receive('hello')
    await assistant.settle()
    assert.equal(assistant.store.recentMessages(5).at(-1)!.text, 'ready')
    const day = new Date().toISOString().slice(0, 10)
    const kinds = readFileSync(join(root, 'activity', `${day}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l).kind)
    assert.deepEqual(kinds, ['wake', 'turn.started', 'handoff.written', 'message.sent', 'turn.finished'])
    // Nothing that names this runtime or holds a key lands in the portable state.
    assert.equal(readFileSync(join(root, 'state', 'handoff.md'), 'utf8').includes('grant-key'), false)
    await assistant.stop(0)
  } finally {
    for (const name of Object.keys(env)) delete process.env[name]
  }
})
