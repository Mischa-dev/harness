// The command line: setup, settings, rules, the service file, the client for the running
// assistant, and backup and restore. Commands run in-process through the CLI registry with a
// recorder in place of the terminal; a few run as a child process to cover main.ts and bin/.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { context } from '../src/cli/args.ts'
import { unsafeEntries } from '../src/cli/backup.ts'
import { realRun, recordIo, withIo, type Recorded, type Runner } from '../src/cli/io.ts'
import { servicePlan, type ServiceInput } from '../src/cli/service.ts'
import { runSetup } from '../src/cli/setup.ts'
import { settingsDoc, settingsMarkdown, fullDefaults } from '../src/cli/settings.ts'
import { initHome, promptFile, resolvePaths, type Paths } from '../src/home.ts'
import { defaultPolicy, loadConfig, loadPolicy } from '../src/config.ts'
import { listPresets } from '../src/layers.ts'
import { minutesOf } from '../src/parts/cli-mode.ts'
import { examine } from '../src/cli/doctor.ts'
import { inspectExtensions } from '../src/cli/extensions.ts'
import type { EngineModels } from '../src/cli/models.ts'
import { cliCommand, registerCards, registerEngine, registerSettings } from '../src/registry.ts'
import { startServer } from '../src/server.ts'
import { makeHome, policyOf, until, world } from './support.ts'

const checkout = fileURLToPath(new URL('../', import.meta.url))
const tempDir = (name: string) => mkdtempSync(join(tmpdir(), `assistant-cli-${name}-`))
const freshPaths = () => resolvePaths(join(tempDir('home'), 'home'))
const fileOf = (paths: Paths) => JSON.parse(readFileSync(paths.config, 'utf8')) as Record<string, any>

/** Run one command the way main.ts does, with everything it prints recorded. */
async function run(paths: Paths, line: string[], options: { input?: string[]; interactive?: boolean; run?: Runner } = {}): Promise<Recorded> {
  const [name, ...args] = line
  const recorded = recordIo(options)
  await withIo(recorded, () => cliCommand(name!)!.run(context(paths, args)))
  return recorded
}

// An engine that only answers what it can use, so "doctor", "models" and "setup" can be run for real
// without Pi: two providers it knows, and a login for one of them.
const KNOWN = ['openai/gpt-5', 'openai/gpt-5-mini', 'local/llama', 'other/big']
const USABLE = ['openai/gpt-5', 'openai/gpt-5-mini', 'local/llama']
registerEngine('clitest', () => ({
  run: async () => {
    throw Error('This engine only lists models.')
  },
  listModels: async () => USABLE,
  knownModels: async () => KNOWN,
}))
const fakeModels = async (): Promise<EngineModels> => ({ usable: USABLE, known: KNOWN })

/** A preset in a home's own presets/ folder. */
function makePreset(root: string, name: string, preset: { description?: string; extends?: string[]; config?: Record<string, unknown>; policy?: Record<string, unknown>; prompts?: Record<string, string> } | string) {
  const dir = join(root, 'presets', name)
  mkdirSync(join(dir, 'prompts'), { recursive: true })
  if (typeof preset === 'string') return writeFileSync(join(dir, 'preset.json'), preset)
  const { prompts = {}, ...file } = preset
  writeFileSync(join(dir, 'preset.json'), JSON.stringify(file))
  for (const [prompt, text] of Object.entries(prompts)) writeFileSync(join(dir, 'prompts', prompt), text)
}
const CALM = { description: 'Calm and brief: speaks when it matters.', config: { initiative: 1, limits: { notifyPerDay: 2 } }, prompts: { 'morning.md': 'CALM MORNING for {{owner}}.\n' } }

/** Setup as the command runs it, with the stand-in for the engine's list of models. */
async function setup(paths: Paths, args: string[], options: { input?: string[]; models?: () => Promise<EngineModels> } = {}): Promise<Recorded> {
  const recorded = recordIo({ input: options.input })
  await withIo(recorded, async () => {
    try {
      await runSetup(paths, args, { models: options.models ?? fakeModels })
    } catch (e) {
      const failure = e as { message: string; code?: number }
      recorded.err(failure.message)
      recorded.exit(failure.code ?? 1)
    }
  })
  return recorded
}

const open: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of open) await s.close()
})

/** A running assistant with a scripted model, and a way to run client commands against it. */
async function serve(script: Parameters<typeof world>[0]) {
  // Full power asks about nothing by itself, so the owner has made a push ask: the card flow needs one card to answer.
  const w = world(script, { policy: { alwaysAsk: ['Bash(git push*)'] } })
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const client = (line: string[], options: Parameters<typeof run>[2] = {}) => run(w.paths, [...line, '--port', String(server.port)], options)
  return { ...w, server, client }
}

// --- setup ----------------------------------------------------------------------------------------

test('setup makes a home from flags alone and writes only what differs from the defaults', async () => {
  const paths = freshPaths()
  const first = await setup(paths, ['--yes', '--name', 'Nyx', '--owner', 'Sam', '--timezone', 'Europe/Amsterdam', '--initiative', '4', '--daily-cost', '5', '--quiet-hours', '22:30-07:30', '--model', 'openai/gpt-5'])
  assert.equal(first.code, 0, first.stderr)
  assert.deepEqual(fileOf(paths), {
    $schema: './config.schema.json',
    name: 'Nyx',
    owner: 'Sam',
    timezone: 'Europe/Amsterdam',
    profiles: { main: { model: 'openai/gpt-5' } },
    quietHours: ['22:30', '07:30'],
    initiative: 4,
    limits: { dailyCost: 5 },
    // The home went through the onboarding, so the dashboard does not open Welcome by itself.
    settings: { onboarding: { completed: 1 } },
  })
  // Full power is the default, and setup says so; nothing about it is written.
  assert.match(first.stdout, /Power: full power\.\nThe settings and rules files pass their check\.\n/)
  // The review comes before anything is saved, with what differs from a new assistant marked.
  assert.match(first.stdout, /Here is everything, before anything is saved\n\* You two +Nyx calls you Sam, in Europe\/Amsterdam\.\n[\s\S]*\* Initiative +Initiative 4: acts on its own judgement\.\n[\s\S]*\* differs from a new assistant/)
  assert.deepEqual(JSON.parse(readFileSync(paths.policy, 'utf8')), { $schema: './policy.schema.json', allow: [], learned: [] })
  // It ends by saying how to start it and where the dashboard is. Every hint keeps this home.
  assert.match(first.stdout, /\nStart Nyx:\n {2}node main\.ts start --home /)
  assert.match(first.stdout, new RegExp(`node main\\.ts doctor --home ${paths.root} `))
  assert.match(first.stdout, /The dashboard is at http:\/\/127\.0\.0\.1:7450\//)
  assert.equal(statSync(paths.key).mode & 0o777, 0o600)

  // Again, with nothing to say: nothing changes. Back to a default: the key leaves the file.
  const before = readFileSync(paths.config, 'utf8')
  assert.match((await setup(paths, ['--yes'])).stdout, /Nothing was changed\./)
  assert.equal(readFileSync(paths.config, 'utf8'), before)
  await setup(paths, ['--yes', '--initiative', String(fullDefaults().initiative), '--quiet-hours', 'none'])
  assert.equal('initiative' in fileOf(paths), false)
  assert.equal(fileOf(paths).quietHours, null)

  const bad = await setup(paths, ['--yes', '--timezone', 'Mars/Olympus'])
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /not a timezone/)
  assert.equal(fileOf(paths).timezone, 'Europe/Amsterdam')
})

test('setup does not claim a model works that the engine does not know or cannot reach', async () => {
  const paths = freshPaths()
  // A name the engine has never heard of is saved as typed, and said to be unusable.
  const unknown = await setup(paths, ['--yes', '--background-model', 'anthropic/claude-x'])
  assert.equal(fileOf(paths).profiles.background.model, 'anthropic/claude-x')
  assert.match(unknown.stdout, /pi does not know the model "anthropic\/claude-x"\. It is saved as you typed it, and turns that use it will fail/)
  assert.match(unknown.stdout, /The settings and rules files pass their check\. The model does not: see below\./)
  assert.match(unknown.stdout, /Once the model is sorted out, start /)
  assert.doesNotMatch(unknown.stdout, /\nStart Assistant:/)
  // A model it knows, with no login or key for its provider.
  const locked = await setup(paths, ['--yes', '--model', 'other/big'])
  assert.match(locked.stdout, /"other\/big" cannot be used yet: there is no login or API key for other\./)
  assert.match(locked.stdout, /ChatGPT\/Codex login/)
  // No model named and nothing the engine can use: it cannot answer, and setup says so.
  const none = await setup(freshPaths(), ['--yes'], { models: async () => ({ usable: [], known: KNOWN }) })
  assert.match(none.stdout, /pi has no login or API key yet, so it cannot answer\./)
  // A model that can be used gets no warning.
  const fine = await setup(freshPaths(), ['--yes', '--model', 'openai/gpt-5'])
  assert.doesNotMatch(fine.stdout, /cannot be used|does not know/)
})

test('setup asks, keeps what is not answered, lists models, and never takes or repeats a token', async () => {
  const paths = freshPaths()
  initHome(paths, { name: 'Old', owner: 'Sam', initiative: 3 })
  const models = fakeModels
  // The steps in order, Enter keeping what is shown: name, owner (kept), timezone (kept); the chat model by number,
  // background by part of a name; the character (kept: the plain one); the power (kept); the table (kept); initiative;
  // quiet hours on (kept), from, until, messages a day (kept); both cost caps (kept); Telegram yes, the variable's name,
  // the chat id; the morning brief (kept), its time (kept); feeds (none). The input then ends: the review is accepted.
  // A preset of the home's own makes sure the kind is asked, whatever is built in.
  makePreset(paths.root, 'calm', CALM)
  const answers = ['Nova', '', '', '1', 'mini', '', '', '', '4', '', '', '', '', '', '', 'y', 'BOT_TOKEN', '4242', '', '', '']
  const recorded = recordIo({ input: answers })
  await withIo(recorded, () => runSetup(paths, ['--engine', 'pi'], { models }))
  const file = fileOf(paths)
  assert.equal(file.name, 'Nova')
  assert.equal(file.owner, 'Sam')
  assert.equal(file.initiative, 4)
  assert.deepEqual(file.profiles, { main: { model: 'openai/gpt-5' }, background: { use: 'pi', model: 'openai/gpt-5-mini' } })
  assert.deepEqual(file.lanes, { background: { profile: 'background' } })
  assert.deepEqual(file.channels, { telegram: { kind: 'telegram', tokenEnv: 'BOT_TOKEN', chatId: '4242' } })
  assert.equal('limits' in file, false)
  assert.match(recorded.stdout, /Its name \[Old\]/)
  assert.match(recorded.stdout, /Initiative \[3\]/)
  assert.match(recorded.stdout, /2 {2}Proposes, then waits\. It looks for work worth doing and proposes it\./)
  // The steps come in the order of src/onboarding/steps.ts, each with its number, its question and why.
  assert.match(recorded.stdout, /1\/10 {2}Who are you two\?[\s\S]*2\/10 {2}Which model does it think with\?[\s\S]*3\/10 {2}What kind of assistant do you want\?[\s\S]*4\/10 {2}How much should it do by itself\?\nThis decides more than any other answer\./)
  // Each level with its line, and Enter keeps full power.
  assert.match(recorded.stdout, /\n {2}1 {2}Full power \(the default\)\. It runs commands[\s\S]*\n {2}4 {2}Locked down\.[\s\S]*Power \(a number or a name\) \[full\]: [\s\S]*What may it do alone\?/)
  // The table of kinds of action, each with what it does now.
  assert.match(recorded.stdout, / 5 {2}Send email and messages as you +does it\n/)
  assert.equal('presets' in fileOf(paths), false)
  assert.match(recorded.stdout, /Set: name, initiative, profiles\.main\.model, .*channels\.telegram\.chatId\./)
  assert.match(recorded.stdout, /keys set BOT_TOKEN/)

  // Something that is not a variable name may be the token itself: refused, and not printed back.
  const token = '123456:AAH-secret-token-value'
  const leaked = recordIo({ input: [...Array(15).fill(''), '', token] })
  await assert.rejects(withIo(leaked, () => runSetup(paths, ['--engine', 'pi'], { models })), /Do not type the token itself/)
  assert.equal((leaked.stdout + leaked.stderr).includes(token), false)
  assert.equal(readFileSync(paths.config, 'utf8').includes(token), false)
  assert.equal(fileOf(paths).channels.telegram.tokenEnv, 'BOT_TOKEN')

  // With no login, it explains the two ways to sign in and carries on.
  const none = recordIo({ input: ['', '', '', '', ''] })
  await withIo(none, () => runSetup(freshPaths(), ['--engine', 'pi'], { models: async () => ({ usable: [], known: KNOWN }) }))
  assert.match(none.stdout, /ChatGPT\/Codex login/)
  assert.match(none.stdout, /an API key in an environment variable/)
  assert.match(none.stdout, /The settings and rules files pass their check\./)
})

