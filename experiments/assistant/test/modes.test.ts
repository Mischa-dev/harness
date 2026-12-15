// Modes at runtime: switched on and off by the owner and by their schedule, kept across a
// restart, and followed by the settings, prompts and rules of every turn while they are on.
// These pin the timing rules (end times, windows across midnight and a clock change, a hand
// switch inside a window), because a mistake there is silent: the assistant just behaves oddly.

import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Assistant } from '../src/assistant.ts'
import { fakeClock, fromZoned, HOUR, MINUTE } from '../src/clock.ts'
import { checkConfig, loadConfig } from '../src/config.ts'
import { layersOf } from '../src/layers.ts'
import { ScriptedEngine } from '../src/engine.ts'
import type { Paths } from '../src/home.ts'
import { commandFor } from '../src/registry.ts'
import { makeHome, TZ, world, type Settings } from './support.ts'

const at = (d: number, h: number, mi = 0, mo = 12, y = 2026) => fromZoned({ y, mo, d, h, mi }, TZ)
const on = (w: { assistant: Assistant }) => w.assistant.modesOn().map((m) => `${m.name}:${m.why}`)
const mode = (w: { assistant: Assistant }, args: string) => commandFor('mode')!.run(w.assistant, args, 'web') as string
const activity = (w: { assistant: Assistant }) => w.assistant.store.activity(200).filter((a) => a.kind === 'mode').map((a) => a.text)

function preset(paths: Paths, name: string, file: Record<string, unknown>, others: Record<string, string> = {}) {
  const dir = join(paths.root, 'presets', name)
  mkdirSync(join(dir, 'prompts'), { recursive: true })
  writeFileSync(join(dir, 'preset.json'), JSON.stringify(file))
  for (const [relative, text] of Object.entries(others)) writeFileSync(join(dir, relative), text)
}
const editSettings = (paths: Paths, change: (file: Record<string, any>) => void) => {
  const file = JSON.parse(readFileSync(paths.config, 'utf8'))
  change(file)
  writeFileSync(paths.config, JSON.stringify(file))
}

const FOCUS: Settings = { modes: { focus: { description: 'Nothing unasked while Sam works.', config: { initiative: 1, limits: { notifyPerDay: 1 } } } } }

test('the owner switches a mode on and off: the settings follow, it is logged, and the screens are told', () => {
  const w = world(() => 'ok', { config: FOCUS })
  assert.equal(w.assistant.config.initiative, 2)
  assert.match(mode(w, 'focus'), /Mode "focus" is on\./)
  assert.deepEqual(on(w), ['focus:you'])
  assert.equal(w.assistant.config.initiative, 1)
  assert.equal(w.assistant.config.limits.notifyPerDay, 1)
  assert.ok(w.live.some((e) => e.type === 'changed' && e.what === 'modes'))
  assert.deepEqual(w.assistant.snapshot().modes, [{ name: 'focus', until: null, why: 'you' }])
  assert.match(activity(w).join('\n'), /Mode "focus" was switched on by you\./)
  // A part that loads the settings itself gets the ones in force, and does not take the mode away from prompts and rules.
  assert.equal(loadConfig(w.paths).initiative, 1)
  assert.deepEqual(layersOf(w.paths.root).modes, ['focus'])
  assert.equal(loadConfig(w.paths, undefined, { modes: [] }).initiative, 2)
  loadConfig(w.paths)

  assert.match(mode(w, 'focus off'), /Mode "focus" is off\./)
  assert.deepEqual(on(w), [])
  assert.equal(w.assistant.config.initiative, 2)
  assert.match(mode(w, 'focus off'), /was not on/)
  assert.match(mode(w, 'nosuch'), /There is no mode called "nosuch"\. Known: focus\./)
})

test('a mode given an end goes off by itself then, and "until" takes a time of day', () => {
  const w = world(() => 'ok', { config: FOCUS })
  assert.match(mode(w, 'focus 2h'), /on until Mon 2026-12-14 12:00/)
  w.clock.advance(119 * MINUTE)
  w.assistant.tick()
  assert.deepEqual(on(w), ['focus:you'])
  w.clock.advance(MINUTE)
  w.assistant.tick()
  assert.deepEqual(on(w), [])
  assert.equal(w.assistant.config.initiative, 2)
  assert.match(activity(w).join('\n'), /Mode "focus" ended: its time was up\./)

  // A bare time is its next coming: 09:00 is tomorrow morning.
  assert.match(mode(w, 'focus until 17:00'), /until Mon 2026-12-14 17:00/)
  assert.match(mode(w, 'focus until 09:00'), /until Tue 2026-12-15 09:00/)
  assert.match(mode(w, 'focus until soon'), /Give a length/)
  assert.equal(w.assistant.setMode('focus', true, { until: w.clock.now() - 1 }).ok, false)
})

