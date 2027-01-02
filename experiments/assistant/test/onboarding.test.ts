// The onboarding: from answers to settings and rules. A wrong mapping here is silent and costly
// (a "never" that still lets something through, a "do it" that quietly writes a rule), so every
// choice of every kind of action is checked against the real rules (decide, and the gate for the
// outside-text guard) in a throwaway home. Also: a choice equal to the level writes nothing, a
// second run starts from the home's own answers and keeps what it does not ask about, nothing is
// written before the review is accepted, and no step asks for or writes a secret.

import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadPolicy } from '../src/config.ts'
import { Gate, type GateDeps } from '../src/gate.ts'
import { decide, type Call } from '../src/policy.ts'
import { settingsOf } from '../src/registry.ts'
import { startServer } from '../src/server.ts'
import { inForce } from '../src/cli/settings.ts'
import { KINDS, PICKS, stricter, type Pick, type View } from '../src/onboarding/actions.ts'
import { judgeContext } from '../src/onboarding/ground.ts'
import { setModelQuestion } from '../src/onboarding/model.ts'
import { aloneLine, currentAnswers, planOf, saveAnswers, startingAnswers } from '../src/onboarding/plan.ts'
import { STEPS, type Answers } from '../src/onboarding/steps.ts'
import { resolvePaths } from '../src/home.ts'
import { makeHome, until, world } from './support.ts'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

// No test asks a real engine which models it has.
setModelQuestion(async () => ({ usable: ['openai/gpt-5', 'openai/gpt-5-mini'], known: ['openai/gpt-5', 'openai/gpt-5-mini'] }))

const viewOf = (paths: ReturnType<typeof makeHome>): View => {
  // Loading the settings records the presets in force, which loadPolicy then follows.
  const config = inForce(paths)
  return { paths, config, policy: loadPolicy(paths) }
}
const shell = (command: string): Call => ({ tool: 'bash', kind: 'shell', command, input: { command } })
const tool = (name: string, kind: Call['kind'] = 'mcp'): Call => ({ tool: name, kind, input: {} })
const verdict = (paths: ReturnType<typeof makeHome>, call: Call, tainted = false) => decide(call, { ...judgeContext(paths), policy: viewOf(paths).policy, tainted }).action
const EXPECT: Record<Pick, string> = { do: 'allow', ask: 'ask', never: 'deny' }

/**
 * Calls other than the samples a kind reads itself by, so a kind cannot pass only because its
 * samples happen to match its own rules. Each must get the verdict of the pick.
 */
const REAL: Record<string, Call[]> = {
  commands: [shell('touch /srv/notes.txt')],
  delete: [shell('rm -rf build'), tool('mcp__drive__trash_file')],
  push: [shell('git push -u origin feature'), tool('mcp__hosting__deploy_site')],
  install: [shell('npm i lodash'), shell('pip3 install rich')],
  send: [{ tool: 'send_mail', kind: 'host', input: { to: ['dana@example.com'], subject: 'Hi', text: 'Hello' } }, tool('mcp__gmail__reply_to_thread')],
  pay: [tool('mcp__bank__transfer_funds'), tool('mcp__shop__purchase_order')],
  browser: [tool('browser_type', 'host')],
  agents: [tool('code_agent_run', 'host')],
}

/** The answers for a level, with one row of the table changed by hand. */
function answersWith(paths: ReturnType<typeof makeHome>, level: Answers['power']['level'], kind: string, pick: Pick): Answers {
  const start = startingAnswers(paths, { power: { level } }, ['power'])
  return startingAnswers(paths, { ...start, actions: { ...start.actions, [kind]: pick } }, ['power', `actions.${kind}`])
}

const fileText = (paths: ReturnType<typeof makeHome>) => ({ config: readFileSync(paths.config, 'utf8'), policy: readFileSync(paths.policy, 'utf8') })

