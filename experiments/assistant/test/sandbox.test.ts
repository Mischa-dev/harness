// The sandbox for shell commands. bubblewrap is not installed where these tests run, so a
// real sandboxed command is never started here. What is tested instead is everything around
// it: the exact arguments, the quoting (through a real shell, with a stand-in for bwrap that
// reports what it was handed), detection, and what each mode does when no sandbox works.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultConfig, type Config } from '../src/config.ts'
import { resolvePaths } from '../src/home.ts'
import {
  bwrapArgs,
  bwrapBase,
  detect,
  detected,
  logTo,
  mountOrder,
  planFor,
  refusal,
  sandboxed,
  sandboxStatus,
  seatbeltProfile,
  shellQuote,
  wrapCommand,
  type Run,
  type SandboxDeps,
  type SandboxPlan,
} from '../src/parts/sandbox.ts'
import { CREDENTIAL_HOMES } from '../src/policy.ts'
import { commandFor, findRoute, wrapShell } from '../src/registry.ts'
import { until, world } from './support.ts'

const config = (sandbox: Partial<Config['sandbox']> = {}): Config => ({ ...defaultConfig(), sandbox: { ...defaultConfig().sandbox, ...sandbox } })

/** A machine described in the test: which paths exist, and whether the sandbox program works. */
function machine(options: { platform?: string; dirs?: string[]; files?: string[]; bwrap?: 'missing' | 'broken' | 'works'; seatbelt?: boolean } = {}) {
  const calls: { file: string; args: string[] }[] = []
  const dirs = new Set(options.dirs ?? [])
  const files = new Set(['/bin/bash', ...(options.files ?? [])])
  const run: Run = (file, args) => {
    calls.push({ file, args })
    if (file === 'bwrap') return { ok: args[0] === '--version' ? options.bwrap !== 'missing' && options.bwrap !== undefined : options.bwrap === 'works', output: '' }
    if (file === 'sandbox-exec') return { ok: !!options.seatbelt, output: '' }
    return { ok: false, output: '' }
  }
  const deps: SandboxDeps = {
    run,
    look: (path) => (dirs.has(path) ? 'dir' : files.has(path) ? 'file' : 'none'),
    real: (path) => path,
    platform: options.platform ?? 'linux',
    home: '/home/sam',
    system: ['/run/user/1000'],
  }
  return { deps, calls }
}

const PLAN: SandboxPlan = {
  cwd: '/home/sam/.assistant/workspace',
  writable: ['/home/sam/.assistant/workspace', '/home/sam/.assistant/state'],
  hidden: [
    { path: '/home/sam/.ssh', kind: 'dir' },
    { path: '/home/sam/.netrc', kind: 'file' },
    { path: '/home/sam/.aws', kind: 'none' },
    { path: '/home/sam/.assistant/private', kind: 'dir' },
    { path: '/home/sam/.assistant/policy.json', kind: 'file' },
  ],
  network: true,
  shell: '/bin/bash',
}

test('bwrap arguments: read-only system, own folders writable, credentials hidden, in a fixed order', () => {
  assert.deepEqual(bwrapArgs(PLAN, 'ls -la'), [
    '--die-with-parent',
    '--new-session',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--ro-bind', '/', '/',
    '--dev', '/dev',
    '--proc', '/proc',
    '--tmpfs', '/tmp',
    '--setenv', 'TMPDIR', '/tmp',
    '--ro-bind', '/dev/null', '/home/sam/.netrc',
    '--tmpfs', '/home/sam/.ssh',
    '--bind', '/home/sam/.assistant/state', '/home/sam/.assistant/state',
    '--bind', '/home/sam/.assistant/workspace', '/home/sam/.assistant/workspace',
    // Hidden places at the same depth come after the writable ones, so hiding wins.
    '--ro-bind', '/dev/null', '/home/sam/.assistant/policy.json',
    '--tmpfs', '/home/sam/.assistant/private',
    '--chdir', '/home/sam/.assistant/workspace',
    '--', '/bin/bash', '-c', 'ls -la',
  ])
  // Without the network, one more option, right after the other namespaces.
  const offline = bwrapArgs({ ...PLAN, network: false }, 'ls')
  assert.equal(offline[5], '--unshare-net')
  assert.deepEqual(bwrapBase(false).filter((a) => !bwrapBase(true).includes(a)), ['--unshare-net'])
  // A hidden place that does not exist is not mounted over: bwrap would fail on it.
  assert.ok(!bwrapArgs(PLAN, 'ls').includes('/home/sam/.aws'))
  // The command is the last argument, whole, whatever is in it.
  const nasty = `echo "it's"; rm -rf ~ # $(id) \`id\` \\ \n second line`
  assert.equal(bwrapArgs(PLAN, nasty).at(-1), nasty)
})

