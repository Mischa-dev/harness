// The limits on work nobody asked for, checked when the work is about to run and not only
// when it is queued; the ceiling on all turns; and the pause when the owner is away.

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { Assistant } from '../src/assistant.ts'
import { DAY, fromZoned, MINUTE } from '../src/clock.ts'
import { ScriptedEngine } from '../src/engine.ts'
import { makeHome, TZ, until, world } from './support.ts'

const off = (...names: string[]) => Object.fromEntries(names.map((name) => [name, { enabled: false }]))
const noRoutines = off('heartbeat', 'morning', 'sweep', 'reflection', 'improve')
const texts = (w: { assistant: Assistant }, role = 'assistant') => w.assistant.store.recentMessages(80).filter((m) => m.role === role).map((m) => m.text)
const logged = (w: { assistant: Assistant }, kind: string) => w.assistant.store.activity(400).filter((a) => a.kind === kind).map((a) => a.text)
const statusOf = (w: { assistant: Assistant }, kind: string) => w.assistant.store.all<{ status: string }>('SELECT status FROM events WHERE kind=? ORDER BY id', kind).map((e) => e.status)

test('fifty webhooks at once do not get fifty turns: the limit is checked again when each is about to run', async () => {
  const w = world(() => 'looked', { config: { routines: noRoutines as never, limits: { unaskedTurnsPerDay: 3 } } })
  const taken = Array.from({ length: 50 }, (_x, i) => w.assistant.hook('ci', `build ${i} passed`)).filter((id) => id !== undefined)
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 3)
  assert.equal(taken.length, 3) // the door counts what is already waiting
  // Even events that got past the door (put in the queue directly here) are stopped before a turn.
  for (let i = 0; i < 5; i++) w.assistant.enqueue('hook', 'background', { name: 'ci', text: `late ${i}` })
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 3)
  assert.equal(statusOf(w, 'hook').filter((s) => s === 'cancelled').length, 5)
  assert.equal(logged(w, 'skipped').filter((t) => /Hook "ci".*limit/.test(t)).length, 52)
  // The owner hears about it once, not once per event.
  assert.equal(texts(w).filter((t) => /limit/.test(t)).length, 1)
  assert.match(texts(w).find((t) => /limit/.test(t))!, /today's limit for unasked background work is reached/)
})

test('schedules, tasks and ideas count as unasked work too; what the owner asked for does not', async () => {
  const w = world(async ({ request }) => (/has come due: "(.+?)"/.exec(request.prompt) ?? /as a worker: "(.+?)"/.exec(request.prompt) ?? ['', 'other'])[1]!, {
    config: { routines: noRoutines as never, limits: { unaskedTurnsPerDay: 2 } },
  })
  for (const n of [1, 2, 3, 4]) w.assistant.store.enqueue('job', 'background', { title: `reminder ${n}`, prompt: 'Remind Sam.' })
  w.assistant.tick()
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 2)
  // A schedule may be a reminder the owner set: it is never dropped. It waits for the limit to lift.
  assert.deepEqual(statusOf(w, 'job'), ['done', 'done', 'queued', 'queued'])
  assert.equal(logged(w, 'waiting').length, 2)
  assert.equal(w.assistant.store.kv('unasked:2026-12-14'), '2')
  // Work the owner asked for is neither counted nor held.
  w.assistant.enqueue('task', 'worker', { title: 'from the chat', prompt: 'p', asked: true })
  await w.assistant.settle()
  assert.deepEqual(statusOf(w, 'task'), ['done'])
  assert.equal(w.assistant.store.kv('unasked:2026-12-14'), '2')
  // The next day the held schedules run.
  w.clock.set(fromZoned({ y: 2026, mo: 12, d: 15, h: 9, mi: 0 }, TZ))
  w.assistant.tick()
  await w.assistant.settle()
  assert.deepEqual(statusOf(w, 'job'), ['done', 'done', 'done', 'done'])
  // That used the new day's allowance, so a task an unasked turn hands on now waits too.
  w.assistant.enqueue('task', 'worker', { title: 'from a routine', prompt: 'p' })
  await w.assistant.settle()
  assert.deepEqual(statusOf(w, 'task'), ['done', 'queued'])
  // Raising the limit lets it run at the next tick, without waiting another day.
  writeFileSync(w.paths.config, JSON.stringify({ name: 'Nyx', owner: 'Sam', timezone: TZ, routines: noRoutines, limits: { unaskedTurnsPerDay: 10, approvalWaitSeconds: 0 } }))
  w.assistant.tick()
  await w.assistant.settle()
  assert.deepEqual(statusOf(w, 'task'), ['done', 'done'])
})

