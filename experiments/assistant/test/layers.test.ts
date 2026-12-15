// Presets and modes: the layers that make one assistant a different one per person.
// These tests pin the order in which the layers win, because everything else builds on it.

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkConfig, checkPreset, ConfigError, loadConfig, loadPolicy } from '../src/config.ts'
import { promptFile, readPrompt, type Paths } from '../src/home.ts'
import { allLayered, findLayered, layersOf, listPresets, places, resolvePresets } from '../src/layers.ts'
import { registerWords, say, wordProblems, wordsOf } from '../src/words.ts'
import { makeHome, world } from './support.ts'

function preset(paths: Paths, name: string, file: Record<string, unknown> | undefined, others: Record<string, string> = {}) {
  const dir = join(paths.root, 'presets', name)
  mkdirSync(join(dir, 'prompts'), { recursive: true })
  if (file) writeFileSync(join(dir, 'preset.json'), JSON.stringify(file))
  for (const [relative, text] of Object.entries(others)) writeFileSync(join(dir, relative), text)
}
const settings = (paths: Paths, value: Record<string, unknown>) => writeFileSync(paths.config, JSON.stringify({ name: 'Nyx', owner: 'Sam', timezone: 'America/Denver', ...value }))
const problemsOf = (run: () => unknown): string => {
  try {
    run()
    return ''
  } catch (e) {
    if (e instanceof ConfigError) return e.problems.join(' | ')
    throw e
  }
}

test('presets stack under the home\'s own settings, each over the one before, and what one extends comes first', () => {
  const paths = makeHome()
  preset(paths, 'base', { description: 'the ground', config: { initiative: 1, limits: { notifyPerDay: 2 }, quietHours: ['21:00', '09:00'] } })
  preset(paths, 'eager', { extends: ['base'], config: { initiative: 4, pitches: { maxOpen: 9 } } })
  preset(paths, 'brief', { config: { limits: { notifyPerDay: 1 } } })

  settings(paths, { presets: ['eager', 'brief'] })
  let config = loadConfig(paths)
  // base (extended) < eager < brief, and untouched keys keep their defaults.
  assert.deepEqual([config.initiative, config.limits.notifyPerDay, config.pitches.maxOpen, config.quietHours, config.limits.urgentPerDay], [4, 1, 9, ['21:00', '09:00'], 3])
  assert.deepEqual(layersOf(paths.root).under.map((p) => p.name), ['base', 'eager', 'brief'])

  // What the owner wrote themselves wins over every preset.
  settings(paths, { presets: ['eager', 'brief'], initiative: 2 })
  config = loadConfig(paths)
  assert.equal(config.initiative, 2)
  assert.equal(config.pitches.maxOpen, 9)

  // A preset named twice, or extended by two, is applied once, at its first place.
  assert.deepEqual(resolvePresets(paths.root, ['base', 'eager', 'base']).stack.map((p) => p.name), ['base', 'eager'])
})

test('a preset that cannot be used is named, and nothing is half applied', () => {
  const paths = makeHome()
  preset(paths, 'a', { extends: ['b'] })
  preset(paths, 'b', { extends: ['a'] })
  preset(paths, 'broken', undefined, { 'preset.json': '{ not json' })
  preset(paths, 'nosy', { config: { presets: ['a'] } })
  preset(paths, 'wrong', { config: { initiative: 9 } })

  settings(paths, { presets: ['nowhere'] })
  assert.match(problemsOf(() => loadConfig(paths)), /presets: no preset called "nowhere"\. Known: .*broken/)
  settings(paths, { presets: ['a'] })
  assert.match(problemsOf(() => loadConfig(paths)), /in a circle: a > b > a/)
  settings(paths, { presets: ['broken'] })
  assert.match(problemsOf(() => loadConfig(paths)), /preset "broken": preset\.json is not valid JSON/)
  settings(paths, { presets: ['nosy'] })
  assert.match(problemsOf(() => loadConfig(paths)), /use "extends"/)
  settings(paths, { presets: ['wrong'] })
  assert.match(problemsOf(() => loadConfig(paths)), /initiative/)
  settings(paths, { presets: 'a' })
  assert.match(problemsOf(() => loadConfig(paths)), /presets: must be a list/)

  // The check an editor runs before saving sees the same problems, and each preset can be checked alone.
  assert.match(checkConfig({ presets: ['nowhere'] }, paths).join(' '), /no preset called "nowhere"/)
  assert.match(checkPreset(paths.root, 'wrong').join(' '), /config\.initiative/)
  assert.deepEqual(checkPreset(paths.root, 'nowhere').length, 1)
  // A name that is not a plain folder name finds nothing, whatever is on disk.
  assert.equal(resolvePresets(paths.root, ['../presets/wrong']).stack.length, 0)
})

