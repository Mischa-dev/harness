// Smaller things that must hold: a typo in a schedule never stops the process, broken rules
// keep the last good ones, "always allow" covers what was approved and no more, clock changes,
// timeouts, and the plug points parts use to add to the settings check.

import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Assistant } from '../src/assistant.ts'
import { fromZoned, HOUR, localStamp, MINUTE, nextCron } from '../src/clock.ts'
import { checkConfig, ConfigError, defaultPolicy, loadConfig } from '../src/config.ts'
import { updateConfigFile } from '../src/home.ts'
import { decide, type Call, type PolicyContext } from '../src/policy.ts'
import * as registry from '../src/registry.ts'
import { careful, carefulRules, makeHome, policyOf, TZ, until, world } from './support.ts'

const texts = (w: { assistant: Assistant }, role = 'assistant') => w.assistant.store.recentMessages(80).filter((m) => m.role === role).map((m) => m.text)
const logged = (w: { assistant: Assistant }, kind: string) => w.assistant.store.activity(400).filter((a) => a.kind === kind).map((a) => a.text)
const setConfig = (paths: { config: string }, value: unknown) => writeFileSync(paths.config, JSON.stringify(value))

// --- settings ---

test('a cron line that cannot be read and a routine with no prompt file are caught by the settings check', () => {
  const found = checkConfig({ routines: { morning: { cron: '15 8 * *' }, mine: { prompt: 'heartbeat.md', cron: '0 25 * * *' } }, sources: { blog: { kind: 'feed', url: 'https://example.com/feed', cron: 'every day' } } }).join('\n')
  assert.match(found, /routines\.morning\.cron: .*five fields/)
  assert.match(found, /routines\.mine\.cron: /)
  assert.match(found, /sources\.blog\.cron: /)
  // With a home to look in, a routine's prompt file must exist there or among the built-in ones.
  const paths = makeHome({ routines: { mine: { prompt: 'no-such-prompt.md', everyMinutes: 60 }, noPrompt: { everyMinutes: 60 } } } as never)
  assert.throws(
    () => loadConfig(paths),
    (e: unknown) => e instanceof ConfigError && /routines\.mine\.prompt: there is no prompt file "no-such-prompt\.md"/.test(e.message) && /routines\.noPrompt\.prompt: /.test(e.message),
  )
  writeFileSync(join(paths.prompts, 'no-such-prompt.md'), 'Do the thing.')
  setConfig(paths, { name: 'Nyx', owner: 'Sam', timezone: TZ, routines: { mine: { prompt: 'no-such-prompt.md', everyMinutes: 60 } } })
  assert.equal(loadConfig(paths).routines.mine!.prompt, 'no-such-prompt.md')
})

test('a part can add its own problems to the settings check', () => {
  const { registerConfigCheck } = registry
  registerConfigCheck((config) => (config.name === 'Forbidden' ? ['name: this name is taken'] : []))
  assert.deepEqual(checkConfig({ name: 'Fine' }), [])
  assert.deepEqual(checkConfig({ name: 'Forbidden' }), ['name: this name is taken'])
  // A check that throws is reported as a problem of the check, not as a crash.
  registerConfigCheck((config) => {
    if (config.name === 'Boom') throw Error('the check itself is broken')
    return []
  })
  assert.match(checkConfig({ name: 'Boom' }).join(' '), /a settings check failed: the check itself is broken/)
})

test('an extension can offer something by name and another can pick it up, without importing a file by path', () => {
  const { provide, use } = registry
  const registerThing = (name: string) => `registered ${name}`
  provide('test.registerThing', registerThing)
  assert.equal(use<typeof registerThing>('test.registerThing')?.('x'), 'registered x')
  assert.equal(use('test.nothing'), undefined)
  const w = world(() => 'ok')
  const api = registry.extensionApi(w.assistant)
  assert.equal(api.use, use)
  assert.equal(api.provide, provide)
  assert.equal(api.registerConfigCheck, registry.registerConfigCheck)
})

