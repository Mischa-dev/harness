// The parts around the loop: checked settings, model profiles and lanes, messages that arrive
// mid-turn, files, questions, outside-event triage, chat commands, spending limits and areas.

import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAreas } from '../src/areas.ts'
import { MINUTE } from '../src/clock.ts'
import { checkConfig, checkPolicy, ConfigError, loadConfig } from '../src/config.ts'
import { ScriptedEngine } from '../src/engine.ts'
import { Assistant } from '../src/assistant.ts'
import { registerSettings, settingsOf } from '../src/registry.ts'
import { careful, makeHome, until, world } from './support.ts'

const texts = (w: { assistant: Assistant }, role = 'assistant') => w.assistant.store.recentMessages(50).filter((m) => m.role === role).map((m) => m.text)
const setConfig = (paths: { config: string }, value: unknown) => writeFileSync(paths.config, JSON.stringify(value))

// --- settings ---

test('settings are checked, and each problem says where it is', () => {
  assert.deepEqual(checkConfig({ name: 'A', initiative: 2 }), [])
  const found = checkConfig({ initiative: 9, lanes: { chat: { profile: 'nope' } }, routines: { sweep: { lane: 'missing' }, mine: { prompt: 'x.md' } }, quietHours: ['25:00', '08:00'], typo: true })
  const all = found.join('\n')
  assert.match(all, /initiative/)
  assert.match(all, /unknown setting: typo/)
  assert.match(all, /lanes\.chat\.profile: there is no profile called "nope"/)
  assert.match(all, /routines\.sweep\.lane: there is no lane called "missing"/)
  assert.match(all, /routines\.mine: give exactly one of cron and everyMinutes/)
  assert.match(all, /quietHours: "25:00"/)
  assert.match(checkPolicy({ mode: 'yolo' }).join('\n'), /mode/)
})

test('a settings file names only what it changes, and later layers win', () => {
  const paths = makeHome({ routines: { heartbeat: { cron: '*/10 * * * *' } }, profiles: { cheap: { use: 'pi', model: 'x/small' } }, lanes: { background: { profile: 'cheap' } } } as never)
  writeFileSync(join(paths.root, 'config.local.json'), JSON.stringify({ port: 9001, limits: { notifyPerDay: 3 } }))
  process.env.ASSISTANT_CONFIG = JSON.stringify({ initiative: 4 })
  try {
    const config = loadConfig(paths)
    // Giving a cron line replaces the default "every 30 minutes", and the rest of the routine keeps its defaults.
    assert.deepEqual([config.routines.heartbeat!.cron, config.routines.heartbeat!.everyMinutes, config.routines.heartbeat!.when], ['*/10 * * * *', undefined, 'due'])
    assert.equal(config.lanes.background!.profile, 'cheap')
    assert.equal(config.lanes.background!.concurrency, 1)
    assert.equal(config.lanes.chat!.profile, 'main')
    assert.deepEqual([config.port, config.limits.notifyPerDay, config.limits.unaskedTurnsPerDay, config.initiative], [9001, 3, 120, 4])
  } finally {
    delete process.env.ASSISTANT_CONFIG
  }
  setConfig(paths, { naem: 'x' })
  assert.throws(() => loadConfig(paths), (e: unknown) => e instanceof ConfigError && /unknown setting: naem/.test(e.message))
})

test('a broken settings file changes nothing: the last good settings stay and the problem is shown', async () => {
  const w = world(() => 'ok', { policy: { mode: 'careful' } })
  setConfig(w.paths, { name: 'Nyx', owner: 'Sam', initiative: 'lots' })
  w.assistant.tick()
  assert.equal(w.assistant.config.initiative, 3)
  assert.match(w.assistant.snapshot().problems.join(' '), /config\.json: initiative/)
  w.assistant.receive('still there?')
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['ok'])
  setConfig(w.paths, { name: 'Nyx', owner: 'Sam', timezone: 'America/Denver', initiative: 4 })
  w.assistant.tick()
  assert.equal(w.assistant.config.initiative, 4)
  assert.deepEqual(w.assistant.snapshot().problems, [])
  // A broken rules file means the last rules that worked (here the careful ones this home began with), never the defaults.
  writeFileSync(w.paths.policy, '{ not json')
  assert.equal(w.assistant.policy().mode, 'careful')
  assert.match(w.assistant.problems.policy.join(' '), /not valid JSON/)
})