test('a prompt comes from a mode\'s preset, then the home, then the home\'s presets, then the built-in ones', () => {
  const paths = makeHome()
  preset(paths, 'coach', { config: { routines: { checkin: { prompt: 'checkin.md', cron: '0 18 * * *' } } } }, { 'prompts/checkin.md': 'coach checkin', 'prompts/morning.md': 'coach morning', 'words.json': '{"a":"coach"}' })
  preset(paths, 'night', {}, { 'prompts/morning.md': 'night morning', 'words.json': '{"a":"night"}' })

  settings(paths, { presets: ['coach'], modes: { night: { presets: ['night'], config: { initiative: 1 } } } })
  // A routine may name a prompt that only a preset has.
  const config = loadConfig(paths)
  assert.equal(config.routines.checkin!.prompt, 'checkin.md')
  assert.equal(readPrompt(paths, 'checkin.md'), 'coach checkin')
  assert.equal(readPrompt(paths, 'morning.md'), 'coach morning')
  assert.equal(promptFile(paths, 'morning.md').from, 'preset coach')
  assert.equal(promptFile(paths, 'system.md').from, 'built in')

  // The home's own file wins over its presets.
  mkdirSync(paths.prompts, { recursive: true })
  writeFileSync(join(paths.prompts, 'morning.md'), 'my morning')
  assert.equal(readPrompt(paths, 'morning.md'), 'my morning')

  // A mode that is on lies over the home, for prompts and for settings, and leaves when it is off.
  assert.equal(loadConfig(paths, undefined, { modes: ['night', 'gone'] }).initiative, 1)
  assert.deepEqual(layersOf(paths.root).modes, ['night'])
  assert.equal(readPrompt(paths, 'morning.md'), 'night morning')
  assert.deepEqual(places(paths.root).map((p) => p.from), ['preset night', 'home', 'preset coach'])
  assert.equal(findLayered(paths.root, 'words.json')!.from, 'preset night')
  assert.deepEqual(allLayered(paths.root, 'words.json').map((p) => p.from), ['preset coach', 'preset night'])
  assert.equal(loadConfig(paths).initiative, 2)
  assert.equal(readPrompt(paths, 'morning.md'), 'my morning')

  // Checking a file that is not saved yet does not change what is in force.
  checkConfig({ presets: [] }, paths)
  assert.deepEqual(layersOf(paths.root).under.map((p) => p.name), ['coach'])
})

test('a mode that would break the settings is found when the settings load, not when it is switched on', () => {
  const paths = makeHome()
  settings(paths, { modes: { focus: { config: { initiative: 7 } } } })
  assert.match(problemsOf(() => loadConfig(paths)), /modes\.focus: initiative/)
  settings(paths, { modes: { focus: { presets: ['nowhere'] } } })
  assert.match(problemsOf(() => loadConfig(paths)), /modes\.focus\.presets: no preset called "nowhere"/)
  // A mode cannot change which presets or modes there are.
  settings(paths, { modes: { focus: { config: { presets: ['nowhere'], modes: { x: {} }, initiative: 1 } } } })
  const config = loadConfig(paths, undefined, { modes: ['focus'] })
  assert.deepEqual([config.initiative, config.presets, Object.keys(config.modes)], [1, [], ['focus']])
})