test('onboarding: every choice of every kind of action gives that verdict from the real rules, at full power', () => {
  for (const kind of KINDS)
    for (const pick of PICKS) {
      if (!kind.lines[pick]) continue
      const paths = makeHome()
      const saved = saveAnswers(paths, answersWith(paths, 'full', kind.id, pick))
      assert.equal(saved.saved, true, `${kind.id} ${pick}: ${saved.problems.join(' ')}`)
      const view = viewOf(paths)
      assert.equal(kind.read(view), pick, `${kind.id} reads back as ${pick}`)
      for (const call of REAL[kind.id] ?? []) assert.equal(verdict(paths, call), EXPECT[pick], `${kind.id} ${pick}: ${call.tool} ${call.command ?? ''}`)
      // Every other kind is left as full power has it. (Commands set to ask is the rules mode "careful", which makes connected tools ask too: its summary says so.)
      if (kind.id !== 'commands') for (const other of KINDS) if (other.id !== kind.id) assert.equal(other.read(view), 'do', `${kind.id} ${pick} leaves ${other.id} alone`)
    }
})

test('onboarding: settings kinds, its own files and the outside-text guard follow the choice', () => {
  const self = (pick: Pick) => {
    const paths = makeHome()
    saveAnswers(paths, answersWith(paths, 'full', 'self', pick))
    const s = settingsOf<{ files: string; code: string }>(inForce(paths), 'self')
    // A file tool writing its prompts directly gets the same answer as the setting.
    return { s, write: verdict(paths, { tool: 'write', kind: 'write', path: join(paths.prompts, 'morning.md'), input: { path: join(paths.prompts, 'morning.md'), content: 'x' } }) }
  }
  assert.deepEqual(self('do'), { s: settingsOf(inForce(makeHome()), 'self'), write: 'allow' })
  assert.deepEqual([self('ask').s.files, self('ask').s.code, self('ask').write], ['ask', 'propose', 'ask'])
  assert.deepEqual([self('never').s.files, self('never').s.code, self('never').write], ['off', 'off', 'deny'])

  const tuning = (pick: Pick) => {
    const paths = makeHome()
    saveAnswers(paths, answersWith(paths, 'full', 'tuning', pick))
    return settingsOf<{ enabled: boolean; apply: string; applyLoosening: string }>(inForce(paths), 'tuning')
  }
  assert.deepEqual([tuning('do').enabled, tuning('do').apply, tuning('do').applyLoosening], [true, 'auto', 'auto'])
  assert.deepEqual([tuning('ask').apply, tuning('ask').applyLoosening], ['ask', 'ask'])
  assert.equal(tuning('never').enabled, false)

  // The guard, through the gate: a turn that read outside content, a command with an effect outside its folders.
  const judged = (pick: Pick) => {
    const paths = makeHome()
    const plan = saveAnswers(paths, answersWith(paths, 'full', 'outside', pick))
    const gate = new Gate({ policy: () => viewOf(paths).policy, context: () => judgeContext(paths) } as unknown as GateDeps)
    gate.tainted = true
    return { action: gate.judge(shell('touch /srv/notes.txt')).action, level: plan.review.find((r) => r.step === 'power')!.lines[0] }
  }
  assert.deepEqual(judged('do'), { action: 'allow', level: 'Full power.' })
  // At full power the guard is the level: asking after outside text is "guarded".
  assert.deepEqual(judged('ask'), { action: 'ask', level: 'Full power, with the outside-text guard.' })
})

test('onboarding: under careful, "never" tightens further and "do it" cannot loosen what the preset asks', () => {
  for (const kind of KINDS.filter((k) => REAL[k.id])) {
    const paths = makeHome()
    saveAnswers(paths, answersWith(paths, 'careful', kind.id, 'never'))
    for (const call of REAL[kind.id]!) assert.equal(verdict(paths, call), 'deny', `${kind.id} never under careful: ${call.tool}`)
  }
  const paths = makeHome()
  const plan = saveAnswers(paths, answersWith(paths, 'careful', 'send', 'do'))
  assert.match(plan.notes.join('\n'), /Send email and messages as you: it still asks you first, because the level, a preset or another answer here asks for that/)
  assert.equal(verdict(paths, REAL.send![0]!), 'ask')
  // Nothing was written to try: no allow rule appeared.
  assert.deepEqual(JSON.parse(readFileSync(paths.policy, 'utf8')).allow, [])
  // A setting kind can loosen under careful: config.json overrules the preset.
  const loose = makeHome()
  saveAnswers(loose, answersWith(loose, 'careful', 'tuning', 'do'))
  assert.equal(settingsOf<{ apply: string }>(inForce(loose), 'tuning').apply, 'auto')
})

