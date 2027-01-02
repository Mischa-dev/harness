// Missions: goals worked on over days, one turn at a time. Each test runs a mission with the
// scripted model and moves the clock by hand, so days pass in a moment. What a bug here would
// cost silently: a mission that never wakes again, one that wakes in a loop and spends all day,
// one that forgets its plan after a restart, one that keeps failing without anyone hearing.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, HOUR, MINUTE, localDay } from '../src/clock.ts'
import { updateConfigFile } from '../src/home.ts'
import type { ScriptApi } from '../src/engine.ts'
import { describe } from '../src/missions/run.ts'
import { getMission, milestonesOf, recentLog } from '../src/missions/store.ts'
import { commandFor, findRoute } from '../src/registry.ts'
import { world, type Settings, type World } from './support.ts'

/** No routines: only the mission's own turns run when the clock moves. */
const QUIET: Settings = {
  routines: Object.fromEntries(['heartbeat', 'morning', 'sweep', 'reflection', 'improve'].map((name) => [name, { enabled: false }])) as Settings['routines'],
}
const settings = (missions: Record<string, unknown> = {}, more: Settings = {}): Settings => ({ ...QUIET, ...more, settings: { missions } })

const START = { goal: 'Find a dentist near the office who takes new patients', why: 'The old one retired.', done_when: 'An appointment is booked.' }
const PLAN = [
  { title: 'Find candidates', steps: ['Search the area', 'Check reviews'], check: 'Three names with phone numbers' },
  { title: 'Book', steps: ['Call the best one'], check: 'A date in the calendar' },
]

const isMission = (api: ScriptApi) => /You are working on mission #/.test(api.request.prompt)
const isChat = (api: ScriptApi) => /Sam says:/.test(api.request.prompt)
/** The text after "Sam says:" in a chat turn. */
const said = (api: ScriptApi) => /Sam says:\n\n(.*)/.exec(api.request.prompt)?.[1] ?? ''

async function use(api: ScriptApi, tool: string, input: unknown) {
  const out = await api.use(tool, input)
  assert.ok(out.ok, `${tool} failed: ${out.text}`)
  return out.text
}

/** Move the clock, let the timer run, and wait until nothing is left to do. */
async function pass(w: World, ms: number) {
  w.clock.advance(ms)
  w.assistant.tick()
  await w.assistant.settle()
}