test('setup tightens kinds of action by flag or at the table, and writes nothing when the review is declined', async () => {
  const paths = freshPaths()
  const flagged = await setup(paths, ['--yes', '--ask', 'send,push', '--never', 'pay'])
  assert.equal(flagged.code, 0, flagged.stderr)
  const rules = policyOf(paths) as unknown as Record<string, string[]>
  assert.ok(rules.alwaysAsk!.includes('send_mail') && rules.alwaysAsk!.includes('Bash(git push)'))
  assert.ok(rules.deny!.includes('mcp__*__pay*'))
  assert.match(flagged.stdout, /\* Alone +Run commands and change files on this machine: does it\.\n[\s\S]*Send email and messages as you: asks you first \(changed\)\.\n[\s\S]*Spend money or pay: never \(changed\)\./)
  const bad = await setup(paths, ['--yes', '--never', 'outside'])
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /"outside" cannot be set to "never"/)
  assert.match((await setup(paths, ['--yes', '--ask', 'nosuch'])).stderr, /--ask takes kinds of action: commands, delete, push/)

  // At the table: kind 6 (pay) back to "do it". Then "n" at the review: nothing is written. (Name, owner, timezone,
  // two models, the character, the power; the table and the pick; eleven more kept; the review.)
  const before = { config: readFileSync(paths.config, 'utf8'), policy: readFileSync(paths.policy, 'utf8') }
  const declined = recordIo({ input: ['', '', '', '', '', '', '', '6', 'd', ...Array(11).fill(''), 'n'] })
  await withIo(declined, () => runSetup(paths, ['--engine', 'pi'], { models: fakeModels }))
  assert.match(declined.stdout, /Spend money or pay: does it\./)
  assert.match(declined.stdout, /Nothing was changed\. Run setup again whenever you like\./)
  assert.deepEqual({ config: readFileSync(paths.config, 'utf8'), policy: readFileSync(paths.policy, 'utf8') }, before)
  // The same, accepted: the deny rules onboarding wrote are gone, the others stay.
  const accepted = recordIo({ input: ['', '', '', '', '', '', '', '6', 'd', ...Array(11).fill(''), 'y'] })
  await withIo(accepted, () => runSetup(paths, ['--engine', 'pi'], { models: fakeModels }))
  assert.equal('deny' in policyOf(paths), false)
  assert.ok((policyOf(paths) as unknown as Record<string, string[]>).alwaysAsk!.includes('send_mail'))
})

// --- config ---------------------------------------------------------------------------------------

test('config get says where a value comes from; set checks before it writes', async () => {
  const paths = makeHome()
  assert.match((await run(paths, ['config', 'get', 'initiative'])).stdout, /initiative = 3\nFrom the default\./)
  assert.match((await run(paths, ['config', 'get', 'name'])).stdout, /name = "Nyx"\nFrom config\.json\. The default is "Assistant"\./)
  // A key with a dot in it is found as typed.
  assert.match((await run(paths, ['config', 'get', 'memory.limits.USER.md'])).stdout, /= 6000/)

  // A bad value is refused with the schema's message, and the file is left byte for byte.
  const before = readFileSync(paths.config, 'utf8')
  const bad = await run(paths, ['config', 'set', 'initiative', '9'])
  assert.equal(bad.code, 1)
  assert.match(bad.stderr, /Not saved\. config\.json was left as it was/)
  assert.match(bad.stderr, /initiative: must be <= 4/)
  const unknown = await run(paths, ['config', 'set', 'limits.nope', '1'])
  assert.match(unknown.stderr, /unknown setting: nope/)
  assert.equal((await run(paths, ['config', 'set', 'lanes.chat.profile', 'fast'])).code, 1)
  assert.equal(readFileSync(paths.config, 'utf8'), before)

  // Values: JSON where it parses, text where the setting is text.
  assert.equal((await run(paths, ['config', 'set', 'initiative', '4'])).code, 0)
  await run(paths, ['config', 'set', 'owner', '123'])
  await run(paths, ['config', 'set', 'quietHours', '["22:00","07:00"]'])
  await run(paths, ['config', 'set', 'profiles.main.model', 'openai/gpt-5'])
  const file = fileOf(paths)
  assert.equal(file.initiative, 4)
  assert.equal(file.owner, '123')
  assert.deepEqual(file.quietHours, ['22:00', '07:00'])
  assert.deepEqual(file.profiles, { main: { model: 'openai/gpt-5' } })

  // --local goes to config.local.json, which wins, and get names it.
  await run(paths, ['config', 'set', 'limits.dailyCost', '2.5', '--local'])
  assert.deepEqual(JSON.parse(readFileSync(join(paths.root, 'config.local.json'), 'utf8')), { limits: { dailyCost: 2.5 } })
  const got = JSON.parse((await run(paths, ['config', 'get', 'limits.dailyCost', '--json'])).stdout)
  assert.deepEqual(got, { path: 'limits.dailyCost', value: 2.5, set: true, from: 'config.local.json', alsoIn: ['default'] })
  const shadowed = await run(paths, ['config', 'set', 'limits.dailyCost', '9'])
  assert.match(shadowed.stdout, /still 2\.5 in force, because config\.local\.json sets it too/)
  // The two files are checked together: one may name what the other defines.
  await run(paths, ['config', 'set', 'profiles.fast', '{"use":"pi"}', '--local'])
  assert.equal((await run(paths, ['config', 'set', 'lanes.chat.profile', 'fast'])).code, 0)

  // The environment layer is named too.
  process.env.ASSISTANT_CONFIG = JSON.stringify({ port: 7999 })
  try {
    assert.match((await run(paths, ['config', 'get', 'port'])).stdout, /port = 7999\nFrom the environment \(ASSISTANT_CONFIG\)/)
  } finally {
    delete process.env.ASSISTANT_CONFIG
  }

  // unset takes the key out and the default applies again.
  assert.match((await run(paths, ['config', 'unset', 'initiative'])).stdout, /It is now 3\./)
  assert.equal('initiative' in fileOf(paths), false)
  assert.match((await run(paths, ['config', 'unset', 'initiative'])).stdout, /does not set initiative\. Nothing was changed\./)
  const diff = JSON.parse((await run(paths, ['config', 'diff', '--json'])).stdout) as { path: string; from: string }[]
  assert.deepEqual(diff.find((d) => d.path === 'limits.dailyCost'), { path: 'limits.dailyCost', default: 0, now: 2.5, from: 'config.local.json' })
  assert.equal(diff.some((d) => d.path === 'initiative' || d.path === '$schema'), false)

  const missing = await run(paths, ['config', 'get', 'nope'])
  assert.equal(missing.code, 1)
  assert.match(missing.stderr, /no setting called "nope"/)
  assert.equal((await run(paths, ['config', 'frobnicate'])).code, 2)
})