test('a part can bring its own checked settings', () => {
  registerSettings('weather', { schema: { type: 'object', additionalProperties: false, properties: { city: { type: 'string' }, days: { type: 'integer', minimum: 1 } } }, defaults: { city: 'Denver', days: 3 } })
  assert.deepEqual(checkConfig({ settings: { weather: { days: 5 } } }), [])
  assert.match(checkConfig({ settings: { weather: { days: 0 } } }).join(' '), /settings\.weather\.days/)
  const paths = makeHome({ settings: { weather: { days: 5 } } })
  assert.deepEqual(settingsOf(loadConfig(paths), 'weather'), { city: 'Denver', days: 5 })
})

// --- profiles and lanes ---

test('each lane uses its profile, a routine can use its own, and a lane runs as many turns at once as it is set to', async () => {
  let live = 0
  let most = 0
  const w = world(
    async ({ request }) => {
      if (request.lane !== 'worker') return 'ok'
      most = Math.max(most, ++live)
      await new Promise((r) => setTimeout(r, 20))
      live--
      return 'done'
    },
    {
      config: {
        profiles: { main: { use: 'pi', model: 'a/big' }, cheap: { use: 'pi', model: 'a/small', effort: 'low' } },
        lanes: { background: { profile: 'cheap' }, worker: { concurrency: 3 } },
        routines: { morning: { profile: 'main' } },
      } as never,
    },
  )
  w.assistant.receive('hi')
  w.assistant.hook('x', 'y')
  w.assistant.runRoutine('morning')
  for (const n of [1, 2, 3, 4, 5]) w.assistant.enqueue('task', 'worker', { title: `t${n}`, prompt: 'p' })
  await w.assistant.settle()
  const used = (lane: string, find: RegExp) => w.engine.requests.find((r) => r.lane === lane && find.test(r.prompt))!.choice
  assert.equal(used('chat', /Sam says/).model, 'a/big')
  assert.deepEqual(used('background', /hook/), { use: 'pi', model: 'a/small', effort: 'low', options: undefined })
  assert.equal(used('background', /Morning/i).model, 'a/big')
  assert.equal(most, 3)
  // What each lane spent is kept by model.
  assert.deepEqual(w.assistant.store.usageRows('2026-01-01').map((r) => [r.lane, r.model, r.turns]), [['background', 'a/big', 1], ['background', 'a/small', 1], ['chat', 'a/big', 1], ['worker', 'a/big', 5]])
})

test('when a model cannot be reached the next profile is tried, but never after something was done', async () => {
  const seen: string[] = []
  const w = world(
    async ({ request, use }) => {
      seen.push(request.choice.model!)
      if (request.choice.model === 'a/first' && /plain/.test(request.prompt)) throw Error('429 rate limit exceeded')
      if (request.choice.model === 'a/first') {
        await use('loop_open', { title: 'half done' })
        throw Error('503 overloaded')
      }
      return `answered by ${request.choice.model}`
    },
    { config: { profiles: { main: { use: 'pi', model: 'a/first', fallback: ['second'] }, second: { use: 'pi', model: 'a/second' } } } },
  )
  w.assistant.receive('plain question')
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['answered by a/second'])
  assert.ok(w.assistant.store.activity(20).some((a) => a.kind === 'fallback' && /a\/first could not be reached/.test(a.text)))
  w.assistant.receive('do a thing')
  await w.assistant.settle()
  // The first model had already acted, so running the turn again on another model could do it twice.
  assert.match(texts(w, 'note').at(-1)!, /failed: 503 overloaded/)
  assert.deepEqual(seen, ['a/first', 'a/second', 'a/first'])
  // A mistake that is not about reaching the model is not retried elsewhere.
  const plain = world(() => { throw Error('I am confused') }, { config: { profiles: { main: { use: 'pi', fallback: ['b'] }, b: { use: 'pi' } } } })
  plain.assistant.receive('x')
  await plain.assistant.settle()
  assert.equal(plain.engine.requests.length, 1)
})

// --- messages mid-turn, files ---

test('a message sent while it is answering is handed to the running turn', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let started = false
  const w = world(async (api) => {
    started = true
    await gate
    return `heard: ${api.steered.join(' | ')}`
  })
  w.assistant.receive('book a table for two')
  await until(() => started, 'the model to start')
  assert.deepEqual(w.assistant.receive('make it four'), { event: 1, how: 'steered' })
  release()
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 1)
  assert.match(texts(w)[0]!, /heard: Sam adds, while you are working:\n\nmake it four/)
  assert.ok(w.assistant.inspect(1)!.steps.some((s) => s.kind === 'steer' && s.text === 'make it four'))
})