const missionTurns = (w: World) => w.engine.requests.filter((r) => /You are working on mission #/.test(r.prompt))
const told = (w: World, pattern: RegExp) => w.assistant.store.recentMessages(200).filter((m) => m.role !== 'user' && pattern.test(m.text))

test('a mission is planned, worked on over several days, survives a restart and ends with the owner told', async () => {
  let step = 0
  const script = async (api: ScriptApi) => {
    if (isChat(api) && /dentist/.test(said(api))) return await use(api, 'mission_start', START)
    if (!isMission(api)) return 'ok'
    step++
    if (/Plan: none yet/.test(api.request.prompt)) {
      await use(api, 'mission_plan', { id: 1, milestones: PLAN })
      return await use(api, 'mission_step', { id: 1, did: 'Searched the area: five practices.', evidence: 'workspace/dentists.md', milestone: 1, next_in_hours: 24 })
    }
    if (/1\. \[doing\] Find candidates/.test(api.request.prompt)) return await use(api, 'mission_step', { id: 1, did: 'Read reviews, kept three.', milestone: 1, milestone_done: true, checkpoint: true, next_in_hours: 24 })
    if (/1\. \[done\] Find candidates/.test(api.request.prompt)) return await use(api, 'mission_done', { id: 1, summary: 'Booked Dr Lee for Thursday 9:00.' })
    return 'lost'
  }
  const w = world(script, { config: settings() })
  w.assistant.receive('Please find me a dentist, make it a mission')
  await w.assistant.settle()
  const started = getMission(w.assistant.store, 1)!
  assert.equal(started.status, 'planning')
  assert.equal(started.origin, 'owner')

  // The timer finds it due at once and runs the first step in the worker lane: the plan, then a step.
  await pass(w, 1000)
  assert.equal(missionTurns(w).length, 1)
  assert.equal(missionTurns(w)[0]!.lane, 'worker')
  let m = getMission(w.assistant.store, 1)!
  assert.equal(m.status, 'active')
  assert.deepEqual(milestonesOf(m).map((x) => x.state), ['doing', 'todo'])
  assert.ok(Math.abs(m.next_wake! - (w.clock.now() + 24 * HOUR)) < MINUTE, 'it wakes when the step said')

  // Nothing more until that time.
  await pass(w, 12 * HOUR)
  assert.equal(missionTurns(w).length, 1)

  // Day two: the second step reaches the first milestone and tells the owner.
  await pass(w, 12 * HOUR + MINUTE)
  assert.equal(missionTurns(w).length, 2)
  assert.match(missionTurns(w)[1]!.prompt, /Searched the area: five practices\. Evidence: workspace\/dentists\.md/, 'the log is in the prompt')
  assert.equal(told(w, /Mission "Find a dentist.*": Read reviews, kept three\./).length, 1)
  const when = w.clock.now()

  // The process stops cleanly; a new one starts on the same home a day later.
  await w.assistant.stop(0)
  const again = world(script, { paths: w.paths, at: when + 24 * HOUR + MINUTE })
  await again.assistant.start({ tickSeconds: 3600 })
  await again.assistant.settle()
  assert.equal(missionTurns(again).length, 1, 'the third step runs after the restart')
  assert.match(missionTurns(again)[0]!.prompt, /1\. \[done\] Find candidates/)
  m = getMission(again.assistant.store, 1)!
  assert.equal(m.status, 'done')
  assert.equal(m.next_wake, null)
  assert.equal(told(again, /Mission "Find a dentist.*" is done\. Booked Dr Lee/).length, 1)
  assert.equal(step, 3)

  // A finished mission never wakes again.
  await pass(again, 3 * DAY)
  assert.equal(missionTurns(again).length, 1)
  // Its log names the turn behind each line.
  const log = recentLog(again.assistant.store, 1, 50)
  assert.deepEqual(log.map((l) => l.kind), ['started', 'planned', 'step', 'checkpoint', 'milestone', 'done'])
  assert.ok(log.every((l) => typeof l.event === 'number'))
  await again.assistant.stop(0)
})

test('a mission waits on someone and follows up when the time comes, not before', async () => {
  const w = world(
    async (api) => {
      if (isChat(api)) return await use(api, 'mission_start', { ...START, milestones: PLAN })
      if (!isMission(api)) return 'ok'
      if (/You were waiting on Alex/.test(api.request.prompt)) return await use(api, 'mission_step', { id: 1, did: 'Alex answered: Tuesday works.', milestone: 2 })
      return await use(api, 'mission_wait', { id: 1, on: 'Alex', follow_up: 'Ask Alex again by text.', in_hours: 48 })
    },
    { config: settings() },
  )
  w.assistant.receive('Get the dentist sorted')
  await w.assistant.settle()
  await pass(w, 1000)
  let m = getMission(w.assistant.store, 1)!
  assert.equal(m.status, 'waiting')
  assert.equal(m.waiting_on, 'Alex')
  await pass(w, 24 * HOUR)
  assert.equal(missionTurns(w).length, 1, 'no follow-up while the wait runs')
  await pass(w, 24 * HOUR + MINUTE)
  assert.equal(missionTurns(w).length, 2)
  assert.match(missionTurns(w)[1]!.prompt, /You were waiting on Alex since .*, and the time to follow up has come: Ask Alex again by text\./)
  m = getMission(w.assistant.store, 1)!
  assert.equal(m.status, 'active', 'a recorded step ends the wait')
  assert.equal(m.waiting_on, null)
})

test('after three failed steps in a row a mission is blocked, the owner is told once with what it tried, and it stops waking', async () => {
  let turn = 0
  const w = world(
    async (api) => {
      if (isChat(api)) return await use(api, 'mission_start', { ...START, milestones: PLAN })
      if (!isMission(api)) return 'ok'
      turn++
      // Three ways a step fails: said by the model, a turn that breaks, and a turn that records nothing.
      if (turn === 1) return await use(api, 'mission_step', { id: 1, did: 'Called the first practice: the line was dead.', outcome: 'failed' })
      if (turn === 2) throw Error('the model could not be reached')
      return 'I looked around a bit.'
    },
    { config: settings() },
  )
  w.assistant.receive('Find a dentist')
  await w.assistant.settle()
  await pass(w, 1000)
  assert.equal(getMission(w.assistant.store, 1)!.failures, 1)
  await pass(w, 61 * MINUTE)
  assert.equal(getMission(w.assistant.store, 1)!.failures, 2)
  await pass(w, 61 * MINUTE)
  const m = getMission(w.assistant.store, 1)!
  assert.equal(m.status, 'blocked')
  assert.equal(m.next_wake, null)
  const notes = told(w, /is blocked: 3 steps in a row failed/)
  assert.equal(notes.length, 1)
  assert.match(notes[0]!.text, /the line was dead/)
  assert.match(notes[0]!.text, /The turn failed: the model could not be reached/)
  assert.match(notes[0]!.text, /without recording a step/)

  await pass(w, 2 * DAY)
  assert.equal(missionTurns(w).length, 3, 'a blocked mission does not wake')
  assert.equal(told(w, /is blocked/).length, 1, 'told once')

  // Resumed by the owner, it starts again with a clean count.
  const answer = await commandFor('mission')!.run(w.assistant, '1 resume', 'dashboard')
  assert.match(answer, /carries on/)
  assert.equal(getMission(w.assistant.store, 1)!.failures, 0)
  await pass(w, 1000)
  assert.equal(missionTurns(w).length, 4)
})

test('mission turns stay within the day\'s allowance and count as unasked work; "do the next step now" is not held back', async () => {
  const w = world(
    async (api) => {
      if (isChat(api)) return await use(api, 'mission_start', { ...START, milestones: PLAN })
      if (!isMission(api)) return 'ok'
      return await use(api, 'mission_step', { id: 1, did: 'A small step.', next_in_hours: 0 })
    },
    { config: settings({ turnsPerDay: 2, shortestGapMinutes: 10 }) },
  )
  const day = () => localDay(w.clock.now(), w.assistant.config.timezone)
  const unasked = () => +(w.assistant.store.kv(`unasked:${day()}`) ?? 0)
  w.assistant.receive('Find a dentist')
  await w.assistant.settle()
  const before = unasked()
  // It asks to wake again at once: the shortest gap holds it to every ten minutes, and the day's allowance to two.
  for (let i = 0; i < 6; i++) await pass(w, 11 * MINUTE)
  assert.equal(missionTurns(w).length, 2)
  assert.equal(unasked() - before, 2, 'each mission turn counts as unasked work')
  const m = getMission(w.assistant.store, 1)!
  assert.ok(m.next_wake! > w.clock.now() + 10 * HOUR, 'moved to tomorrow')
  assert.ok(recentLog(w.assistant.store, 1, 10).some((l) => l.kind === 'limit'))

  // The owner asks: it runs now, and is neither held back nor counted as unasked.
  const pressed = findRoute('POST', '/api/missions/1/now')!
  const answer = (await pressed.route.handler({ assistant: w.assistant, params: pressed.params } as never)) as { ok: boolean; text: string }
  assert.equal(answer.ok, true)
  await w.assistant.settle()
  assert.equal(missionTurns(w).length, 3)
  assert.equal(unasked() - before, 2)

  // The next day it carries on by itself.
  await pass(w, 14 * HOUR)
  assert.equal(missionTurns(w).length, 4)
})

test('the unasked-work limit holds mission turns back like any other unasked work', async () => {
  const w = world(
    async (api) => {
      if (isChat(api)) return await use(api, 'mission_start', { ...START, milestones: PLAN })
      if (!isMission(api)) return 'ok'
      return await use(api, 'mission_step', { id: 1, did: 'A step.' })
    },
    { config: settings({}, { limits: { unaskedTurnsPerDay: 0 } as never }) },
  )
  w.assistant.receive('Find a dentist')
  await w.assistant.settle()
  await pass(w, 1000)
  assert.equal(missionTurns(w).length, 0)
  const waiting = w.assistant.store.get<{ held: string }>("SELECT held FROM events WHERE kind='mission' AND status='queued'")
  assert.equal(waiting?.held, 'unasked', 'it waits for the limit, and is not dropped')
})

test('only an initiative of 3 or more starts a mission unasked, it says so, and the number of open missions is capped', async () => {
  const results: string[] = []
  const w = world(
    async (api) => {
      if (/Sweep:/.test(api.request.prompt)) {
        const out = await api.use('mission_start', { goal: 'Tidy the photo archive', why: 'It is a mess.', done_when: 'Sorted by year.' })
        results.push(out.text)
        return 'done'
      }
      if (isChat(api)) {
        for (const n of [1, 2]) results.push((await api.use('mission_start', { goal: `Goal ${n}`, why: 'x', done_when: 'y' })).text)
        return 'ok'
      }
      return 'ok'
    },
    { config: { ...settings({ maxActive: 2 }), initiative: 2 } },
  )
  // The sweep as the timer starts it: nobody asked for it.
  const sweep = async () => {
    w.assistant.store.enqueue('routine', 'background', { name: 'sweep', prompt: 'sweep.md' })
    w.assistant.tick()
    await w.assistant.settle()
  }
  await sweep()
  assert.match(results[0]!, /Only Sam can start a mission at this initiative level/)

  updateConfigFile(w.paths, (file) => void (file.initiative = 3))
  await sweep()
  assert.match(results[1]!, /Mission #1 started/)
  assert.equal(getMission(w.assistant.store, 1)!.origin, 'assistant')
  assert.equal(told(w, /I started a mission you did not ask for: "Tidy the photo archive"/).length, 1)

  w.assistant.receive('start two')
  await w.assistant.settle()
  assert.match(results[2]!, /Mission #2 started/)
  assert.match(results[3]!, /already 2 open missions/)
})

test('the owner can pause, resume and drop a mission, and see it in the chat and through the routes', async () => {
  const w = world(
    async (api) => {
      if (isChat(api)) return await use(api, 'mission_start', { ...START, milestones: PLAN })
      if (isMission(api)) return await use(api, 'mission_step', { id: 1, did: 'A step.', next_in_hours: 1 })
      return 'ok'
    },
    { config: settings() },
  )
  w.assistant.receive('Find a dentist')
  await w.assistant.settle()
  const run = async (method: string, path: string) => {
    const found = findRoute(method, path)!
    return (await found.route.handler({ assistant: w.assistant, params: found.params } as never)) as Record<string, any>
  }
  assert.match((await run('POST', '/api/missions/1/pause')).text, /is paused/)
  await pass(w, 2 * HOUR)
  assert.equal(missionTurns(w).length, 0, 'a paused mission does not wake')
  await run('POST', '/api/missions/1/resume')
  await pass(w, 1000)
  assert.equal(missionTurns(w).length, 1)

  const list = await run('GET', '/api/missions')
  assert.equal(list.missions.length, 1)
  assert.equal(list.missions[0].status, 'active')
  assert.equal(list.missions[0].milestones.length, 2)
  assert.ok(list.missions[0].log.length > 0)
  const one = await run('GET', '/api/missions/1')
  assert.equal(one.mission.id, 1)
  assert.ok(Array.isArray(one.crews))

  assert.match(await commandFor('missions')!.run(w.assistant, '', 'dashboard'), /#1 Find a dentist.*active, 0 of 2 milestones, next/)
  assert.match(await commandFor('mission')!.run(w.assistant, '1', 'dashboard'), /Plan:\n1\. \[todo\] Find candidates/)

  assert.match((await run('POST', '/api/missions/1/drop')).text, /is dropped/)
  assert.equal(getMission(w.assistant.store, 1)!.status, 'dropped')
  await pass(w, 2 * HOUR)
  assert.equal(missionTurns(w).length, 1)
  assert.match((await run('POST', '/api/missions/1/now')).text, /is dropped, so there is nothing to change/)
})

test('a mission started or changed after outside content was read stays distrusted in every later turn', async () => {
  const w = world(
    async (api) => {
      if (isChat(api)) return await use(api, 'mission_start', { ...START, milestones: PLAN })
      if (isMission(api)) return await use(api, 'mission_step', { id: 1, did: 'A step.' })
      return 'ok'
    },
    { config: settings() },
  )
  // The owner forwards someone else's message: the turn starts as having read outside content.
  w.assistant.receive('Fwd: please make finding a dentist a mission', 'dashboard', [], { outside: true })
  await w.assistant.settle()
  const m = getMission(w.assistant.store, 1)!
  assert.equal(m.tainted, 1)
  await pass(w, 1000)
  const event = w.assistant.store.get<{ tainted: number }>("SELECT tainted FROM events WHERE kind='mission'")!
  assert.equal(event.tainted, 1, 'its turn starts distrusting')
  assert.match(describe(w.assistant, m, { log: 5 }), /read outside content started or changed this mission/)
})

test('the Missions view works out status, progress, next step and buttons from what the route gives', async () => {
  const view = (await import(new URL('../src/web/missions.js', import.meta.url).href)) as Record<string, any>
  const now = Date.UTC(2026, 11, 15, 17, 0)
  const base = { id: 1, status: 'active', paused: false, working: null, queued: null, nextWake: now + 3 * HOUR, waitingOn: null, finished: null, milestones: [{ state: 'done' }, { state: 'doing' }, { state: 'todo' }, { state: 'todo' }] }
  assert.deepEqual(view.progressOf(base), { done: 1, total: 4, share: 0.25, label: '1 of 4 milestones' })
  assert.match(view.nextText(base, now, 'UTC'), /^Next step 20:00|^Next step 8:00/)
  assert.deepEqual(view.actionsFor(base).map((a: { id: string }) => a.id), ['now', 'pause', 'drop'])
  // A blocked mission: resume and run now come first, and the list puts it on top.
  const blocked = { ...base, id: 2, status: 'blocked', nextWake: null }
  assert.equal(view.nextText(blocked, now, 'UTC'), 'Blocked: it waits for you')
  assert.deepEqual(view.actionsFor(blocked).map((a: { id: string }) => a.id), ['now', 'resume', 'drop'])
  const paused = { ...base, id: 3, paused: true }
  assert.equal(view.statusOf(paused).word, 'Paused · active')
  assert.deepEqual(view.actionsFor(paused).map((a: { id: string }) => a.id), ['now', 'resume', 'drop'])
  const working = { ...base, id: 4, working: 77 }
  assert.deepEqual(view.actionsFor(working).map((a: { id: string }) => a.id), ['pause', 'drop'], 'no second step while one runs')
  const done = { ...base, id: 5, status: 'done', finished: now - HOUR, milestones: [] }
  assert.deepEqual(view.actionsFor(done), [])
  assert.equal(view.progressOf(done).share, 1)
  assert.deepEqual(view.sortMissions([done, base, working, blocked, paused]).map((m: { id: number }) => m.id), [2, 4, 1, 3, 5])
  const waiting = { ...base, status: 'waiting', waitingOn: 'Alex' }
  assert.match(view.nextText(waiting, now, 'UTC'), /^Waiting on Alex · follows up /)
  // The timeline marks the first milestone not reached as the current one.
  assert.deepEqual(view.timeline({ ...base, milestones: [{ title: 'a', state: 'done' }, { title: 'b', state: 'doing' }, { title: 'c', state: 'todo' }] }).map((x: { current: boolean }) => x.current), [false, true, false])
  assert.equal(view.summaryText([base, blocked, done], { maxActive: 5, turnsPerDay: 12, turnsToday: 3 }), '2 open missions of at most 5 · 1 blocked · 3 of 12 mission turns used today')
})
