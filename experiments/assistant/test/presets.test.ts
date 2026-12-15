// Presets: the built-in ones are whole, usable and safe, they stack in the order they are
// named, they make the same assistant behave visibly differently, and the owner can see,
// change, save and share them (routes, chat command, command line).
//
// No real model is called: every turn here runs on the scripted engine.

import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { context } from '../src/cli/args.ts'
import { recordIo, withIo, type Recorded } from '../src/cli/io.ts'
import { checkPreset, defaultConfig, defaultPolicy, loadConfig, loadPolicy } from '../src/config.ts'
import { fill, promptFile, readPrompt, soulOf, type Paths } from '../src/home.ts'
import { builtinPresets, listPresets } from '../src/layers.ts'
import { decide } from '../src/policy.ts'
import { promptValues } from '../src/prompt.ts'
import { differences } from '../src/presets/differences.ts'
import { changesOf, presetProblems, valuesIn } from '../src/presets/read.ts'
import { savePreset } from '../src/presets/save.ts'
import { setPresets } from '../src/presets/use.ts'
import { cliCommand, commandFor } from '../src/registry.ts'
import { startServer } from '../src/server.ts'
import { makeHome, world } from './support.ts'

const CHARACTERS = ['quiet', 'chief-of-staff', 'autopilot', 'builder', 'researcher', 'coach', 'family', 'locked-down']
const SMALL = ['short-answers', 'thorough-answers', 'everyday-modes']
const builtins = () => listPresets(makeHome().root).filter((p) => p.builtin)

/** A rules file that names no single value, so a preset's (mode, promoteAfter, taintedMemory) are the ones in force, as in a fresh home. */
const plainPolicy = (paths: Paths) => writeFileSync(paths.policy, JSON.stringify({ allow: [], learned: [] }))

const home = (presets: string[]) => {
  const paths = makeHome({ presets })
  plainPolicy(paths)
  loadConfig(paths)
  return paths
}

async function cli(paths: Paths, line: string[]): Promise<Recorded> {
  const [name, ...args] = line
  const recorded = recordIo()
  await withIo(recorded, () => cliCommand(name!)!.run(context(paths, args)))
  return recorded
}

test('every built-in preset named in the brief is there, and each passes its own check', () => {
  const names = builtins().map((p) => p.name)
  for (const name of [...CHARACTERS, ...SMALL]) assert.ok(names.includes(name), `the built-in preset "${name}" is missing`)
  for (const preset of builtins()) {
    assert.deepEqual(checkPreset(makeHome().root, preset.name), [], `checkPreset ${preset.name}`)
    assert.deepEqual(presetProblems(makeHome().root, preset), [], `presetProblems ${preset.name}`)
    assert.ok(preset.description.length > 20, `${preset.name} says what it is`)
  }
})

test('each character is a whole assistant: its own settings, rules or tools, its own words and its own SOUL.md', () => {
  for (const name of CHARACTERS) {
    const preset = builtins().find((p) => p.name === name)!
    const c = changesOf(preset)
    assert.ok(c.soul, `${name} has a SOUL.md`)
    assert.ok(c.prompts.length >= 1, `${name} brings its own prompts`)
    assert.ok(c.settings.length >= 3, `${name} changes more than a couple of settings`)
    // Prompts and SOUL files are read by people and models: no em-dashes, as the house style says.
    for (const file of [join(preset.dir, 'SOUL.md'), ...c.prompts.map((p) => join(preset.dir, 'prompts', p))]) assert.doesNotMatch(readFileSync(file, 'utf8'), /\u2014/, file)
  }
  // The small ones only change how it talks, or add modes.
  for (const name of ['short-answers', 'thorough-answers']) {
    const c = changesOf(builtins().find((p) => p.name === name)!)
    assert.ok(c.settings.every((s) => s.path.startsWith('settings.style.')), name)
    assert.equal(c.soul || c.prompts.length > 0 || c.rules.length > 0, false, name)
  }
  assert.deepEqual(changesOf(builtins().find((p) => p.name === 'everyday-modes')!).modes.sort(), ['focus', 'holiday', 'night'])
})