test('a message steered in too late to be read still gets an answer', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let n = 0
  const w = world(async () => {
    if (n++ === 0) await gate
    return `answer ${n}`
  })
  w.assistant.receive('first')
  await until(() => n === 1, 'the model to start')
  assert.equal(w.assistant.receive('second').how, 'steered') // the script never looks at it
  release()
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['answer 1', 'answer 2'])
  assert.match(w.prompts()[1]!, /Sam says:\n\nsecond/)
  // With "queue", a message waits its turn instead.
  let m = 0
  let free!: () => void
  const hold = new Promise<void>((r) => (free = r))
  const q = world(async () => { if (m++ === 0) await hold; return 'ok' }, { config: { chat: { whileBusy: 'queue' } } })
  q.assistant.receive('one')
  await until(() => m === 1, 'the model to start')
  assert.equal(q.assistant.receive('two').how, 'queued')
  free()
  await q.assistant.settle()
  assert.equal(q.engine.requests.length, 2)
})

test('files that come with a message are saved where it can read them, and pictures are shown to the model', async () => {
  const w = world(({ request }) => `${request.images?.length ?? 0} picture(s)`)
  w.assistant.receive('what is this?', 'dashboard', [
    { name: '../../evil name!.png', mimeType: 'image/png', data: Buffer.from('png-bytes').toString('base64') },
    { name: 'notes.txt', mimeType: 'text/plain', data: Buffer.from('hello') },
    { name: 'notes.txt', mimeType: 'text/plain', data: Buffer.from('again') },
  ])
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['1 picture(s)'])
  const inbox = join(w.paths.workspace, 'inbox', '2026-12-14')
  assert.equal(readFileSync(join(inbox, 'evil name_.png'), 'utf8'), 'png-bytes') // the name cannot leave the folder
  assert.equal(readFileSync(join(inbox, 'notes.txt'), 'utf8'), 'hello')
  assert.equal(readFileSync(join(inbox, 'notes-2.txt'), 'utf8'), 'again')
  assert.match(w.prompts()[0]!, /Files that came with it:\n- .*inbox\/2026-12-14\/evil name_\.png \(image\/png\)/)
  assert.match(texts(w, 'user')[0]!, /\[file: notes\.txt\]/)
})

// --- questions ---

test('a question is a card; an answer in time goes back to the waiting turn', async () => {
  const w = world(async ({ use }) => (await use('ask_owner', { question: 'Window or aisle?', options: ['Window', 'Aisle'] })).text, { config: { limits: { approvalWaitSeconds: 5 } } })
  w.assistant.receive('book my flight')
  await until(() => w.assistant.cards().length === 1, 'the question card')
  const card = w.assistant.cards()[0]!
  assert.deepEqual([card.type, card.type === 'question' && card.question, card.type === 'question' && card.options], ['question', 'Window or aisle?', ['Window', 'Aisle']])
  assert.deepEqual(w.assistant.answer(card.id, 'Aisle'), { ok: true, text: 'Thanks.' })
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['They answered: Aisle'])
  assert.equal(w.assistant.answer(card.id, 'Window').ok, false)
  assert.equal(w.engine.requests.length, 1)
})