test('changing config.json is checked against all the layers together', () => {
  const paths = makeHome()
  // config.local.json points the background lane at a profile that config.json defines.
  setConfig(paths, { name: 'Nyx', owner: 'Sam', timezone: TZ, profiles: { cheap: { use: 'pi' } } })
  writeFileSync(join(paths.root, 'config.local.json'), JSON.stringify({ lanes: { background: { profile: 'cheap' } } }))
  // Taking the profile away would pass a check of config.json alone, and break the layered result.
  const found = updateConfigFile(paths, (file) => void delete (file.profiles as Record<string, unknown>).cheap)
  assert.match(found.join(' '), /lanes\.background\.profile: there is no profile called "cheap"/)
  assert.ok(JSON.parse(readFileSync(paths.config, 'utf8')).profiles.cheap) // nothing was written
  assert.deepEqual(updateConfigFile(paths, (file) => void (file.initiative = 3)), [])
  assert.equal(loadConfig(paths).initiative, 3)
})

// --- the timer ---

test('one broken routine or part never stops the timer: it is logged once and the rest goes on', async () => {
  const w = world(() => 'ok')
  w.assistant.tick()
  // A cron line that got past the check (an older file, a hand edit while running) throws when its next run is worked out.
  const good = w.assistant.config
  const bad = { ...good, routines: { ...good.routines, broken: { ...good.routines.morning!, cron: '15 8 * *' }, heartbeat: { ...good.routines.heartbeat!, everyMinutes: 30 } } }
  w.assistant.reload = () => (w.assistant.config = bad as typeof good)
  w.assistant.store.run("INSERT INTO jobs(title,prompt,cron,due,created) VALUES('bad schedule','x','not a cron line',?,?)", w.clock.now(), w.clock.now())
  w.assistant.store.run("INSERT INTO jobs(title,prompt,due,created) VALUES('good schedule','x',?,?)", w.clock.now(), w.clock.now())
  for (let i = 0; i < 3; i++) {
    w.clock.advance(31 * MINUTE)
    assert.doesNotThrow(() => w.assistant.tick())
    await w.assistant.settle()
  }
  const errors = logged(w, 'error')
  assert.equal(errors.filter((t) => /routine "broken"/.test(t)).length, 1)
  assert.equal(errors.filter((t) => /schedule "bad schedule"/.test(t)).length, 1)
  // The good schedule ran, the broken one was switched off, and the timer's other work went on.
  assert.ok(w.prompts().some((p) => /"good schedule"/.test(p)))
  assert.deepEqual(w.assistant.store.jobs().map((j) => j.title), [])
  assert.ok(+w.assistant.store.kv('routine:heartbeat:next')! > w.clock.now())
})

test('a schedule that comes due is queued and moved on in one step, so a failure in between neither loses it nor runs it twice', async () => {
  const w = world(() => 'ok')
  const { store } = w.assistant
  // Writes that belong together: all or none.
  assert.throws(() => store.tx(() => (store.setKv('half', '1'), store.run('INSERT INTO no_such_table VALUES(1)'))), /no_such_table|no such table/)
  assert.equal(store.kv('half'), undefined)
  w.assistant.tick()
  store.run("INSERT INTO jobs(title,prompt,every_min,due,created) VALUES('water the plants','x',60,?,?)", w.clock.now(), w.clock.now())
  // The write that moves the schedule on fails once, as it would when the disk is full.
  const run = store.run.bind(store)
  let failed = false
  store.run = (sql, ...args) => {
    if (!failed && /^UPDATE jobs SET due=/.test(sql)) {
      failed = true
      throw Error('database or disk is full')
    }
    return run(sql, ...args)
  }
  assert.doesNotThrow(() => w.assistant.tick())
  assert.equal(failed, true)
  await w.assistant.settle()
  // Nothing was queued without the schedule moving on: it is still due, and the reason is logged.
  assert.equal(w.engine.requests.length, 0)
  assert.equal(store.all("SELECT id FROM events WHERE kind='job'").length, 0)
  assert.ok(logged(w, 'error').some((t) => /schedule "water the plants".*disk is full/.test(t)))
  // The next tick runs it, once.
  w.assistant.tick()
  await w.assistant.settle()
  w.assistant.tick()
  await w.assistant.settle()
  assert.equal(store.all("SELECT id FROM events WHERE kind='job'").length, 1)
  assert.equal(w.engine.requests.length, 1)
  assert.deepEqual(store.jobs().map((j) => [j.title, j.runs]), [['water the plants', 1]])
})