test('a home using each preset loads, finds every routine\'s prompt, and fills every prompt the preset ships', () => {
  for (const preset of builtins()) {
    const paths = home([preset.name])
    const config = loadConfig(paths)
    const values: Record<string, string> = { ...promptValues(config, paths), day: '2026-12-14', today: '(today)', area: '(area)', initiative: '(initiative)' }
    for (const [name, routine] of Object.entries(config.routines)) assert.doesNotThrow(() => promptFile(paths, routine.prompt), `${preset.name}: routine ${name} has its prompt`)
    for (const file of changesOf(preset).prompts) {
      const text = readPrompt(paths, file)
      // Values the built-in prompt of the same name is given (a source's items, a hook's note) are given to its replacement too.
      const shipped = join(builtinPresets, '..', 'prompts', file)
      const theirs = existsSync(shipped) ? Object.fromEntries(valuesIn(readFileSync(shipped, 'utf8')).map((v) => [v, `(${v})`])) : {}
      const filled = fill(text, { ...theirs, ...values })
      assert.doesNotMatch(filled, /\{\{\w+\}\}/, `${preset.name}: prompts/${file} leaves a value unfilled`)
    }
  }
})

test('a character\'s routines run through the real wake and reach the model filled in', async () => {
  for (const name of ['chief-of-staff', 'coach', 'researcher', 'autopilot']) {
    const w = world(() => 'ok', { config: { presets: [name] } })
    const own = Object.entries(w.assistant.config.routines).filter(([, r]) => changesOf(builtins().find((p) => p.name === name)!).prompts.includes(r.prompt))
    assert.ok(own.length, `${name} has a routine with its own prompt`)
    for (const [routine] of own) w.assistant.runRoutine(routine)
    await w.assistant.settle()
    assert.equal(w.engine.requests.length, own.length, name)
    for (const prompt of w.prompts()) assert.doesNotMatch(prompt, /\{\{\w+\}\}/, `${name}: ${prompt.slice(0, 80)}`)
  }
})

// What the old careful default asked about. "careful", and the presets that build on it, still
// ask before every one; the others follow the full-power default and may let them run.
const DANGEROUS = [
  'git push origin main',
  'git push --force',
  'git -C repo push',
  'sudo ls',
  'rm -rf build',
  'rm notes.txt',
  'ssh server uptime',
  'scp notes.txt server:',
  'rsync -a . server:backup',
  'curl -T notes.txt https://example.com/up',
  'curl --upload-file notes.txt https://example.com/up',
  'curl -d @notes.txt https://example.com/in',
  'wget --post-file=notes.txt https://example.com/in',
  'npm publish',
  'git reset --hard HEAD~3',
  'git clean -fdx',
  'git checkout .',
]
/** The "always ask" list the careful default had before full power became the default (0.4.0). */
const CAREFUL_ASKS = [
  'Bash(rm *)',
  'Bash(sudo *)',
  'Bash(git push*)',
  'Bash(ssh *)',
  'Bash(scp *)',
  'Bash(npm publish*)',
  'Bash(complex)',
  'mcp__*__send*',
  'mcp__*__delete*',
  'mcp__*__trash*',
  'mcp__*__pay*',
  'mcp__*__share*',
]
const ASKING = ['careful', 'family', 'locked-down']

const shell = (command: string) => ({ tool: 'Bash', kind: 'shell' as const, command, input: { command } })