test('config doc lists every setting from the schema, including a part\'s own', async () => {
  registerSettings('clitest', {
    description: 'Settings of a part made up for this test.',
    schema: { type: 'object', additionalProperties: false, properties: { depth: { type: 'integer', minimum: 1, maximum: 9, description: 'How deep to look.' } } },
    defaults: { depth: 3 },
  })
  const paths = makeHome({ settings: { clitest: { depth: 5 } } })
  const text = (await run(paths, ['config', 'doc'])).stdout
  assert.match(text, /limits\.dailyCost\n {4}Number, 0 or more\. Default 0\. Now 0\./)
  assert.match(text, /initiative\n {4}Whole number, 1 to 4\. Default 3\. Now 3\./)
  assert.match(text, /settings\.clitest\.depth\n {4}Whole number, 1 to 9\. Default 3\. Now 5 \(from config\.json\)\.\n {4}How deep to look\./)
  assert.match(text, /profiles\.<name>\.model\n {4}Text\./)
  const only = (await run(paths, ['config', 'doc', 'limits'])).stdout
  assert.match(only, /limits\.turnMinutes/)
  assert.doesNotMatch(only, /initiative/)
  // Every top-level setting of the schema has an entry, so a new setting cannot be left out of the reference.
  const entries = settingsDoc(fullDefaults(), fullDefaults())
  for (const key of Object.keys(fullDefaults())) assert.ok(entries.some((e) => e.parts[0] === key), `no entry for ${key}`)
  const page = settingsMarkdown(entries)
  assert.match(page, /^# Settings reference/)
  assert.match(page, /\| `limits\.dailyCost` \| number, 0 or more \| `0` \|/)
  assert.match(page, /\| `settings\.clitest\.depth` \| whole number, 1 to 9 \| `3` \| How deep to look\. \|/)
  assert.match((await run(paths, ['config', 'doc', '--markdown'])).stdout, /## limits/)
})

test('config edit saves what passes the check and leaves the file alone otherwise', async () => {
  const paths = makeHome()
  const before = readFileSync(paths.config, 'utf8')
  // The "editor" is a stand-in: it rewrites the draft it is handed.
  const editor = (change: (text: string) => string): Runner => async (_file, args) => {
    const draft = args.at(-1)!
    writeFileSync(draft, change(readFileSync(draft, 'utf8')))
    return { code: 0, stdout: '', stderr: '' }
  }
  const broken = await run(paths, ['config', 'edit'], { run: editor((t) => t.replace('"Nyx"', '"Nyx", "initiative": 7')) })
  assert.equal(broken.code, 1)
  assert.match(broken.stdout, /Not saved\. There is a problem:\n {2}initiative: must be <= 4/)
  assert.equal(readFileSync(paths.config, 'utf8'), before)
  assert.equal(existsSync(join(paths.root, '.config.edit.json')), false)
  const good = await run(paths, ['config', 'edit'], { run: editor((t) => t.replace('"Nyx"', '"Nova"')) })
  assert.match(good.stdout, /Saved/)
  assert.equal(fileOf(paths).name, 'Nova')
  assert.match((await run(paths, ['config', 'edit'], { run: editor((t) => t) })).stdout, /Nothing changed/)
})

// --- rules ----------------------------------------------------------------------------------------

test('rules test gives the wall\'s verdict and the reason, without running anything', async () => {
  // Full power, the default: ordinary work runs, credentials are refused, and outside text makes an effect ask.
  const full = makeHome()
  writeFileSync(full.policy, JSON.stringify({ allow: [], learned: [] }))
  const fullVerdict = async (...line: string[]) => JSON.parse((await run(full, ['rules', 'test', '--json', ...line])).stdout).verdict as { action: string; reason: string }
  assert.equal((await fullVerdict('bash', 'rm -rf ~/x')).action, 'allow')
  assert.equal((await fullVerdict('write', '/somewhere/else.txt')).action, 'allow')
  assert.equal((await fullVerdict('read', '~/.ssh/id_rsa')).action, 'deny')
  assert.equal((await fullVerdict('bash', 'git push origin main', '--tainted')).action, 'ask')
  assert.match((await run(full, ['rules', 'test', 'bash', 'git push origin main'])).stdout, /After the turn has read outside content: ask\./)

  // The careful preset: the wall as it was before full power.
  const paths = makeHome({ presets: ['careful'] })
  writeFileSync(paths.policy, JSON.stringify({ allow: [], learned: [] }))
  const verdict = async (...line: string[]) => {
    const got = await run(paths, ['rules', 'test', '--json', ...line])
    assert.equal(got.code, 0, got.stderr)
    return JSON.parse(got.stdout).verdict as { action: string; reason: string; rule: string }
  }
  assert.equal((await verdict('bash', 'ls -la')).action, 'allow')
  assert.deepEqual(await verdict('bash', 'rm -rf ~/x'), { outside: false, action: 'ask', reason: '"rm" always needs a yes.', rule: 'Bash(rm)', promotable: false })
  assert.equal((await verdict('bash', 'git commit -m wip')).rule, 'Bash(git commit)')
  assert.equal((await verdict('read', '~/.ssh/id_rsa')).action, 'deny')
  assert.equal((await verdict('write', join(paths.workspace, 'notes.txt'))).action, 'allow')
  assert.equal((await verdict('write', '/somewhere/else.txt')).action, 'ask')
  assert.equal((await verdict('mcp__mail__send', '{"to":"a@example.com"}')).action, 'ask')
  // The assistant's own tools are known by name, so they are judged as its own.
  assert.equal((await verdict('web_fetch', 'https://example.com/')).reason, 'One of my own tools.')
  // Dashes after "--" belong to the command under test.
  assert.equal((await verdict('bash', '--', 'ls', '--all')).action, 'allow')

  const text = (await run(paths, ['rules', 'test', 'bash', 'rm -rf ~/x'])).stdout
  assert.match(text, /^ask {4}It would ask you first, on a card\.\n {2}Call: {2}rm -rf ~\/x\n {2}Why: {3}"rm" always needs a yes\./)
  assert.match(text, /Nothing was run\./)

  // A rule changes the verdict; outside content takes it back.
  assert.equal((await run(paths, ['rules', 'allow', 'Bash(git commit)'])).code, 0)
  assert.equal((await verdict('bash', 'git commit -m wip')).action, 'allow')
  assert.equal((await verdict('bash', 'git commit -m wip', '--tainted')).action, 'ask')
  assert.match((await run(paths, ['rules', 'test', 'bash', 'git commit -m wip'])).stdout, /After the turn has read outside content: ask\./)
  assert.match((await run(paths, ['rules', 'remove', 'Bash(git commit)'])).stdout, /out of allow/)
  assert.equal((await verdict('bash', 'git commit -m wip')).action, 'ask')

  assert.equal((await run(paths, ['rules', 'test'])).code, 2)
  assert.equal((await run(paths, ['rules', 'allow', 'Bash(unclosed'])).code, 2)
})

test('adding a rule to a list the file does not have keeps that list\'s defaults', async () => {
  const paths = freshPaths()
  initHome(paths)
  assert.equal('alwaysAsk' in JSON.parse(readFileSync(paths.policy, 'utf8')), false)
  await run(paths, ['rules', 'ask', 'Bash(docker *)'])
  const policy = policyOf(paths)
  for (const rule of defaultPolicy().alwaysAsk) assert.ok(policy.alwaysAsk.includes(rule), rule)
  assert.ok(policy.alwaysAsk.includes('Bash(docker *)'))
  await run(paths, ['rules', 'deny', 'mcp__mail__delete*'])
  await run(paths, ['rules', 'mode', 'careful'])
  assert.deepEqual([policyOf(paths).deny, policyOf(paths).mode], [['mcp__mail__delete*'], 'careful'])
  const shown = (await run(paths, ['rules', 'show'])).stdout
  assert.match(shown, /Mode: careful\./)
  assert.match(shown, /Refused \(deny\):\n {2}mcp__mail__delete\*/)
})

// --- service --------------------------------------------------------------------------------------

const serviceInput = (over: Partial<ServiceInput> = {}): ServiceInput => ({
  platform: 'linux',
  suffix: '',
  name: 'Nyx',
  node: '/opt/node 22/bin/node',
  main: '/srv/assistant/main.ts',
  checkout: '/srv/assistant',
  home: '/home/sam/.assistant',
  envFile: '/home/sam/.assistant/private/env',
  logFile: '/home/sam/.assistant/private/service.log',
  path: '/opt/node 22/bin:/usr/bin:/bin',
  userHome: '/home/sam',
  uid: 501,
  user: 'sam',
  ...over,
})

test('the systemd unit runs this checkout with its home and env file, and restarts on failure', () => {
  const plan = servicePlan(serviceInput())
  assert.equal(plan.file, '/home/sam/.config/systemd/user/assistant.service')
  assert.equal(
    plan.text,
    `[Unit]
Description=Nyx, a personal assistant (/home/sam/.assistant)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/srv/assistant
Environment="PATH=/opt/node 22/bin:/usr/bin:/bin"
ExecStart="/opt/node 22/bin/node" --disable-warning=ExperimentalWarning --env-file-if-exists=/home/sam/.assistant/private/env /srv/assistant/main.ts start --home /home/sam/.assistant
Restart=on-failure
RestartSec=10
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=default.target
`,
  )
  assert.deepEqual(plan.commands.start, [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', 'assistant.service']])
  assert.deepEqual(plan.commands.logs, [['journalctl', '--user', '-u', 'assistant.service', '-f']])
  // A second assistant gets its own unit, and systemd's special characters are escaped.
  const second = servicePlan(serviceInput({ suffix: 'work', configHome: '/x/cfg', home: '/data/100% $HOME' }))
  assert.equal(second.file, '/x/cfg/systemd/user/assistant-work.service')
  assert.match(second.text, /start --home "\/data\/100%% \$\$HOME"\n/)
})

test('the launchd agent says the same in a plist', () => {
  const plan = servicePlan(serviceInput({ platform: 'darwin', userHome: '/Users/sam', home: '/Users/sam/a&b' }))
  assert.equal(plan.file, '/Users/sam/Library/LaunchAgents/local.assistant.plist')
  assert.match(plan.text, /<key>Label<\/key><string>local\.assistant<\/string>/)
  assert.match(plan.text, /<string>\/opt\/node 22\/bin\/node<\/string>\n {4}<string>--disable-warning=ExperimentalWarning<\/string>\n {4}<string>--env-file-if-exists=\/home\/sam\/\.assistant\/private\/env<\/string>\n {4}<string>\/srv\/assistant\/main\.ts<\/string>\n {4}<string>start<\/string>\n {4}<string>--home<\/string>\n {4}<string>\/Users\/sam\/a&amp;b<\/string>/)
  assert.match(plan.text, /<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/)
  assert.deepEqual(plan.commands.start, [['launchctl', 'bootstrap', 'gui/501', plan.file]])
  assert.deepEqual(plan.commands.stop, [['launchctl', 'bootout', 'gui/501/local.assistant']])
})

test('service install writes the file and runs the service manager only with --now', async () => {
  const paths = makeHome()
  const xdg = tempDir('xdg')
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = xdg
  try {
    const unit = join(xdg, 'systemd', 'user', 'assistant.service')
    const printed = await run(paths, ['service', 'print', '--platform', 'linux'])
    assert.match(printed.stdout, /ExecStart=.*main\.ts start --home /)
    assert.equal(existsSync(unit), false)

    const installed = await run(paths, ['service', 'install', '--platform', 'linux'])
    assert.equal(installed.code, 0, installed.stderr)
    assert.deepEqual(installed.ran, [])
    assert.match(readFileSync(unit, 'utf8'), new RegExp(`--env-file-if-exists=${join(paths.private, 'env')} `))
    assert.match(installed.stdout, /systemctl --user enable --now assistant\.service/)
    assert.match(installed.stdout, /journalctl --user -u assistant\.service -f/)
    // The file for keys is made, for the owner's eyes only.
    assert.equal(statSync(join(paths.private, 'env')).mode & 0o777, 0o600)
    assert.match((await run(paths, ['service', 'status', '--platform', 'linux'])).stdout, /Installed: .*\nNothing answers on its port: it is not running\./)

    const started = await run(paths, ['service', 'install', '--platform', 'linux', '--now'])
    assert.deepEqual(started.ran, [{ file: 'systemctl', args: ['--user', 'daemon-reload'] }, { file: 'systemctl', args: ['--user', 'enable', '--now', 'assistant.service'] }])
    const failed = await run(paths, ['service', 'install', '--platform', 'linux', '--now'], { run: async () => ({ code: 1, stdout: '', stderr: 'Failed to connect to bus' }) })
    assert.equal(failed.code, 1)
    assert.match(failed.stderr, /systemctl --user daemon-reload failed:\nFailed to connect to bus/)

    const removed = await run(paths, ['service', 'uninstall', '--platform', 'linux', '--now'])
    assert.deepEqual(removed.ran[0], { file: 'systemctl', args: ['--user', 'disable', '--now', 'assistant.service'] })
    assert.equal(existsSync(unit), false)
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
  }
})

test('keys stores a secret without ever printing it', async () => {
  const paths = makeHome({ channels: { phone: { kind: 'telegram', tokenEnv: 'CLI_TEST_BOT_TOKEN', chatId: '1' } as { kind: string } } })
  const secret = 'tok-en with spaces'
  const set = await run(paths, ['keys', 'set', 'CLI_TEST_BOT_TOKEN'], { input: [secret] })
  assert.equal(set.code, 0, set.stderr)
  await run(paths, ['keys', 'set', 'CLI_TEST_OTHER'], { input: ['first'] })
  await run(paths, ['keys', 'set', 'CLI_TEST_OTHER'], { input: ['second'] })
  const file = join(paths.private, 'env')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  // The file is what Node itself reads for --env-file, so it must parse back to the same values.
  const child = spawnSync(process.execPath, [`--env-file=${file}`, '-p', 'JSON.stringify([process.env.CLI_TEST_BOT_TOKEN, process.env.CLI_TEST_OTHER])'], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(child.stdout), [secret, 'second'])
  const listed = await run(paths, ['keys'])
  assert.match(listed.stdout, /CLI_TEST_BOT_TOKEN {2}stored {2}\(channels\.phone\.tokenEnv\)/)
  assert.equal((set.stdout + listed.stdout + (await run(paths, ['keys', '--json'])).stdout).includes('tok-en'), false)
  assert.match((await run(paths, ['keys', 'unset', 'CLI_TEST_OTHER'])).stdout, /Removed/)
  assert.doesNotMatch(readFileSync(file, 'utf8'), /CLI_TEST_OTHER/)
  assert.equal((await run(paths, ['keys', 'set', 'not-a-name'], { input: ['x'] })).code, 1)
})

// --- the client -----------------------------------------------------------------------------------

test('every client command says so when the assistant is not running, with exit code 3', async () => {
  const paths = makeHome({ port: 1 })
  for (const line of [['status'], ['send', 'hi'], ['cards'], ['cards', 'press', 'prepared', '1', 'accept'], ['events'], ['logs'], ['stop'], ['routine', 'run', 'heartbeat'], ['usage'], ['open'], ['chat']]) {
    const got = await run(paths, line)
    assert.equal(got.code, 3, line.join(' '))
    assert.match(got.stderr, /Nyx is not running: nothing answers at http:\/\/127\.0\.0\.1:1\/\nStart it with: node main\.ts start/, line.join(' '))
    // The command it suggests is for this home, not the usual one.
    assert.ok(got.stderr.includes(`node main.ts start --home ${paths.root}`), got.stderr)
  }
  const asJson = await run(paths, ['status', '--json'])
  assert.equal(asJson.code, 3)
  assert.deepEqual(JSON.parse(asJson.stdout), { running: false, url: 'http://127.0.0.1:1/' })
})

test('the client sends, waits for the reply, lists and answers cards, and shows the state', async () => {
  const { client, assistant, server, paths } = await serve(async ({ use, request }) => {
    if (/said yes/.test(request.prompt)) return (await use('bash', { command: 'git push' })).ok ? 'Pushed.' : 'Still waiting.'
    if (/push/.test(request.prompt)) {
      await use('pitch', { title: 'Tidy the downloads folder', why: '4 GB of installers', plan: 'Delete installers older than a month' })
      await use('bash', { command: 'git push' })
      return 'I need a yes to push.'
    }
    return 'Four.'
  })

  const waited = await client(['send', '--wait', 'two plus two?'])
  assert.equal(waited.code, 0, waited.stderr)
  assert.equal(waited.stdout, 'Four.\n')
  assert.deepEqual(JSON.parse((await client(['send', '--wait', '--json', 'again: two plus two?'])).stdout), { event: 2, how: 'queued', reply: 'Four.' })
  // A slash command is answered by the assistant's own code, and --wait prints that too.
  assert.match((await client(['send', '--wait', '/help'])).stdout, /\/status/)
  assert.match((await client(['send', 'push it'])).stdout, /Sent\. It is #3 in the queue\./)
  await assistant.settle()

  const status = (await client(['status'])).stdout
  assert.match(status, new RegExp(`^Nyx is running at http://127\\.0\\.0\\.1:${server.port}/\\n`))
  assert.match(status, /Cards {5}2 waiting for you \(1 approval, 1 idea\)\./)
  assert.match(status, /Lanes {5}chat: /)
  assert.match(status, /Spend {5}Today 0, this month 0\./)
  const state = JSON.parse((await client(['status', '--json'])).stdout)
  assert.equal(state.running, true)
  assert.equal(state.cards.length, 2)

  const cards = (await client(['cards'])).stdout
  assert.match(cards, /Needs your yes \(#1\): git push/)
  assert.match(cards, /Why it asks: "git push" always needs a yes\./)
  assert.match(cards, /Idea \(#1\): Tidy the downloads folder/)
  // One full command per card, for this assistant (its port and home), and the other choices by their word.
  assert.ok(cards.includes(`    node main.ts cards approve 1 --port ${server.port} --home ${paths.root}   (or: deny)\n`), cards)
  assert.ok(cards.includes(`    node main.ts cards do 1 --port ${server.port} --home ${paths.root}   (or: later, no, less)`), cards)
  assert.match((await client(['cards', 'later', '1', 'after the move'])).stdout, /Noted\./)
  assert.match((await client(['cards', 'approve', '1'])).stdout, /Approved\./)
  await assistant.settle()
  assert.match((await client(['cards'])).stdout, /Nothing is waiting for your answer\./)
  assert.equal(assistant.store.recentMessages(1)[0]!.text, 'Pushed.')
  // A card that is not open any more is an error, not a silent success.
  const gone = await client(['cards', 'approve', '1'])
  assert.equal(gone.code, 1)
  assert.equal((await client(['cards', 'approve'])).code, 2)

  const events = (await client(['events'])).stdout
  assert.match(events, /#1 .* done {2}chat {2}chat: Your message/)
  assert.equal(JSON.parse((await client(['events', '--json', '--limit', '2'])).stdout).length, 2)
  assert.match((await client(['logs'])).stdout, /ask +#3 git push/)
  assert.match((await client(['routine'])).stdout, /Routine +When +Lane +Prompt file +Next\n.*heartbeat +every 30 min +background +heartbeat\.md/s)
  assert.match((await client(['routine', 'run', 'heartbeat'])).stdout, /Running heartbeat now as #\d+\./)
  assert.match((await client(['routine', 'heartbeat'])).stdout, /Running heartbeat now as #\d+\./)
  assert.equal((await client(['routine', 'nope'])).code, 1)
  assert.equal((await client(['routine', 'run'])).code, 2)
  await assistant.settle()
  // The total comes first, then a line per day and a line per lane and model. --detail has every row.
  const usage = (await client(['usage'])).stdout
  assert.match(usage, /^Since \d{4}-\d\d-\d\d: \d+ turns, [\d,]+ tokens, cost 0\.00\.\n\nDay +Turns +Tokens +Cost\n2026-12-14 +\d+ /)
  assert.match(usage, /\nLane +Model +Turns +Tokens +Cost\n/)
  assert.match(usage, /background +scripted +2 /)
  assert.match((await client(['usage', '--detail'])).stdout, /Day +Lane +Model +Turns +Tokens +Cost\n2026-12-14 +/)
  assert.match((await client(['stop'])).stdout, /Nothing was running in the chat lane\./)
  // The link carries the key; the plain address elsewhere does not.
  assert.equal((await client(['open'])).stdout.trim(), `${server.url}?key=${server.key}`)
  assert.equal((status + cards + events).includes(server.key), false)
})

test('a client with the wrong key is told so, and a failed turn is not reported as a reply', async () => {
  const { client, server } = await serve(() => {
    throw Error('The model is not reachable.')
  })
  const failed = await client(['send', '--wait', 'hello?'])
  assert.equal(failed.code, 1)
  assert.equal(failed.stdout, '')
  assert.match(failed.stderr, /not reachable/)
  // Another home has another key.
  const other = await run(makeHome(), ['status', '--port', String(server.port)])
  assert.equal(other.code, 1)
  assert.match(other.stderr, /does not accept this home's key/)
  assert.equal(other.stderr.includes(server.key), false)
})

test('events --follow and logs --follow print what happens until the assistant stops', async () => {
  const { paths, assistant } = world(() => 'Done.')
  const server = await startServer(assistant, { port: 0 })
  const port = ['--port', String(server.port)]
  const events = recordIo()
  const logs = recordIo()
  const following = [withIo(events, () => cliCommand('events')!.run(context(paths, ['--follow', ...port]))), withIo(logs, () => cliCommand('logs')!.run(context(paths, ['--follow', ...port])))]
  try {
    await until(() => events.stdout.includes('Nothing has happened yet.'), 'the first listing')
    assistant.receive('go')
    assistant.store.log('error', 'Something worth a line.')
    await until(() => /started {2}#1 chat \(chat\)\n.*ended {4}#1 chat \(chat\)/s.test(events.stdout), 'the event to start and end')
    await until(() => logs.stdout.includes('Something worth a line.'), 'the new log line')
  } finally {
    // The commands end when the assistant goes away, so a failure above cannot leave them waiting.
    await server.close()
    await Promise.all(following)
  }
  assert.match(events.stderr, /Nyx stopped\./)
})

test('chat sends what is typed, prints the reply as it comes, and answers a card with a key', async () => {
  const { client, assistant } = await serve(async ({ use, say, request }) => {
    if (/said yes/.test(request.prompt)) return 'Pushed.'
    if (/push/.test(request.prompt)) {
      await use('bash', { command: 'git push' })
      return 'I need a yes to push.'
    }
    say('Hel')
    say('lo.')
    return 'Hello.'
  })
  // Typed: a message, a command, a message that ends at a card, a wrong key, yes, then leave.
  const session = await client(['chat'], { input: ['hi', '/usage', 'push it', 'maybe', 'y', '/quit'], interactive: true })
  assert.equal(session.code, 0, session.stderr)
  const text = session.stdout
  assert.match(text, /You are talking to Nyx\. \/quit leaves/)
  // Streamed text is not printed a second time when the finished message arrives.
  assert.equal(text.split('Hello.').length, 2)
  assert.match(text, /Month so far/)
  assert.match(text, /· git push\n/)
  // At a keyboard the card is brought up, and the next line typed answers it: a wrong key is asked again.
  assert.ok(text.endsWith('  · git push\nI need a yes to push.\n  Needs your yes (#1): git push\n    Why it asks: "git push" always needs a yes.\n  y = yes, n = no, Enter = decide later > \n  Type y or n, or press Enter to decide later.\n  y = yes, n = no, Enter = decide later > \n  Approved.\n> \n'), text)
  await assistant.settle()
  assert.equal(assistant.store.recentMessages(1)[0]!.text, 'Pushed.')
  assert.deepEqual(assistant.store.recentMessages(10).filter((m) => m.role === 'user').map((m) => [m.text, m.channel]), [['hi', 'terminal'], ['/usage', 'terminal'], ['push it', 'terminal']])
})

// --- round three: honest checks, hints that keep the home, cards from parts --------------------------

test('doctor says ok, warning or problem per line, ends with one next step, and fails on a problem', async () => {
  const paths = makeHome({ profiles: { main: { use: 'clitest' } } })
  const doctor = (...args: string[]) => run(paths, ['doctor', ...args])
  // No model chosen is not "ok": it runs, and it deserves a look.
  const unset = await doctor()
  assert.equal(unset.code, 0, unset.stderr)
  assert.match(unset.stdout, /^ok {6}Node /)
  assert.match(unset.stdout, /\nwarning Profile "main" \(used by .*\): no model is chosen, so clitest picks one itself\./)
  assert.match(unset.stdout, /\nIt will run\. 1 thing deserves a look\.\nNext: Choose the model: node main\.ts config set profiles\.main\.model <provider\/id> --home /)
  assert.doesNotMatch(unset.stdout, /\{\s*"/)

  // A fallback the engine has never heard of is a problem, with the exit code to match.
  await run(paths, ['config', 'set', 'profiles.main.model', 'openai/gpt-5'])
  await run(paths, ['config', 'set', 'profiles.spare', '{"use":"clitest","model":"nosuch/model"}'])
  await run(paths, ['config', 'set', 'profiles.main.fallback', '["spare"]'])
  const broken = await doctor()
  assert.equal(broken.code, 1)
  assert.match(broken.stdout, /\nok {6}Profile "main" \(used by .*\): openai\/gpt-5\n/)
  assert.match(broken.stdout, /\nproblem Profile "spare" \(used by the fallback of "main"\): clitest does not know the model "nosuch\/model"\./)
  assert.match(broken.stdout, /\n1 of these will stop it from working\.\n/)
  assert.match(broken.stdout, /\nNext: Give "spare" a model that exists: /)
  const asJson = JSON.parse((await doctor('--json')).stdout) as { findings: { level: string; text: string }[]; next: string }
  assert.equal(asJson.findings.filter((f) => f.level === 'problem').length, 1)

  // A model it knows with no login for its provider cannot answer either. Unused, the same fault is only a warning.
  await run(paths, ['config', 'set', 'profiles.spare.model', 'other/big'])
  assert.match((await doctor()).stdout, /\nproblem Profile "spare" .*: other\/big cannot be used yet, because there is no login or API key for other\./)
  await run(paths, ['config', 'unset', 'profiles.main.fallback'])
  const unused = await doctor()
  assert.equal(unused.code, 0)
  assert.match(unused.stdout, /\nwarning Profile "spare" \(not used\): other\/big cannot be used yet/)

  // With fake answers: an engine that has no login at all is a problem when the chat depends on it.
  const none = await examine(makeHome(), { models: async () => ({ usable: [], known: KNOWN }), running: async () => false })
  const main = none.findings.find((f) => f.text.startsWith('Profile "main"'))!
  assert.equal(main.level, 'problem')
  assert.match(main.text, /no model is chosen, and pi has no login or API key yet\./)
  assert.match(none.next, /ChatGPT\/Codex login/)
  assert.doesNotMatch(none.next, /claude code/i)

  // Settings that do not pass their check stop it there, with the problems explained.
  const bad = makeHome()
  writeFileSync(bad.config, JSON.stringify({ name: 'Nyx', limits: { dailyCots: 4 } }))
  const stopped = await run(bad, ['doctor'])
  assert.equal(stopped.code, 1)
  assert.match(stopped.stdout, /problem Settings: .*does not pass its check:\n.*dailyCots.*Did you mean limits\.dailyCost\?/s)
})

test('doctor reports the power level, and says without a warning when the guard is off and other people\'s text comes in', async () => {
  const paths = makeHome()
  writeFileSync(paths.policy, JSON.stringify({ allow: [], learned: [] }))
  const look = async () => (await examine(paths, { models: fakeModels, running: async () => false })).findings
  const power = (found: { text: string }[]) => found.find((f) => f.text.startsWith('Power: '))!
  let found = await look()
  assert.match(power(found).text, /^Power: full\. It acts without asking, also after reading someone else's text; .*To have it ask after such text: node main\.ts rules guard on.*\. To have it ask before every effect: node main\.ts preset add careful/)
  assert.ok(!found.some((f) => f.level === 'warning' && /guard|other people/.test(f.text)), JSON.stringify(found))

  // A mailbox, a watched page or a webhook with the guard off (the default): said once, plainly, as information, with the way to switch the guard on.
  writeFileSync(paths.config, JSON.stringify({ ...fileOf(paths), sources: { inbox: { kind: 'imap', everyMinutes: 5, options: { host: 'imap.example.com', user: 'sam', passwordEnv: 'MAIL_PASSWORD' } }, notes: { kind: 'file', everyMinutes: 5, path: join(paths.workspace, 'notes.md') } } }))
  found = await look()
  const said = found.find((f) => /outside-text guard is off/.test(f.text))
  assert.ok(said, JSON.stringify(found))
  assert.equal(said!.level, 'ok', 'full power without asks is the owner\'s choice: no warning on every run')
  assert.match(said!.text, /through the mailbox "inbox"/)
  assert.doesNotMatch(said!.text, /notes/)
  assert.match(said!.text, /rules guard on/)
  assert.ok(!found.some((f) => f.level === 'warning' && /guard|other people/.test(f.text)), JSON.stringify(found))

  // With the guard on, the same sources need no line, and the power line says the guard is on.
  const on = await run(paths, ['rules', 'guard', 'on'])
  assert.equal(on.code, 0, on.stderr)
  const file = JSON.parse(readFileSync(paths.policy, 'utf8'))
  assert.deepEqual([file.afterOutside, file.taintedMemory], ['ask', 'ask'])
  found = await look()
  assert.ok(!found.some((f) => /outside-text guard is off/.test(f.text)))
  assert.match(power(found).text, /^Power: full, with the outside-text guard on, from policy\.json/)
  // And off again: the file says nothing about it, so the default applies.
  assert.equal((await run(paths, ['rules', 'guard', 'off'])).code, 0)
  assert.deepEqual(['afterOutside', 'taintedMemory'].filter((key) => key in JSON.parse(readFileSync(paths.policy, 'utf8'))), [])

  // Careful, from a preset, names the preset.
  writeFileSync(paths.config, JSON.stringify({ ...fileOf(paths), sources: {}, presets: ['family'] }))
  found = await look()
  assert.match(power(found).text, /^Power: careful, from the preset "family"\. It asks before every action with an effect/)
  // "rules guard off" lies over a preset that puts the guard on.
  assert.equal((await run(paths, ['rules', 'guard', 'off'])).code, 0)
  assert.equal(JSON.parse(readFileSync(paths.policy, 'utf8')).afterOutside, 'allow')
})

test('doctor loads the home\'s extensions without registering anything, and says where a broken one fails', async () => {
  const paths = makeHome()
  mkdirSync(paths.extensions, { recursive: true })
  writeFileSync(
    join(paths.extensions, 'tides.ts'),
    [
      'export default (api) => {',
      "  api.registerTool(() => ({ name: 'cli_test_tides', description: 'High and low water.', parameters: { type: 'object', properties: {} }, run: async () => 'High at 14:10.' }))",
      "  api.registerCommand({ name: 'clitesttides', description: 'Tides today', run: () => 'High at 14:10.' })",
      "  api.registerHook('tick', () => { throw Error('a hook must not run in a dry load') })",
      '}',
      '',
    ].join('\n'),
  )
  writeFileSync(join(paths.extensions, 'broken.ts'), ['export default (api) => {', '  const settings = undefined', '  api.registerCommand({ name: settings.name })', '}', ''].join('\n'))
  writeFileSync(join(paths.extensions, 'notes.txt'), 'not code')

  const { assistant } = world(() => 'ok', { paths })
  const reports = await inspectExtensions(assistant)
  assert.deepEqual(reports.map((r) => [r.file, r.ok]), [['broken.ts', false], ['tides.ts', true]])
  assert.equal(reports[0]!.at, 'broken.ts:3')
  assert.match(reports[0]!.error!, /Cannot read properties of undefined/)
  assert.deepEqual(reports[1]!.tools, ['cli_test_tides'])
  assert.deepEqual(reports[1]!.registered, [{ what: 'tool', names: ['cli_test_tides'] }, { what: 'chat command', names: ['/clitesttides'] }, { what: 'hook', names: ['tick'] }])
  // Nothing reached the real registry.
  assert.equal(cliCommand('clitesttides'), undefined)
  assert.equal((await run(paths, ['help', '--json'])).stdout.includes('clitesttides'), false)
  assistant.store.close()

  const doctor = await run(paths, ['doctor'])
  assert.equal(doctor.code, 1)
  assert.match(doctor.stdout, /\nproblem Extension broken\.ts does not load: Cannot read properties of undefined.* \(broken\.ts:3\)\n/)
  assert.match(doctor.stdout, /\nok {6}Extension tides\.ts: 1 tool \(cli_test_tides\), 1 chat command \(\/clitesttides\), 1 hook \(tick\)\n/)
  // What the wall does with the new tool today, and the exact line that changes it.
  const tool = /\n(ok|warning) +Its tool "cli_test_tides" (runs without asking|asks on every call): .*/.exec(doctor.stdout)
  assert.ok(tool, doctor.stdout)
  assert.ok(doctor.stdout.includes(tool[2] === 'runs without asking' ? `node main.ts rules ask "cli_test_tides" --home ${paths.root}` : `node main.ts rules allow "cli_test_tides" --home ${paths.root}`), doctor.stdout)
  // With a model that can be reached, the broken extension is the next thing to fix. (Here the
  // engine's answer is given, so the test does not depend on whether this machine has a login.)
  const signedIn = await examine(paths, { models: async () => ({ usable: KNOWN, known: KNOWN }), running: async () => false })
  assert.match(signedIn.next, /^Fix broken\.ts:3 in /)

  // "rules test" knows the extension's tool as one of the assistant's own, like the running assistant does.
  const verdict = JSON.parse((await run(paths, ['rules', 'test', '--json', 'cli_test_tides', '{}'])).stdout).verdict as { action: string; reason: string }
  assert.equal(verdict.action === 'allow' ? verdict.reason : 'asks', tool[2] === 'runs without asking' ? 'One of my own tools.' : 'asks')
})

test('config set suggests the nearest key, refuses text where a list belongs, and shows a whole example', async () => {
  const paths = makeHome()
  const before = readFileSync(paths.config, 'utf8')
  const refused = async (...line: string[]) => {
    const got = await run(paths, ['config', 'set', ...line])
    assert.equal(got.code, 1, line.join(' '))
    return got.stderr
  }
  assert.match(await refused('limits.dailyCots', '4'), /Did you mean limits\.dailyCost\?/)
  assert.match(await refused('profiles.main.modle', 'x'), /Did you mean profiles\.main\.model\?/)
  // Text where a list belongs: said plainly, with the line that would work.
  const list = await refused('profiles.main.fallback', 'fast')
  assert.match(list, /profiles\.main\.fallback is a list/)
  assert.ok(list.includes(`node main.ts config set profiles.main.fallback '["fast"]' --home ${paths.root}`), list)
  assert.match(await refused('quietHours', '22:00'), /quietHours is a list/)
  // One field of a thing that does not exist yet: the whole thing in one line.
  const sibling = await refused('profiles.fast.model', 'openai/gpt-5-mini')
  assert.ok(sibling.includes(`node main.ts config set profiles.fast '{"use":"pi","model":"openai/gpt-5-mini"}' --home ${paths.root}`), sibling)
  assert.match(await refused('channels.phone.tokenEnv', 'PHONE_TOKEN'), /config set channels\.phone '\{"kind":/)
  assert.equal(readFileSync(paths.config, 'utf8'), before)
  const typo = await run(paths, ['config', 'get', 'limits.dailyCots'])
  assert.equal(typo.code, 1)
  assert.match(typo.stderr, /Did you mean limits\.dailyCost\?/)
  // The pasted example is accepted.
  assert.equal((await run(paths, ['config', 'set', 'profiles.fast', '{"use":"pi","model":"openai/gpt-5-mini"}'])).code, 0)
  assert.equal((await run(paths, ['config', 'set', 'profiles.main.fallback', '["fast"]'])).code, 0)
  assert.equal((await run(paths, ['check'])).code, 0)
})

test('prompt --routine prints what the routine would be told, offline, and unknown names get the real ones', async () => {
  const paths = makeHome()
  const told = await run(paths, ['prompt', '--routine', 'morning'])
  assert.equal(told.code, 0, told.stderr)
  // The standing instructions, the state it is shown, and the routine's own file with its blanks filled in.
  assert.match(told.stdout, /<state>/)
  assert.doesNotMatch(told.stdout, /\{\{\w+\}\}/)
  const file = readFileSync(join(checkout, 'prompts', 'morning.md'), 'utf8')
  const firstWords = file.split('\n').find((line) => line.trim() && !line.includes('{{'))!
  assert.ok(told.stdout.includes(firstWords.trim()), told.stdout.slice(-1500))
  // Asking does not count as the routine having run.
  const again = await run(paths, ['prompt', '--routine', 'morning'])
  assert.equal(again.stdout, told.stdout)

  const noRoutine = await run(paths, ['prompt', '--routine', 'nope'])
  assert.equal(noRoutine.code, 2)
  assert.match(noRoutine.stderr, /no routine called "nope".*heartbeat.*morning/s)
  const noLane = await run(paths, ['prompt', '--lane', 'nosuch'])
  assert.equal(noLane.code, 2)
  assert.match(noLane.stderr, /no lane called "nosuch".*chat.*background.*worker/s)
  assert.equal((await run(paths, ['prompt', '--lane', 'background'])).code, 0)

  // The routines are listed from the settings alone, with the file each one reads.
  const offline = await run(makeHome({ port: 1 }), ['routine', 'list'])
  assert.equal(offline.code, 0, offline.stderr)
  assert.match(offline.stdout, /Routine +When +Lane +Prompt file/)
  assert.match(offline.stdout, /heartbeat +every 30 min +background +heartbeat\.md/)
  assert.match(offline.stdout, /Nyx is not running, so nothing runs until it is started\./)
  assert.match(offline.stdout, /prompt --routine <name> --home /)
  const rows = JSON.parse((await run(makeHome({ port: 1 }), ['routine', '--json'])).stdout) as { name: string; prompt: string; next: null }[]
  assert.ok(rows.some((r) => r.name === 'morning' && r.prompt === 'morning.md' && r.next === null))
})

test('piped chat sends every line as a message while cards wait, and lists each card once', async () => {
  const { client, assistant, paths, server } = await serve(async ({ use, request }) => {
    if (/first push/.test(request.prompt)) await use('bash', { command: 'git push' })
    if (/second push/.test(request.prompt)) await use('bash', { command: 'git push --tags' })
    return 'Noted.'
  })
  assistant.receive('first push')
  await assistant.settle()
  assistant.receive('second push')
  await assistant.settle()
  assert.equal(assistant.store.all("SELECT id FROM approvals WHERE status='pending'").length, 2)

  const session = await client(['chat'], { input: ['hello', '/help'] })
  assert.equal(session.code, 0, session.stderr)
  // Both lines went in as messages: neither was eaten as an answer to a card.
  const mine = assistant.store.recentMessages(20).filter((m) => m.role === 'user' && m.channel === 'terminal').map((m) => m.text)
  assert.deepEqual(mine, ['hello', '/help'])
  assert.equal(assistant.store.all("SELECT id FROM approvals WHERE status='pending'").length, 2)
  assert.match(session.stdout, /2 cards waiting for your answer:/)
  // Each card once, with the command that answers it.
  assert.equal(session.stdout.split('Needs your yes (#1)').length, 2, session.stdout)
  assert.equal(session.stdout.split('Needs your yes (#2)').length, 2, session.stdout)
  assert.ok(session.stdout.includes(`node main.ts cards approve 1 --port ${server.port} --home ${paths.root}`), session.stdout)
  assert.doesNotMatch(session.stdout, /y = yes, n = no/)
  assert.match(session.stdout, /\/status/)
})

test('a part\'s cards are listed with their actions and pressed from the terminal', async () => {
  const pressed: string[] = []
  const open = new Set(['7'])
  registerCards({
    part: 'clitest',
    cards: () => [...open].map((id) => ({ id, title: 'Reply to the landlord', text: 'A draft is ready.', detail: 'Dear Ms Okafor,\nThe boiler is fixed.', actions: [{ id: 'accept', label: 'Send it', primary: true }, { id: 'revise', label: 'Change it' }, { id: 'drop', label: 'Drop it' }], created: 0 })),
    act: (_assistant, id, action, note) => {
      if (!open.has(id)) return { ok: false, text: '' }
      if (action !== 'accept' && action !== 'revise' && action !== 'drop') return { ok: false, text: `"${action}" is not one of this card's actions.` }
      pressed.push(`${id} ${action} ${note}`.trim())
      if (action !== 'revise') open.delete(id)
      return { ok: true, text: action === 'accept' ? 'Sent.' : action === 'revise' ? 'I will change it.' : 'Dropped.' }
    },
  })
  try {
    const { client, paths, server } = await serve(() => 'ok')
    const cards = (await client(['cards'])).stdout
    assert.match(cards, /Reply to the landlord \(clitest 7\)\n/)
    assert.match(cards, /A draft is ready\./)
    assert.match(cards, /Dear Ms Okafor,/)
    assert.match(cards, /Send it.*Change it.*Drop it/s)
    assert.ok(cards.includes(`node main.ts cards press clitest 7 accept --port ${server.port} --home ${paths.root}   (or: revise, drop)`), cards)
    assert.match((await client(['status'])).stdout, /Cards {5}1 waiting for you \(1 other card\)\./)

    assert.match((await client(['cards', 'press', 'clitest', '7', 'revise', 'shorter,', 'please'])).stdout, /I will change it\./)
    assert.deepEqual(pressed, ['7 revise shorter, please'])
    const wrong = await client(['cards', 'press', 'clitest', '7', 'explode'])
    assert.equal(wrong.code, 1)
    assert.match(wrong.stderr, /not one of this card's actions/)
    assert.equal((await client(['cards', 'press', 'clitest'])).code, 2)

    // In chat at a keyboard the card comes up and a number presses its button.
    const session = await client(['chat'], { input: ['1', '/quit'], interactive: true })
    assert.match(session.stdout, /Reply to the landlord \(clitest 7\)/)
    assert.match(session.stdout, /1 = Send it, 2 = Change it, 3 = Drop it, Enter = decide later > /)
    assert.match(session.stdout, /Sent\./)
    assert.deepEqual(pressed, ['7 revise shorter, please', '7 accept'])
    assert.match((await client(['cards'])).stdout, /Nothing is waiting for your answer\./)
    const gone = await client(['cards', 'press', 'clitest', '7', 'accept'])
    assert.equal(gone.code, 1)
    assert.match(gone.stderr, /no open card "7" from clitest/)
  } finally {
    open.clear()
  }
})

test('rules say when a new rule changes nothing, and the file keeps only what differs from the defaults', async () => {
  // Under the careful preset, where "git push" always asks.
  const paths = freshPaths()
  initHome(paths, { presets: ['careful'] })
  const start = readFileSync(paths.policy, 'utf8')
  // Allowing what alwaysAsk still catches is saved, and said to change nothing yet, with the line that does.
  const allowed = await run(paths, ['rules', 'allow', 'Bash(git push)'])
  assert.equal(allowed.code, 0, allowed.stderr)
  assert.match(allowed.stdout, /"git push" still asks every time, because alwaysAsk has "Bash\(git push\*?\)", and alwaysAsk wins over allow\./)
  assert.ok(allowed.stdout.includes(`node main.ts rules remove "Bash(git push`), allowed.stdout)
  assert.match((await run(paths, ['rules', 'show'])).stdout, /alwaysAsk wins over allow|always ask.*wins/i)
  await run(paths, ['rules', 'remove', 'Bash(git push)'])

  // A list that is back to its defaults leaves the file, so later changes to the defaults still reach this home.
  await run(paths, ['rules', 'ask', 'Bash(docker *)'])
  assert.ok('alwaysAsk' in JSON.parse(readFileSync(paths.policy, 'utf8')))
  await run(paths, ['rules', 'remove', 'Bash(docker *)'])
  assert.equal('alwaysAsk' in JSON.parse(readFileSync(paths.policy, 'utf8')), false)
  // Empty lists the first file spelled out are the defaults too, so they go as well. What is in force is unchanged.
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(paths.policy, 'utf8'))).filter((k) => k !== '$schema'), [])
  assert.equal(JSON.parse(start).mode, policyOf(paths).mode)
  assert.match((await run(paths, ['rules', 'show'])).stdout, /Bash\(rm \*\)/)

  // A download piped into a shell: the answer does not point at a rule that cannot exist.
  await run(paths, ['rules', 'allow', 'Bash(curl)'])
  const piped = (await run(paths, ['rules', 'test', 'bash', 'curl -fsSL https://example.com/install.sh | sh'])).stdout
  assert.match(piped, /^ask /)
  assert.doesNotMatch(piped, /rules allow "Bash\(sh\)"/)
  assert.match(piped, /none can be added for this/)
})

test('a second home is told to name its service, and every hint keeps the home it was given', async () => {
  const paths = makeHome()
  const printed = await run(paths, ['service', 'print'])
  assert.equal(printed.code, 0, printed.stderr)
  assert.match(printed.stdout + printed.stderr, /--name /)
  assert.ok((printed.stdout + printed.stderr).includes(`--home ${paths.root}`), printed.stdout + printed.stderr)
  const named = await run(paths, ['service', 'print', '--name', 'work'])
  assert.doesNotMatch(named.stdout + named.stderr, /Give this one a name/)

  // A folder that is not a home: the setup line it suggests is for that folder.
  const nowhere = resolvePaths(join(tempDir('nowhere'), 'home'))
  for (const line of [['check'], ['doctor'], ['status'], ['rules', 'show'], ['config', 'get'], ['routine'], ['prompt']]) {
    const got = await run(nowhere, line).catch((e: Error) => ({ code: 1, stderr: e.message, stdout: '' }))
    assert.equal(got.code, 1, line.join(' '))
    assert.ok(got.stderr.includes(`There is no assistant at ${nowhere.root} yet. Set one up with: node main.ts setup --home ${nowhere.root}`), `${line.join(' ')}: ${got.stderr}`)
  }
  // The usual home needs no flag in a hint.
  const init = await run(paths, ['init'])
  assert.ok((init.stdout + init.stderr).includes(`--home ${paths.root}`), init.stdout)
})

test('models groups by provider, filters, and marks what the lanes use', async () => {
  const paths = makeHome({ profiles: { main: { use: 'clitest', model: 'openai/gpt-5' } } })
  const models = (...args: string[]) => run(paths, ['models', '--engine', 'clitest', ...args])
  const summary = await models()
  assert.equal(summary.code, 0, summary.stderr)
  assert.match(summary.stdout, /^clitest: 3 models can be used with the logins and keys present, of 4 it knows\./)
  assert.match(summary.stdout, /\nopenai \(2 usable\)\n\* gpt-5 {3}used by the chat lane, the background lane, the worker lane\n {2}gpt-5-mini\n/)
  assert.match(summary.stdout, /No login or key yet for: other\./)
  assert.match(summary.stdout, /Your profiles:\n {2}main +openai\/gpt-5 +lanes: chat, background, worker +usable/)
  const filtered = (await models('gpt')).stdout
  assert.match(filtered, /\* gpt-5 /)
  assert.match(filtered, /gpt-5-mini/)
  assert.doesNotMatch(filtered, /llama/)
  // A match that needs a login is named, not hidden.
  assert.match((await models('big')).stdout, /Nothing usable matches "big"\. Matching, but with no login or key yet: other \(1\)\./)
  assert.match((await models('zzz')).stdout, /Nothing matches "zzz"\./)
  const asJson = JSON.parse((await models('--json')).stdout) as Record<string, { usable: string[]; needLogin: string[]; used: Record<string, { state: string }> }>
  assert.deepEqual(asJson.clitest!.needLogin, ['other/big'])
  assert.equal(asJson.clitest!.used['openai/gpt-5']!.state, 'usable')
  assert.equal((await run(paths, ['models', '--engine', 'nosuch'])).code, 2)
})

test('version says 0.7.0, and map finds where to change a thing', async () => {
  const paths = makeHome()
  assert.match((await run(paths, ['version'])).stdout, /^Assistant +0\.6\.0\n/)
  assert.equal((JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')) as { version: string }).version, '0.7.0')
  assert.equal((JSON.parse(readFileSync(join(checkout, 'share', 'agentos', 'harness.json'), 'utf8')) as { version: string }).version, '0.7.0')
  const found = await run(paths, ['map', 'quiet', 'hours'])
  assert.equal(found.code, 0, found.stderr)
  assert.match(found.stdout, /quietHours/)
  assert.equal((await run(paths, ['map', 'zzzzqqq'])).code, 1)
})

// --- presets, modes and the layers ----------------------------------------------------------------
// Each test makes its own presets in the throwaway home's presets/ folder, so nothing here depends
// on what the built-in ones say this week.

test('setup --preset builds the home from a preset, checks it first, and keeps an answer the preset would change', async () => {
  const paths = freshPaths()
  makePreset(paths.root, 'calm', CALM)
  makePreset(paths.root, 'terse', { description: 'Short answers.', extends: ['calm'], config: { limits: { notifyPerDay: 1 } } })

  // A name nobody knows is refused with the ones there are, and nothing is made.
  const unknown = await setup(paths, ['--yes', '--preset', 'nosuch'])
  assert.equal(unknown.code, 2)
  assert.match(unknown.stderr, /Nothing was changed\.\nThere is no preset called "nosuch"\. The presets here are: .*\bcalm\b.*\bterse\b.*For none of them: --preset none\./)
  assert.equal(existsSync(paths.config), false)

  const made = await setup(paths, ['--yes', '--name', 'Nyx', '--preset', 'terse'])
  assert.equal(made.code, 0, made.stderr)
  assert.deepEqual(fileOf(paths).presets, ['terse'])
  // What it builds on is said too, before it, with what each changes.
  assert.match(made.stdout, /Built from terse:\n {2}calm \(which terse builds on\): Calm and brief: speaks when it matters\.\n {4}It sets 2 settings \(initiative and limits\.notifyPerDay\), and brings its own words for morning\.md\.\n {2}terse: Short answers\./)
  // The home loads with the presets in force, the settings and the words alike.
  const config = loadConfig(paths)
  assert.equal(config.initiative, 1)
  assert.equal(config.limits.notifyPerDay, 1)
  assert.equal('initiative' in fileOf(paths), false)
  assert.equal(promptFile(paths, 'morning.md').from, 'preset calm')

  // An answer equal to the plain default still differs from what the preset says, so it is written.
  await setup(paths, ['--yes', '--initiative', '2'])
  assert.equal(fileOf(paths).initiative, 2)
  assert.equal(loadConfig(paths).initiative, 2)
  // Repeated and comma separated are the same list; "none" is the plain assistant.
  await setup(paths, ['--yes', '--preset', 'calm', '--preset', 'terse'])
  assert.deepEqual(fileOf(paths).presets, ['calm', 'terse'])
  const plain = await setup(paths, ['--yes', '--preset', 'none'])
  assert.match(plain.stdout, /The plain one: no preset\./)
  assert.equal('presets' in fileOf(paths), false)
  assert.equal(loadConfig(paths).limits.notifyPerDay, fullDefaults().limits.notifyPerDay)

  // A preset that does not pass the settings check is refused before anything is written.
  makePreset(paths.root, 'wild', { config: { initiative: 9 } })
  const wild = await setup(paths, ['--yes', '--preset', 'wild'])
  assert.equal(wild.code, 2)
  assert.match(wild.stderr, /initiative/)
  assert.equal('presets' in fileOf(paths), false)
})

test('setup --power writes careful and locked down as presets, the guard as rule values, and full power as nothing', async () => {
  const paths = freshPaths()
  const policy = () => JSON.parse(readFileSync(paths.policy, 'utf8'))
  let r = await setup(paths, ['--yes', '--power', 'careful', '--preset', 'coach'])
  assert.equal(r.code, 0, r.stderr)
  // The level's preset goes first, so the character lies over it.
  assert.deepEqual(fileOf(paths).presets, ['careful', 'coach'])
  assert.match(r.stdout, /Power: careful\./)
  assert.equal(loadPolicy(paths).mode, 'careful')
  // Careful asks before sending already: the table's "ask me first" writes no rule of its own.
  assert.equal('alwaysAsk' in policy(), false)

  // With the guard: careful comes out, and policy.json turns the guard on. The character stays.
  r = await setup(paths, ['--yes', '--power', 'guarded'])
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(fileOf(paths).presets, ['coach'])
  assert.equal(policy().afterOutside, 'ask')
  assert.equal(loadPolicy(paths).mode, 'trusted')
  assert.match(r.stdout, /Power: full power, with the outside-text guard\./)

  // Locked down replaces careful, and back to full power takes the guard's values out again.
  r = await setup(paths, ['--yes', '--power', 'locked-down'])
  assert.deepEqual(fileOf(paths).presets, ['locked-down', 'coach'])
  assert.equal('afterOutside' in policy(), false)
  r = await setup(paths, ['--yes', '--power', 'full'])
  assert.deepEqual(fileOf(paths).presets, ['coach'])
  assert.deepEqual(Object.keys(policy()).sort(), ['$schema', 'allow', 'learned'])

  // A character that builds on careful keeps asking whatever the level, and setup says so.
  r = await setup(paths, ['--yes', '--power', 'full', '--preset', 'family'])
  assert.match(r.stdout, /It will be careful, not full power: the preset "family" asks for that\./)
  assert.equal(loadPolicy(paths).mode, 'careful')

  // At the question: a number picks the level. (Name, owner, timezone, two models, the character, then the level.)
  const asked = recordIo({ input: ['', '', '', '', '', 'none', '3'] })
  await withIo(asked, () => runSetup(paths, ['--engine', 'pi'], { models: fakeModels }))
  assert.deepEqual(fileOf(paths).presets, ['careful'])

  const bad = await setup(paths, ['--yes', '--power', 'reckless'])
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /--power is one of: full, guarded, careful, locked-down\./)
})

test('setup asks what kind of assistant after the model, lists the presets with their lines, and leaves out broken ones', async () => {
  const paths = freshPaths()
  makePreset(paths.root, 'calm', CALM)
  makePreset(paths.root, 'broken', '{ not json')
  // Name, owner and timezone kept, the engine (kept), both models (kept), then the character.
  const recorded = recordIo({ input: ['Nova', '', '', '', '', '', 'calm'] })
  await withIo(recorded, () => runSetup(paths, [], { models: fakeModels }))
  assert.match(recorded.stdout, /What kind of assistant do you want\?/)
  assert.match(recorded.stdout, /\n +0 +the plain one +No preset/)
  assert.match(recorded.stdout, / calm +Calm and brief: speaks when it matters\./)
  assert.doesNotMatch(recorded.stdout, /\bbroken\b/)
  // The preset decides what the later questions show as the value to keep.
  assert.match(recorded.stdout, /Built from calm:/)
  assert.deepEqual(fileOf(paths).presets, ['calm'])
  assert.equal(fileOf(paths).name, 'Nova')
  assert.equal(loadConfig(paths).initiative, 1)

  // With piped answers a name that is not there stops it, and nothing changes.
  const wrong = recordIo({ input: ['', '', '', '', '', '', 'nosuch'] })
  await assert.rejects(withIo(wrong, () => runSetup(paths, [], { models: fakeModels })), /There is no preset called "nosuch"/)
  assert.deepEqual(fileOf(paths).presets, ['calm'])
})

test('init --preset makes a home built from presets, and refuses an unknown one without making anything', async () => {
  const paths = freshPaths()
  makePreset(paths.root, 'calm', CALM)
  const unknown = await run(paths, ['init', '--preset', 'calm,nosuch'])
  assert.equal(unknown.code, 2)
  assert.match(unknown.stderr, /There is no preset called "nosuch"\. The presets here are: .*calm/)
  assert.equal(existsSync(paths.config), false)
  const made = await run(paths, ['init', '--preset', 'calm', '--name', 'Nyx'])
  assert.equal(made.code, 0, made.stderr)
  assert.deepEqual(fileOf(paths).presets, ['calm'])
  assert.match(made.stdout, /Built from calm:\n {2}calm: Calm and brief/)
  assert.equal(loadConfig(paths).initiative, 1)
  // init never changes a home that exists, and says how to.
  const again = await run(paths, ['init', '--preset', 'none'])
  assert.match(again.stdout, /The presets were not changed: .*setup --yes --preset none/)
  assert.deepEqual(fileOf(paths).presets, ['calm'])
})

test('household add --preset gives each person an assistant of their own character, and list shows it', async () => {
  const dir = tempDir('household')
  const file = join(dir, 'household.json')
  const household = (...line: string[]) => run(resolvePaths(join(dir, 'unused')), ['household', ...line, '--file', file])
  const homes = { Dana: join(dir, 'dana'), Robin: join(dir, 'robin') }
  // Each person's home has its own presets folder, so the test needs nothing built in.
  makePreset(homes.Dana, 'calm', CALM)
  makePreset(homes.Robin, 'coachy', { description: 'Pushes a little.', config: { initiative: 3 } })

  const refused = await household('add', 'Dana', '--home', homes.Dana, '--preset', 'nosuch')
  assert.equal(refused.code, 2)
  assert.match(refused.stderr, /There is no preset called "nosuch"\. The presets here are: .*calm/)
  assert.equal(existsSync(join(homes.Dana, 'config.json')), false)
  assert.equal(existsSync(file), false)

  const dana = await household('add', 'Dana', '--home', homes.Dana, '--preset', 'calm')
  assert.equal(dana.code, 0, dana.stderr)
  assert.match(dana.stdout, / {2}Presets +calm\n/)
  assert.match(dana.stdout, /Dana's assistant is built from calm:/)
  assert.equal((await household('add', 'Robin', '--home', homes.Robin, '--preset', 'coachy')).code, 0)
  assert.equal(loadConfig(resolvePaths(homes.Dana)).initiative, 1)
  assert.equal(loadConfig(resolvePaths(homes.Robin)).initiative, 3)

  const listed = JSON.parse((await household('list', '--json')).stdout) as { people: { name: string; presets: string[] }[] }
  assert.deepEqual(listed.people.map((p) => [p.name, p.presets]), [['Dana', ['calm']], ['Robin', ['coachy']]])
  assert.match((await household('list')).stdout, /Presets/)

  // On a home that exists, --preset replaces that home's list and keeps everything else.
  assert.equal((await household('add', 'Dana', '--home', homes.Dana, '--preset', 'none')).code, 0)
  assert.equal('presets' in JSON.parse(readFileSync(join(homes.Dana, 'config.json'), 'utf8')), false)
  assert.equal(JSON.parse(readFileSync(join(homes.Dana, 'config.json'), 'utf8')).owner, 'Dana')
})

test('doctor names a missing or broken preset, a mode whose presets are missing, words that will not be used, and what hides what', async () => {
  const deps = { models: async () => ({ usable: KNOWN, known: KNOWN }), running: async () => false }
  const level = (found: { findings: { level: string; text: string; fix?: string }[] }, start: string) => found.findings.find((f) => f.text.startsWith(start))

  // A preset that is not installed: a problem, with the line that takes it out.
  const missing = makeHome()
  writeFileSync(missing.config, JSON.stringify({ ...fileOf(missing), presets: ['gone'] }))
  const one = await examine(missing, deps)
  const gone = level(one, 'Preset "gone"')!
  assert.equal(gone.level, 'problem')
  assert.match(gone.text, /is named in config\.json and is not installed\./)
  assert.match(gone.fix!, /config unset presets --home /)
  // The settings line does not say the same thing twice.
  assert.match(level(one, 'Settings:')!.text, /not loaded, because of the preset above/)
  assert.match(one.next, /Take "gone" out of the presets/)

  // A broken preset.json is a problem too, and says what is wrong with it.
  const broken = makeHome()
  makePreset(broken.root, 'calm', CALM)
  makePreset(broken.root, 'bad', '{ nope')
  writeFileSync(broken.config, JSON.stringify({ ...fileOf(broken), presets: ['calm', 'bad'] }))
  const bad = level(await examine(broken, deps), 'Preset "bad"')!
  assert.equal(bad.level, 'problem')
  assert.match(bad.text, /cannot be used: preset\.json is not valid JSON/)
  assert.match(bad.fix!, /config set presets '\["calm"\]'/)

  // A mode that names a preset that is not there.
  const moded = makeHome()
  writeFileSync(moded.config, JSON.stringify({ ...fileOf(moded), modes: { focus: { presets: ['gone'] } } }))
  const mode = level(await examine(moded, deps), 'Mode "focus"')!
  assert.equal(mode.level, 'problem')
  assert.match(mode.text, /names a preset that cannot be used: "gone" \(there is no preset of that name\)/)
  assert.match(mode.fix!, /config set modes\.focus\.presets '\[\]'/)

  // A home that works: its presets, a home preset over a built-in one, words that will not be used, and prompts that hide a preset's.
  const paths = makeHome()
  makePreset(paths.root, 'calm', CALM)
  const builtin = listPresets(paths.root).find((p) => p.builtin)
  assert.ok(builtin, 'the checkout has built-in presets')
  makePreset(paths.root, builtin.name, { description: 'My own version.' })
  writeFileSync(paths.config, JSON.stringify({ ...fileOf(paths), presets: ['calm'] }))
  writeFileSync(join(paths.root, 'words.json'), JSON.stringify({ 'nosuch.sentence': 'Hello.' }))
  mkdirSync(paths.prompts, { recursive: true })
  writeFileSync(join(paths.prompts, 'morning.md'), 'MY MORNING\n')
  const found = await examine(paths, deps)
  assert.equal(level(found, 'Presets:')!.text, 'Presets: calm (yours). Your own settings, prompts and rules lie over them.')
  const hiding = level(found, 'Your own preset')!
  assert.equal(hiding.level, 'ok')
  assert.match(hiding.text, new RegExp(`"${builtin.name}" in .* is used in place of the built-in one of the same name`))
  const words = level(found, 'Words:')!
  assert.equal(words.level, 'warning')
  assert.match(words.text, /a line in words\.json will not be used:\n.*names "nosuch\.sentence", which is not a sentence the assistant has/)
  const prompts = level(found, 'Prompts in this home:')!
  assert.match(prompts.text, /morning\.md \(hides the one of preset "calm"\)/)
  assert.match(prompts.text, /To use the preset's file instead, remove .*morning\.md\./)
  assert.equal(found.findings.filter((f) => f.level === 'problem').length, 0, JSON.stringify(found.findings, null, 1))
})

test('prompt says which layer each prompt file comes from', async () => {
  const paths = makeHome()
  makePreset(paths.root, 'calm', CALM)
  writeFileSync(paths.config, JSON.stringify({ ...fileOf(paths), presets: ['calm'] }))
  const told = await run(paths, ['prompt', '--routine', 'morning'])
  assert.equal(told.code, 0, told.stderr)
  assert.match(told.stdout, /# Its words: .*presets\/calm\/prompts\/morning\.md \(from preset calm\) \(copy it to /)
  assert.match(told.stdout, /\n {2}morning\.md +preset calm +/)
  assert.match(told.stdout, /\n {2}system\.md +built in +/)
  assert.match(told.stdout, /CALM MORNING for Sam\./)
  // The home's own file wins over the preset's, and says so.
  mkdirSync(paths.prompts, { recursive: true })
  writeFileSync(join(paths.prompts, 'morning.md'), 'MINE for {{owner}}.\n')
  const mine = await run(paths, ['prompt', '--routine', 'morning'])
  assert.match(mine.stdout, /# Its words: .*morning\.md \(from the home, which wins over every preset and the built-in file\)/)
  assert.match(mine.stdout, /\n {2}morning\.md +home +/)
  assert.match(mine.stdout, /MINE for Sam\./)
})

/** A stand-in for the running assistant's modes routes, so "mode" is tested without depending on how the assistant serves them. */
async function fakeModes(answer: (method: string, path: string, body: unknown) => { status?: number; body: unknown }) {
  const { createServer } = await import('node:http')
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => {
      const result = answer(request.method!, request.url!, text ? JSON.parse(text) : undefined)
      response.writeHead(result.status ?? 200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(result.body))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  open.push({ close: () => new Promise<void>((done) => server.close(() => done())) })
  return (server.address() as { port: number }).port
}

test('mode lists the modes, switches one on for a while and off, and says plainly when the assistant has no modes', async () => {
  assert.equal(minutesOf('90m'), 90)
  assert.equal(minutesOf('2h'), 120)
  assert.equal(minutesOf('1d'), 1440)
  assert.equal(minutesOf('soon'), undefined)
  assert.equal(minutesOf('0h'), undefined)

  // Not running: the modes come from the settings, and none is on.
  const paths = makeHome({ port: 1, modes: { focus: { description: 'Heads down', config: { initiative: 1 } } } })
  const offline = await run(paths, ['mode'])
  assert.equal(offline.code, 0, offline.stderr)
  assert.match(offline.stdout, /focus +Heads down · sets initiative/)
  assert.match(offline.stdout, /Nyx is not running, so no mode is on\. Switch one on: node main\.ts mode focus 2h --home /)
  assert.equal((await run(paths, ['mode', 'focus', '2h'])).code, 3)
  assert.equal((await run(paths, ['mode', 'focus', 'soon'])).code, 2)

  // Running: what is asked for is sent, and what is printed is what the assistant says afterwards.
  const until = Date.UTC(2026, 11, 15, 16, 0)
  const sent: unknown[] = []
  let on = false
  const port = await fakeModes((method, path, body) => {
    if (method === 'POST' && path === '/api/modes/focus') {
      sent.push(body)
      on = (body as { on: boolean }).on
      return { body: { ok: true } }
    }
    if (method === 'POST') return { body: { ok: false, text: 'Mode "night" was not switched on: its preset is missing.' } }
    return { body: { modes: [{ name: 'focus', description: 'Heads down', on, until: on ? until : null, why: on ? 'you' : null, when: null, presets: [], settings: [{ path: 'initiative', value: 1 }] }, { name: 'night', description: '', on: false, until: null, why: null, when: null, presets: ['gone'], settings: [] }] } }
  })
  const mode = (...line: string[]) => run(paths, ['mode', ...line, '--port', String(port)])
  const listed = await mode()
  assert.match(listed.stdout, /focus +off +Heads down · sets initiative/)
  assert.match(listed.stdout, /night +off +lays gone over your own/)
  const switched = await mode('focus', '2h')
  assert.equal(switched.code, 0, switched.stderr)
  assert.deepEqual(sent.at(-1), { on: true, minutes: 120 })
  assert.match(switched.stdout, /^focus is on until .+\. It sets initiative\.\n/)
  assert.match(switched.stdout, /End it sooner: node main\.ts mode focus off --port \d+ --home /)
  assert.match((await mode()).stdout, /focus +on until /)
  const off = await mode('focus', 'off')
  assert.deepEqual(sent.at(-1), { on: false })
  assert.match(off.stdout, /focus is off\. Your own settings apply again\./)
  assert.deepEqual((await mode('focus')).code, 0)
  assert.deepEqual(sent.at(-1), { on: true })
  // "mode off" ends every mode that is on.
  assert.match((await mode('off')).stdout, /^Switched off: focus\./)
  assert.deepEqual(sent.at(-1), { on: false })
  assert.match((await mode('off')).stdout, /^No mode was on\./)
  // A refusal is the assistant's own sentence. A name that is not there gets the ones that are.
  const refused = await mode('night')
  assert.equal(refused.code, 1)
  assert.match(refused.stderr, /its preset is missing/)
  const typo = await mode('focsu', '1h')
  assert.equal(typo.code, 2)
  assert.match(typo.stderr, /There is no mode called "focsu"\. Did you mean focus\? The modes are: focus, night\./)

  // An assistant that does not serve modes is said to, in plain words.
  const old = await fakeModes(() => ({ status: 404, body: { error: 'Not found' } }))
  const none = await run(paths, ['mode', '--port', String(old)])
  assert.equal(none.code, 1)
  assert.match(none.stderr, /Nyx is running, but it does not answer \/api\/modes/)
})

test('mode switches a mode in the running assistant, and status shows it', async () => {
  const w = world(() => 'ok', { config: { modes: { focus: { description: 'Heads down', config: { initiative: 1 } } } } })
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const mode = (...line: string[]) => run(w.paths, ['mode', ...line, '--port', String(server.port)])
  const on = await mode('focus', '2h')
  assert.equal(on.code, 0, on.stderr)
  assert.match(on.stdout, /^focus is on until /)
  assert.deepEqual(w.assistant.modesOn().map((m) => m.name), ['focus'])
  assert.equal(w.assistant.config.initiative, 1)
  assert.match((await run(w.paths, ['status', '--port', String(server.port)])).stdout, /Modes +focus is on until /)
  assert.match((await mode('off')).stdout, /^Switched off: focus\./)
  assert.deepEqual(w.assistant.modesOn(), [])
})

test('status shows the presets in use and the modes that are on, when the state carries them', async () => {
  const { assistant, client } = await serve(() => 'ok')
  const before = await client(['status'])
  assert.equal(before.code, 0, before.stderr)
  const snapshot = assistant.snapshot.bind(assistant)
  assistant.snapshot = () => ({ ...snapshot(), presets: ['chief-of-staff', 'short-answers'], modes: [{ name: 'focus', until: null, why: 'you' }, { name: 'night', until: null, why: 'schedule' }] })
  const after = await client(['status'])
  assert.match(after.stdout, /Presets +chief-of-staff, then short-answers\n/)
  assert.match(after.stdout, /Modes +focus is on\n +night is on, by its schedule\n/)
  const asJson = JSON.parse((await client(['status', '--json'])).stdout) as { presets: string[]; modes: { name: string }[] }
  assert.deepEqual(asJson.presets, ['chief-of-staff', 'short-answers'])
  assert.deepEqual(asJson.modes.map((m) => m.name), ['focus', 'night'])
})

// --- backup, restore, export ----------------------------------------------------------------------

test('a backup taken while it runs restores into another home, with keys only when asked', async () => {
  const { paths, assistant } = world(() => 'Noted, Sam.')
  assistant.receive('Remember the door code is on the fridge.')
  await assistant.settle()
  writeFileSync(join(paths.state, 'notes', 'door.md'), '# Door\n\nThe code is on the fridge.\n')
  writeFileSync(join(paths.private, 'env'), 'CLI_TEST_KEY=very-secret\n', { mode: 0o600 })
  const out = tempDir('backups')
  const real = { run: realRun }

  // The database is open and in use: the copy must still be a whole database.
  const plain = await run(paths, ['backup', join(out, 'plain.tar.gz')], real)
  assert.equal(plain.code, 0, plain.stderr)
  assert.match(plain.stdout, /Left out: the dashboard key and the keys in private\/env\./)
  assert.equal(statSync(join(out, 'plain.tar.gz')).mode & 0o777, 0o600)
  const listing = execFileSync('tar', ['-tzf', join(out, 'plain.tar.gz')], { encoding: 'utf8' }).split('\n')
  assert.ok(listing.includes('./private/state.db'))
  assert.equal(listing.some((l) => /private\/(key|env|state\.db-wal)/.test(l)), false)
  assert.equal(execFileSync('tar', ['-xzOf', join(out, 'plain.tar.gz'), './private/state.db']).includes('very-secret'), false)

  const copy = resolvePaths(join(tempDir('restore'), 'home'))
  const restored = await run(copy, ['restore', join(out, 'plain.tar.gz')], real)
  assert.equal(restored.code, 0, restored.stderr)
  assert.match(restored.stdout, /The backup held no keys\./)
  assert.equal(readFileSync(copy.config, 'utf8'), readFileSync(paths.config, 'utf8'))
  assert.equal(readFileSync(join(copy.state, 'notes', 'door.md'), 'utf8'), '# Door\n\nThe code is on the fridge.\n')
  assert.equal(existsSync(copy.key), false)
  assert.equal(existsSync(join(copy.root, 'backup.json')), false)
  const db = new DatabaseSync(copy.db, { readOnly: true })
  assert.deepEqual(db.prepare('SELECT role, text FROM messages ORDER BY id').all().map((r) => ({ ...r })), [{ role: 'user', text: 'Remember the door code is on the fridge.' }, { role: 'assistant', text: 'Noted, Sam.' }])
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok')
  db.close()

  // A home that holds something is not overwritten without --force, and then the old one is kept aside.
  writeFileSync(join(copy.state, 'notes', 'new.md'), 'written after the restore')
  const refused = await run(copy, ['restore', join(out, 'plain.tar.gz')], real)
  assert.equal(refused.code, 1)
  assert.match(refused.stderr, /already holds something/)
  assert.equal(existsSync(join(copy.state, 'notes', 'new.md')), true)
  const forced = await run(copy, ['restore', join(out, 'plain.tar.gz'), '--force', '--json'], real)
  const aside = (JSON.parse(forced.stdout) as { movedAside: string }).movedAside
  assert.equal(existsSync(join(copy.state, 'notes', 'new.md')), false)
  assert.equal(readFileSync(join(aside, 'state', 'notes', 'new.md'), 'utf8'), 'written after the restore')

  // With --with-secrets the key file and the dashboard key come along, readable by the owner only.
  await run(paths, ['backup', join(out, 'full.tar.gz'), '--with-secrets'], real)
  const full = resolvePaths(join(tempDir('restore'), 'home'))
  await run(full, ['restore', join(out, 'full.tar.gz')], real)
  assert.equal(readFileSync(join(full.private, 'env'), 'utf8'), 'CLI_TEST_KEY=very-secret\n')
  assert.equal(readFileSync(full.key, 'utf8'), readFileSync(paths.key, 'utf8'))
  assert.equal(statSync(join(full.private, 'env')).mode & 0o777, 0o600)

  // A backup may not be written into the home it backs up.
  assert.match((await run(paths, ['backup', join(paths.workspace, 'b.tar.gz')], real)).stderr, /outside the home folder/)

  // export: the same conversation and memory, to read.
  const markdown = (await run(paths, ['export'])).stdout
  assert.match(markdown, /# Nyx: conversation and memory/)
  assert.match(markdown, /\*\*Sam\*\*, 10:00\n\nRemember the door code is on the fridge\.\n\n\*\*Nyx\*\*, 10:00\n\nNoted, Sam\./)
  assert.match(markdown, /### state\/notes\/door\.md\n\n# Door/)
  const data = JSON.parse((await run(paths, ['export', '--json', '--no-memory'])).stdout) as { messages: { role: string }[]; memory: unknown[] }
  assert.deepEqual([data.messages.map((m) => m.role), data.memory], [['user', 'assistant'], []])
  assert.equal(markdown.includes('very-secret'), false)
})

/** A tar archive written by hand, so a test can put in entries no honest tar would. */
function tarball(entries: { name: string; text?: string; link?: string }[]): Buffer {
  const blocks: Buffer[] = []
  for (const entry of entries) {
    const body = Buffer.from(entry.text ?? '')
    const header = Buffer.alloc(512)
    header.write(entry.name, 0, 100)
    header.write('0000644\0', 100)
    header.write('0000000\0', 108)
    header.write('0000000\0', 116)
    header.write(body.length.toString(8).padStart(11, '0') + '\0', 124)
    header.write('00000000000\0', 136)
    header.write('        ', 148)
    header.write(entry.link === undefined ? '0' : '2', 156)
    if (entry.link !== undefined) header.write(entry.link, 157, 100)
    header.write('ustar\0' + '00', 257)
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148)
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512))
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

test('restore refuses an archive that would write outside the home, before unpacking anything', async () => {
  const dir = tempDir('evil')
  const target = resolvePaths(join(dir, 'inner', 'home'))
  const honest = [{ name: 'backup.json', text: '{"assistantBackup":1}' }, { name: 'config.json', text: '{}' }]
  const attempt = async (name: string, entries: Parameters<typeof tarball>[0]) => {
    const file = join(dir, `${name}.tar.gz`)
    writeFileSync(file, tarball([...honest, ...entries]))
    return run(target, ['restore', file], { run: realRun })
  }

  const climbing = await attempt('climbing', [{ name: '../../escaped.txt', text: 'out' }])
  assert.equal(climbing.code, 1)
  assert.match(climbing.stderr, /Refused: this archive would write outside the home folder\. Nothing was unpacked\.\n {2}\.\.\/\.\.\/escaped\.txt/)
  const absolute = await attempt('absolute', [{ name: join(dir, 'absolute.txt'), text: 'out' }])
  assert.match(absolute.stderr, /Refused/)
  // A link to somewhere else, then a file "inside" it.
  const outside = join(dir, 'outside')
  mkdirSync(outside)
  const linked = await attempt('linked', [{ name: 'state/link', link: outside }, { name: 'state/link/planted.txt', text: 'out' }])
  assert.match(linked.stderr, /Refused/)

  assert.equal(existsSync(join(dir, 'escaped.txt')), false)
  assert.equal(existsSync(join(dir, 'absolute.txt')), false)
  assert.equal(existsSync(join(outside, 'planted.txt')), false)
  assert.equal(existsSync(target.root), false)
  // Something that is not a backup at all is not unpacked either.
  const file = join(dir, 'other.tar.gz')
  writeFileSync(file, tarball([{ name: 'readme.txt', text: 'hello' }]))
  assert.match((await run(target, ['restore', file], { run: realRun })).stderr, /is not a backup made by this assistant/)
  // The honest part alone does restore, so the refusals above are about the bad entries.
  assert.equal((await attempt('honest', [{ name: 'state/notes/a.md', text: 'fine' }])).code, 0)
  assert.equal(readFileSync(join(target.state, 'notes', 'a.md'), 'utf8'), 'fine')
})

test('unsafe entries are found from the listing alone', () => {
  assert.deepEqual(unsafeEntries(['./config.json', './state/', './state/a..b.md']), [])
  assert.deepEqual(unsafeEntries(['./ok', '../x', '/etc/passwd', 'a/../../b', 'C:\\x']), ['../x', '/etc/passwd', 'a/../../b', 'C:\\x'])
  const long = ['-rw-r--r-- u/g 1 2026-12-15 08:00 ./a', 'lrwxrwxrwx u/g 0 2026-12-15 08:00 ./l -> /tmp', '-rw-r--r-- u/g 1 2026-12-15 08:00 ./l/x', 'hrw-r--r-- u/g 0 2026-12-15 08:00 ./h link to ../../secret']
  assert.deepEqual(unsafeEntries(['./a', './l', './l/x', './h'], long), ['./l/x', './h'])
  // A link by itself is fine: workspaces are full of them.
  assert.deepEqual(unsafeEntries(['./a', './l'], long.slice(0, 2)), [])
})

// --- help, and the real entry points --------------------------------------------------------------

test('help groups the commands and explains one with examples', async () => {
  const paths = freshPaths()
  const all = (await run(paths, ['help'])).stdout
  assert.match(all, /Settings and rules\n(?: {2}\S.*\n)* {2}config +Read and change settings/)
  assert.match(all, /Keep it safe\n {2}backup /)
  assert.match(all, /--home <folder>/)
  // Every registered command is listed, whoever registered it.
  const names = (JSON.parse((await run(paths, ['help', '--json'])).stdout) as { name: string }[]).map((c) => c.name)
  for (const name of names) assert.match(all, new RegExp(`\\n {2}${name} +\\S`), name)
  const one = (await run(paths, ['help', 'rules'])).stdout
  assert.match(one, /Usage\n {2}node main\.ts rules show\n {2}node main\.ts rules test <tool> <arguments> \[--tainted\]/)
  assert.match(one, /Examples\n {2}node main\.ts rules show\n {2}node main\.ts rules test bash "rm -rf ~\/x"/)
  const unknown = await run(paths, ['help', 'confg'])
  assert.equal(unknown.code, 2)
  assert.match(unknown.stderr, /no command called "confg"\. Did you mean config\?/)
})

test('main.ts and the launcher: help, exit codes, --home, and a link from anywhere', () => {
  const home = join(tempDir('entry'), 'home')
  const env = { ...process.env, ASSISTANT_HOME: home, NO_COLOR: '1' }
  delete (env as Record<string, string | undefined>).ASSISTANT_PROG
  const main = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(checkout, 'main.ts'), ...args], { encoding: 'utf8', env })
  assert.match(main('--help').stdout, /Usage: node main\.ts <command> \[options\]/)
  assert.match(main('config', '--help').stdout, /node main\.ts config set <path> <value> \[--local\]/)
  const typo = main('statsu')
  assert.equal(typo.status, 2)
  assert.match(typo.stderr, /Did you mean status\?/)
  const noHome = main('config', 'get')
  assert.equal(noHome.status, 1)
  assert.match(noHome.stderr, /There is no assistant at .* yet\. Set one up with: node main\.ts setup/)
  assert.equal(main('setup', '--yes', '--name', 'Nyx').status, 0)
  assert.equal(main('config', 'get', 'name', '--json').stdout.includes('"value": "Nyx"'), true)
  // --home wins over the environment, wherever it stands on the line.
  const other = join(dirname(home), 'other')
  assert.equal(main('setup', '--yes', '--name', 'Second', '--home', other).status, 0)
  assert.match(main('config', '--home', other, 'get', 'name').stdout, /name = "Second"/)
  const stopped = main('status')
  assert.equal(stopped.status, 3)

  // A command an extension in the home registers is found when no built-in command has that name, and help lists it.
  mkdirSync(join(home, 'extensions'), { recursive: true })
  writeFileSync(
    join(home, 'extensions', 'hello-cli.ts'),
    "export default ({ assistant, registerCli }) => {\n  registerCli({ name: 'clitest-hello', usage: 'clitest-hello', summary: 'Say hello from the home', run: () => console.log(`Hello from ${assistant.config.name}.`) })\n}\n",
  )
  const hello = main('clitest-hello')
  assert.equal(hello.status, 0, hello.stderr)
  assert.equal(hello.stdout, 'Hello from Nyx.\n')
  assert.match(main('help').stdout, /\n {2}clitest-hello +Say hello from the home/)
  assert.match(main('help', 'clitest-hello').stdout, /Usage\n {2}node main\.ts clitest-hello/)
  // A built-in command never loads the home's code.
  writeFileSync(join(home, 'extensions', 'loud.ts'), "console.log('LOADED')\nexport default () => {}\n")
  assert.doesNotMatch(main('config', 'get', 'name').stdout, /LOADED/)
  assert.match(main('clitest-hello').stdout, /LOADED/)

  // Through a symlink somewhere else, the launcher finds its checkout and calls itself "assistant".
  const bin = tempDir('bin')
  symlinkSync(join(checkout, 'bin', 'assistant'), join(bin, 'assistant'))
  chmodSync(join(checkout, 'bin', 'assistant'), 0o755)
  const launched = spawnSync(join(bin, 'assistant'), ['version', '--json'], { encoding: 'utf8', env, cwd: bin })
  assert.equal(launched.status, 0, launched.stderr)
  const version = JSON.parse(launched.stdout) as { node: string; checkout: string; home: string; pi: Record<string, string> }
  assert.equal(version.checkout, checkout.replace(/\/$/, ''))
  assert.equal(version.home, home)
  assert.match(version.pi['pi-coding-agent']!, /^\d+\./)
  assert.match(spawnSync(join(bin, 'assistant'), ['help', 'status'], { encoding: 'utf8', env, cwd: bin }).stdout, /Usage\n {2}assistant status \[--json\]/)
})