test('a channel that fails to start is not left in the list half started', async () => {
  registry.registerChannelKind('test-broken', (_settings, name) => ({
    name,
    start() {
      throw Error('no token')
    },
    message() {
      throw Error('must never be called')
    },
  }))
  const w = world(() => 'ok', { config: { channels: { pager: { kind: 'test-broken' } } } })
  await w.assistant.start({ tickSeconds: 3600 })
  assert.deepEqual(w.assistant.channelNames(), [])
  assert.ok(logged(w, 'error').some((t) => /Channel "pager" could not start: no token/.test(t)))
  // A channel added by hand that fails to start is dropped the same way.
  const v = world(() => 'ok')
  v.assistant.addChannel({ name: 'by-hand', start: () => Promise.reject(Error('nope')) })
  await v.assistant.start({ tickSeconds: 3600 })
  assert.deepEqual(v.assistant.channelNames(), [])
  await w.assistant.stop(0)
  await v.assistant.stop(0)
})

// --- rules ---

test('a rules file that breaks keeps the last rules that worked, deny rules included, across a restart too', async () => {
  const outcomes: string[] = []
  const script = async ({ use }: { use: (tool: string, input: unknown) => Promise<{ ok: boolean; text: string }> }) => {
    outcomes.push((await use('bash', { command: 'docker run alpine' })).text)
    return 'tried'
  }
  const w = world(script, { policy: { mode: 'trusted', deny: ['Bash(docker *)'] } })
  w.assistant.receive('go')
  await w.assistant.settle()
  assert.match(outcomes[0]!, /hard rule/)
  writeFileSync(w.paths.policy, '{ "mode": "trusted", "deny": [')
  w.assistant.receive('go again')
  await w.assistant.settle()
  assert.match(outcomes[1]!, /hard rule/) // still denied: the last good rules are in force
  assert.deepEqual(w.assistant.policy().deny, ['Bash(docker *)'])
  assert.match(w.assistant.snapshot().problems.join(' '), /policy\.json: not valid JSON/)
  assert.ok(logged(w, 'error').some((t) => /last rules that worked stay in force/.test(t)))
  // A new process on the same home, with the file still broken.
  const again = world(script, { paths: w.paths })
  assert.deepEqual(again.assistant.policy().deny, ['Bash(docker *)'])
  assert.equal(again.assistant.policy().mode, 'trusted')
  // Fixed: the file is read again and the problem goes away.
  writeFileSync(w.paths.policy, JSON.stringify({ ...defaultPolicy(), deny: ['Bash(podman *)'] }))
  assert.deepEqual(again.assistant.policy().deny, ['Bash(podman *)'])
  assert.deepEqual(again.assistant.problems.policy, [])
})

// What "always allow" teaches is a question of the wall that asks, so these run under the rules of the preset "careful".
const ctx = (policy: Partial<ReturnType<typeof defaultPolicy>> = {}): PolicyContext => ({ policy: { ...carefulRules(), ...policy }, roots: ['/home/a/workspace'], protected: [], protectedNames: [], cwd: '/home/a/workspace', tainted: false, env: {} })
const shell = (command: string): Call => ({ tool: 'Bash', kind: 'shell', command, input: { command } })