test('"/mode" lists the modes and the rules mode; "/mode off" ends them all; careful and trusted still set the rules', () => {
  const w = world(() => 'ok', { config: { modes: { ...FOCUS.modes, night: { description: 'Quiet nights.', when: { from: '22:00', to: '07:00' } } } } })
  mode(w, 'focus 90m')
  const list = mode(w, '')
  assert.match(list, /Rules mode is "careful"/)
  assert.match(list, /- focus: on, until Mon 2026-12-14 11:30\. Nothing unasked while Sam works\./)
  assert.match(list, /- night: off, on by itself at Mon 2026-12-14 22:00\. Quiet nights\./)
  assert.match(mode(w, 'off'), /Switched off: focus\./)
  assert.match(mode(w, 'off'), /No mode was on\./)
  assert.match(mode(w, 'trusted'), /Rules mode is now "trusted"/)
  assert.equal(w.assistant.policy().mode, 'trusted')
  // Those words can never be the name of a mode.
  assert.match(checkConfig({ modes: { careful: {} } }).join(' '), /modes\.careful: a mode cannot be called "careful"/)
  assert.match(checkConfig({ modes: { off: {} } }).join(' '), /modes\.off: a mode cannot be called "off"/)
  assert.match(checkConfig({ modes: { night: { when: { from: '25:00', to: '07:00' } } } }).join(' '), /modes\.night\.when\.from/)
  assert.match(checkConfig({ modes: { night: { when: { from: '22:00', to: '07:00', days: ['someday'] } } } }).join(' '), /modes\.night\.when\.days/)
})

