// Connections with no network: every catalogue entry is well formed and writes settings that
// pass the check; the status follows the settings and the stored keys; the onboarding step
// writes settings and the names of keys and never a key; a test press sends one request of the
// right shape; doctor gets a line per connection that is set up; the dashboard's grouping.

import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { checkConfig } from '../src/config.ts'
import { CATALOGUE, connectionById, looksPrivate } from '../src/connections/catalogue.ts'
import { checkNet } from '../src/connections/check.ts'
import { OFFERED } from '../src/connections/onboarding.ts'
import { statusOf, type StatusContext } from '../src/connections/status.ts'
import { currentAnswers, saveAnswers, startingAnswers } from '../src/onboarding/plan.ts'
import { STEPS } from '../src/onboarding/steps.ts'
import { connectionsView, doctorLines } from '../src/parts/connections.ts'
import { findRoute } from '../src/registry.ts'
import { loadConfig } from '../src/config.ts'
import { makeHome, world } from './support.ts'

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/
const SAMPLE: Record<string, string> = { calendarUrl: 'https://caldav.example.org/dav/calendars/sam/default/', calendarUser: 'sam', notesPath: '~/Notes', homeAssistantUrl: 'http://homeassistant.local:8123', workspaceUrl: 'https://work.example.com' }

const realFetch = checkNet.fetch
const realRun = checkNet.run
after(() => {
  checkNet.fetch = realFetch
  checkNet.run = realRun
  delete process.env.CONN_TEST_LINEAR
})