test('"always allow" for a program that runs whatever it is handed covers the exact command and nothing else', () => {
  const table: [string, string, boolean][] = [
    ['node build.js', 'Bash(=node build.js)', true],
    ['python3 scripts/report.py --week', 'Bash(=python3 scripts/report.py --week)', true],
    ['npm run build', 'Bash(=npm run build)', true],
    ['npm test', 'Bash(=npm test)', true],
    ['npx prettier --check src', 'Bash(=npx prettier --check src)', true],
    ['make', 'Bash(=make)', true],
    ['make deploy', 'Bash(=make deploy)', true],
    ['cargo run', 'Bash(=cargo run)', true],
    ['go test ./...', 'Bash(=go test ./...)', true],
    // What is typed must be plain enough to mean the same thing next time.
    ['node -e "require(\'child_process\').exec(\'id\')"', 'Bash(node)', false],
    ['python3 *.py', 'Bash(python3)', false],
    // Ordinary programs are still learned by their name.
    ['mkdir reports', 'Bash(mkdir)', true],
    ['git commit -m x', 'Bash(git commit)', true],
  ]
  for (const [command, rule, promotable] of table) {
    const verdict = decide(shell(command), ctx())
    assert.deepEqual([verdict.action, verdict.rule, verdict.promotable], ['ask', rule, promotable], command)
  }
  // The learned rule lets exactly that command run again: not another script, not extra arguments.
  const learned = ctx({ learned: ['Bash(=node build.js)', 'Bash(=npm run build)', 'Bash(=make)'] })
  const answer = (command: string) => decide(shell(command), learned).action
  assert.deepEqual(['node build.js', 'npm run build', 'make'].map(answer), ['allow', 'allow', 'allow'])
  assert.deepEqual(['node evil.js', 'node build.js --inspect-brk', 'node build.js evil.js', 'npm run deploy', 'npm run build -- --evil', 'make deploy', 'make -f evil.mk', 'X=1 node build.js'].map(answer), Array(8).fill('ask'))
  // An old learned rule by bare name still means what it said, so nothing the owner allowed stops working.
  assert.equal(decide(shell('node anything.js'), ctx({ learned: ['Bash(node)'] })).action, 'allow')
  // "=" works in the rules that restrict as well.
  assert.equal(decide(shell('make clean'), ctx({ deny: ['Bash(=make clean)'] })).action, 'deny')
  assert.equal(decide(shell('make clean all'), ctx({ deny: ['Bash(=make clean)'] })).action, 'ask')
})

test('approving "node build.js" for good does not let "node evil.js" run', async () => {
  const w = world(
    async ({ use, request }) => {
      const file = (/Sam says:\n\nrun (\S+)/.exec(request.prompt) ?? /Bash: node (\S+)/.exec(request.prompt))![1]
      return (await use('bash', { command: `node ${file}` })).ok ? 'ran' : 'waiting'
    },
    { policy: careful({ promoteAfter: 1 }) },
  )
  const ask = async (file: string) => {
    w.assistant.receive(`run ${file}`)
    await w.assistant.settle()
  }
  await ask('build.js')
  w.assistant.decide(w.assistant.cards()[0]!.id, 'approve')
  await w.assistant.settle()
  await ask('build.js')
  const card = w.assistant.cards()[0]!
  assert.equal(card.type === 'approval' && card.offerAlways, true)
  assert.match(w.assistant.decide(card.id, 'always').text, /allowed from now on/)
  await w.assistant.settle()
  assert.deepEqual(policyOf(w.paths).learned, ['Bash(=node build.js)'])
  await ask('build.js')
  assert.equal(texts(w).at(-1), 'ran')
  assert.equal(w.assistant.cards().length, 0)
  await ask('evil.js')
  assert.equal(texts(w).at(-1), 'waiting')
  assert.equal(w.assistant.cards().length, 1)
})

test('"always" changes the card and the rules file together, or neither', async () => {
  const w = world(async ({ use }) => ((await use('bash', { command: 'mkdir reports' })).ok ? 'made' : 'waiting'), { policy: careful({ promoteAfter: 0 }) })
  w.assistant.receive('make it')
  await w.assistant.settle()
  const card = w.assistant.cards()[0]!
  // The rules file cannot be written: here it is not even valid, so the change is refused.
  writeFileSync(w.paths.policy, '{ broken')
  const answer = w.assistant.decide(card.id, 'always')
  assert.equal(answer.ok, false)
  assert.match(answer.text, /rules file/)
  assert.equal(w.assistant.store.pendingApprovals().length, 1) // the card is still there to answer
  assert.equal(w.engine.requests.length, 1)
  writeFileSync(w.paths.policy, JSON.stringify({ ...carefulRules(), promoteAfter: 0 }))
  assert.equal(w.assistant.decide(card.id, 'always').ok, true)
  await w.assistant.settle()
  assert.deepEqual(policyOf(w.paths).learned, ['Bash(mkdir)'])
})