test('a schedule across midnight switches the mode on and off by itself', () => {
  const w = world(() => 'ok', { config: { modes: { night: { when: { from: '22:00', to: '07:00', days: ['mon'] }, config: { initiative: 1 } } } } })
  w.clock.set(at(14, 21, 59))
  w.assistant.tick()
  assert.deepEqual(on(w), [])
  w.clock.set(at(14, 22, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:schedule'])
  assert.equal(w.assistant.modesOn()[0]!.until, at(15, 7, 0))
  assert.equal(w.assistant.config.initiative, 1)
  // Tuesday 03:00 is still Monday's night.
  w.clock.set(at(15, 3, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:schedule'])
  w.clock.set(at(15, 7, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), [])
  assert.equal(w.assistant.config.initiative, 2)
  // Not on Tuesday night: only Mondays were named.
  w.clock.set(at(15, 23, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), [])
  assert.match(activity(w).join('\n'), /Mode "night" is on until Tue 2026-12-15 07:00, as scheduled\.[\s\S]*Mode "night" ended, as scheduled\./)
})

test('a scheduled window keeps its wall-clock times on the night the clocks change', () => {
  // In Denver the clocks go forward at 02:00 on Sunday 14 March 2027: that night is an hour shorter.
  const w = world(() => 'ok', { config: { modes: { night: { when: { from: '22:00', to: '07:00' } } } }, at: at(13, 21, 0, 3, 2027) })
  w.clock.set(at(13, 22, 0, 3, 2027))
  w.assistant.tick()
  const run = w.assistant.modesOn()[0]!
  assert.equal(run.until, at(14, 7, 0, 3, 2027))
  assert.equal(run.until! - at(13, 22, 0, 3, 2027), 8 * HOUR)
  w.clock.set(at(14, 6, 59, 3, 2027))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:schedule'])
  w.clock.set(at(14, 7, 0, 3, 2027))
  w.assistant.tick()
  assert.deepEqual(on(w), [])
})

test('switched off by hand inside its window it stays off until the next window; switched on by hand outside it, it stays on', () => {
  const w = world(() => 'ok', { config: { modes: { night: { when: { from: '22:00', to: '07:00' } } } } })
  w.clock.set(at(14, 22, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:schedule'])
  w.clock.set(at(14, 23, 0))
  assert.match(mode(w, 'night off'), /off\. Its schedule switches it on again Tue 2026-12-15 22:00/)
  w.clock.set(at(14, 23, 30))
  w.assistant.tick()
  w.clock.set(at(15, 3, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), [])
  w.clock.set(at(15, 12, 0))
  w.assistant.tick()
  w.clock.set(at(15, 22, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:schedule'])

  // On by hand in the afternoon, with no end: the morning end of the window does not end it.
  mode(w, 'night off')
  w.clock.set(at(16, 16, 0))
  w.assistant.tick()
  mode(w, 'night')
  assert.deepEqual(on(w), ['night:you'])
  for (const h of [22, 23]) {
    w.clock.set(at(16, h, 0))
    w.assistant.tick()
  }
  w.clock.set(at(17, 8, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:you'])

  // Switched on by hand inside its window with no end named, it simply follows the window.
  mode(w, 'night off')
  w.clock.set(at(17, 23, 0))
  w.assistant.tick()
  assert.deepEqual(on(w), ['night:schedule'])
  mode(w, 'night off')
  assert.deepEqual(on(w), [])
  mode(w, 'night')
  assert.deepEqual(on(w), ['night:schedule'])
  assert.equal(w.assistant.modesOn()[0]!.until, at(18, 7, 0))
})

test('a mode taken out of the settings while it is on is off, and a restart keeps what was on', () => {
  const paths = makeHome({ modes: { ...FOCUS.modes, night: { config: { limits: { urgentPerDay: 9 } } } } })
  const w = world(() => 'ok', { paths })
  mode(w, 'focus')
  mode(w, 'night 3h')
  assert.deepEqual(on(w), ['focus:you', 'night:you'])

  // A restart: the same home, a new process.
  const again = new Assistant({ paths, clock: fakeClock(w.clock.now()), engines: { '*': new ScriptedEngine(() => 'ok') } })
  assert.deepEqual(on({ assistant: again }), ['focus:you', 'night:you'])
  assert.equal(again.config.initiative, 1)
  assert.equal(again.config.limits.urgentPerDay, 9)

  editSettings(paths, (file) => delete file.modes.focus)
  again.tick()
  assert.deepEqual(on({ assistant: again }), ['night:you'])
  assert.equal(again.config.initiative, 2)
  assert.match(activity({ assistant: again }).join('\n'), /Mode "focus" is no longer in the settings, so it is off\./)
})

test('a mode that would break the settings is not switched on, and the reason is said', () => {
  const paths = makeHome({ modes: { odd: { presets: ['fragile'] } } })
  preset(paths, 'fragile', { config: { initiative: 1 } })
  const w = world(() => 'ok', { paths })
  // The preset breaks after the settings were loaded: switching the mode on now would load a broken stack.
  writeFileSync(join(paths.root, 'presets', 'fragile', 'preset.json'), '{ not json')
  const answer = w.assistant.setMode('odd', true)
  assert.equal(answer.ok, false)
  assert.match(answer.text, /Mode "odd" was not switched on: .*preset\.json is not valid JSON/)
  assert.deepEqual(on(w), [])
  assert.equal(w.assistant.config.initiative, 2)
})

test('prompts, rules and tools follow a mode during a turn, the model is told, and they stop following when it ends', async () => {
  const paths = makeHome({ modes: { deep: { description: 'Deep work: short answers, no ideas.', presets: ['deep-work'], config: { tools: { disabled: ['pitch'] } } } } })
  preset(paths, 'deep-work', { policy: { mode: 'trusted' } }, { 'prompts/system.md': 'DEEP WORK SYSTEM PROMPT for {{owner}}.', 'SOUL.md': 'A terse soul.' })
  const w = world(() => 'ok', { paths })
  const turn = async (text: string) => {
    w.assistant.receive(text)
    await w.assistant.settle()
    return w.engine.requests.at(-1)!
  }
  let request = await turn('hello')
  assert.doesNotMatch(request.system, /DEEP WORK/)
  assert.doesNotMatch(request.prompt, /Modes that are on now/)
  assert.ok(request.tools.some((t) => t.name === 'pitch'))
  assert.equal(w.assistant.policy().mode, 'careful')

  mode(w, 'deep 1h')
  request = await turn('and now?')
  assert.match(request.system, /DEEP WORK SYSTEM PROMPT for Sam\./)
  assert.match(request.system, /A terse soul\./)
  assert.match(request.prompt, /Modes that are on now\. Sam or their schedule switches a mode on and off, and you cannot\.[\s\S]*- deep, until Mon 2026-12-14 11:00: Deep work: short answers, no ideas\./)
  assert.ok(!request.tools.some((t) => t.name === 'pitch'))
  assert.equal(w.assistant.policy().mode, 'trusted')
  // Nothing the model is given switches a mode.
  assert.ok(!request.tools.some((t) => /mode/i.test(t.name)), request.tools.map((t) => t.name).join(', '))

  w.clock.advance(HOUR)
  w.assistant.tick()
  request = await turn('and after?')
  assert.doesNotMatch(request.system, /DEEP WORK|A terse soul/)
  assert.doesNotMatch(request.prompt, /Modes that are on now/)
  assert.ok(request.tools.some((t) => t.name === 'pitch'))
  assert.equal(w.assistant.policy().mode, 'careful')
})

test('modeList says what each mode changes, for GET /api/modes', () => {
  const w = world(() => 'ok', { config: { modes: { night: { description: 'Nights.', when: { from: '22:00', to: '07:00', days: ['fri', 'sat'] }, config: { initiative: 1, limits: { notifyPerDay: 2 } } } } } })
  const [night] = w.assistant.modeList()
  assert.deepEqual(
    { ...night, next: night!.next },
    {
      name: 'night',
      description: 'Nights.',
      on: false,
      until: null,
      why: null,
      when: { from: '22:00', to: '07:00', days: ['fri', 'sat'] },
      next: at(18, 22, 0),
      presets: [],
      settings: [
        { path: 'initiative', value: 1 },
        { path: 'limits.notifyPerDay', value: 2 },
      ],
    },
  )
})
