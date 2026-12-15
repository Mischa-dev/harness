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
import { initHome, resolvePaths, type Paths } from '../src/home.ts'
import { cliCommand, registerSettings } from '../src/registry.ts'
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

const open: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of open) await s.close()
})

/** A running assistant with a scripted model, and a way to run client commands against it. */
async function serve(script: Parameters<typeof world>[0]) {
  const w = world(script)
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const client = (line: string[], options: Parameters<typeof run>[2] = {}) => run(w.paths, [...line, '--port', String(server.port)], options)
  return { ...w, server, client }
}

// --- setup ----------------------------------------------------------------------------------------

test('setup makes a home from flags alone and writes only what differs from the defaults', async () => {
  const paths = freshPaths()
  const first = await run(paths, ['setup', '--yes', '--name', 'Nyx', '--owner', 'Sam', '--timezone', 'Europe/Amsterdam', '--initiative', '3', '--daily-cost', '5', '--quiet-hours', '22:30-07:30', '--model', 'openai/gpt-5'])
  assert.equal(first.code, 0, first.stderr)
  assert.deepEqual(fileOf(paths), {
    $schema: './config.schema.json',
    name: 'Nyx',
    owner: 'Sam',
    timezone: 'Europe/Amsterdam',
    profiles: { main: { model: 'openai/gpt-5' } },
    quietHours: ['22:30', '07:30'],
    initiative: 3,
    limits: { dailyCost: 5 },
  })
  assert.match(first.stdout, /Settings and rules pass their check\./)
  // It ends by saying how to start it and where the dashboard is.
  assert.match(first.stdout, /Start Nyx:\n {2}node main\.ts start --home /)
  assert.match(first.stdout, /The dashboard is at http:\/\/127\.0\.0\.1:7450\//)
  assert.equal(statSync(paths.key).mode & 0o777, 0o600)

  // Again, with nothing to say: nothing changes. Back to a default: the key leaves the file.
  const before = readFileSync(paths.config, 'utf8')
  assert.match((await run(paths, ['setup', '--yes'])).stdout, /Nothing was changed\./)
  assert.equal(readFileSync(paths.config, 'utf8'), before)
  await run(paths, ['setup', '--yes', '--initiative', '2', '--quiet-hours', 'none'])
  assert.equal('initiative' in fileOf(paths), false)
  assert.equal(fileOf(paths).quietHours, null)

  const bad = await run(paths, ['setup', '--yes', '--timezone', 'Mars/Olympus'])
  assert.equal(bad.code, 2)
  assert.match(bad.stderr, /not a timezone/)
  assert.equal(fileOf(paths).timezone, 'Europe/Amsterdam')
})

test('setup asks, keeps what is not answered, lists models, and never takes or repeats a token', async () => {
  const paths = freshPaths()
  initHome(paths, { name: 'Old', owner: 'Sam', initiative: 3 })
  const models = async () => ['openai/gpt-5', 'openai/gpt-5-mini', 'local/llama']
  // name, owner (kept), timezone (kept), chat model by number, background by part of a name,
  // Telegram yes, the variable's name, the chat id, quiet hours (kept), initiative, both cost caps (kept).
  const answers = ['Nova', '', '', '1', 'mini', 'y', 'BOT_TOKEN', '4242', '', '4', '', '']
  const recorded = recordIo({ input: answers })
  await withIo(recorded, () => runSetup(paths, [], { models }))
  const file = fileOf(paths)
  assert.equal(file.name, 'Nova')
  assert.equal(file.owner, 'Sam')
  assert.equal(file.initiative, 4)
  assert.deepEqual(file.profiles, { main: { model: 'openai/gpt-5' }, background: { use: 'pi', model: 'openai/gpt-5-mini' } })
  assert.deepEqual(file.lanes, { background: { profile: 'background' } })
  assert.deepEqual(file.channels, { telegram: { kind: 'telegram', tokenEnv: 'BOT_TOKEN', chatId: '4242' } })
  assert.equal('limits' in file, false)
  assert.match(recorded.stdout, /What should the assistant be called\? \[Old\]/)
  assert.match(recorded.stdout, /Initiative \[3\]/)
  assert.match(recorded.stdout, /2 {2}Also proposes work, and waits for your yes\./)
  assert.match(recorded.stdout, /Set: name, profiles\.main\.model, .*initiative\./)
  assert.match(recorded.stdout, /keys set BOT_TOKEN/)

  // Something that is not a variable name may be the token itself: refused, and not printed back.
  const token = '123456:AAH-secret-token-value'
  const leaked = recordIo({ input: ['', '', '', '', '', 'y', token] })
  await assert.rejects(withIo(leaked, () => runSetup(paths, [], { models })), /Do not type the token itself/)
  assert.equal((leaked.stdout + leaked.stderr).includes(token), false)
  assert.equal(readFileSync(paths.config, 'utf8').includes(token), false)
  assert.equal(fileOf(paths).channels.telegram.tokenEnv, 'BOT_TOKEN')

  // With no login, it explains the two ways to sign in and carries on.
  const none = recordIo({ input: ['', '', ''] })
  await withIo(none, () => runSetup(freshPaths(), [], { models: async () => [] }))
  assert.match(none.stdout, /ChatGPT\/Codex login/)
  assert.match(none.stdout, /An API key in an environment variable/)
  assert.match(none.stdout, /Settings and rules pass their check\./)
})

// --- config ---------------------------------------------------------------------------------------

test('config get says where a value comes from; set checks before it writes', async () => {
  const paths = makeHome()
  assert.match((await run(paths, ['config', 'get', 'initiative'])).stdout, /initiative = 2\nFrom the default\./)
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
  assert.equal((await run(paths, ['config', 'set', 'initiative', '3'])).code, 0)
  await run(paths, ['config', 'set', 'owner', '123'])
  await run(paths, ['config', 'set', 'quietHours', '["22:00","07:00"]'])
  await run(paths, ['config', 'set', 'profiles.main.model', 'openai/gpt-5'])
  const file = fileOf(paths)
  assert.equal(file.initiative, 3)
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
  assert.match((await run(paths, ['config', 'unset', 'initiative'])).stdout, /It is now 2\./)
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
  assert.match(text, /initiative\n {4}Whole number, 1 to 4\. Default 2\. Now 2\./)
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
  const paths = makeHome()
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
  assert.ok(policy.alwaysAsk.includes('Bash(rm *)'))
  assert.ok(policy.alwaysAsk.includes('Bash(docker *)'))
  await run(paths, ['rules', 'deny', 'mcp__mail__delete*'])
  await run(paths, ['rules', 'mode', 'trusted'])
  assert.deepEqual([policyOf(paths).deny, policyOf(paths).mode], [['mcp__mail__delete*'], 'trusted'])
  const shown = (await run(paths, ['rules', 'show'])).stdout
  assert.match(shown, /Mode: trusted\./)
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
  for (const line of [['status'], ['send', 'hi'], ['cards'], ['events'], ['logs'], ['stop'], ['routine'], ['usage'], ['open'], ['chat']]) {
    const got = await run(paths, line)
    assert.equal(got.code, 3, line.join(' '))
    assert.match(got.stderr, /Nyx is not running: nothing answers at http:\/\/127\.0\.0\.1:1\/\nStart it with: node main\.ts start/, line.join(' '))
  }
  const asJson = await run(paths, ['status', '--json'])
  assert.equal(asJson.code, 3)
  assert.deepEqual(JSON.parse(asJson.stdout), { running: false, url: 'http://127.0.0.1:1/' })
})

test('the client sends, waits for the reply, lists and answers cards, and shows the state', async () => {
  const { client, assistant, server } = await serve(async ({ use, request }) => {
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
  assert.match(cards, /cards approve 1 {3}or {3}node main\.ts cards deny 1/)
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
  assert.match((await client(['routine'])).stdout, /heartbeat +every 30 min/)
  assert.match((await client(['routine', 'heartbeat'])).stdout, /Running heartbeat now as #\d+\./)
  assert.equal((await client(['routine', 'nope'])).code, 1)
  await assistant.settle()
  assert.match((await client(['usage'])).stdout, /Day +Lane +Model +Turns +Tokens +Cost\n2026-12-14 +background +scripted +1 /)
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
  const session = await client(['chat'], { input: ['hi', '/usage', 'push it', 'maybe', 'y', '/quit'] })
  assert.equal(session.code, 0, session.stderr)
  const text = session.stdout
  assert.match(text, /You are talking to Nyx\. \/quit leaves/)
  // Streamed text is not printed a second time when the finished message arrives.
  assert.equal(text.split('Hello.').length, 2)
  assert.match(text, /Month so far/)
  assert.match(text, /· git push\n/)
  assert.ok(text.endsWith('  · git push\nI need a yes to push.\n  Needs your yes (#1): git push\n    Why it asks: "git push" always needs a yes.\n  y = yes, n = no, Enter = decide later >\n  Type y or n, or press Enter to decide later.\n  Approved.\n'), text)
  await assistant.settle()
  assert.equal(assistant.store.recentMessages(1)[0]!.text, 'Pushed.')
  assert.deepEqual(assistant.store.recentMessages(10).filter((m) => m.role === 'user').map((m) => [m.text, m.channel]), [['hi', 'terminal'], ['/usage', 'terminal'], ['push it', 'terminal']])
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