test('onboarding: a choice equal to the level writes nothing, at every level', () => {
  for (const level of ['full', 'guarded', 'careful', 'locked-down'] as const) {
    const paths = makeHome()
    const answers = startingAnswers(paths, { power: { level } }, ['power'])
    const saved = saveAnswers(paths, answers)
    assert.equal(saved.saved, true, saved.problems.join(' '))
    const rules = JSON.parse(readFileSync(paths.policy, 'utf8'))
    // No rule of any kind: the level alone decides.
    assert.deepEqual([rules.alwaysAsk ?? [], rules.deny ?? []], [[], []], `${level}: ${JSON.stringify(rules)}`)
    assert.equal('mode' in rules, false, level)
    const config = JSON.parse(readFileSync(paths.config, 'utf8'))
    assert.deepEqual(Object.keys(config.settings ?? {}), ['onboarding'], `${level}: ${JSON.stringify(config.settings)}`)
    // And what is in force is what the level does.
    assert.deepEqual(currentAnswers(paths).actions, answers.actions, level)
    assert.equal(currentAnswers(paths).power.level, level)
  }
})

test('onboarding: a second run starts from the home\'s own answers and keeps everything it does not ask about', () => {
  const paths = makeHome({ initiative: 2, routines: { sweep: { enabled: false } } as never, limits: { dailyTokens: 777 } as never, sources: { blog: { kind: 'url', url: 'https://example.com', everyMinutes: 60 } } as never }, { allow: ['Bash(make test)'], learned: ['mcp__tasks__list'], alwaysAsk: ['Bash(docker *)'] })
  // A first run: ask before sending, never pay, a feed.
  const first = startingAnswers(paths, { power: { level: 'full' } }, ['power'])
  first.actions.send = 'ask'
  first.actions.pay = 'never'
  first.watch.feeds = ['https://example.org/feed.xml']
  assert.equal(saveAnswers(paths, startingAnswers(paths, first, ['power', 'watch', 'actions.send', 'actions.pay'])).saved, true)

  // The second run reads the same answers back.
  const again = currentAnswers(paths)
  assert.equal(again.actions.send, 'ask')
  assert.equal(again.actions.pay, 'never')
  assert.equal(again.initiative.level, 2)
  assert.deepEqual(again.watch.feeds, ['https://example.org/feed.xml'])
  // Saving them as they are changes nothing at all.
  const before = fileText(paths)
  assert.equal(planOf(paths, again).same, true)
  saveAnswers(paths, again)
  assert.deepEqual(fileText(paths), before)

  // One answer changed: only that moves. Everything it does not ask about stays.
  saveAnswers(paths, { ...again, initiative: { level: 4 }, actions: { ...again.actions, send: 'do' } })
  const config = JSON.parse(readFileSync(paths.config, 'utf8'))
  const rules = JSON.parse(readFileSync(paths.policy, 'utf8'))
  assert.equal(config.initiative, 4)
  assert.equal(config.routines.sweep.enabled, false)
  assert.equal(config.limits.dailyTokens, 777)
  assert.equal(config.sources.blog.url, 'https://example.com')
  assert.deepEqual(rules.allow, ['Bash(make test)'])
  assert.deepEqual(rules.learned, ['mcp__tasks__list'])
  assert.ok(rules.alwaysAsk.includes('Bash(docker *)'))
  assert.equal(rules.alwaysAsk.includes('send_mail'), false)
  assert.ok(rules.deny.includes('mcp__*__pay*'))
  assert.equal(currentAnswers(paths).actions.send, 'do')

  // Back to the level's choice: the rules onboarding wrote go, the owner's own stay.
  saveAnswers(paths, { ...currentAnswers(paths), actions: { ...currentAnswers(paths).actions, pay: 'do' } })
  const after = JSON.parse(readFileSync(paths.policy, 'utf8'))
  assert.equal('deny' in after, false)
  assert.deepEqual(after.alwaysAsk, ['Bash(docker *)'])
})

