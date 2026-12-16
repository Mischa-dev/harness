// Real work on the host: kept processes that outlive the assistant, a worktree per job, services,
// deploys with rollback, tunnels, and the journal that can undo each change. The programs here
// are small Node scripts; no real service manager is touched (a recording runner stands in for
// systemctl), and no tunnel reaches the internet.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Runner } from '../src/agents/process.ts'
import { Host, HOST_DEFAULTS, type HostSettings } from '../src/host/host.ts'
import { alive, procs } from '../src/host/procs.ts'
import { machineReport } from '../src/host/report.ts'
import { envFileText, servicePlan } from '../src/host/services.ts'
import { commandFor } from '../src/registry.ts'
import { world } from './support.ts'

const scratch = mkdtempSync(join(tmpdir(), 'assistant-host-test-'))
const script = (name: string, text: string) => {
  const file = join(scratch, name)
  writeFileSync(file, text)
  return file
}
const node = process.execPath
const sleeper = script('sleeper.mjs', `console.log('up ' + (process.env.GREETING ?? '')); setInterval(() => {}, 1000)`)
const failer = script('failer.mjs', `console.log('failing'); process.exit(3)`)
const server = script(
  'server.mjs',
  `import { createServer } from 'node:http'; import { readFileSync } from 'node:fs'
const port = Number(process.env.PORT); const body = readFileSync('version.txt', 'utf8')
if (body.includes('CRASH')) { console.error('bad release'); process.exit(1) }
createServer((q, s) => s.end(body)).listen(port, '127.0.0.1', () => console.log('listening on ' + port))`,
)
const tunnel = script('tunnel.mjs', `console.log('starting'); setTimeout(() => console.log('your url is https://quiet-fox-12.trycloudflare.com'), 200); setInterval(() => {}, 1000)`)

const hosts: Host[] = []
after(async () => {
  for (const h of hosts) for (const p of h.processes()) if (p.state === 'running') await h.stopAnything(p.name).catch(() => {})
})

let clock = Date.now()
function makeHost(over: Partial<HostSettings> = {}, extra: { runner?: Runner; env?: Record<string, string | undefined>; root?: string } = {}) {
  const root = extra.root ?? mkdtempSync(join(tmpdir(), 'assistant-host-home-'))
  const h = new Host({
    root,
    privateDir: join(root, 'private'),
    workspace: join(root, 'workspace'),
    stateDir: join(root, 'state'),
    settings: { ...HOST_DEFAULTS, manager: 'supervisor', launcher: 'detached', restartDelaySeconds: 0, ...over },
    now: () => clock,
    log: () => {},
    fill: (v) => v.replaceAll('{{secret:TOKEN}}', 'hunter2-very-secret'),
    scrub: (t) => t.replaceAll('hunter2-very-secret', '{{secret:TOKEN}}'),
    runner: extra.runner,
    env: extra.env,
  })
  hosts.push(h)
  return { h, root }
}
const until = async (check: () => unknown, ms = 8000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw Error('timed out')
}
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })
}
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' }).trim()

test('a kept process outlives the turn and the assistant: a new host finds it, reads its log, and stops it with what it started', async () => {
  const { h, root } = makeHost()
  const { p, ready } = await h.startProcess({ name: 'dev', argv: [node, sleeper], env: { GREETING: 'hello {{secret:TOKEN}}' }, ready: { text: 'up', timeoutSeconds: 5 } })
  assert.ok(ready?.ok, ready?.text)
  assert.ok(alive(p))
  // The secret reached the program, and comes back hidden.
  assert.match(h.logs('dev'), /up hello \{\{secret:TOKEN\}\}/)
  assert.doesNotMatch(h.logs('dev'), /hunter2/)
  // The record holds the placeholder, never the value.
  assert.doesNotMatch(readFileSync(join(root, 'state', 'host', 'processes.json'), 'utf8'), /hunter2/)

  // "Restart" the assistant: a new host over the same home sees the same process running.
  const again = makeHost({}, { root }).h
  const seen = again.processes().find((x) => x.name === 'dev')!
  assert.equal(seen.state, 'running')
  assert.equal(seen.pid, p.pid)
  await assert.rejects(again.startProcess({ name: 'dev', argv: [node, sleeper] }), /already running/)
  await again.stopAnything('dev')
  await until(() => !alive(p))
  assert.equal(again.processes()[0]!.state, 'stopped')
  // A stopped process is not brought back at start.
  assert.deepEqual(await again.boot(), [])
})