// --- time ---

test('a clock change does not skip a daily time, and a time that does not exist lands just after the gap', () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number) => fromZoned({ y, mo, d, h, mi }, TZ)
  // 2027-03-14 02:30 does not exist in Denver: clocks go from 02:00 straight to 03:00.
  assert.equal(localStamp(at(2027, 3, 14, 2, 30), TZ), 'Sun 2027-03-14 03:00')
  assert.equal(at(2027, 3, 14, 2, 30), at(2027, 3, 14, 3, 0))
  const next = nextCron('30 2 * * *', TZ, at(2027, 3, 13, 12, 0))
  assert.equal(localStamp(next, TZ), 'Sun 2027-03-14 03:00') // it runs that day, just after the gap
  assert.equal(localStamp(nextCron('30 2 * * *', TZ, next), TZ), 'Mon 2027-03-15 02:30') // and once only
  // Several times inside the gap still make one run.
  const many = nextCron('*/10 2 * * *', TZ, at(2027, 3, 13, 12, 0))
  assert.equal(localStamp(many, TZ), 'Sun 2027-03-14 03:00')
  assert.equal(localStamp(nextCron('*/10 2 * * *', TZ, many), TZ), 'Mon 2027-03-15 02:00')
  // When an hour repeats (2026-11-01 01:30 happens twice), the daily time runs once.
  const fall = nextCron('30 1 * * *', TZ, at(2026, 10, 31, 12, 0))
  assert.equal(localStamp(fall, TZ), 'Sun 2026-11-01 01:30')
  assert.equal(localStamp(nextCron('30 1 * * *', TZ, fall), TZ), 'Mon 2026-11-02 01:30')
  assert.ok(nextCron('30 1 * * *', TZ, fall) - fall > 23 * HOUR)
})

test('a turn that runs out of time is a failure, is said so, and counts toward the pause after repeated failures', async (t) => {
  const w = world(({ request }) => new Promise<string>((_resolve, reject) => request.signal.addEventListener('abort', () => reject(Error('aborted')))), { config: { limits: { turnMinutes: 1 } } })
  // The time limit is real time. One minute is the smallest setting, so the timer is shortened here.
  w.assistant.config.limits.turnMinutes = 0.0005
  // The limit's own timer does not keep a process alive, and in this test nothing else would.
  const alive = setInterval(() => {}, 5)
  t.after(() => clearInterval(alive))
  w.assistant.receive('think forever')
  await w.assistant.settle()
  assert.equal(w.assistant.store.event(1)!.status, 'failed')
  assert.match(w.assistant.store.event(1)!.error!, /ran out of time/)
  assert.match(texts(w, 'note')[0]!, /Your message failed: .*ran out of time/)
  for (let i = 0; i < 3; i++) w.assistant.store.enqueue('job', 'background', { title: `slow ${i}`, prompt: 'x' })
  await w.assistant.settle()
  assert.ok(+w.assistant.store.kv('routines:paused-until')! > w.clock.now())
  // A stop the owner asked for is still a stop, not a failure.
  w.assistant.config.limits.turnMinutes = 30
  w.assistant.receive('think again')
  await until(() => w.assistant.working().length === 1, 'the turn to start')
  w.assistant.cancel('chat')
  await w.assistant.settle()
  assert.equal(w.assistant.store.get<{ status: string }>("SELECT status FROM events WHERE kind='chat' ORDER BY id DESC LIMIT 1")!.status, 'cancelled')
  assert.ok(existsSync(w.paths.workspace))
})