test('onboarding: a new character and level move the answers not yet touched, and keep the ones that were', () => {
  const paths = makeHome()
  const quiet = startingAnswers(paths, { character: { presets: ['quiet'] }, initiative: { level: 4 } }, ['character'])
  // Not touched: follows the preset (quiet answers only).
  assert.equal(quiet.initiative.level, 1)
  const kept = startingAnswers(paths, { character: { presets: ['quiet'] }, initiative: { level: 4 } }, ['character', 'initiative'])
  assert.equal(kept.initiative.level, 4)
  // Careful preselects "ask" in the table, except a row changed by hand.
  const careful = startingAnswers(paths, { power: { level: 'careful' }, actions: { ...quiet.actions, pay: 'never' } }, ['power', 'actions.pay'])
  assert.equal(careful.actions.send, 'ask')
  assert.equal(careful.actions.pay, 'never')
  // An answer that is not the shape of the step (from a request) keeps the value it had.
  const odd = startingAnswers(paths, { who: { name: 42, owner: 'Kim', timezone: 'Europe/Oslo' } } as never, ['who'])
  assert.deepEqual(odd.who, { name: 'Nyx', owner: 'Kim', timezone: 'Europe/Oslo' })
  // A character that builds on careful keeps it careful whatever the level, and the review says so.
  const family = planOf(paths, startingAnswers(paths, { character: { presets: ['family'] }, power: { level: 'full' } }, ['character', 'power']))
  assert.match(family.notes.join('\n'), /It will be careful, not full power: the preset "family" asks for that\./)
})

test('onboarding: nothing is written before the review is accepted', () => {
  const fresh = resolvePaths(join(mkdtempSync(join(tmpdir(), 'assistant-onboarding-')), 'home'))
  const answers = startingAnswers(fresh, { who: { name: 'Nova', owner: 'Kim', timezone: 'Europe/Oslo' }, power: { level: 'careful' } }, ['who', 'power'])
  const plan = planOf(fresh, answers)
  assert.deepEqual(plan.problems, [])
  assert.ok(plan.review.length > 5)
  assert.equal(existsSync(fresh.root), false, 'a plan for a new home makes nothing')

  const paths = makeHome()
  const before = { ...fileText(paths), at: statSync(paths.config).mtimeMs }
  planOf(paths, { ...currentAnswers(paths), initiative: { level: 1 }, actions: { ...currentAnswers(paths).actions, send: 'never' } })
  assert.deepEqual({ ...fileText(paths), at: statSync(paths.config).mtimeMs }, before)

  // A problem anywhere saves nothing anywhere: a bad timezone with a good rule change.
  const bad = saveAnswers(paths, { ...currentAnswers(paths), who: { name: 'Nyx', owner: 'Sam', timezone: 'Mars/Olympus' }, actions: { ...currentAnswers(paths).actions, send: 'never' } })
  assert.equal(bad.saved, false)
  assert.match(bad.problems.join(' '), /not a timezone/)
  assert.deepEqual(fileText(paths), { config: before.config, policy: before.policy })
})

test('onboarding: no step asks for a secret, and a token typed where a name belongs is refused and never written', () => {
  for (const step of STEPS)
    for (const field of step.fields ?? []) {
      // The only field near a secret names the variable that holds it.
      if (/token|key|password|secret/i.test(field.label)) assert.equal(field.kind, 'variable', `${step.id}.${field.id}`)
      assert.notEqual(field.kind as string, 'password')
    }
  const paths = makeHome()
  const token = '123456:AAH-secret-token-value'
  const answers = { ...currentAnswers(paths), reach: { telegram: true, tokenEnv: token, chatId: '42', brief: true, briefAt: '08:15' } }
  const plan = saveAnswers(paths, answers)
  assert.equal(plan.saved, false)
  assert.match(plan.problems.join(' '), /Do not type the token itself/)
  assert.equal(JSON.stringify(plan).includes(token), false)
  assert.equal(readFileSync(paths.config, 'utf8').includes(token), false)
  // The name of a variable is what is written.
  saveAnswers(paths, { ...answers, reach: { ...answers.reach, tokenEnv: 'BOT_TOKEN' } })
  assert.deepEqual(JSON.parse(readFileSync(paths.config, 'utf8')).channels, { telegram: { kind: 'telegram', tokenEnv: 'BOT_TOKEN', chatId: '42' } })
})

