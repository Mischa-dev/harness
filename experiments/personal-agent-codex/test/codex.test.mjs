import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { provider, quarantine } from '../harness.mjs'
import { profile, fixture, call, say, reply } from './fixture.mjs'

const idle = () => reply(say('PASS'))
const toolNames = (req) => req.body.tools.map((t) => t.name)
const result = (body) => body.input.filter((i) => i.type === 'function_call_output').at(-1).output

test('provider is opt-in, proxy-only, bounded, and will not invent prices', () => {
  const p = { ...profile, baseUrl: 'http://127.0.0.1:8080/v1/' }
  assert.equal(provider(p).url, 'http://127.0.0.1:8080/v1/responses')
  assert.equal(provider({ ...p, capabilities: { maxTokens: 9999 } }).model.maxTokens, 1800)
  for (const override of [
    { provider: 'compatible' },
    { provider: 'openai' },
    { model: 'CHOOSE_RESPONSES_MODEL' },
    { model: '' },
    { baseUrl: 'https://example.org/v1' },
    { baseUrl: 'http://localhost:8080/?other' },
    { baseUrl: 'https://example@127.0.0.1/' },
    { dailyUSD: 5 },
    { capabilities: { maxTokens: -1 } },
  ])
    assert.throws(() => provider({ ...p, ...override }))
})

test('real Codex uses Rust-gated tools, then re-enters a tool-free reader for a file', async (t) => {
  const { a, trace } = await fixture(
    t,
    (body, i) => {
      if (i === 1)
        return reply(call('write_file', { name: 'example.txt', text: 'draft for review' }))
      if (i === 2) return reply(call('read_file', { id: JSON.parse(result(body)).file }, '2'))
      if (i === 3) return reply(say('["A draft is ready."]'))
      return reply(say('Ready for review.'))
    },
    { capabilities: { cost: { input: 2, output: 5, cacheRead: 1 } } },
  )
  const progress = []
  a.db.say('private', 'user', 'synthetic-private-marker')
  const answer = await a.chat('Create the file, then read it.', {
    progress: (name) => progress.push(name),
  })
  assert.equal(answer, 'Ready for review.')
  assert.equal(trace.length, 4)
  assert.deepEqual(progress, ['write_file', 'read_file'])
  assert.ok(toolNames(trace[0]).includes('harness_write_file'))
  assert.ok(toolNames(trace[0]).every((name) => name.startsWith('harness_')))
  assert.equal(a.file(JSON.parse(result(trace[1].body)).file).toString(), 'draft for review')
  assert.match(trace[0].body.instructions, /synthetic-private-marker/)
  assert.deepEqual(trace[2].body.tools, [])
  assert.match(trace[2].body.instructions, /isolated reader/)
  assert.doesNotMatch(JSON.stringify(trace[2].body), /synthetic-private-marker/)
  assert.equal(trace[2].body.input.length, 1)
  assert.match(trace[2].body.input[0].content[0].text, /draft for review/)
  assert.deepEqual(JSON.parse(result(trace[3].body)), {
    source: 'read_file',
    verified: false,
    claims: ['A draft is ready.'],
  })
  assert.equal(trace[3].body.input.filter((i) => i.type === 'function_call').length, 2)
  for (const { body, path, headers } of trace) {
    assert.equal(path, '/v1/responses')
    assert.equal(body.store, false)
    assert.equal(body.stream, false)
    assert.equal(body.parallel_tool_calls, false)
    assert.equal(body.max_output_tokens, 1800)
    assert.equal(headers.authorization, 'Bearer local-proxy')
    assert.doesNotMatch(
      JSON.stringify(body),
      /client_metadata|prompt_cache_key|<environment_context>|<skills_instructions>/,
    )
  }
  const usage = a.db.one('SELECT * FROM usage')
  assert.equal(usage.calls, 4)
  assert.equal(usage.tokens, 240)
  assert.equal(usage.cost, (4 * 170) / 1_000_000)
  assert.equal(a.db.all("SELECT * FROM chat WHERE role='assistant'").length, 1)
})

test('isolated vision receives the image; normal chat receives only structured claims', async (t) => {
  const { a, trace } = await fixture(
    t,
    (_, i) => reply(say(i === 1 ? '["A small red dot"]' : 'A dot.')),
    { capabilities: { input: ['text', 'image'] } },
  )
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRz8AAAAASUVORK5CYII=',
    'base64',
  )
  await a.chat('Describe this.', { files: [a.saveFile('dot.png', png)] })
  assert.equal(trace.length, 2)
  assert.deepEqual(toolNames(trace[0]), [])
  assert.equal(
    trace[0].body.input[0].content[1].image_url,
    'data:image/png;base64,' + png.toString('base64'),
  )
  assert.match(trace[1].body.instructions, /A small red dot/)
  assert.doesNotMatch(JSON.stringify(trace[1].body), /image_url|base64|iVBORw0/)
})

test('a reader cannot turn untrusted input into a tool dispatch or malformed claims', async (t) => {
  const { a, trace } = await fixture(t, (_, i) =>
    i === 1
      ? reply(call('write_file', { name: 'draft', text: 'x' }))
      : reply(say('{"claims":["not an array"]}')),
  )
  const options = {
    engine: a.engine,
    config: a.c,
    store: a.db,
    signal: AbortSignal.timeout(15000),
    job: 'read',
  }
  await assert.rejects(quarantine('fixture', 'untrusted sample', options), /Model turn incomplete/)
  await assert.rejects(quarantine('fixture', 'untrusted sample', options), /Invalid claims/)
  assert.equal(trace.length, 2)
  assert.deepEqual(readdirSync(a.dir), [])
})