test('catalogue: every entry is well formed, and what it writes passes the settings check with no key in it', () => {
  const ids = new Set<string>()
  const inputs = new Set<string>()
  for (const c of CATALOGUE) {
    const at = `connection ${c.id}`
    assert.match(c.id, /^[a-z][a-z0-9-]*$/, at)
    assert.ok(!ids.has(c.id), `${at}: id used twice`)
    ids.add(c.id)
    for (const field of ['name', 'gives', 'checked'] as const) assert.ok(c[field].trim().length > 3, `${at}: ${field}`)
    assert.ok(c.steps.length > 0, `${at}: steps`)
    assert.ok(['mcp', 'source', 'native', 'program'].includes(c.wiring.kind), at)
    assert.ok(['connect', 'watch', 'none'].includes(c.onboarding), at)
    // Words the owner reads: plain, no dashes standing in for punctuation.
    for (const line of [c.gives, ...c.steps, ...(c.limits ?? [])]) assert.doesNotMatch(line, /—/, `${at}: ${line}`)
    for (const k of c.needs.keys) {
      assert.match(k.name, VARIABLE, `${at}: key ${k.name}`)
      assert.ok(k.about && k.where, `${at}: key ${k.name} says what it is and where to make it`)
    }
    for (const i of c.needs.inputs) {
      assert.ok(!inputs.has(i.id), `${at}: input ${i.id} is used by two connections`)
      inputs.add(i.id)
      assert.doesNotMatch(i.label, /token|key|password|secret/i, `${at}: an input never asks for a key (${i.label})`)
    }
    if (c.onboarding === 'connect') assert.ok(c.wire, `${at}: a connection offered in onboarding says what it writes`)
    if (!c.wire) continue
    const wired = c.wire(SAMPLE)
    assert.deepEqual(wired.problems, [], at)
    assert.ok(wired.settings.length > 0, at)
    // Assembled into a config.json, the settings pass the check.
    const config: Record<string, unknown> = {}
    for (const { path, value } of wired.settings) {
      let node = config
      for (const key of path.slice(0, -1)) node = (node[key] ??= {}) as Record<string, unknown>
      node[path.at(-1)!] = value
    }
    for (const s of wired.secrets) ((((config.settings ??= {}) as Record<string, unknown>).secrets ??= {}) as Record<string, unknown>)[s.name] = { env: s.name, for: s.for, about: s.about }
    assert.deepEqual(checkConfig(config), [], `${at}: ${JSON.stringify(config)}`)
    // A key appears only as a name: ${NAME} in a header, or a secret entry that names its variable.
    for (const value of JSON.stringify(wired.settings).match(/Bearer [^"]*/g) ?? []) assert.match(value, /^Bearer \$\{[A-Z_]+\}$/, at)
    if (c.wiring.kind === 'mcp') assert.equal(wired.settings[0]!.path.join('.'), `mcp.${c.wiring.server}`)
  }
  for (const id of ['calendar', 'google-calendar', 'gmail', 'google-drive', 'notion', 'linear', 'slack', 'github', 'github-cli', 'notes', 'rss', 'home-assistant', 'agent-workspace']) assert.ok(connectionById(id), `the catalogue has ${id}`)
})

test('catalogue: a private calendar address is refused, never repeated, and a key name is taken instead', () => {
  const calendar = connectionById('calendar')!
  const secretUrl = 'https://calendar.example.com/calendar/ical/sam%40example.com/private-9f8e7d6c5b4a39281706f5e4d3c2b1a0/basic.ics'
  assert.equal(looksPrivate(secretUrl), true)
  assert.equal(looksPrivate('https://caldav.fastmail.com/dav/calendars/user/sam@fastmail.com/Default/'), false)
  const refused = calendar.wire!({ calendarUrl: secretUrl })
  assert.equal(refused.settings.length, 0)
  assert.equal(JSON.stringify(refused).includes('private-9f8e'), false)
  const byKey = calendar.wire!({ calendarUrl: 'CALENDAR_URL' })
  assert.deepEqual(byKey.settings[0]!.value, { kind: 'ics', url: '{{secret:CALENDAR_URL}}', label: 'Calendar' })
  assert.deepEqual(byKey.secrets, [{ name: 'CALENDAR_URL', for: ['calendar'], about: 'the private address of your calendar' }])
  assert.equal((calendar.wire!({ calendarUrl: 'webcal://example.org/holidays.ics' }).settings[0]!.value as { url: string }).url, 'https://example.org/holidays.ics')
})

const context = (config: Record<string, unknown>, more: Partial<StatusContext> = {}): StatusContext => {
  const paths = makeHome(config as never)
  return { config: loadConfig(paths), paths, env: {}, stored: [], has: () => false, ...more }
}

test('status: not set up, then a key missing, then connected; a sign-in server is set up but unchecked; off is off', () => {
  const linear = connectionById('linear')!
  assert.equal(statusOf(linear, context({})).status, 'not-set-up')
  const wired = { mcp: { linear: { url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' } } } }
  const missing = statusOf(linear, context(wired))
  assert.equal(missing.status, 'needs-key')
  assert.deepEqual(missing.missing, ['Store the key LINEAR_API_KEY: keys set LINEAR_API_KEY'])
  assert.equal(statusOf(linear, context(wired, { stored: ['LINEAR_API_KEY'] })).status, 'connected')
  assert.equal(statusOf(linear, context(wired, { env: { LINEAR_API_KEY: 'x' } })).status, 'connected')
  assert.equal(statusOf(linear, context({ mcp: { linear: { url: 'https://mcp.linear.app/mcp', enabled: false } } })).status, 'off')
  assert.equal(statusOf(connectionById('notion')!, context({ mcp: { notion: { url: 'https://mcp.notion.com/mcp' } } })).status, 'set-up')
  const gh = connectionById('github-cli')!
  assert.equal(statusOf(gh, context({})).status, 'not-set-up')
  assert.equal(statusOf(gh, context({}, { has: (p) => p === 'gh' })).status, 'set-up')
  // A notes folder outside every area needs one more step.
  const ctx = context({})
  const folder = join(ctx.paths.root, 'elsewhere-notes')
  mkdirSync(folder)
  const notes = statusOf(connectionById('notes')!, { ...ctx, config: loadConfig(ctx.paths, { config: { sources: { notes: { kind: 'file', path: folder, glob: '**/*.md' } } } }) })
  assert.equal(notes.status, 'needs-step')
  assert.match(notes.missing[0]!, /Make .* an area/)
})

test('onboarding: "Connect your things" comes after watching and before the review, and writes settings and key names only', () => {
  const ids = STEPS.map((s) => s.id)
  assert.equal(ids.indexOf('connect'), ids.indexOf('watch') + 1)
  assert.equal(ids.indexOf('review'), ids.indexOf('connect') + 1)
  assert.ok(STEPS.find((s) => s.id === 'connect')!.fields!.every((f) => f.kind === 'toggle' || f.when), 'each input shows only while its connection is on')

  const paths = makeHome()
  const typedToken = 'lin_api_0123456789abcdefghijklmnopqrstuvwxyz'
  const now = currentAnswers(paths)
  assert.equal(now.connect.linear, false)
  const answers = startingAnswers(paths, { ...now, connect: { ...now.connect, linear: true, calendar: true, calendarUrl: 'https://caldav.example.org/dav/sam/', calendarUser: 'sam', 'home-assistant': true, homeAssistantUrl: 'http://homeassistant.local:8123' } }, ['connect'])
  const saved = saveAnswers(paths, answers)
  assert.equal(saved.saved, true, saved.problems.join('\n'))
  const file = JSON.parse(readFileSync(paths.config, 'utf8'))
  assert.deepEqual(file.mcp.linear, { url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' } })
  assert.deepEqual(file.settings.calendar.calendars.main, { kind: 'caldav', url: 'https://caldav.example.org/dav/sam/', label: 'Calendar', user: 'sam', secret: 'CALENDAR_PASSWORD' })
  assert.deepEqual(file.settings.secrets.LINEAR_API_KEY, { env: 'LINEAR_API_KEY', for: ['mcp__linear__*'], about: 'your Linear API key' })
  assert.deepEqual(file.settings.secrets.CALENDAR_PASSWORD.for, ['calendar'])
  assert.equal(file.settings.homeAssistant.url, 'http://homeassistant.local:8123')
  // The review says the command that stores each key.
  for (const name of ['LINEAR_API_KEY', 'CALENDAR_PASSWORD', 'HOME_ASSISTANT_TOKEN']) assert.ok(saved.notes.some((n) => n.includes(`keys set ${name}`)), `a note says how to store ${name}`)
  assert.equal(saved.review.find((r) => r.step === 'connect')!.lines[0], 'Connects Calendar (CalDAV or ICS), Linear, Home Assistant.')

  // A key typed where an address belongs is refused, and appears nowhere.
  const bad = saveAnswers(paths, startingAnswers(paths, { ...currentAnswers(paths), connect: { ...currentAnswers(paths).connect, 'agent-workspace': true, workspaceUrl: typedToken } }, ['connect']))
  assert.equal(bad.saved, false)
  assert.match(bad.problems.join(' '), /Agent Workspace: give the address/)
  assert.equal(JSON.stringify(bad).includes(typedToken), false)
  assert.equal(readFileSync(paths.config, 'utf8').includes(typedToken), false)

  // Going through again starts from what is set; switching one off takes out what the step wrote.
  const again = currentAnswers(paths)
  assert.equal(again.connect.linear, true)
  assert.equal(again.connect.calendarUser, 'sam')
  assert.equal(saveAnswers(paths, startingAnswers(paths, { ...again, connect: { ...again.connect, linear: false } }, ['connect'])).saved, true)
  const after = JSON.parse(readFileSync(paths.config, 'utf8'))
  assert.equal(after.mcp?.linear, undefined)
  assert.ok(after.settings.calendar.calendars.main, 'the others stay')
})

test('routes: the view lists every connection with its status, and Test sends one MCP initialize with the stored key', async () => {
  process.env.CONN_TEST_LINEAR = 'lin_test_value_not_real_1234'
  const w = world(() => 'ok', { config: { mcp: { linear: { url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${CONN_TEST_LINEAR}' } } } } as never })
  const seen: { url: string; init: { method: string; headers: Record<string, string>; body?: string } }[] = []
  let status = 200
  checkNet.fetch = async (url, init) => {
    seen.push({ url, init })
    return { status, text: async () => '{"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"Linear"}}}' }
  }
  const call = async (method: string, path: string) => {
    const url = new URL(path, 'http://assistant.test')
    const found = findRoute(method, url.pathname)!
    return (await found.route.handler({ assistant: w.assistant, url, params: found.params, body: async () => ({}), req: {} as never, res: {} as never })) as Record<string, any>
  }
  const view = await call('GET', '/api/connections')
  assert.equal(view.connections.length, CATALOGUE.length)
  assert.equal(view.connections.find((c: { id: string }) => c.id === 'linear').status, 'connected', 'the key is in the environment the assistant runs in')
  assert.match(view.keysSet, /keys set NAME/)
  assert.equal(seen.length, 0, 'looking costs no request')
  const tested = await call('POST', '/api/connections/linear/test')
  assert.deepEqual([tested.ok, tested.text], [true, 'The tool server answered (Linear).'])
  assert.equal(seen[0]!.url, 'https://mcp.linear.app/mcp')
  assert.equal(seen[0]!.init.headers.Authorization, 'Bearer lin_test_value_not_real_1234')
  assert.equal(JSON.parse(seen[0]!.init.body!).method, 'initialize')
  status = 401
  const refused = await call('POST', '/api/connections/linear/test')
  assert.match(refused.text, /refused the key \(HTTP 401\)/)
  assert.equal(JSON.stringify([tested, refused, w.assistant.store.activity(100)]).includes('lin_test_value'), false)
  checkNet.run = async (program, args) => ({ code: program === 'gh' && args.join(' ') === 'auth status' ? 0 : 1, output: '' })
  assert.deepEqual(await call('POST', '/api/connections/github-cli/test'), { id: 'github-cli', ok: true, text: 'gh is signed in.', status: (await call('POST', '/api/connections/github-cli/test')).status })
})

test('doctor: one line per connection that is set up, with the command that fixes it', () => {
  const paths = makeHome({ mcp: { linear: { url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' } }, notion: { url: 'https://mcp.notion.com/mcp' } } } as never)
  writeFileSync(join(paths.private, 'env'), '')
  const lines = doctorLines(loadConfig(paths), paths, {}, (line) => `node main.ts ${line}`)
  assert.deepEqual(lines.map((l) => l.level), ['ok', 'warning'], JSON.stringify(lines))
  assert.match(lines[0]!.text, /^Connection Notion: set up; it signs in through a browser/)
  assert.equal(lines[1]!.fix, 'node main.ts keys set LINEAR_API_KEY')
  assert.equal(connectionsView(loadConfig(paths), paths, {}).connections.filter((c) => c.status !== 'not-set-up').length, 2)
})

test('dashboard: cards are grouped in order, the ones that need something first, with the steps and the commands', async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const v = (await import(new URL('../src/web/connections.js', import.meta.url).href)) as Record<string, any>
  const list = [
    { id: 'rss', group: 'Reading', status: 'not-set-up', onboarding: 'watch' },
    { id: 'linear', group: 'Work', status: 'connected' },
    { id: 'slack', group: 'Work', status: 'needs-key', missing: ['Store the key SLACK_TOKEN: keys set SLACK_TOKEN'], steps: ['Make a Slack app.'], needs: { keys: [{ name: 'SLACK_TOKEN', about: 'a token', where: 'Slack' }] } },
    { id: 'calendar', group: 'Calendar and mail', status: 'not-set-up', onboarding: 'connect' },
  ]
  assert.deepEqual(v.groupCards(list).map((g: { group: string; cards: { id: string }[] }) => [g.group, g.cards.map((c) => c.id)]), [['Calendar and mail', ['calendar']], ['Work', ['slack', 'linear']], ['Reading', ['rss']]])
  assert.deepEqual(v.groupCards(list, 'set-up').flatMap((g: { cards: { id: string }[] }) => g.cards.map((c) => c.id)), ['slack', 'linear'])
  assert.equal(v.summaryLine(list), '1 connected · 1 needs a key · 2 not set up')
  const lines = v.setupLines(list[2], (line: string) => `assistant ${line}`)
  assert.deepEqual(lines.missing, ['Store the key SLACK_TOKEN: assistant keys set SLACK_TOKEN'])
  assert.deepEqual(lines.keys, ['SLACK_TOKEN: a token. Make it in Slack. Store it: assistant keys set SLACK_TOKEN'])
  assert.equal(v.toneOf('needs-key'), 'warn')
  assert.match(v.standingLine(list[0]), /feeds/)
  assert.equal(OFFERED.every((c) => c.onboarding === 'connect'), true)
})