test('mount order: the deeper path wins, and at the same path hidden wins', () => {
  const order = (writable: string[], hidden: string[]) => mountOrder({ writable, hidden: hidden.map((path) => ({ path, kind: 'dir' as const })) }).map((m) => `${m.hide ? 'hide' : 'write'} ${m.path}`)
  // A hidden folder inside a writable one stays hidden.
  assert.deepEqual(order(['/w'], ['/w/secret']), ['write /w', 'hide /w/secret'])
  // A writable folder inside a hidden one is writable again.
  assert.deepEqual(order(['/home/sam/.assistant/workspace'], ['/home/sam']), ['hide /home/sam', 'write /home/sam/.assistant/workspace'])
  assert.deepEqual(order(['/a/b'], ['/a/b']), ['write /a/b', 'hide /a/b'])
  assert.deepEqual(order(['/z', '/a/b/c'], ['/m/n']), ['write /z', 'hide /m/n', 'write /a/b/c'])
})

test('sandbox-exec profile: writes denied except own folders, credentials unreadable, network on request', () => {
  assert.equal(
    seatbeltProfile({ ...PLAN, network: false, hidden: [...PLAN.hidden, { path: '/Users/sam/odd "name"\\x', kind: 'dir' }] }),
    [
      '(version 1)',
      '(allow default)',
      '(deny file-write*)',
      '(allow file-write* (subpath "/private/tmp") (subpath "/private/var/tmp") (subpath "/private/var/folders") (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/stdout") (literal "/dev/stderr") (regex #"^/dev/fd/") (regex #"^/dev/ttys[0-9]+$"))',
      '(deny file-read* file-write* (subpath "/Users/sam/odd \\"name\\"\\\\x"))',
      '(deny file-read* file-write* (subpath "/home/sam/.aws"))',
      '(deny file-read* file-write* (literal "/home/sam/.netrc"))',
      '(deny file-read* file-write* (subpath "/home/sam/.ssh"))',
      '(allow file-write* (subpath "/home/sam/.assistant/state"))',
      '(allow file-write* (subpath "/home/sam/.assistant/workspace"))',
      '(deny file-read* file-write* (literal "/home/sam/.assistant/policy.json"))',
      '(deny file-read* file-write* (subpath "/home/sam/.assistant/private"))',
      '(deny network*)',
    ].join('\n'),
  )
  assert.ok(!seatbeltProfile(PLAN).includes('network'))
})

/** Commands a model could write to break out of a quoted argument. */
const NASTY = [
  'ls -la',
  `echo 'single' "double"`,
  `'; touch pwned; '`,
  `'"'"'; touch pwned; '"'"'`,
  `$(touch pwned) \`touch pwned\` ; touch pwned`,
  `echo $HOME \${HOME} \\$HOME`,
  `printf '%s\\n' "a b"   c\\ d`,
  `line one\nline two 'x'\n`,
  `tab\there && true || false | cat > /dev/null 2>&1 &`,
  `unicode é中文 \u{1f600}`,
  `-- --bind / / --ro-bind`,
  `'`,
  `\\`,
  `'''`,
]