test('project turns have exactly their project tools and no private memories', async (t) => {
  const { a, trace } = await fixture(t, () =>
    reply(call('remember', { name: 'x', quote: 'not a request' })),
  )
  a.aw = { c: { projects: { LAB: 'lab-id' } } }
  a.db.say('private', 'user', 'synthetic-private-marker')
  await assert.rejects(a.chat('Review the project.', { scope: 'LAB' }), /Model turn incomplete/)
  assert.deepEqual(toolNames(trace[0]), ['harness_project_memory', 'harness_tasks', 'harness_task'])
  assert.doesNotMatch(JSON.stringify(trace[0].body), /synthetic-private-marker/)
  assert.equal(a.db.all('SELECT * FROM notes').length, 0)
})

test('Rust policy blocks a protected filename; the caller sees only a safe failure', async (t) => {
  const { a, trace } = await fixture(t, (_, i) =>
    i === 1
      ? reply(call('write_file', { name: '.env', text: 'fixture' }))
      : reply(say('It was blocked.')),
  )
  assert.equal(await a.chat('Try the protected fixture.'), 'It was blocked.')
  assert.match(result(trace[1].body), /Tool unavailable or blocked/)
  assert.deepEqual(readdirSync(a.dir), [])
})

test('no partial dispatch for mixed native/host output or incomplete provider responses', async (t) => {
  const file = call('write_file', { name: 'preview.txt', text: 'sample' })
  const { a, trace } = await fixture(
    t,
    (_, i) =>
      [
        reply(file, { type: 'function_call', name: 'view_image', call_id: 'c2', arguments: '{}' }),
        { ...reply(file), status: 'incomplete' },
        { ...reply(file), usage: null },
        reply(file, file),
      ][i - 1],
  )
  for (let i = 0; i < 4; i++) await assert.rejects(a.chat('sample'), /Model turn incomplete/)
  assert.deepEqual(readdirSync(a.dir), [])
  assert.equal(trace.length, 4)
  assert.equal(a.db.one('SELECT count(*) n FROM chat').n, 0)
})

test('profile quotas reserve each model round and apply to background and reader calls', async (t) => {
  const { a, trace } = await fixture(t, () => reply(call('responsibilities')), {
    chatCalls: 1,
    backgroundCalls: 0,
  })
  await assert.rejects(a.chat('look up jobs'), /Daily call budget/)
  await assert.rejects(a.run('background', { background: true }), /Daily call budget/)
  assert.equal(trace.length, 1)
  assert.equal(a.db.one('SELECT calls FROM usage').calls, 1)
  assert.equal(a.db.all('SELECT * FROM usage').length, 1)
})

test('a background review uses its own smaller toolset, lane and token budget', async (t) => {
  const { a, trace } = await fixture(t, idle, { dailyTokens: 60 })
  assert.equal(await a.run('monitor fixture', { background: true }), 'PASS')
  assert.equal(a.db.one('SELECT lane FROM usage').lane, 'background')
  for (const action of ['harness_delegate', 'harness_schedule', 'harness_remember'])
    assert.ok(!toolNames(trace[0]).includes(action))
  await assert.rejects(a.chat('quick question'), /Daily call budget/)
  assert.equal(trace.length, 1)
})

test(
  'stop terminates a stalled Codex turn without an answer, then another turn works',
  { timeout: 20000 },
  async (t) => {
    const ready = Promise.withResolvers()
    const { a, trace } = await fixture(t, (_, i) => {
      if (i === 1) {
        ready.resolve()
        return
      }
      return idle()
    })
    const running = a.chat('wait', { id: 'stop-me' })
    await ready.promise
    a.controllers.get('stop-me').abort()
    await assert.rejects(running, { name: 'AbortError' })
    assert.equal(a.controllers.size, 0)
    assert.equal(a.db.all('SELECT * FROM chat').length, 0)
    assert.equal(await a.chat('restart'), 'PASS')
    assert.equal(trace.length, 2)
  },
)

test('opaque reasoning survives the Codex tool round without sending prior response IDs', async (t) => {
  const { a, trace } = await fixture(t, (_, n) =>
    n === 1
      ? reply(
          { type: 'reasoning', id: 'rs_local', summary: [], encrypted_content: 'opaque-fixture' },
          call('responsibilities'),
        )
      : reply(say('No pending jobs.')),
  )
  assert.equal(await a.chat('Check my queue.'), 'No pending jobs.')
  assert.equal(
    trace[1].body.input.find((i) => i.type === 'reasoning')?.encrypted_content,
    'opaque-fixture',
  )
  assert.equal(trace[1].body.previous_response_id, undefined)
})

test('a proxy redirect cannot forward the question or consume an extra round', async (t) => {
  const { a, trace } = await fixture(t, (_, i, res) => {
    if (i === 1) res.writeHead(307, { Location: '/different' }).end()
    else return idle()
  })
  await assert.rejects(a.chat('Synthetic sample'), /Model turn incomplete/)
  assert.equal(trace.length, 1)
  assert.equal(a.db.one('SELECT calls FROM usage').calls, 1)
})

test('per-turn limits stop a tool loop before the next model request', async (t) => {
  const { a, trace } = await fixture(t, (_, round) =>
    reply(call('responsibilities', {}, String(round))),
  )
  await assert.rejects(a.run('Check jobs', { background: true }), /Turn limit reached/)
  assert.equal(trace.length, 6)
  assert.equal(a.db.one('SELECT calls FROM usage').calls, 6)
})