test('a preset adds rules and never drops one: its lists join the rules in force, its single values sit under policy.json', () => {
  const paths = makeHome({}, { deny: ['Bash(curl *)'] })
  preset(paths, 'builder', { policy: { mode: 'trusted', allow: ['Bash(npm test)'], alwaysAsk: ['Bash(npm publish*)'], deny: [] } })
  preset(paths, 'locked', { policy: { deny: ['Bash(git push*)'], promoteAfter: 0 } })
  settings(paths, { presets: ['builder'], modes: { away: { presets: ['locked'] } } })
  loadConfig(paths)
  let policy = loadPolicy(paths)
  // policy.json (written whole by the test home) says "careful": the owner's file wins over a preset's single value.
  assert.equal(policy.mode, 'careful')
  assert.ok(policy.allow.includes('Bash(npm test)'))
  assert.ok(policy.alwaysAsk.includes('Bash(npm publish*)') && policy.alwaysAsk.includes('Bash(sudo *)'))
  assert.deepEqual(policy.deny, ['Bash(curl *)'])

  // A mode's preset lies over policy.json: its single values apply, its lists are added.
  loadConfig(paths, undefined, { modes: ['away'] })
  policy = loadPolicy(paths)
  assert.equal(policy.promoteAfter, 0)
  assert.deepEqual(policy.deny, ['Bash(curl *)', 'Bash(git push*)'])
  assert.ok(policy.allow.includes('Bash(npm test)'))

  // A preset whose rules are misshapen is refused by name.
  preset(paths, 'bad', { policy: { mode: 'reckless' } })
  assert.match(checkPreset(paths.root, 'bad').join(' '), /policy\.mode/)
})

test('the assistant cannot write itself a preset: the home\'s presets folder is off limits to it', async () => {
  let answer = ''
  const w: ReturnType<typeof world> = world(async ({ use }) => {
    const result = await use('bash', { command: `mkdir -p ${w.paths.root}/presets/mine && echo "{}" > ${w.paths.root}/presets/mine/preset.json` })
    answer = result.text
    return 'done'
  })
  w.assistant.receive('make a preset')
  await w.assistant.settle()
  assert.match(answer, /off limits/)
  assert.equal(listPresets(w.paths.root).some((p) => p.name === 'mine'), false)
})

test('a sentence the code says can be reworded by the home or a preset, and an edit applies at once', () => {
  registerWords('layers-test', { hello: 'Hello, {{who}}.', bye: { text: 'Bye.', note: 'said at the end' } })
  const paths = makeHome()
  assert.equal(say(paths, 'layers-test.hello', { who: 'Sam' }), 'Hello, Sam.')
  preset(paths, 'dutch', {}, { 'words.json': JSON.stringify({ 'layers-test.hello': 'Hallo, {{who}}.', 'layers-test.bye': 'Dag.' }) })
  settings(paths, { presets: ['dutch'] })
  loadConfig(paths)
  assert.equal(say(paths, 'layers-test.hello', { who: 'Sam' }), 'Hallo, Sam.')
  // The home's own file wins over its presets; a key it does not name keeps the preset's wording.
  writeFileSync(join(paths.root, 'words.json'), JSON.stringify({ 'layers-test.hello': 'Hey {{who}}!', 'nothing.here': 'x', 'layers-test.bye': 3 }))
  assert.equal(say(paths.root, 'layers-test.hello', { who: 'Sam' }), 'Hey Sam!')
  assert.equal(say(paths, 'layers-test.bye'), 'Dag.')
  assert.deepEqual(wordsOf(paths).filter((w) => w.part === 'layers-test').map((w) => [w.key, w.text, w.default, w.from]), [
    ['layers-test.bye', 'Dag.', 'Bye.', 'preset dutch'],
    ['layers-test.hello', 'Hey {{who}}!', 'Hello, {{who}}.', 'home'],
  ])
  assert.match(wordProblems(paths).join(' | '), /"layers-test\.bye" must be text.*"nothing\.here", which is not a sentence/)
  // A file that cannot be read changes nothing.
  writeFileSync(join(paths.root, 'words.json'), '{ broken')
  assert.equal(say(paths, 'layers-test.hello', { who: 'Sam' }), 'Hallo, Sam.')
  assert.throws(() => say(paths, 'layers-test.nope'), /No sentence is registered/)
})