test('a process that fails is started again with a back-off, and given up on after too many failures', async () => {
  const { h } = makeHost({ maxRestarts: 2 })
  await h.startProcess({ name: 'flaky', argv: [node, failer], restart: 'on-failure' })
  for (let round = 0; round < 3; round++) {
    await until(async () => (await h.tick()).ended.length > 0 || procs(h.dirs).flaky!.state !== 'running')
    clock += 60_000
    await h.tick()
  }
  const p = procs(h.dirs).flaky!
  assert.equal(p.state, 'failed')
  assert.match(p.why!, /given up/)
  assert.equal(p.exitCode, 3)
  // "no" never restarts.
  await h.startProcess({ name: 'once', argv: [node, failer], restart: 'no' })
  await until(async () => (await h.tick()).ended.includes('once ended with code 3'))
  clock += 60_000
  assert.deepEqual((await h.tick()).restarted, [])
})

test('processes marked always are brought back when the assistant starts', async () => {
  const { h, root } = makeHost()
  await h.startProcess({ name: 'worker', argv: [node, sleeper], restart: 'always' })
  await h.stopAnything('worker')
  // A stop is the owner's word: boot leaves it.
  assert.deepEqual(await makeHost({}, { root }).h.boot(), [])
  await h.restartProcess('worker')
  const first = procs(h.dirs).worker!.pid!
  process.kill(-first, 'SIGKILL')
  await until(() => !alive({ pid: first }))
  // The assistant starts again: what should be running and is not, is started.
  const booted = makeHost({}, { root }).h
  assert.deepEqual(await booted.boot(), ['worker'])
  assert.notEqual(procs(h.dirs).worker!.pid, first)
  assert.ok(alive(procs(h.dirs).worker!))
  // And the supervisor does not start it a second time.
  clock += 10_000
  assert.deepEqual((await booted.tick()).restarted, [])
})