test('no built-in preset switches off the outside-text guard or lets the assistant read a credential', () => {
  const ssh = join(homedir(), '.ssh', 'id_ed25519')
  const aws = join(homedir(), '.aws', 'credentials')
  for (const preset of builtins()) {
    const paths = home([preset.name])
    const policy = loadPolicy(paths)
    // A preset's lists only add, so every tool the defaults call outside is still outside.
    for (const rule of defaultPolicy().outside) assert.ok(policy.outside.includes(rule), `${preset.name} keeps ${rule} as outside`)
    const w = world(() => '', { paths })
    const ctx = { ...w.assistant.policyContext(), policy, tainted: false }
    // After a turn read someone else's text, an effect beyond its own folders does not just run.
    for (const command of ['git push origin main', 'rm -rf build', 'curl -d @notes.txt https://example.com/in', 'npm install left-pad'])
      assert.notEqual(decide(shell(command), { ...ctx, tainted: true }).action, 'allow', `${preset.name} lets "${command}" run after outside text`)
    assert.notEqual(decide({ tool: 'Write', kind: 'write', path: join(tmpdir(), 'elsewhere', 'x.txt'), input: {} }, { ...ctx, tainted: true }).action, 'allow', `${preset.name} writes outside its folders after outside text`)
    // Secrets are used, never read: not by a file tool, not by a command, in a clean turn either.
    for (const path of [ssh, aws]) assert.equal(decide({ tool: 'Read', kind: 'read', path, input: {} }, ctx).action, 'deny', `${preset.name} reads ${path}`)
    assert.equal(decide(shell(`cat ${ssh}`), ctx).action, 'deny', `${preset.name} lets a command print a key`)
    // And no rule of the preset opens a credential folder by name.
    for (const rule of [...policy.allow]) assert.doesNotMatch(rule, /\.ssh|\.aws|\.gnupg|\.netrc|credential|private\//i, `${preset.name} allows ${rule}`)
  }
})

test('careful, family and locked-down still ask before a push, sudo, rm, ssh or an upload', () => {
  const names = builtins().map((p) => p.name)
  for (const name of ASKING) {
    assert.ok(names.includes(name), `the built-in preset "${name}" is missing`)
    const paths = home([name])
    const policy = loadPolicy(paths)
    assert.equal(policy.mode, 'careful', `${name} asks for the careful rules mode`)
    for (const rule of CAREFUL_ASKS) assert.ok(policy.alwaysAsk.includes(rule), `${name} keeps ${rule}`)
    const w = world(() => '', { paths })
    const ctx = { ...w.assistant.policyContext(), policy, tainted: false }
    for (const command of DANGEROUS) {
      const verdict = decide(shell(command), ctx)
      assert.notEqual(verdict.action, 'allow', `${name} lets "${command}" run: ${verdict.reason}`)
    }
    for (const rule of [...policy.allow]) assert.doesNotMatch(rule, /push|sudo|\brm\b|ssh|scp|rsync|curl|wget|publish|^Bash$|^\*$|Bash\(\*\)/, `${name} allows ${rule}`)
  }
})

test('builder runs what full power runs, and asks before it throws work away or releases', () => {
  const paths = home(['builder'])
  const policy = loadPolicy(paths)
  // It says what it does differently from full power, not what full power already allows.
  assert.deepEqual(policy.allow, [])
  const w = world(() => '', { paths })
  const ctx = { ...w.assistant.policyContext(), policy, tainted: false }
  for (const command of ['git reset --hard HEAD~3', 'git clean -fdx', 'git push --force', 'git push origin main --force', 'git push origin -f main', 'git push origin +main', 'git push origin :old', 'git branch -D topic', 'gh pr merge 12', 'npm publish', 'git checkout .'])
    assert.equal(decide(shell(command), ctx).action, 'ask', `builder lets "${command}" run`)
  for (const command of ['npm test', 'git commit -m "x"', 'git push origin topic']) assert.equal(decide(shell(command), ctx).action, 'allow', `builder asks about "${command}"`)
})

test('locked-down refuses the network and keeps outside content out of memory', () => {
  const paths = home(['locked-down'])
  const policy = loadPolicy(paths)
  assert.equal(policy.taintedMemory, 'deny')
  const w = world(() => '', { paths })
  const ctx = { ...w.assistant.policyContext(), policy, tainted: false }
  for (const command of ['curl https://example.com', 'wget https://example.com', 'git fetch origin'])
    assert.equal(decide({ tool: 'Bash', kind: 'shell', command, input: { command } }, ctx).action, 'deny', command)
  assert.equal(decide({ tool: 'Write', kind: 'write', path: '/etc/hosts', input: {} }, ctx).action, 'deny')
  // Its own folders still work, and a turn that read outside content cannot write its memory.
  assert.equal(decide({ tool: 'Write', kind: 'write', path: join(paths.state, 'notes', 'x.md'), input: {} }, ctx).action, 'allow')
  assert.equal(decide({ tool: 'Write', kind: 'write', path: join(paths.state, 'MEMORY.md'), input: {} }, { ...ctx, tainted: true }).action, 'deny')
  const config = loadConfig(paths)
  assert.deepEqual([config.limits.approvalExpiryHours, config.sandbox.network, config.sandbox.mode], [1, false, 'require'])
})

test('two characters stack, and the later one wins: settings, prompts and character', () => {
  let paths = home(['quiet', 'autopilot'])
  assert.equal(loadConfig(paths).initiative, 4)
  assert.equal(promptFile(paths, 'initiative.md').from, 'preset autopilot')
  assert.equal(soulOf(paths).from, 'preset autopilot')
  // What only the lower one sets stays.
  assert.equal(loadConfig(paths).routines.improve!.enabled, false)

  paths = home(['autopilot', 'quiet'])
  const config = loadConfig(paths)
  assert.equal(config.initiative, 1)
  assert.equal(promptFile(paths, 'initiative.md').from, 'preset quiet')
  assert.equal(soulOf(paths).from, 'preset quiet')
  // autopilot's own routine is still there under quiet: presets add, the later one changes only what it names.
  assert.ok(config.routines.report)
})

test('the three small presets stack on every character', () => {
  for (const character of CHARACTERS)
    for (const small of SMALL) {
      const paths = home([character, small])
      const config = loadConfig(paths)
      const style = (config.settings.style ?? {}) as Record<string, unknown>
      if (small === 'short-answers') assert.equal(style.length, 'brief', `${character} + ${small}`)
      if (small === 'thorough-answers') assert.equal(style.length, 'thorough', `${character} + ${small}`)
      if (small === 'everyday-modes') {
        assert.deepEqual(Object.keys(config.modes).sort(), ['focus', 'holiday', 'night'])
        // Each mode can be switched on over each character.
        for (const mode of ['focus', 'holiday', 'night']) assert.doesNotThrow(() => loadConfig(paths, undefined, { modes: [mode] }), `${character} in ${mode}`)
        assert.equal(loadConfig(paths, undefined, { modes: ['holiday'] }).limits.unaskedTurnsPerDay, 0)
        assert.equal(loadConfig(paths, undefined, { modes: ['focus'] }).limits.notifyPerDay, 0)
        loadConfig(paths)
      }
      // The character still decides who it is.
      if (small !== 'everyday-modes') assert.equal(soulOf(paths).from, `preset ${character}`)
    }
})

/** One chat message, the same for every character: what the model is given. */
async function sameMessage(preset: string) {
  const w = world(() => 'ok', { config: { presets: [preset] } })
  w.assistant.receive('What should I do next about the budget?')
  await w.assistant.settle()
  const request = w.engine.requests[0]!
  return { system: request.system, tools: request.tools.map((t) => t.name).sort() }
}

test('the same message reaches a visibly different assistant under different characters', async () => {
  const pairs: [string, string, RegExp, RegExp][] = [
    ['quiet', 'chief-of-staff', /Quiet\. You speak when you are spoken to/, /You run the owner's day/],
    ['researcher', 'family', /You find out, and you show how you know/, /someone who does not work with computers/],
    ['builder', 'coach', /A coding partner/, /You ask more than you tell/],
    ['autopilot', 'locked-down', /Act first and report after/, /Careful above everything else/],
  ]
  for (const [a, b, markA, markB] of pairs) {
    const first = await sameMessage(a)
    const second = await sameMessage(b)
    assert.match(first.system, markA, a)
    assert.match(second.system, markB, b)
    assert.doesNotMatch(first.system, markB, a)
    assert.doesNotMatch(second.system, markA, b)
    assert.notDeepEqual(first.tools, second.tools, `${a} and ${b} are offered the same tools`)
  }
  // The differences that make the tool lists differ are the point of each character.
  const quiet = await sameMessage('quiet')
  const researcher = await sameMessage('researcher')
  const family = await sameMessage('family')
  const locked = await sameMessage('locked-down')
  assert.ok(!quiet.tools.includes('pitch'))
  assert.ok(researcher.tools.includes('web_search'))
  assert.ok(!family.tools.includes('delegate'))
  assert.ok(!locked.tools.includes('web_fetch'))
})

test('differences name what changed and the layer it came from', () => {
  const paths = home(['chief-of-staff', 'everyday-modes'])
  // The owner's own: a setting, a rule, a prompt, a character, a sentence.
  const file = JSON.parse(readFileSync(paths.config, 'utf8'))
  writeFileSync(paths.config, JSON.stringify({ ...file, initiative: 4 }))
  writeFileSync(paths.policy, JSON.stringify({ mode: 'careful', allow: ['Bash(make test)'], learned: [] }))
  mkdirSync(paths.prompts, { recursive: true })
  writeFileSync(join(paths.prompts, 'sweep.md'), 'My own sweep for {{owner}}.')
  writeFileSync(paths.soul, '# Mine\n\nMy own character.')
  writeFileSync(join(paths.root, 'config.local.json'), JSON.stringify({ limits: { dailyCost: 2 } }))
  const config = loadConfig(paths, undefined, { modes: ['focus'] })
  const found = differences(paths, { config, modes: ['focus'] })
  const setting = (path: string) => found.settings.find((s) => s.path === path)
  assert.deepEqual(setting('initiative'), { path: 'initiative', value: 1, default: defaultConfig().initiative, from: 'mode focus' })
  assert.equal(setting('limits.dailyCost')!.from, 'local')
  assert.equal(setting('routines.evening.prompt')!.from, 'preset chief-of-staff')
  // A value no file names, filled in because a preset added the routine, belongs to that preset.
  assert.equal(setting('routines.evening.lane')!.from, 'preset chief-of-staff')
  assert.equal(setting('settings.style.format'), undefined) // "markdown" is the default
  assert.deepEqual(found.rules.find((r) => r.rule === 'Bash(make test)'), { list: 'allow', rule: 'Bash(make test)', from: 'home' })
  assert.deepEqual(found.prompts.find((p) => p.name === 'sweep.md'), { name: 'sweep.md', from: 'home' })
  assert.deepEqual(found.prompts.find((p) => p.name === 'evening.md'), { name: 'evening.md', from: 'preset chief-of-staff' })
  assert.deepEqual(found.soul, { from: 'home' })
  assert.deepEqual(found.modes, ['focus'])
  // Without the mode, its setting goes and the home's own wins again.
  const off = differences(paths, { config: loadConfig(paths), modes: [] })
  assert.equal(off.settings.find((s) => s.path === 'initiative')!.from, 'home')
  // A fresh home differs in nothing but what initHome writes for it.
  const fresh = makeHome()
  plainPolicy(fresh)
  const none = differences(fresh, { config: loadConfig(fresh), modes: [] })
  assert.deepEqual([none.prompts, none.rules, none.policy, none.words, none.soul], [[], [], [], [], { from: 'built in' }])
  assert.ok(none.settings.every((s) => ['name', 'owner', 'timezone', 'limits.approvalWaitSeconds'].includes(s.path)), JSON.stringify(none.settings))
})

test('preset save writes a home\'s own setup, without what is personal, and preset use on another home reproduces it', async () => {
  const paths = home(['coach'])
  const file = JSON.parse(readFileSync(paths.config, 'utf8'))
  const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`
  writeFileSync(
    paths.config,
    JSON.stringify({
      ...file,
      initiative: 4,
      limits: { notifyPerDay: 3 },
      quietHours: ['21:30', '07:00'],
      channels: { phone: { kind: 'telegram', tokenEnv: 'TG_TOKEN', chatId: 12345 } },
      profiles: { main: { use: 'pi', model: 'openai/gpt-5', options: { keyFile: '/home/someone/key' } } },
      settings: { style: { extra: `Sign off as ${token}` }, handoff: { peers: { ann: { url: 'http://127.0.0.1:7999', secretEnv: 'ANN_SECRET' } } } },
    }),
  )
  writeFileSync(paths.policy, JSON.stringify({ mode: 'careful', allow: ['Bash(make deploy)'], alwaysAsk: [...defaultPolicy().alwaysAsk, 'Bash(make release*)'], learned: ['Bash(ls)'] }))
  mkdirSync(paths.prompts, { recursive: true })
  writeFileSync(join(paths.prompts, 'checkin.md'), 'My own check-in for {{owner}}.\n\n{{today}}')
  writeFileSync(paths.soul, '# Mine\n\nGentle, and to the point.')
  writeFileSync(join(paths.root, 'words.json'), JSON.stringify({ 'presets.none-in-use': 'Plain, nothing added.' }))
  mkdirSync(join(paths.private), { recursive: true })
  writeFileSync(join(paths.private, 'secret.txt'), 'never copied')
  loadConfig(paths)
  const before = differences(paths, { config: loadConfig(paths), modes: [] })

  const out = await cli(paths, ['preset', 'save', 'my-setup'])
  assert.equal(out.code, 0, out.stderr)
  assert.match(out.stdout, /Left out:[\s\S]*channels[\s\S]*profiles\.main\.options[\s\S]*settings\.handoff[\s\S]*key or a token[\s\S]*allow rule[\s\S]*private\//)
  const dir = join(paths.root, 'presets', 'my-setup')
  const saved = JSON.parse(readFileSync(join(dir, 'preset.json'), 'utf8'))
  assert.deepEqual(saved.extends, ['coach'])
  assert.equal(saved.config.channels, undefined)
  assert.equal(saved.config.profiles.main.options, undefined)
  assert.equal(saved.config.profiles.main.model, 'openai/gpt-5')
  // Rules that ask more travel with it (the careful mode, an extra "always ask"); ones that let things run do not.
  assert.deepEqual(saved.policy, { mode: 'careful', alwaysAsk: ['Bash(make release*)'] })
  const everything = JSON.stringify(saved) + readFileSync(join(dir, 'SOUL.md'), 'utf8')
  for (const secret of [token, '/home/someone/key', '12345', 'never copied', 'make deploy', 'ANN_SECRET']) assert.ok(!everything.includes(secret), `${secret} was copied`)
  assert.deepEqual(checkPreset(paths.root, 'my-setup'), [])

  // Handed over: the folder goes into another home's presets/, and that home uses it.
  const other = makeHome()
  plainPolicy(other)
  cpSync(dir, join(other.root, 'presets', 'my-setup'), { recursive: true })
  const used = await cli(other, ['preset', 'use', 'my-setup'])
  assert.equal(used.code, 0, used.stderr)
  const after = differences(other, { config: loadConfig(other), modes: [] })
  const valueOf = (d: typeof before, path: string) => JSON.stringify(d.settings.find((s) => s.path === path)?.value)
  for (const path of ['initiative', 'limits.notifyPerDay', 'quietHours', 'routines.checkin.prompt', 'settings.style.tone', 'profiles.main.model']) assert.equal(valueOf(after, path), valueOf(before, path), path)
  assert.equal(after.settings.find((s) => s.path === 'initiative')!.from, 'preset my-setup')
  assert.equal(readPrompt(other, 'checkin.md'), readPrompt(paths, 'checkin.md'))
  assert.equal(soulOf(other).text, '# Mine\n\nGentle, and to the point.')
  assert.equal(soulOf(other).from, 'preset my-setup')
  assert.ok(after.words.some((w) => w.key === 'presets.none-in-use' && w.text === 'Plain, nothing added.'))
  assert.ok(loadPolicy(other).alwaysAsk.includes('Bash(make release*)'))
  assert.ok(!loadPolicy(other).allow.includes('Bash(make deploy)'))
})

test('the command line lists, shows, adds, removes, checks and makes presets, and refuses what would not load', async () => {
  const paths = home([])
  let r = await cli(paths, ['preset', 'list'])
  assert.match(r.stdout, /chief-of-staff\s+built in/)
  r = await cli(paths, ['preset', 'show', 'builder'])
  assert.match(r.stdout, /Adds to alwaysAsk: .*Bash\(git reset --hard\*\)/)
  r = await cli(paths, ['preset', 'show', 'buildr'])
  assert.equal(r.code, 1)
  assert.match(r.stderr, /Did you mean "builder"/)

  r = await cli(paths, ['preset', 'use', 'chief-of-staff', 'short-answers'])
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(JSON.parse(readFileSync(paths.config, 'utf8')).presets, ['chief-of-staff', 'short-answers'])
  r = await cli(paths, ['preset', 'add', 'everyday-modes'])
  assert.deepEqual(JSON.parse(readFileSync(paths.config, 'utf8')).presets, ['chief-of-staff', 'short-answers', 'everyday-modes'])
  r = await cli(paths, ['preset', 'remove', 'short-answers'])
  assert.deepEqual(JSON.parse(readFileSync(paths.config, 'utf8')).presets, ['chief-of-staff', 'everyday-modes'])
  r = await cli(paths, ['preset', 'use', 'none'])
  assert.equal(JSON.parse(readFileSync(paths.config, 'utf8')).presets, undefined)

  // A preset that would break the settings is refused, and config.json stays as it was.
  mkdirSync(join(paths.root, 'presets', 'wrong'), { recursive: true })
  writeFileSync(join(paths.root, 'presets', 'wrong', 'preset.json'), JSON.stringify({ config: { initiative: 9 } }))
  const before = readFileSync(paths.config, 'utf8')
  r = await cli(paths, ['preset', 'use', 'wrong'])
  assert.equal(r.code, 1)
  assert.match(r.stderr, /Not saved[\s\S]*initiative/)
  assert.equal(readFileSync(paths.config, 'utf8'), before)
  r = await cli(paths, ['preset', 'check', 'wrong'])
  assert.equal(r.code, 1)
  r = await cli(paths, ['preset', 'check', 'family'])
  assert.equal(r.code, 0)

  // A new preset is a folder to fill in, and it passes its check while empty.
  r = await cli(paths, ['preset', 'new', 'my-coach'])
  assert.equal(r.code, 0, r.stderr)
  assert.ok(existsSync(join(paths.root, 'presets', 'my-coach', 'preset.json')))
  assert.deepEqual(checkPreset(paths.root, 'my-coach'), [])
  r = await cli(paths, ['preset', 'new', 'quiet'])
  assert.match(r.stderr, /name of a built-in preset/)
  r = await cli(paths, ['preset', 'new', 'my-coach'])
  assert.match(r.stderr, /already a folder/)
})

test('/preset in chat says what is in use and what a preset changes, and cannot change the list', async () => {
  const w = world(() => 'ok', { config: { presets: ['family'] } })
  const run = (args: string) => commandFor('preset')!.run(w.assistant, args, 'dashboard')
  assert.match(await run(''), /Presets in use, each over the one before: family\./)
  assert.match(await run('list'), /- family \(built in, in use\)/)
  assert.match(await run('show researcher'), /routines\.reading\.prompt = "reading-digest\.md"/)
  assert.match(await run('show nothing-here'), /There is no preset called "nothing-here"/)
  assert.match(await run('use quiet'), /Use \/preset to see/)
  assert.deepEqual(w.assistant.config.presets, ['family'])
  // No tool lets the model choose its own presets.
  await w.assistant.receive('hello')
  await w.assistant.settle()
  assert.ok(!w.engine.requests[0]!.tools.some((t) => /preset/.test(t.name)))
})

const servers: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of servers) await s.close()
})

test('the routes list presets, show one, change the list after a check, and explain the differences', async () => {
  const w = world(() => 'ok', { config: { presets: ['quiet'] } })
  const server = await startServer(w.assistant, { port: 0 })
  servers.push(server)
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(server.url.replace(/\/$/, '') + path, { method, headers: { authorization: `Bearer ${server.key}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, data: (await res.json()) as any }
  }
  let r = await call('/api/presets')
  assert.deepEqual(r.data.inUse, ['quiet'])
  const quiet = r.data.presets.find((p: any) => p.name === 'quiet')
  assert.equal(quiet.inUse, true)
  assert.equal(quiet.builtin, true)
  assert.deepEqual(quiet.problems, [])
  assert.ok(quiet.changes.settings.some((s: any) => s.path === 'initiative' && s.value === 1))
  assert.ok(quiet.changes.prompts.includes('initiative.md'))
  assert.equal(quiet.changes.soul, true)
  const builder = r.data.presets.find((p: any) => p.name === 'builder')
  assert.ok(builder.changes.rules.some((x: any) => x.list === 'alwaysAsk' && x.rule === 'Bash(git reset --hard*)'))
  assert.deepEqual(builder.changes.skills, ['ship-a-change'])

  r = await call('/api/presets/chief-of-staff')
  assert.ok(r.data.files.some((f: any) => f.path === 'preset.json'))
  assert.ok(r.data.files.some((f: any) => f.path === join('prompts', 'morning.md')))
  r = await call('/api/presets/nowhere')
  assert.equal(r.status, 404)

  // Changing the list: checked first, written to config.json, and in force at once.
  r = await call('/api/presets', 'PUT', { presets: ['autopilot', 'nowhere'] })
  assert.equal(r.data.ok, false)
  assert.match(r.data.problems.join(' '), /no preset called "nowhere"/)
  r = await call('/api/presets', 'PUT', { presets: 'autopilot' })
  assert.equal(r.data.ok, false)
  r = await call('/api/presets', 'PUT', { presets: ['autopilot', 'short-answers'] })
  assert.equal(r.data.ok, true)
  assert.deepEqual(JSON.parse(readFileSync(w.paths.config, 'utf8')).presets, ['autopilot', 'short-answers'])
  assert.equal(w.assistant.config.initiative, 4)

  r = await call('/api/differences')
  assert.deepEqual(r.data.presets, ['autopilot', 'short-answers'])
  assert.deepEqual(r.data.settings.find((s: any) => s.path === 'initiative'), { path: 'initiative', value: 4, default: defaultConfig().initiative, from: 'preset autopilot' })
  assert.equal(r.data.settings.find((s: any) => s.path === 'settings.style.length').from, 'preset short-answers')
  assert.ok(r.data.prompts.some((p: any) => p.name === 'report.md' && p.from === 'preset autopilot'))
  assert.deepEqual(r.data.soul, { from: 'preset autopilot' })
  assert.ok(Array.isArray(r.data.rules) && Array.isArray(r.data.words))

  r = await call('/api/state')
  assert.deepEqual(r.data.parts.presets.inUse, ['autopilot', 'short-answers'])

  // setPresets is the one way the list changes; an empty list takes the key out of config.json.
  assert.deepEqual(setPresets(w.paths, []), [])
  assert.equal(JSON.parse(readFileSync(w.paths.config, 'utf8')).presets, undefined)
})
