// The real Pi agent loop with a scripted model provider: Pi's own tools really run, in a
// throwaway folder, and every call still has to pass the gate. No network, no login.

import assert from 'node:assert/strict'
import { chmodSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { Assistant } from '../src/assistant.ts'
import { fakeClock } from '../src/clock.ts'
import { PiEngine } from '../src/engine-pi.ts'
import { loadConfig } from '../src/config.ts'
import { careful, makeHome, MORNING, until } from './support.ts'

function piWorld(waitSeconds = 0, policy = {}) {
  const faux = fauxProvider()
  const model = faux.getModel()
  const paths = makeHome({ limits: { approvalWaitSeconds: waitSeconds }, profiles: { main: { use: 'pi', model: `${model.provider}/${model.id}` } }, sandbox: { mode: 'off' } }, policy)
  const engine = new PiEngine(
    { paths, config: loadConfig(paths) },
    { providers: [faux.provider], runtime: { authPath: join(paths.private, 'test-auth.json'), modelsPath: join(paths.private, 'test-models.json') } },
  )
  const assistant = new Assistant({ paths, clock: fakeClock(MORNING), engines: { '*': engine } })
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
  assert.ok(assistant.conversation('chat')?.endsWith('.jsonl'))
})

test('Pi waits at the gate for the owner, runs on yes, and does not run on no', async () => {
  const { paths, faux, assistant } = piWorld(5, careful()) // the wall that asks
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

test('Pi\'s write and edit tools replace a memory file whole, so a kill halfway never leaves half a file', async () => {
  const { paths, faux, assistant } = piWorld()
  const file = join(paths.state, 'MEMORY.md')
  chmodSync(file, 0o640)
  const before = statSync(file).ino
  let afterWrite = 0
  faux.setResponses([
    calls(fauxToolCall('write', { path: file, content: '# Memory\n\n- Sam prefers trains.\n' })),
    () => {
      afterWrite = statSync(file).ino
      return calls(fauxToolCall('edit', { path: file, edits: [{ oldText: 'trains', newText: 'night trains' }] }))
    },
    fauxAssistantMessage('Noted.'),
  ])
  assistant.receive('remember that I prefer trains')
  await assistant.settle()
  assert.deepEqual(replies(assistant), ['Noted.'])
  assert.equal(readFileSync(file, 'utf8'), '# Memory\n\n- Sam prefers night trains.\n')
  // A new file took the old one's place each time (written beside it, then renamed), with the same permissions.
  assert.notEqual(afterWrite, before)
  assert.notEqual(statSync(file).ino, afterWrite)
  assert.equal(statSync(file).mode & 0o777, 0o640)
  assert.deepEqual(readdirSync(paths.state).filter((name) => name.endsWith('.tmp')), [])
})