test('every host change is journaled with its undo, and undo carries it out', async () => {
  const { h, root } = makeHost()
  const { p } = await h.startProcess({ name: 'tmp', argv: [node, sleeper] })
  const started = h.changes().at(-1)!
  assert.match(started.what, /Started the process "tmp"/)
  assert.deepEqual(started.undo, [{ kind: 'stop', process: 'tmp' }])
  const out = await h.undo(started.id)
  assert.ok(out.ok, out.text)
  await until(() => !alive(p))
  assert.match((await h.undo(started.id)).text, /already undone/)

  // A change made with the shell, noted with a backup and a command: undo puts the file back and runs the command.
  const file = join(root, 'system.conf')
  writeFileSync(file, 'original\n')
  const { backup } = await import('../src/host/journal.ts')
  const copy = backup(h.dirs, file, clock)
  writeFileSync(file, 'changed\n')
  const marker = join(root, 'marker')
  const noted = h.note('file', 'Edited system.conf', [{ kind: 'restore', path: file, backup: copy }, { kind: 'run', argv: [node, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`] }])
  assert.ok((await h.undo(noted.id)).ok)
  assert.equal(readFileSync(file, 'utf8'), 'original\n')
  assert.equal(readFileSync(marker, 'utf8'), 'ran')

  // What no program can reverse is left for a person, and the change is not marked undone.
  const told = h.note('message', 'Emailed the landlord', [{ kind: 'hand', text: 'write again to take it back' }])
  const partial = await h.undo(told.id)
  assert.equal(partial.ok, false)
  assert.match(partial.text, /left for you: write again/)
})

test('a repository is cloned once and every job gets its own worktree and branch, fetched fresh', async () => {
  const origin = mkdtempSync(join(tmpdir(), 'assistant-host-origin-'))
  git(origin, 'init', '-q', '-b', 'main')
  writeFileSync(join(origin, 'README.md'), 'one\n')
  git(origin, 'add', '.')
  git(origin, 'commit', '-q', '-m', 'one')
  const { h } = makeHost()
  const repo = await h.addRepo({ url: origin })
  assert.equal(repo.base, 'main')
  assert.ok(existsSync(join(repo.path, 'README.md')))
  // Adding again is the same repository, not a second clone.
  assert.equal((await h.addRepo({ url: origin })).path, repo.path)

  // A commit on the remote after the clone: a new job starts from it.
  writeFileSync(join(origin, 'README.md'), 'two\n')
  git(origin, 'commit', '-q', '-am', 'two')
  const a = await h.openJob({ repo: repo.name, job: 'fix-a' })
  const b = await h.openJob({ repo: repo.name, job: 'fix-b' })
  assert.notEqual(a.path, b.path)
  assert.equal(a.branch, 'assistant/fix-a')
  assert.equal(readFileSync(join(a.path, 'README.md'), 'utf8'), 'two\n')
  writeFileSync(join(a.path, 'new.txt'), 'x')
  assert.ok(!existsSync(join(b.path, 'new.txt')))

  // Work not committed keeps the worktree, unless forced; a commit shows in status.
  await assert.rejects(h.closeJob({ repo: repo.name, job: 'fix-a' }), /not committed/)
  git(a.path, 'add', '.')
  git(a.path, 'commit', '-q', '-m', 'add new')
  assert.match((await h.jobStatus(repo.name, 'fix-a')).commits, /add new/)
  assert.match(await h.closeJob({ repo: repo.name, job: 'fix-a' }), /branch assistant\/fix-a stays/)
  assert.ok(!existsSync(a.path))
  assert.match(git(repo.path, 'branch', '--list', 'assistant/fix-a'), /assistant\/fix-a/)
  // Names that git would read as options never reach it.
  await assert.rejects(h.openJob({ repo: repo.name, job: 'x', branch: '--force' }), /cannot be a branch/)
  await assert.rejects(h.addRepo({ url: '--upload-pack=touch /tmp/x' }), /not a repository address/)
  await assert.rejects(h.openJob({ repo: repo.name, job: '../escape' }), /cannot be a job name/)
  // The clone is journaled with its undo: removing the folder.
  assert.ok(h.changes().some((c) => c.kind === 'repo' && c.undo[0]?.kind === 'remove'))
})

test('a deploy builds, switches, checks health, and rolls back by itself when the new release fails', async () => {
  const { h } = makeHost()
  const source = mkdtempSync(join(tmpdir(), 'assistant-host-site-'))
  writeFileSync(join(source, 'server.mjs'), readFileSync(server))
  writeFileSync(join(source, 'version.txt'), 'v1')
  const port = await freePort()
  const build = [[node, '-e', "require('fs').writeFileSync('built.txt', 'yes')"]]
  const first = await h.deploy({ name: 'site', folder: source, build, start: [node, 'server.mjs'], env: { PORT: String(port) }, ready: { port, timeoutSeconds: 10 } })
  assert.ok(first.ok, first.text)
  const answer = async () => (await fetch(`http://127.0.0.1:${port}/`)).text()
  assert.equal(await answer(), 'v1')
  const link = join(h.dirs.deploys, 'site', 'current')
  assert.ok(existsSync(join(link, 'built.txt')))
  const v1 = readlinkSync(link)

  // A build that fails switches nothing.
  writeFileSync(join(source, 'version.txt'), 'v2')
  const broken = await h.deploy({ name: 'site', build: [[node, '-e', 'process.exit(2)']] })
  assert.equal(broken.ok, false)
  assert.match(broken.text, /build failed/)
  assert.equal(readlinkSync(link), v1)
  assert.equal(await answer(), 'v1')

  // A release that builds but crashes is rolled back, and the old one serves again.
  writeFileSync(join(source, 'version.txt'), 'CRASH')
  const crash = await h.deploy({ name: 'site', build })
  assert.equal(crash.ok, false, crash.text)
  assert.match(crash.text, /Rolled back to/, crash.text)
  assert.equal(readlinkSync(link), v1)
  await until(async () => (await answer().catch(() => '')) === 'v1')

  // A good one goes live; rollback goes back to the one before; the journal can undo the deploy.
  writeFileSync(join(source, 'version.txt'), 'v3')
  const good = await h.deploy({ name: 'site', build })
  assert.ok(good.ok, good.text)
  await until(async () => (await answer().catch(() => '')) === 'v3')
  assert.match(await h.rollback('site'), /Rolled site back to/)
  await until(async () => (await answer().catch(() => '')) === 'v1')
  const releases = h.deploys().site!.releases
  assert.deepEqual(releases.map((r) => r.state), ['live', 'failed', 'failed', 'previous'])
  const report = await machineReport({ host: h, recent: [], errors: [], scrub: (t) => t, quick: true })
  assert.equal(report.deploys[0]!.live, releases[0]!.id)
  assert.ok(report.ports.some((p) => p.port === port), 'the server port is listed as listening')
  await h.removeService('site')
})

test('a service under systemd: the unit is written with its environment in a private file, and undo puts things back', async () => {
  const calls: string[][] = []
  const runner: Runner = async (file, args) => {
    calls.push([file, ...args])
    const out = file === 'systemctl' && args.includes('show') && !args.includes('show-environment') ? 'ActiveState=active\nSubState=running' : ''
    return { code: 0, signal: null, stdout: out, stderr: '', timedOut: false, aborted: false }
  }
  const config = mkdtempSync(join(tmpdir(), 'assistant-host-xdg-'))
  const { h } = makeHost({ manager: 'auto' }, { runner, env: { ...process.env, XDG_CONFIG_HOME: config }, root: undefined })
  ;(h as unknown as { deps: { platform: string } }).deps.platform = 'linux'
  const folder = mkdtempSync(join(tmpdir(), 'assistant-host-svc-'))
  const out = await h.installService({ name: 'blog', argv: ['node', 'server.js', '--title', 'My "blog" 100%'], cwd: folder, env: { TOKEN: '{{secret:TOKEN}}' }, about: 'the blog' })
  const unit = join(config, 'systemd', 'user', 'assistant-svc-blog.service')
  const text = readFileSync(unit, 'utf8')
  assert.match(text, /^ExecStart=node server\.js --title "My \\"blog\\" 100%%"$/m)
  assert.match(text, /^Restart=always$/m)
  assert.doesNotMatch(text, /hunter2/)
  const envFile = /EnvironmentFile=-(\S+)/.exec(text)![1]!
  assert.equal(readFileSync(envFile, 'utf8'), 'TOKEN="hunter2-very-secret"\n')
  assert.ok(envFile.includes(join('private', 'host')), 'the values live in private/, which the model never reads')
  assert.deepEqual(calls.slice(-3), [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', 'assistant-svc-blog.service'], ['systemctl', '--user', 'restart', 'assistant-svc-blog.service']])
  assert.equal(await h.serviceState(h.services().blog!), 'active')

  // Changing it keeps the old unit; undo puts it back and restarts.
  await h.installService({ name: 'blog', argv: ['node', 'server2.js'], cwd: folder })
  assert.match(readFileSync(unit, 'utf8'), /server2\.js/)
  const changed = h.changes().at(-1)!
  assert.ok((await h.undo(changed.id)).ok)
  assert.match(readFileSync(unit, 'utf8'), /server\.js --title/)
  assert.deepEqual(calls.at(-1), ['systemctl', '--user', 'restart', 'assistant-svc-blog.service'])
  // Undoing the first install removes the unit.
  assert.ok((await h.undo(out.change.id)).ok)
  assert.ok(!existsSync(unit))
})

test('service plans: launchd keeps values out of the plist, and every command is an argument list', () => {
  const ctx = { userHome: '/home/sam', uid: 501, logs: '/h/logs', secret: '/h/private/host', path: '/usr/bin:/bin' }
  const spec = { name: 'api', argv: ['/usr/local/bin/node', 'a b.js'], cwd: '/srv/api', env: { KEY: "it's secret" }, restart: 'on-failure' as const, about: 'the api' }
  const launchd = servicePlan('launchd', spec, ctx)
  assert.doesNotMatch(launchd.text!, /secret/)
  assert.match(launchd.text!, /<string>set -a; \. "\$0"; set \+a; exec "\$@"<\/string>/)
  assert.match(launchd.text!, /<string>a b\.js<\/string>/)
  assert.equal(envFileText('launchd', spec.env), "KEY='it'\\''s secret'\n")
  assert.deepEqual(launchd.commands.restart, [['launchctl', 'kickstart', '-k', 'gui/501/local.assistant.svc.api']])
  const systemd = servicePlan('systemd', spec, ctx)
  assert.equal(systemd.file, '/home/sam/.config/systemd/user/assistant-svc-api.service')
  assert.match(systemd.text!, /^Restart=on-failure$/m)
  assert.doesNotMatch(systemd.text!, /secret/)
})

test('expose keeps a tunnel running and reads its public address from what it prints', async () => {
  const { h } = makeHost({ tunnel: 'fake', tunnels: { ...HOST_DEFAULTS.tunnels, fake: { command: node, args: [tunnel, '{{port}}'], url: 'https://[a-z0-9-]+\\.trycloudflare\\.com' } } })
  const out = await h.expose({ port: 8080 })
  assert.ok(out.ok, out.text)
  assert.equal(out.url, 'https://quiet-fox-12.trycloudflare.com')
  assert.equal(procs(h.dirs)['tunnel-8080']!.restart, 'always')
  const report = await machineReport({ host: h, recent: [], errors: [], scrub: (t) => t, quick: true })
  assert.deepEqual(report.tunnels, [{ name: 'tunnel-8080', port: 8080, via: 'fake', url: 'https://quiet-fox-12.trycloudflare.com', state: 'running' }])
  assert.match(await h.unexpose('tunnel-8080'), /no longer public/)
  assert.deepEqual(h.tunnels(), {})
  await assert.rejects(h.expose({ port: 99999 }), /port must be/)
  await assert.rejects(h.expose({ port: 80, via: 'nope' }), /no tunnel kind "nope"/)
})

test('the model drives the host through its tools with no asks, sees what runs in every turn, and "/host" reports it', async () => {
  const outputs: string[] = []
  const folder = mkdtempSync(join(tmpdir(), 'assistant-host-tool-'))
  const w = world(async ({ use, request }) => {
    if (request.prompt.includes('start it')) {
      outputs.push((await use('process', { action: 'start', name: 'dev', command: [node, sleeper], folder, ready: { text: 'up', timeout_seconds: 5 } })).text)
      outputs.push((await use('host', { action: 'note', what: 'Installed ripgrep with apt', kind: 'package', undo_commands: [['sudo', 'apt-get', 'remove', '-y', 'ripgrep']] })).text)
      outputs.push((await use('host', { action: 'changes' })).text)
    }
    if (request.prompt.includes('stop it')) outputs.push((await use('process', { action: 'stop', name: 'dev' })).text)
    return 'ok'
  }, { config: { settings: { host: { manager: 'supervisor', launcher: 'detached' } } } as never })
  w.assistant.receive('start it')
  await w.assistant.settle()
  assert.match(outputs[0]!, /Started "dev" \(pid \d+\), ready: the log says "up"/)
  assert.match(outputs[1]!, /Noted as host change #2/)
  assert.match(outputs[2]!, /#2 .* Installed ripgrep with apt\n {2}undo: run: sudo apt-get remove -y ripgrep/)
  assert.ok(!w.assistant.store.all('SELECT * FROM approvals').length, 'nothing asked')
  w.assistant.receive('what now?')
  await w.assistant.settle()
  assert.match(w.engine.requests.at(-1)!.prompt + w.engine.requests.at(-1)!.system, /On this machine:\n- running: dev/)
  const said = String(await commandFor('host')!.run(w.assistant, '', 'dashboard'))
  assert.match(said, /Processes:\n- dev \[running pid \d+\]/)
  assert.match(said, /Last host changes:\n- #2 Installed ripgrep/)
  w.assistant.receive('stop it')
  await w.assistant.settle()
  assert.match(outputs.at(-1)!, /Stopped "dev"/)
})