test('quoting: a real shell hands the original command to the sandbox program as one argument, byte for byte', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assistant-sandbox-'))
  // A stand-in for bwrap that reports every argument it was given, NUL-separated.
  writeFileSync(join(dir, 'bwrap'), '#!/bin/sh\nprintf \'%s\\0\' "$@"\n')
  chmodSync(join(dir, 'bwrap'), 0o755)
  writeFileSync(join(dir, 'sandbox-exec'), '#!/bin/sh\nprintf \'%s\\0\' "$@"\n')
  chmodSync(join(dir, 'sandbox-exec'), 0o755)
  const env = { PATH: `${dir}:${process.env.PATH}` }
  const plan = { ...PLAN, writable: [...PLAN.writable, `/home/sam/it's a "folder" $(id)`] }
  for (const command of NASTY) {
    // Quoting alone: what the shell prints is what went in.
    assert.equal(execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(command)}`], { encoding: 'utf8' }), command)
    const got = execFileSync('/bin/bash', ['-c', wrapCommand('bwrap', plan, command)], { encoding: 'utf8', env, cwd: dir }).split('\0').slice(0, -1)
    assert.deepEqual(got, bwrapArgs(plan, command), JSON.stringify(command))
    const mac = execFileSync('/bin/bash', ['-c', wrapCommand('sandbox-exec', plan, command)], { encoding: 'utf8', env, cwd: dir }).split('\0').slice(0, -1)
    assert.deepEqual(mac, ['-p', seatbeltProfile(plan), '/bin/bash', '-c', command], JSON.stringify(command))
    // Nothing in the command ran in the outer shell.
    assert.ok(!existsSync(join(dir, 'pwned')), JSON.stringify(command))
  }
})

test('the wrapped command runs the original and returns its output and exit code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assistant-sandbox-'))
  // A stand-in that skips its options and runs what follows "--", as bwrap does (without any sandbox).
  writeFileSync(join(dir, 'bwrap'), '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n')
  chmodSync(join(dir, 'bwrap'), 0o755)
  const env = { PATH: `${dir}:${process.env.PATH}`, GREETING: 'hello' }
  const run = (command: string) => spawnSync('/bin/bash', ['-c', wrapCommand('bwrap', { ...PLAN, cwd: dir }, command)], { encoding: 'utf8', env, cwd: dir })
  assert.equal(run(`echo "$GREETING it's" | tr a-z A-Z`).stdout, "HELLO IT'S\n")
  assert.equal(run('exit 7').status, 7)
  assert.equal(run('echo out; echo err >&2').stderr, 'err\n')
  assert.equal(run(`printf '%s' 'a b' > "file with space.txt"; cat 'file with space.txt'`).stdout, 'a b')
})

test('detection: what is found, tried with the options that will be used', () => {
  const none = machine({ bwrap: 'missing' })
  assert.deepEqual(detect(none.deps.run, 'linux', true, none.deps.look), { kind: 'none', available: false, detail: 'bubblewrap (the "bwrap" program) is not installed.', shell: '/bin/bash' })
  assert.deepEqual(none.calls.map((c) => c.args), [['--version']])

  const broken = machine({ bwrap: 'broken' })
  const found = detect(broken.deps.run, 'linux', true, broken.deps.look)
  assert.deepEqual([found.kind, found.available], ['bwrap', false])
  assert.match(found.detail, /cannot start a sandbox/)

  const works = machine({ bwrap: 'works' })
  assert.deepEqual(detect(works.deps.run, 'linux', false, works.deps.look), { kind: 'bwrap', available: true, detail: 'bubblewrap is installed and works.', shell: '/bin/bash' })
  // The trial run uses the same options a real command gets, so "available" means those work.
  assert.deepEqual(works.calls[1], { file: 'bwrap', args: [...bwrapBase(false), '--', '/bin/bash', '-c', 'exit 0'] })

  const mac = machine({ platform: 'darwin', seatbelt: true })
  assert.deepEqual([detect(mac.deps.run, 'darwin', true, mac.deps.look).kind, detect(mac.deps.run, 'darwin', true, mac.deps.look).available], ['sandbox-exec', true])
  assert.equal(detect(machine({ platform: 'darwin' }).deps.run, 'darwin', true).available, false)
  assert.deepEqual([detect(none.deps.run, 'win32', true).kind, detect(none.deps.run, 'win32', true).available], ['none', false])
  // No bash: the plain shell is used inside the sandbox.
  assert.equal(detect(works.deps.run, 'linux', true, () => 'none').shell, '/bin/sh')
})

test('detection is kept while the same settings are in force and done again after a reload', () => {
  const m = machine({ bwrap: 'works' })
  const first = config()
  detected(first, m.deps)
  detected(first, m.deps)
  detected(first, m.deps)
  assert.equal(m.calls.length, 2) // one version check and one trial, once
  // A reload makes a new settings object: the machine is looked at again.
  detected(config(), m.deps)
  assert.equal(m.calls.length, 4)
})

test('the plan: own folders writable, credentials and its own rules hidden, settings added on top', () => {
  const home = '/home/sam'
  const root = `${home}/.assistant`
  const m = machine({
    dirs: [`${root}/workspace`, `${root}/state`, `${root}/private`, `${home}/.ssh`, `${home}/.codex`, `${home}/code/app`, `${home}/vault`, '/run/user/1000'],
    files: [`${root}/policy.json`, `${home}/.netrc`],
  })
  const ctx = { config: config({ hide: ['~/vault', '/srv/secrets'], writable: ['~/code/app', '~/.codex', '~/missing'] }), roots: [`${root}/workspace`, `${root}/state`, `${home}/gone`], protected: [`${root}/policy.json`, `${root}/private`] }
  const plan = planFor({ cwd: `${root}/workspace` }, ctx, '/bin/bash', m.deps)
  // Folders that do not exist cannot be mounted and are left out.
  assert.deepEqual(plan.writable, [`${root}/workspace`, `${root}/state`, `${home}/code/app`, `${home}/.codex`])
  const hidden = plan.hidden.map((h) => h.path)
  // Every credential folder, except the one the owner opened by listing it as writable.
  assert.deepEqual(hidden.slice(0, CREDENTIAL_HOMES.length - 1), CREDENTIAL_HOMES.filter((n) => n !== '.codex').map((n) => `${home}/${n}`))
  for (const path of [`${home}/.ssh`, `${home}/.aws`, `${home}/.gnupg`, `${home}/.config/gh`, `${home}/.netrc`, `${home}/.pi`, `${home}/.claude`, '/run/user/1000', `${root}/policy.json`, `${root}/private`, `${home}/vault`, '/srv/secrets'])
    assert.ok(hidden.includes(path), path)
  assert.ok(!hidden.includes(`${home}/.codex`))
  assert.deepEqual(plan.hidden.find((h) => h.path === `${home}/.netrc`), { path: `${home}/.netrc`, kind: 'file' })
  assert.deepEqual(plan.hidden.find((h) => h.path === `${home}/.aws`), { path: `${home}/.aws`, kind: 'none' })
  assert.deepEqual([plan.cwd, plan.network, plan.shell], [`${root}/workspace`, true, '/bin/bash'])
  // What is protected stays hidden even when a setting tries to open it.
  const opened = planFor({ cwd: root }, { ...ctx, config: config({ writable: [`${root}/private`] }) }, '/bin/bash', m.deps)
  assert.ok(opened.hidden.some((h) => h.path === `${root}/private`))
  const args = bwrapArgs(opened, 'ls')
  assert.ok(args.lastIndexOf('--tmpfs') > args.indexOf(`${root}/private`), 'the hiding mount comes after the writable one')
})

test('modes: off leaves the command alone, auto falls back and says so once, require refuses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assistant-sandbox-'))
  const paths = resolvePaths(dir)
  const spawn = { command: `touch ${join(dir, 'ran')}`, cwd: dir, env: { A: '1' } }
  const ctx = (sandbox: Partial<Config['sandbox']>) => ({ config: config(sandbox), paths, roots: [dir], protected: [] })
  const missing = machine({ bwrap: 'missing' })
  const logged: string[] = []
  logTo(paths.root, { log: (kind: string, text: string) => (logged.push(`${kind}: ${text}`), undefined as never) })

  // off: the very same spawn, and the machine is not even looked at.
  assert.equal(sandboxed(spawn, ctx({ mode: 'off' }), missing.deps), spawn)
  assert.equal(missing.calls.length, 0)

  // auto with no sandbox: runs as it is, and the activity log is told once however many commands follow.
  for (let i = 0; i < 3; i++) assert.equal(sandboxed(spawn, ctx({ mode: 'auto' }), missing.deps), spawn)
  assert.deepEqual(logged, ['sandbox: Shell commands run without a sandbox. bubblewrap (the "bwrap" program) is not installed.'])

  // require with no sandbox: the command is replaced by one that fails and says why. The original never runs.
  const refused = sandboxed(spawn, ctx({ mode: 'require' }), missing.deps)
  assert.deepEqual([refused.cwd, refused.env], [spawn.cwd, spawn.env])
  assert.ok(!refused.command.includes('touch'))
  const result = spawnSync('/bin/bash', ['-c', refused.command], { encoding: 'utf8' })
  assert.equal(result.status, 126)
  assert.match(result.stderr, /^Not run: the settings require a sandbox for shell commands and none works here\. bubblewrap/)
  assert.ok(!existsSync(join(dir, 'ran')))
  assert.equal(logged.length, 2)
  assert.equal(refusal("it's off"), `printf '%s\\n' 'Not run: it'\\''s off' >&2; exit 126`)

  // A sandbox that is installed but cannot start counts as none.
  assert.equal(sandboxed(spawn, ctx({ mode: 'auto' }), machine({ bwrap: 'broken' }).deps), spawn)
  assert.match(sandboxed(spawn, ctx({ mode: 'require' }), machine({ bwrap: 'broken' }).deps).command, /^printf /)

  // With a working sandbox, auto and require both wrap, and only the command changes.
  const works = machine({ bwrap: 'works', dirs: [dir] })
  for (const mode of ['auto', 'require'] as const) {
    const wrapped = sandboxed(spawn, ctx({ mode, network: false }), works.deps)
    assert.deepEqual([wrapped.cwd, wrapped.env], [spawn.cwd, spawn.env])
    assert.equal(wrapped.command, `exec bwrap ${bwrapArgs(planFor(spawn, ctx({ mode, network: false }), '/bin/bash', works.deps), spawn.command).map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : shellQuote(a))).join(' ')}`)
    assert.match(wrapped.command, /--unshare-net/)
    assert.match(wrapped.command, new RegExp(`--bind ${dir} ${dir}`))
  }
  const mac = sandboxed(spawn, ctx({ mode: 'auto' }), machine({ platform: 'darwin', seatbelt: true, dirs: [dir] }).deps)
  assert.match(mac.command, /^exec sandbox-exec -p '\(version 1\)/)
  // A command that cannot be handed over whole is refused, not cut.
  assert.match(sandboxed({ ...spawn, command: 'ls\0; rm -rf x' }, ctx({ mode: 'auto' }), works.deps).command, /^printf .*cannot be passed/)
  logTo(paths.root, undefined)
})

test('status: one plain sentence for each case', () => {
  const works = machine({ bwrap: 'works' })
  const missing = machine({ bwrap: 'missing' })
  assert.deepEqual(sandboxStatus(config({ mode: 'auto', network: false }), works.deps), {
    mode: 'auto',
    available: true,
    kind: 'bwrap',
    detail: 'Shell commands run inside bubblewrap: they can write only to my own folders, cannot see credential folders, and cannot use the network.',
  })
  assert.deepEqual(sandboxStatus(config({ mode: 'auto' }), missing.deps), { mode: 'auto', available: false, kind: 'none', detail: 'bubblewrap (the "bwrap" program) is not installed. Shell commands run without a sandbox.' })
  assert.match(sandboxStatus(config({ mode: 'require' }), missing.deps).detail, /Shell commands are refused until a sandbox works here/)
  // Off is the default and a choice, not a fault: said plainly, with what turning it on would take here.
  assert.equal(
    sandboxStatus(config({ mode: 'off' }), works.deps).detail,
    'The sandbox is off, which is the default: shell commands run directly, as your own account, and reach what it can reach. bubblewrap is installed and works. Set sandbox.mode to "auto" to run them inside it.',
  )
  assert.equal(sandboxStatus(config({ mode: 'off' }), works.deps).available, true)
  assert.equal(
    sandboxStatus(config({ mode: 'off' }), missing.deps).detail,
    'The sandbox is off, which is the default: shell commands run directly, as your own account, and reach what it can reach. To use one: bubblewrap (the "bwrap" program) is not installed.',
  )
})

test('/sandbox with the default settings says "off" in one plain line, and the wrapper leaves commands alone', async () => {
  const w = world(() => 'ok')
  assert.equal(w.assistant.config.sandbox.mode, 'off')
  const said = String(await commandFor('sandbox')!.run(w.assistant, '', 'dashboard'))
  assert.match(said, /^Sandbox: off\.\nThe sandbox is off, which is the default/)
  assert.ok(!/not available|refused/.test(said))
  const spawn = { command: 'echo hi', cwd: w.paths.workspace, env: {} }
  assert.deepEqual(wrapShell(spawn, { config: w.assistant.config, paths: w.paths, roots: [w.paths.workspace], protected: [] }), spawn)
})

test('GET /api/sandbox and /sandbox report the same thing, and every shell command is handed to the wrapper', async () => {
  const w = world(() => 'ok', { config: { sandbox: { mode: 'require' } } })
  const route = findRoute('GET', '/api/sandbox')
  assert.ok(route, 'the route is registered')
  const status = (await route.route.handler({ assistant: w.assistant } as never)) as { mode: string; available: boolean; kind: string; detail: string }
  assert.deepEqual(Object.keys(status).sort(), ['available', 'detail', 'kind', 'mode'])
  assert.equal(status.mode, 'require')
  assert.ok(['bwrap', 'sandbox-exec', 'none'].includes(status.kind))
  assert.equal(typeof status.available, 'boolean')
  assert.ok(status.detail.length > 20 && !status.detail.includes('\n'))

  w.assistant.receive('/sandbox')
  await until(() => w.assistant.store.recentMessages(5).some((m) => m.role === 'note' && m.text.startsWith('Sandbox: mode "require"')), 'the /sandbox answer')
  const note = w.assistant.store.recentMessages(5).find((m) => m.role === 'note' && m.text.startsWith('Sandbox:'))!.text
  assert.ok(note.endsWith(status.detail))

  // The engine is given the wrapper. Where no sandbox works, "require" turns the command into a refusal.
  w.assistant.receive('hello')
  await w.assistant.settle()
  const shell = w.engine.requests[0]!.shell!
  const wrapped = shell({ command: 'echo hi', cwd: w.paths.workspace, env: {} })
  if (status.available) assert.match(wrapped.command, /^exec (bwrap|sandbox-exec) /)
  else assert.match(wrapped.command, /^printf '%s\\n' 'Not run: /)
})

test('a words file changes what /sandbox and /redact say, and the defaults stay as they were', async () => {
  const works = machine({ bwrap: 'works' })
  const w = world(() => 'ok', { config: { sandbox: { mode: 'auto', network: true } } })
  assert.equal(sandboxStatus(config({ mode: 'auto', network: true }), works.deps, w.paths).detail, 'Shell commands run inside bubblewrap: they can write only to my own folders, cannot see credential folders, and can use the network.')
  writeFileSync(join(w.paths.root, 'words.json'), JSON.stringify({ 'sandbox.inside': 'Opdrachten draaien in {{program}}.', 'redact.on': 'Geheimen worden weggehaald:' }))
  assert.equal(sandboxStatus(config({ mode: 'auto' }), works.deps, w.paths).detail, 'Opdrachten draaien in bubblewrap.')
  const redact = String(await commandFor('redact')!.run(w.assistant, '', 'dashboard'))
  assert.match(redact, /^Geheimen worden weggehaald:\n- text shaped like: /)
})