test('a schedule cannot fire more often than every five minutes, however it is written', async () => {
  const outcomes: { ok: boolean; text: string }[] = []
  const w = world(async ({ use }) => {
    outcomes.push(await use('schedule', { title: 'every minute', prompt: 'x', cron: '* * * * *' }))
    outcomes.push(await use('schedule', { title: 'twice close together', prompt: 'x', cron: '0,2 9 * * *' }))
    outcomes.push(await use('schedule', { title: 'every five', prompt: 'x', cron: '*/5 * * * *' }))
    outcomes.push(await use('schedule', { title: 'not a cron line', prompt: 'x', cron: '15 8 * *' }))
    return 'done'
  })
  w.assistant.receive('schedule things')
  await w.assistant.settle()
  assert.deepEqual(outcomes.map((o) => o.ok), [false, false, true, false])
  assert.match(outcomes[0]!.text, /5 minutes/)
  assert.deepEqual(w.assistant.store.jobs().map((j) => j.title), ['every five'])
})

test('token limits stop unasked work where the provider reports no cost', async () => {
  const engine = new ScriptedEngine(() => 'ok')
  const run = engine.run.bind(engine)
  engine.run = async (request) => ({ ...(await run(request)), cost: 0, tokens: 1000 })
  const paths = makeHome({ routines: noRoutines as never, limits: { dailyCost: 1, dailyTokens: 1500 } })
  const w = world(() => 'ok', { paths })
  const assistant = new Assistant({ paths, clock: w.clock, engines: { '*': engine } })
  assert.ok(assistant.hook('a', 'x'))
  await assistant.settle()
  assert.ok(assistant.hook('b', 'x'))
  await assistant.settle()
  assert.equal(assistant.hook('c', 'x'), undefined) // 2000 tokens used, the limit is 1500, and the cost limit never saw a cent
  assert.match(assistant.overBudget()!, /today's token limit \(1500\) is reached/)
  assistant.receive('still answer me')
  await assistant.settle()
  assert.equal(assistant.store.recentMessages(1)[0]!.text, 'ok')
  // The month has its own limit.
  assistant.config.limits.dailyTokens = 0
  assistant.config.limits.monthlyTokens = 2500
  assert.match(assistant.overBudget()!, /this month's token limit \(2500\) is reached/)
})

test('there is a ceiling on all turns in a day, of any kind, and the owner is told plainly when it stops their message', async () => {
  const w = world(() => 'ok', { config: { routines: noRoutines as never, limits: { dailyTurns: 3 } } })
  for (const n of [1, 2, 3, 4]) {
    w.assistant.receive(`message ${n}`)
    await w.assistant.settle()
  }
  assert.equal(w.engine.requests.length, 3)
  assert.deepEqual(texts(w), ['ok', 'ok', 'ok'])
  assert.match(texts(w, 'note').at(-1)!, /ceiling of 3 turns/)
  assert.equal(w.assistant.store.event(4)!.status, 'failed')
  // Work the owner asked for in another lane waits; nothing is lost.
  w.assistant.enqueue('task', 'worker', { title: 'asked', prompt: 'p', asked: true })
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 3)
  assert.deepEqual(statusOf(w, 'task'), ['queued'])
  w.clock.advance(DAY)
  w.assistant.tick()
  await w.assistant.settle()
  assert.deepEqual(statusOf(w, 'task'), ['done'])
})

test('an event that triage leaves alone does not use up the day\'s allowance, and a triage that fails lets the event through', async () => {
  let broken = false
  const w = world(
    ({ request }) => {
      if (request.lane !== 'review') return 'looked into it'
      if (broken) throw Error('503 the triage model is down')
      return /failed/.test(request.prompt) ? 'ACT: a failed deploy' : 'IGNORE: routine success'
    },
    { config: { routines: noRoutines as never, limits: { unaskedTurnsPerDay: 1 }, profiles: { main: { use: 'pi' }, tiny: { use: 'pi' } }, triage: { profile: 'tiny' } } },
  )
  for (const n of [1, 2, 3]) {
    assert.ok(w.assistant.hook('ci', `deploy ${n} succeeded`))
    await w.assistant.settle()
  }
  assert.equal(w.assistant.store.kv('unasked:2026-12-14'), undefined)
  broken = true
  assert.ok(w.assistant.hook('ci', 'deploy 4 failed on main'))
  await w.assistant.settle()
  assert.equal(w.engine.requests.filter((r) => r.lane === 'background').length, 1)
  assert.match(w.engine.requests.at(-1)!.prompt, /deploy 4 failed/)
  assert.ok(logged(w, 'error').some((t) => /triage/i.test(t) && /503/.test(t)))
  assert.equal(w.assistant.store.event(4)!.status, 'done')
  assert.equal(w.assistant.store.kv('unasked:2026-12-14'), '1')
})

test('when the owner has been silent for a week the routines pause, and the owner is told once and resumes with one command', async () => {
  // The chief of staff's own timers are off here: this test counts the turns of one routine.
  const w = world(() => 'ok', { config: { quietHours: null, settings: { chief: { enabled: false } }, routines: { ...noRoutines, check: { prompt: 'heartbeat.md', everyMinutes: 60, when: 'always' } } } as never })
  const hour = async () => {
    w.clock.advance(61 * MINUTE)
    w.assistant.tick()
    await w.assistant.settle()
  }
  w.assistant.tick()
  await hour()
  assert.equal(w.engine.requests.length, 1)
  w.clock.advance(7 * DAY)
  await hour()
  await hour()
  assert.equal(w.engine.requests.length, 1) // nobody home: no more routine turns
  assert.equal(logged(w, 'paused').filter((t) => /7 days/.test(t)).length, 1)
  // A routine the owner runs by hand still runs, and a schedule still comes due.
  assert.equal(w.assistant.snapshot().away, true)
  w.assistant.receive('I am back')
  await w.assistant.settle()
  const told = texts(w, 'note').filter((t) => /\/resume/.test(t))
  assert.equal(told.length, 1)
  await hour()
  assert.equal(w.engine.requests.length, 2) // only the chat turn: writing did not resume them by itself
  w.assistant.receive('second message')
  await w.assistant.settle()
  assert.equal(texts(w, 'note').filter((t) => /\/resume/.test(t)).length, 1) // told once
  assert.equal(w.assistant.receive('/resume').how, 'command')
  await until(() => texts(w, 'note').some((t) => /Routines are running again/.test(t)), 'the answer to /resume')
  await hour()
  assert.equal(w.engine.requests.filter((r) => r.lane === 'background').length, 2)
  assert.equal(w.assistant.snapshot().away, false)
  // 0 switches the pause off.
  const never = world(() => 'ok', { config: { quietHours: null, limits: { pauseAfterAbsentDays: 0 }, settings: { chief: { enabled: false } }, routines: { ...noRoutines, check: { prompt: 'heartbeat.md', everyMinutes: 60, when: 'always' } } } as never })
  never.assistant.tick()
  never.clock.advance(30 * DAY)
  never.assistant.tick()
  await never.assistant.settle()
  assert.equal(never.engine.requests.length, 1)
})
