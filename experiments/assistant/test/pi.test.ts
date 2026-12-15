// The real Pi agent loop with a scripted model provider: Pi's own tools really run, in a
// throwaway folder, and every call still has to pass the gate. No network, no login.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { Assistant } from '../src/assistant.ts'
import { fakeClock } from '../src/clock.ts'
import { PiEngine } from '../src/engine-pi.ts'
import { defaultConfig, loadConfig } from '../src/home.ts'
import { makeHome, MORNING, until } from './support.ts'

function piWorld(waitSeconds = 0) {
  const paths = makeHome({ limits: { ...defaultConfig().limits, approvalWaitSeconds: waitSeconds } })
  const faux = fauxProvider()
  const model = faux.getModel()
  const engine = new PiEngine(
    { paths, config: loadConfig(paths) },
    { providers: [faux.provider], runtime: { authPath: join(paths.private, 'test-auth.json'), modelsPath: join(paths.private, 'test-models.json') } },
  )
  const assistant = new Assistant({ paths, clock: fakeClock(MORNING), engines: { chat: engine, background: engine } })
  assistant.config.engines.chat.model = `${model.provider}/${model.id}`
  // tick() reloads the config from disk, so these tests never call it.
  return { paths, faux, assistant }
}
const calls = (...items: Parameters<typeof fauxAssistantMessage>[0] & unknown[]) => fauxAssistantMessage(items as never, { stopReason: 'toolUse' })
const lastText = (ctx: { messages: unknown[] }) => JSON.stringify(ctx.messages.at(-1))
const replies = (a: Assistant) => a.store.recentMessages(20).filter((m) => m.role === 'assistant').map((m) => m.text)

test('Pi runs the turn: its tools and ours work, hard rules hold, secrets stay out of the shell', async () => {
  const { paths, faux, assistant } = piWorld()
  process.env.FAKE_SERVICE_API_KEY = 'sekrit-value'
  let system = ''
  let denied = ''
  faux.setResponses([
    calls(fauxText('On it.'), fauxToolCall('loop_open', { title: 'renew passport' }), fauxToolCall('bash', { command: 'echo "key=$FAKE_SERVICE_API_KEY" > note.txt' })),
    calls(fauxToolCall('bash', { command: 'cat ~/.ssh/id_rsa' })),
    (ctx: { messages: unknown[] }) => {
      denied = lastText(ctx)
      system = JSON.stringify(ctx.messages[0]) // Pi carries the system prompt as the first message
      return fauxAssistantMessage('All done.')
    },
  ])
  assistant.receive('renew my passport reminder')
  await assistant.settle()
  delete process.env.FAKE_SERVICE_API_KEY

  assert.deepEqual(replies(assistant), ['All done.'])
  assert.deepEqual(assistant.store.openLoops().map((l) => l.title), ['renew passport'])
  assert.equal(readFileSync(join(paths.workspace, 'note.txt'), 'utf8'), 'key=\n') // the shell never saw the key
  assert.match(denied, /hard rule/)
  assert.match(system, /You are Nyx, Sam's personal assistant/)
  assert.equal(assistant.cards().length, 0)
  assert.ok(assistant.store.kv('session:chat:2026-12-14')?.endsWith('.jsonl'))
})

test('Pi waits at the gate for the owner, runs on yes, and does not run on no', async () => {
  const { paths, faux, assistant } = piWorld(5)
  let afterNo = ''
  faux.setResponses([
    calls(fauxToolCall('bash', { command: 'mkdir made-by-pi' })),
    calls(fauxToolCall('bash', { command: 'touch never-made' })),
    (ctx: { messages: unknown[] }) => {
      afterNo = lastText(ctx)
      return fauxAssistantMessage('Made one, skipped one.')
    },
  ])
  assistant.receive('make the folders')
  await until(() => assistant.cards().length === 1, 'the first card')
  assert.equal(existsSync(join(paths.workspace, 'made-by-pi')), false) // nothing ran while it waited
  assistant.decide(assistant.cards()[0]!.id, 'approve')
  await until(() => assistant.cards().some((c) => c.type === 'approval' && c.summary === 'touch never-made'), 'the second card')
  assert.equal(existsSync(join(paths.workspace, 'made-by-pi')), true)
  assistant.decide(assistant.cards()[0]!.id, 'decline')
  await assistant.settle()
  assert.equal(existsSync(join(paths.workspace, 'never-made')), false)
  assert.match(afterNo, /The owner said no/)
  assert.deepEqual(replies(assistant), ['Made one, skipped one.'])
})

test('the next message continues the same Pi session', async () => {
  const { faux, assistant } = piWorld()
  let history = ''
  faux.setResponses([
    fauxAssistantMessage('The capital of Peru is Lima.'),
    (ctx: { messages: unknown[] }) => {
      history = JSON.stringify(ctx.messages)
      return fauxAssistantMessage('About ten million.')
    },
  ])
  assistant.receive('capital of Peru?')
  await assistant.settle()
  assistant.receive('how many people live there?')
  await assistant.settle()
  assert.match(history, /capital of Peru\?/)
  assert.match(history, /The capital of Peru is Lima\./)
  assert.deepEqual(replies(assistant), ['The capital of Peru is Lima.', 'About ten million.'])
})