test('onboarding: the morning brief keeps its days, quiet hours and feeds are written as settings', () => {
  const paths = makeHome({ routines: { morning: { cron: '30 7 * * 1-5' } } as never })
  const now = currentAnswers(paths)
  assert.equal(now.reach.briefAt, '07:30')
  saveAnswers(paths, { ...now, reach: { ...now.reach, briefAt: '9:05' }, quiet: { quiet: false, from: '23:00', to: '08:00', perDay: 3 }, watch: { feeds: ['https://example.org/feed.xml'] } })
  const config = inForce(paths)
  assert.equal(config.routines.morning!.cron, '5 9 * * 1-5')
  assert.equal(config.quietHours, null)
  assert.equal(config.limits.notifyPerDay, 3)
  assert.deepEqual(Object.values(config.sources).map((s) => [s.kind, s.url]), [['feed', 'https://example.org/feed.xml']])
  saveAnswers(paths, { ...currentAnswers(paths), reach: { ...currentAnswers(paths).reach, brief: false } })
  assert.equal(inForce(paths).routines.morning!.enabled, false)
})

test('onboarding: what it does alone, in one line, follows the table', () => {
  const paths = makeHome()
  assert.match(aloneLine(viewOf(paths)), /does everything by itself, with no approval cards/)
  saveAnswers(paths, answersWith(paths, 'full', 'pay', 'never'))
  assert.match(aloneLine(viewOf(paths)), /It never will: spend money or pay\./)
  // Every kind's choices are among do, ask, never, and each one offered has a line.
  for (const kind of KINDS) {
    assert.ok(Object.keys(kind.lines).length >= 2, kind.id)
    for (const pick of Object.keys(kind.lines)) assert.ok((PICKS as string[]).includes(pick), kind.id)
  }
  assert.equal(stricter('never', 'ask'), true)
})

// --- the dashboard's doors --------------------------------------------------------------------------

const open: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of open) await s.close()
})

test('onboarding routes: the steps and answers, a preview that writes nothing, and a save that is all or nothing', async () => {
  const w = world({ default: () => ({ text: 'ok' }) } as never)
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${server.key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, data: (await res.json()) as Record<string, any> }
  }
  // A home that never went through it and never chatted: Welcome should open by itself.
  assert.equal((w.assistant.snapshot() as any).parts.onboarding.needed, true)
  const got = (await call('/api/onboarding')).data
  assert.deepEqual(got.steps.map((s: { id: string }) => s.id), STEPS.map((s) => s.id))
  assert.equal(got.answers.who.name, 'Nyx')
  assert.equal(got.model.ready, true)
  assert.ok(got.steps.find((s: { id: string }) => s.id === 'actions').kinds.length === KINDS.length)
  assert.ok(got.steps.find((s: { id: string }) => s.id === 'character').choices.some((c: { id: string }) => c.id === 'chief-of-staff'))

  const before = fileText(w.paths)
  const preview = (await call('/api/onboarding/preview', { answers: { power: { level: 'careful' } }, touched: ['power'] })).data
  assert.equal(preview.answers.actions.send, 'ask')
  assert.equal(preview.levelActions.send, 'ask', 'the table hears what the level alone gives')
  assert.equal(got.levelActions.send, 'do')
  assert.ok(preview.review.length > 5)
  assert.deepEqual(fileText(w.paths), before)

  const refused = (await call('/api/onboarding', { answers: { ...got.answers, quiet: { quiet: true, from: '25:00', to: '08:00', perDay: 5 }, actions: { ...got.answers.actions, send: 'never' } } })).data
  assert.equal(refused.saved, false)
  assert.deepEqual(fileText(w.paths), before)

  const saved = (await call('/api/onboarding', { answers: { ...got.answers, who: { ...got.answers.who, name: 'Nova' }, actions: { ...got.answers.actions, send: 'never' } } })).data
  assert.equal(saved.saved, true, JSON.stringify(saved.problems))
  await until(() => w.assistant.config.name === 'Nova', 'the settings reload')
  assert.equal(verdict(w.paths, REAL.send![0]!), 'deny')
  assert.equal((w.assistant.snapshot() as any).parts.onboarding.needed, false)
})

