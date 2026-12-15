// Behaviour of the core that used to be fixed in code and is now a setting. Each test sets a
// value other than the default and checks that the assistant follows it, where a setting
// that was read in one place and ignored in another would go unnoticed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Assistant } from '../src/assistant.ts'
import { fromZoned, HOUR, MINUTE } from '../src/clock.ts'
import { checkConfig } from '../src/config.ts'
import type { MessageRow } from '../src/store.ts'
import { careful, TZ, until, world } from './support.ts'

const off = (...names: string[]) => Object.fromEntries(names.map((name) => [name, { enabled: false }]))
const noRoutines = off('heartbeat', 'morning', 'sweep', 'reflection', 'improve') as never
const notes = (w: { assistant: Assistant }) => w.assistant.store.recentMessages(50).filter((m: MessageRow) => m.role === 'note').map((m) => m.text)

test('limits.crashesBeforeGivingUp: work cut off by a crash that often is given up on', async () => {
  const w = world(() => 'x', { config: { limits: { crashesBeforeGivingUp: 1 } } })
  const id = w.assistant.store.enqueue('chat', 'chat', { text: 'convert the big archive' })
  w.assistant.store.run("UPDATE events SET status='running' WHERE id=?", id)
  await w.assistant.start({ tickSeconds: 3600 })
  await w.assistant.settle()
  assert.equal(w.assistant.store.event(id)!.status, 'failed')
  assert.match(notes(w).join('\n'), /cut it off 1 times while it was running: Your message: "convert the big archive"/)
  await w.assistant.stop(0)
  // The default stays three.
  assert.equal(world(() => 'x').assistant.store.recover().failed.length, 0)
})

test('limits.noesInARow: the turn stops asking after that many noes', async () => {
  const seen: string[] = []
  const w = world(
    async ({ use }) => {
      for (const name of ['a', 'b']) seen.push((await use('bash', { command: `rm ${name}.txt` })).text)
      return 'Stopped.'
    },
    { config: { limits: { approvalWaitSeconds: 5, noesInARow: 1 } }, policy: careful() },
  )
  w.assistant.receive('clean up')
  await until(() => w.assistant.cards()[0]?.id === 1, 'the first card')
  w.assistant.decide(1, 'decline')
  await w.assistant.settle()
  assert.match(seen[1]!, /said no once in a row/)
  assert.equal(w.assistant.store.all('SELECT id FROM approvals').length, 1)
})

test('limits.backgroundFailuresBeforePause and pauseAfterFailuresMinutes: how soon and how long routines pause after failures', async () => {
  const w = world(
    () => {
      throw Error('the disk is gone')
    },
    { config: { routines: noRoutines, limits: { backgroundFailuresBeforePause: 1, pauseAfterFailuresMinutes: 10 } } },
  )
  w.assistant.store.enqueue('job', 'background', { title: 'backup', prompt: 'backup' })
  await w.assistant.settle()
  assert.equal(+w.assistant.store.kv('routines:paused-until')!, w.clock.now() + 10 * MINUTE)
  assert.match(w.assistant.store.activity(20).map((a) => a.text).join('\n'), /1 background failures in a row: routines are paused for 10 minutes\./)
})

test('limits.questionExpiryHours and pitches.expiryDays: unanswered questions and ideas are withdrawn after their own time', async () => {
  const w = world(
    async ({ use }) => {
      await use('ask_owner', { question: 'Tea or coffee?' })
      await use('pitch', { title: 'Tidy the downloads', why: 'It is full', plan: 'Sort it' })
      return 'Asked.'
    },
    { config: { routines: noRoutines, limits: { questionExpiryHours: 1 }, pitches: { expiryDays: 2 } } },
  )
  w.assistant.receive('anything?')
  await w.assistant.settle()
  const status = (table: string) => w.assistant.store.get<{ status: string }>(`SELECT status FROM ${table} WHERE id=1`)!.status
  w.clock.advance(61 * MINUTE)
  w.assistant.tick()
  assert.equal(status('questions'), 'expired')
  assert.equal(status('pitches'), 'proposed')
  w.clock.advance(2 * 24 * HOUR)
  w.assistant.tick()
  assert.equal(status('pitches'), 'expired')
})

test('chat.dayStartsAt: a late night stays in the evening\'s conversation', async () => {
  const late = fromZoned({ y: 2026, mo: 12, d: 14, h: 23, mi: 0 }, TZ)
  for (const [dayStartsAt, same] of [['04:00', true], ['00:00', false]] as const) {
    const w = world(() => 'ok', { at: late, config: { chat: { dayStartsAt } } })
    w.assistant.receive('first')
    await w.assistant.settle()
    w.clock.advance(2 * HOUR) // 01:00
    w.assistant.receive('second')
    await w.assistant.settle()
    assert.equal(w.engine.requests[1]!.session === 'scripted-session', same, dayStartsAt)
  }
  assert.match(checkConfig({ chat: { dayStartsAt: '4am' } }).join(' '), /chat\.dayStartsAt/)
})

test('prompt.recentMessages and prompt.messageChars: how much of the conversation a new one is shown', async () => {
  const w = world(() => 'ok', { config: { prompt: { recentMessages: 3, messageChars: 100 } } })
  for (const text of ['one', 'two', `three ${'x'.repeat(300)}`]) {
    w.assistant.receive(text)
    await w.assistant.settle()
    w.assistant.newConversation('chat')
  }
  w.assistant.receive('four')
  await w.assistant.settle()
  const prompt = w.engine.requests.at(-1)!.prompt
  assert.match(prompt, /The conversation so far/)
  // The three latest: the long message (cut), the answer to it, and the new message itself.
  assert.doesNotMatch(prompt, /Sam: (one|two)\b/)
  assert.match(prompt, /Sam: three x+\n…\(cut at 100 characters/)
})

test('limits.shortestRepeatMinutes: how often a schedule the assistant sets for itself may repeat', async () => {
  const answers: string[] = []
  const w = world(
    async ({ use }) => {
      answers.push((await use('schedule', { title: 'often', prompt: 'x', every_minutes: 10 })).text)
      answers.push((await use('schedule', { title: 'enough', prompt: 'x', every_minutes: 30 })).text)
      return 'ok'
    },
    { config: { limits: { shortestRepeatMinutes: 30 } } },
  )
  w.assistant.receive('check things often')
  await w.assistant.settle()
  assert.match(answers[0]!, /every_minutes must be 30 or more/)
  assert.match(answers[1]!, /Scheduled #1/)
})