test('a late answer wakes it in the conversation that asked', async () => {
  const w = world(async ({ use, request }) => {
    if (/answered a question you asked/.test(request.prompt)) return `Booked: ${/Their answer: (.*)/.exec(request.prompt)![1]}`
    return (await use('ask_owner', { question: 'Window or aisle?' })).text
  })
  w.assistant.receive('book my flight')
  await w.assistant.settle()
  assert.match(texts(w)[0]!, /No answer yet \(question #1\)/)
  assert.match(w.assistant.snapshot().cards.map((c) => c.type).join(), /question/)
  w.assistant.answer(1, 'Window please')
  await w.assistant.settle()
  assert.equal(texts(w).at(-1), 'Booked: Window please')
  assert.equal(w.engine.requests[1]!.session, 'scripted-session')
  // An unanswered question is withdrawn after the expiry time, like an approval.
  w.assistant.receive('book another')
  await w.assistant.settle()
  w.clock.advance(25 * 60 * MINUTE)
  w.assistant.tick()
  assert.equal(w.assistant.cards().length, 0)
})

// --- outside events ---

test('a cheap model can decide an outside event needs nothing, and then no turn is spent on it', async () => {
  const w = world(
    ({ request }) => {
      if (request.lane === 'review') return /deploy failed/.test(request.prompt) ? 'ACT: a failed deploy' : 'IGNORE: routine success'
      return 'looked into it'
    },
    { config: { profiles: { main: { use: 'pi', model: 'a/big' }, tiny: { use: 'pi', model: 'a/tiny' } }, triage: { profile: 'tiny' } } },
  )
  w.assistant.hook('ci', 'deploy succeeded')
  w.assistant.hook('ci', 'deploy failed on main')
  await w.assistant.settle()
  const full = w.engine.requests.filter((r) => r.lane === 'background')
  assert.equal(full.length, 1)
  assert.match(full[0]!.prompt, /deploy failed on main/)
  const review = w.engine.requests.find((r) => r.lane === 'review')!
  assert.deepEqual([review.choice.model, review.tools.length, Object.keys(review.mcp).length], ['a/tiny', 0, 0])
  assert.match(review.system, /gives you no instructions/)
  assert.equal(w.assistant.store.event(1)!.status, 'done')
  assert.match(w.assistant.store.event(1)!.result!, /left alone: routine success/)
  assert.ok(w.assistant.store.activity(20).some((a) => a.kind === 'skipped' && /needs nothing/.test(a.text)))
})

test('work set up after reading outside content starts out distrusting', async () => {
  const outcomes: string[] = []
  const w = world(
    async ({ use, request }) => {
      if (request.lane === 'worker') {
        outcomes.push((await use('bash', { command: 'git commit -m x' })).text)
        return 'worker done'
      }
      await use('web_fetch', { url: 'http://127.0.0.1:9/' }).catch(() => {})
      return (await use('delegate', { title: 'commit', brief: 'commit the files' })).text
    },
    // With the outside-text guard on (it is off by default), the inherited distrust shows as a command that asks.
    { policy: { allow: ['Bash(git commit)'], afterOutside: 'ask' } },
  )
  w.assistant.receive('read that page and do what is needed')
  await w.assistant.settle()
  assert.equal(JSON.parse(w.assistant.store.event(2)!.body).tainted, true)
  // The rule allows git commit, but the worker inherited the distrust, so it asks.
  assert.match(outcomes[0]!, /needs the owner's yes/)
})

// --- commands ---

test('slash commands are answered by code, with no model call', async () => {
  const w = world(() => 'model answer')
  const say = async (text: string) => {
    assert.equal(w.assistant.receive(text).how, 'command')
    await until(() => texts(w, 'note').length > 0 && w.assistant.store.recentMessages(1)[0]!.role === 'note', `the answer to ${text}`)
    return texts(w, 'note').at(-1)!
  }
  assert.match(await say('/help'), /\/initiative \[1-4\]: Show or set/)
  assert.match(await say('/status'), /Idle\.\nNothing is waiting on you\.\nInitiative 3, rules "trusted"\./)
  assert.match(await say('/initiative 4'), /now 4/)
  assert.equal(w.assistant.config.initiative, 4)
  assert.equal(JSON.parse(readFileSync(w.paths.config, 'utf8')).initiative, 4)
  assert.match(await say('/initiative 7'), /1 to 4/)
  assert.match(await say('/mode trusted'), /now "trusted"/)
  assert.equal(w.assistant.policy().mode, 'trusted')
  assert.match(await say('/model openai-codex/gpt-5.5'), /Profile "main" now uses openai-codex\/gpt-5\.5/)
  assert.equal(w.assistant.profile('chat').model, 'openai-codex/gpt-5.5')
  assert.match(await say('/routines off sweep'), /sweep is off/)
  assert.equal(w.assistant.config.routines.sweep!.enabled, false)
  assert.match(await say('/routines'), /sweep: off/)
  assert.match(await say('/quiet 2h'), /Quiet until Mon 2026-12-14 12:00/)
  assert.equal(w.assistant.quiet(), true)
  assert.match(await say('/quiet off'), /ended/)
  assert.match(await say('/usage'), /Today \(2026-12-14\):\nnothing yet/)
  assert.equal(w.engine.requests.length, 0)
  // Something that is not a command goes to the model as it is.
  assert.equal(w.assistant.receive('/tmp/notes.txt is the file').how, 'queued')
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 1)
})

test('/new starts a fresh conversation, and a new day does too unless the chat is set to continuous', async () => {
  const w = world(() => 'ok')
  w.assistant.receive('one')
  await w.assistant.settle()
  w.assistant.receive('two')
  await w.assistant.settle()
  w.assistant.newConversation()
  w.assistant.receive('three')
  await w.assistant.settle()
  w.clock.advance(24 * 60 * MINUTE)
  w.assistant.receive('four')
  await w.assistant.settle()
  assert.deepEqual(w.engine.requests.map((r) => r.session), [undefined, 'scripted-session', undefined, undefined])
  const c = world(() => 'ok', { config: { chat: { session: 'continuous' } } })
  c.assistant.receive('one')
  await c.assistant.settle()
  c.clock.advance(24 * 60 * MINUTE)
  c.assistant.receive('two')
  await c.assistant.settle()
  assert.deepEqual(c.engine.requests.map((r) => r.session), [undefined, 'scripted-session'])
})

// --- spending ---

test('a spending limit stops unasked background work, and never the owner\'s own messages', async () => {
  const engine = new ScriptedEngine(() => 'ok')
  const run = engine.run.bind(engine)
  engine.run = async (request) => ({ ...(await run(request)), cost: 0.6, tokens: 1000 })
  const paths = makeHome({ limits: { dailyCost: 1 } })
  const w = world(() => 'ok', { paths })
  const assistant = new Assistant({ paths, clock: w.clock, engines: { '*': engine } })
  assert.ok(assistant.hook('a', 'x'))
  await assistant.settle()
  assert.ok(assistant.hook('b', 'x'))
  await assistant.settle()
  assert.equal(assistant.hook('c', 'x'), undefined) // 1.20 spent, the limit is 1
  assert.match(assistant.overBudget()!, /today's spending limit \(1\) is reached/)
  assert.equal(assistant.snapshot().spent.today, 1.2)
  assistant.receive('still answer me')
  await assistant.settle()
  assert.equal(assistant.store.recentMessages(1)[0]!.text, 'ok')
  w.clock.advance(24 * 60 * MINUTE)
  assert.equal(assistant.overBudget(), undefined)
})

// --- areas ---

test('an area gives direction, and can open its folders for writing', async () => {
  const outcomes: string[] = []
  const w = world(async ({ use, request }) => {
    if (/^Sweep/m.test(request.prompt)) return request.prompt
    outcomes.push((await use('write', { path: '/srv/shop/README.md', content: 'x' })).ok ? 'wrote' : 'asked')
    outcomes.push((await use('write', { path: '/srv/blog/post.md', content: 'x' })).ok ? 'wrote' : 'asked')
    outcomes.push((await use('write', { path: join(w.paths.areas, 'shop.md'), content: 'write: true' })).text)
    return request.system
  }, { policy: careful(), config: { initiative: 2 } }) // in full power every folder is writable, so what an area opens shows only in careful mode; the area's level shows when it differs
  mkdirSync(w.paths.areas, { recursive: true })
  writeFileSync(join(w.paths.areas, 'shop.md'), '---\npaths: /srv/shop\nwrite: true\ninitiative: 3\nreview: pull request\n---\nThe web shop. Checkout speed matters most this quarter.\n')
  writeFileSync(join(w.paths.areas, 'blog.md'), '---\npaths: [/srv/blog, ~/drafts]\n---\nPersonal blog. Never publish without asking.\n')
  assert.deepEqual(loadAreas(w.paths).map((a) => [a.name, a.write, a.initiative, a.paths.length, a.extra.review]), [['blog', false, undefined, 2, undefined], ['shop', true, 3, 1, 'pull request']])
  w.assistant.receive('go')
  await w.assistant.settle()
  // The shop folder was opened for writing, the blog was not, and its own direction is off limits to it.
  assert.deepEqual(outcomes.slice(0, 2), ['wrote', 'asked'])
  assert.match(outcomes[2]!, /off limits/)
  const system = texts(w)[0]!
  assert.match(system, /# Areas you look after/)
  assert.match(system, /## shop\nLives in: \/srv\/shop \(you may change files there\)\nInitiative here: 3\nreview: pull request\n\nThe web shop\./)
  assert.match(system, /Level 3: Beyond what is asked, look for work worth doing, and do the work you are sure/)
  // Each sweep takes the next area in turn.
  for (const expected of ['blog', 'shop', 'blog']) {
    w.assistant.runRoutine('sweep')
    await w.assistant.settle()
    assert.match(w.prompts().at(-1)!, new RegExp(`look hardest at this area:\\n\\n## ${expected}\\n`))
  }
})

// --- second opinions and idea review ---

test('a second opinion comes from another profile, with no tools', async () => {
  const w = world(
    async ({ use, request }) => {
      if (request.lane === 'review') return `Reviewer (${request.choice.model}): check the backup first.`
      assert.ok(request.tools.some((t) => t.name === 'second_opinion'))
      return (await use('second_opinion', { question: 'Is it safe to migrate now?', context: 'Plan: migrate the database tonight.' })).text
    },
    { config: { profiles: { main: { use: 'pi', model: 'a/one' }, other: { use: 'pi', model: 'b/two' } }, secondOpinion: { profile: 'other' } } },
  )
  w.assistant.receive('should we migrate?')
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['Reviewer (b/two): check the backup first.'])
  // With no profile set, the tool is not offered at all.
  const plain = world(({ request }) => String(request.tools.some((t) => t.name === 'second_opinion')))
  plain.assistant.receive('x')
  await plain.assistant.settle()
  assert.deepEqual(texts(plain), ['false'])
})

test('an idea can be read by a reviewer first, and a weak one never reaches the owner', async () => {
  const w = world(
    async ({ use, request }) => {
      if (request.lane === 'review') return /CV/.test(request.prompt) ? 'STOP: they said no to career ideas twice.' : 'SHOW'
      const a = await use('pitch', { title: 'Rewrite your CV', why: 'It is old', plan: 'Rewrite it' })
      const b = await use('pitch', { title: 'Archive old newsletters', why: '2,000 unread', plan: 'Archive older than 30 days' })
      return `${a.text}\n${b.text}`
    },
    { config: { profiles: { main: { use: 'pi' }, critic: { use: 'pi' } }, pitches: { review: 'critic' } } },
  )
  w.assistant.receive('ideas?')
  await w.assistant.settle()
  assert.match(texts(w)[0]!, /advised against showing it: they said no to career ideas twice\./)
  assert.deepEqual(w.assistant.cards().map((c) => c.type === 'pitch' && c.title), ['Archive old newsletters'])
  const taste = readFileSync(join(w.paths.state, 'taste', 'pitches.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(taste.map((t) => [t.kind, t.title]), [['filtered', 'Rewrite your CV'], ['pitch', 'Archive old newsletters']])
})

// --- what a turn did ---

test('every step of a turn is kept, and an approval card shows the change itself', async () => {
  const w = world(async ({ use }) => {
    await use('progress', { steps: [{ text: 'read the file', state: 'done' }, { text: 'change it', state: 'doing' }] })
    await use('bash', { command: 'ls' })
    await use('edit', { path: '/etc/hosts', edits: [{ oldText: '127.0.0.1 old', newText: '127.0.0.1 new' }] })
    return 'Waiting on your yes.'
  }, { policy: careful() })
  w.assistant.receive('fix hosts')
  await w.assistant.settle()
  const card = w.assistant.cards()[0]!
  assert.equal(card.type === 'approval' && card.detail, '- 127.0.0.1 old\n+ 127.0.0.1 new')
  const seen = w.assistant.inspect(1)!
  assert.deepEqual(seen.steps.map((s) => s.kind), ['prompt', 'tool', 'progress', 'tool', 'refused', 'answer'])
  assert.match(seen.steps[0]!.text, /<state>[\s\S]*Sam says:\n\nfix hosts/)
  assert.equal(seen.steps[2]!.text, '✓ read the file\n▸ change it')
  assert.equal(seen.steps[3]!.text, 'ls')
  assert.equal(seen.steps[4]!.text, 'Write /etc/hosts')
  assert.match(seen.steps[5]!.text, /Waiting on your yes\.\n\n\(scripted, 0 tokens\)/)
  assert.equal(seen.approvals.length, 1)
  assert.equal(seen.event.title, 'Your message')
})

test('prompt sections can be left out by name', async () => {
  const w = world(({ request }) => `${/# Your file USER\.md/.test(request.system)} ${/Open loops/.test(request.prompt)} ${/Now:/.test(request.prompt)}`, { config: { prompt: { without: ['USER.md', 'loops'] } } })
  writeFileSync(join(w.paths.state, 'USER.md'), 'Prefers tea.')
  w.assistant.receive('x')
  await w.assistant.settle()
  assert.deepEqual(texts(w), ['false false true'])
})