test('welcome: the dashboard flow moves, counts, picks and keeps what was changed by hand', async () => {
  // The page's logic is plain JavaScript with no browser code, loaded by address like test/dashboard.test.ts does.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const f = (await import(new URL('../src/web/welcome-flow.js', import.meta.url).href)) as Record<string, any>
  const steps = STEPS.map((s) => ({ id: s.id, form: s.form, fields: s.fields ?? [] }))
  const questions = steps.length - 1
  assert.equal(f.progress(0, steps).label, '')
  assert.equal(f.progress(1, steps).label, `1 of ${questions}`)
  assert.equal(f.progress(steps.length, steps).label, 'Last: the review')
  assert.equal(f.progress(steps.length, steps).share, 1)
  assert.equal(f.nextIndex(steps.length, steps), steps.length, 'Next stops at the review')
  assert.equal(f.backIndex(0), 0)

  // Fields: a field of a toggle shows only while it is on; what is typed becomes the answer's type.
  const quiet = steps.find((s) => s.id === 'quiet')!
  assert.deepEqual(f.visibleFields(quiet, { quiet: false }).map((x: { id: string }) => x.id), ['quiet', 'perDay'])
  assert.deepEqual(f.visibleFields(quiet, { quiet: true }).map((x: { id: string }) => x.id), ['quiet', 'from', 'to', 'perDay'])
  assert.equal(f.fieldValue({ kind: 'number' }, ' 12 '), 12)
  assert.equal(f.fieldValue({ kind: 'time' }, '8:05'), '08:05')
  assert.deepEqual(f.fieldValue({ kind: 'lines' }, 'https://a.example/feed\n\n https://b.example/rss '), ['https://a.example/feed', 'https://b.example/rss'])
  assert.deepEqual(Object.keys(f.stepProblems(quiet, { quiet: true, from: '25:00', to: '08:00', perDay: 5 })), ['from'])
  const reach = steps.find((s) => s.id === 'reach')!
  assert.match(f.stepProblems(reach, { telegram: true, tokenEnv: '123456:ABC-secret', chatId: '', brief: false, briefAt: '08:15' }).tokenEnv, /never the token itself/i)

  // The table: a kind that cannot loosen the level closes the looser choices, with the reason.
  const send = KINDS.find((k) => k.id === 'send')!
  const outside = KINDS.find((k) => k.id === 'outside')!
  assert.equal(f.pickBlocked(send, 'never', 'do'), '')
  assert.match(f.pickBlocked(send, 'do', 'ask'), /level you picked/)
  assert.match(f.pickBlocked(outside, 'never', 'do'), /no "never"/)
  const picked = f.setPick({ actions: { send: 'do', pay: 'do' } }, [], 'send', 'ask')
  assert.deepEqual(picked.answers.actions, { send: 'ask', pay: 'do' })
  assert.deepEqual(picked.touched, ['actions.send'])
  assert.deepEqual(f.tally(picked.answers.actions), { do: 1, ask: 1, never: 0 })
  // Skip puts the step back as it was, and its rows forget they were changed.
  const skipped = f.skipStep(picked.answers, [...picked.touched, 'who'], { actions: { send: 'do', pay: 'do' } }, 'actions')
  assert.deepEqual(skipped.answers.actions, { send: 'do', pay: 'do' })
  assert.deepEqual(skipped.touched, ['who'])

  // Character: one character, add-ons stack on it; picking another character keeps the add-ons.
  const choices = [{ id: 'coach', group: 'character' }, { id: 'family', group: 'character' }, { id: 'short-answers', group: 'add-on' }]
  assert.deepEqual(f.pickCharacter(['coach', 'short-answers'], 'family', choices), ['family', 'short-answers'])
  assert.deepEqual(f.pickCharacter(['coach', 'short-answers'], '', choices), ['short-answers'])
  assert.deepEqual(f.toggleAddOn(['coach'], 'short-answers'), ['coach', 'short-answers'])
  assert.deepEqual(f.toggleAddOn(['coach', 'short-answers'], 'short-answers'), ['coach'])
  // Initiative stays a number, the level a word.
  assert.deepEqual(f.pickOne({ initiative: { level: 3 } }, { id: 'initiative' }, '1').initiative, { level: 1 })
  assert.deepEqual(f.pickOne({ power: { level: 'full' } }, { id: 'power' }, 'careful').power, { level: 'careful' })

  // It opens by itself only when the home needs it, once, and not after "Later".
  const snap = { parts: { onboarding: { needed: true } } }
  assert.equal(f.shouldOpen(snap, { opened: false, putOff: false }), true)
  assert.equal(f.shouldOpen(snap, { opened: true, putOff: false }), false)
  assert.equal(f.shouldOpen(snap, { opened: false, putOff: true }), false)
  assert.equal(f.shouldOpen({ parts: {} }, { opened: false, putOff: false }), false)
})
