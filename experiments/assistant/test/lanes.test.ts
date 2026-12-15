// Lanes as the way work differs: a lane the owner adds ("research") carries its own tools,
// prompt sections, initiative, system prompt and time limit, and routines pointed at it run
// there with all of that. These check a lane that is not one of the three built-in ones end to end.

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { MINUTE } from '../src/clock.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { soulOf } from '../src/home.ts'
import { initiativeText } from '../src/prompt.ts'
import { makeHome, until, world, type Settings } from './support.ts'

/** A home with the research lane, and the prompt files it names. */
function researchHome() {
  const paths = makeHome({ initiative: 2, ...RESEARCH })
  writeFileSync(join(paths.prompts, 'research-system.md'), 'RESEARCH SYSTEM for {{owner}}.\n\n{{initiative}}')
  writeFileSync(join(paths.prompts, 'dig.md'), 'Dig into one open question.')
  return paths
}

const RESEARCH: Settings = {
  lanes: {
    chat: { profile: 'main', concurrency: 1 },
    background: { profile: 'main', concurrency: 1 },
    worker: { profile: 'main', concurrency: 2 },
    research: { profile: 'main', concurrency: 1, onlyTools: ['notify', 'loop_open', 'pitch'], withoutSections: ['soul', 'now'], initiative: 4, system: 'research-system.md', turnMinutes: 7 },
  },
  routines: { dig: { prompt: 'dig.md', everyMinutes: 60, when: 'always', inQuietHours: true, minInitiative: 3, enabled: true, lane: 'research' } },
  initiativeLevels: { '4': { withoutTools: ['pitch'] } },
}

test('a lane the owner adds runs a routine with its own tools, sections, initiative, system prompt and time limit', async () => {
  const paths = researchHome()
  const w = world(() => 'dug', { paths })
  // The routine needs initiative 3. The home is at 2, and only the research lane is at 4.
  assert.equal(w.assistant.config.initiative, 2)
  w.assistant.tick()
  w.clock.advance(61 * MINUTE)
  w.assistant.tick()
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 1)
  const request = w.engine.requests[0]!
  assert.equal(request.lane, 'research')
  assert.match(request.prompt, /Dig into one open question\./)
  assert.match(request.system, /^RESEARCH SYSTEM for Sam\./)
  assert.ok(request.system.includes(initiativeText(w.assistant.config, paths, 4)))
  assert.doesNotMatch(request.system, /You are Nyx/)
  // Sections the lane leaves out: the character and the clock line.
  const soul = soulOf(paths).text.trim()
  assert.ok(soul.length > 20 && !request.system.includes(soul.slice(0, 60)))
  assert.doesNotMatch(request.prompt, /^Now: /m)
  // Only the tools it names, and not the one its initiative level does without.
  assert.deepEqual(request.tools.map((t) => t.name).sort(), ['loop_open', 'notify'])
  assert.equal(w.assistant.turnMinutes('research'), 7)
  assert.equal(w.assistant.turnMinutes('chat'), 60) // limits.turnMinutes, the default
  assert.ok(w.assistant.snapshot().lanes.research)

  // The chat lane is untouched by any of it.
  w.assistant.receive('hello')
  await w.assistant.settle()
  const chat = w.engine.requests[1]!
  assert.doesNotMatch(chat.system, /RESEARCH SYSTEM/)
  assert.match(chat.prompt, /^Now: /m)
  assert.ok(chat.tools.some((t) => t.name === 'pitch') && chat.tools.some((t) => t.name === 'schedule'))
})

test('a lane the owner adds keeps its own number of workers', async () => {
  const paths = researchHome()
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let running = 0
  let most = 0
  const w = world(
    async () => {
      running++
      most = Math.max(most, running)
      await gate
      running--
      return 'done'
    },
    { paths },
  )
  w.assistant.enqueue('task', 'research', { title: 'one', prompt: 'one' })
  w.assistant.enqueue('task', 'research', { title: 'two', prompt: 'two' })
  await until(() => running === 1, 'the first research turn')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(w.assistant.working().filter((r) => r.lane === 'research').length, 1)
  release()
  await w.assistant.settle()
  assert.equal(most, 1)
  assert.equal(w.engine.requests.length, 2)
  assert.ok(w.engine.requests.every((r) => r.lane === 'research'))
})

test('an initiative level can take tools away, and a lane\'s level decides which', async () => {
  const w = world(() => 'ok', { config: { initiative: 1, initiativeLevels: { '1': { withoutTools: ['pitch', 'delegate'] } } } })
  w.assistant.receive('hi')
  await w.assistant.settle()
  const names = w.engine.requests[0]!.tools.map((t) => t.name)
  assert.ok(!names.includes('pitch') && !names.includes('delegate'))
  assert.ok(names.includes('notify'))
})

test('the lane settings are checked: a missing system prompt and a level that is not one are named', () => {
  const paths = makeHome()
  writeFileSync(paths.config, JSON.stringify({ name: 'Nyx', owner: 'Sam', timezone: 'America/Denver', lanes: { ...RESEARCH.lanes, research: { profile: 'main', concurrency: 1, system: 'nope.md' } }, initiativeLevels: { '5': {} } }))
  let found = ''
  try {
    loadConfig(paths)
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e
    found = e.problems.join(' | ')
  }
  assert.match(found, /lanes\.research\.system: there is no prompt file "nope\.md"/)
  assert.match(found, /initiativeLevels: "5" is not a level/)
})
