// The life model: people, projects and promises the assistant keeps for its owner. With a
// scripted engine and a fake `ask`, so nothing here calls a model. What is held to account:
// the reading model's answer is checked by code (bad JSON or shapes never apply and never
// crash), what the owner said wins over outside text, the owner's file edits are read back,
// each turn sees the right few entries within its budget, promises become reminders, and a late
// promise to the owner gives one follow-up draft, not one per tick.

import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Assistant } from '../src/assistant.ts'
import type { Script } from '../src/engine.ts'
import { DAY, HOUR, MINUTE } from '../src/clock.ts'
import { checkConfig } from '../src/config.ts'
import { actOnCommitment, dropFactAs, find, forget, note, ownerProvenance } from '../src/life/book.ts'
import { lifeSection, pickThings } from '../src/life/context.ts'
import { applyProposal, learnFromMessages, readProposal, READ_THROUGH } from '../src/life/extract.ts'
import { FOLLOWUP_KIND, queueFollowUps } from '../src/life/follow.ts'
import { lifeDir, parseCommitments, parseList, parseThing, renderCommitments, renderList, renderThing, syncIn } from '../src/life/mirror.ts'
import { factsOf, findThing, type Provenance } from '../src/life/model.ts'
import { lifeSettled } from '../src/parts/life.ts'
import { commandFor, findRoute } from '../src/registry.ts'
import type { LoopRow } from '../src/store.ts'
import { MORNING, world, type World } from './support.ts'

const noRoutines = Object.fromEntries(['heartbeat', 'morning', 'sweep', 'reflection', 'improve'].map((name) => [name, { enabled: false }]))

function quiet(life: Record<string, unknown> = {}, script: Script = () => 'ok'): World {
  return world(script, { config: { routines: noRoutines, settings: { life } } as never })
}

const said = (a: Assistant, origin = 'conversation'): Provenance => ({ source: 'said', origin, at: a.clock.now(), confidence: 0.9 })
const outside = (a: Assistant): Provenance => ({ source: 'outside', origin: 'a mail', at: a.clock.now(), confidence: 0.9 })
const fileText = (w: World, rel: string) => readFileSync(join(lifeDir(w.assistant), rel), 'utf8')
const writeFile = (w: World, rel: string, text: string) => writeFileSync(join(lifeDir(w.assistant), rel), text)
const facts = (a: Assistant, name: string) => factsOf(a.store, findThing(a.store, name)!.id).map((f) => `${f.field}=${f.value}/${f.source}`)

/** A message from the owner, stored as the conversation stores it, in an event of its own. */
function ownerSays(w: World, text: string, options: { outside?: boolean } = {}): number {
  const event = w.assistant.store.enqueue('chat', 'chat', { text, ...(options.outside ? { tainted: true } : {}) })
  w.assistant.store.finish(event, 'done', null)
  return w.assistant.store.say('user', text, event, 'dashboard')
}
/** A message of the assistant's, from a turn that read outside text when `tainted`. */
function assistantSays(w: World, text: string, tainted: boolean): number {
  const event = w.assistant.store.enqueue('source', 'background', {})
  w.assistant.store.run('UPDATE events SET tainted=?, status=? WHERE id=?', tainted ? 1 : 0, 'done', event)
  return w.assistant.store.say('assistant', text, event, 'dashboard')
}

// --- the reading model's answer is checked by code ---------------------------------------------------

test('an answer that is not one JSON object is refused whole, and wrong shapes are left out one by one', () => {
  for (const bad of ['', 'Sure! Here are the people:', '{"people": [', '[1,2]', 'null', '"text"']) {
    const read = readProposal(bad, 'Sam')
    assert.equal(read.ok, false, bad)
    assert.deepEqual(read.proposal, { things: [], commitments: [] })
  }
  const read = readProposal(
    JSON.stringify({
      people: [
        { name: 'Ana Ruiz', knows: 'sister-in-law', contact: ['ana@example.com'], talked: true, from: 3, confidence: 0.9 },
        { name: 'No source', knows: 'x' },
        { name: 'Bad list', contact: 'not a list', from: 3 },
        { name: 'Odd key', mood: 'happy', from: 3 },
        'just a string',
        { name: 'Too sure', from: 3, confidence: 7 },
      ],
      projects: { name: 'not a list' },
      pets: [{ name: 'Rex', from: 3 }],
      commitments: [
        { by: 'owner', to: 'Ana Ruiz', what: 'send the photos', due: '2026-12-16 18:00', from: 3 },
        { by: 'Bob Stone', to: 'Sam', what: 'the signed lease', due: '2026-12-12', from: 4 },
        { by: 'Bob Stone', to: 'Ana Ruiz', what: 'between two others', from: 4 },
        { by: 'owner', to: 'Ana', what: 'bad due', due: 'next Friday', from: 4 },
      ],
    }),
    'Sam',
  )
  assert.equal(read.ok, true)
  assert.deepEqual(read.proposal.things.map((t) => t.name), ['Ana Ruiz'])
  assert.deepEqual(read.proposal.commitments.map((c) => [c.direction, c.person, c.what]), [
    ['mine', 'Ana Ruiz', 'send the photos'],
    ['theirs', 'Bob Stone', 'the signed lease'],
  ])
  assert.equal(read.problems.length, 9, read.problems.join('\n'))
  // A single fenced block is fine: models do that.
  assert.equal(readProposal('```json\n{"facts": [{"name": "Bins", "note": ["out on Tuesday"], "from": 1}]}\n```', 'Sam').proposal.things.length, 1)
})

test('learning applies what the owner said, with its source, and a broken answer changes nothing and never throws', async () => {
  const w = quiet()
  const a = w.assistant
  const m = ownerSays(w, 'Lunch with Ana Ruiz, my sister-in-law, went well. I promised to send her the photos by Wednesday 6pm.')
  const prompts: { profile: string; system: string; prompt: string }[] = []
  let answer = 'I found Ana! {"people": ['
  const ask = async (profile: string, system: string, prompt: string) => {
    prompts.push({ profile, system, prompt })
    return answer
  }
  const broken = await learnFromMessages(a, 'reflection', ask)
  assert.equal(broken.ok, false)
  assert.equal(findThing(a.store, 'Ana Ruiz'), undefined)
  assert.match(a.store.activity().at(-1)!.text, /could not be used/)
  // The messages count as read: a broken answer is not paid for twice.
  assert.equal(a.store.kv(READ_THROUGH), String(m))
  assert.equal((await learnFromMessages(a, 'reflection', ask)).applied, 0)
  assert.equal(prompts.length, 1, 'nothing new from the owner: no second call')

  const m2 = ownerSays(w, 'Also Ana says her daughter has the school play on Friday.')
  answer = JSON.stringify({
    people: [{ name: 'Ana Ruiz', knows: "Sam's sister-in-law", matters: ["her daughter's school play on Friday"], talked: true, from: m2, confidence: 0.9 }],
    commitments: [{ by: 'owner', to: 'Ana Ruiz', what: 'send the photos', due: '2026-12-16 18:00', from: m2, confidence: 0.9 }],
  })
  const good = await learnFromMessages(a, 'chat', ask)
  assert.equal(good.ok, true)
  assert.ok(good.applied >= 3, JSON.stringify(good))
  assert.match(prompts[1]!.prompt, new RegExp(`\\[#${m2} `))
  assert.match(prompts[1]!.system, /one JSON object/)
  assert.equal(prompts[1]!.profile, 'main', 'no "cheap" profile: the background lane\'s')
  const ana = findThing(a.store, 'Ana Ruiz')!
  assert.ok(ana.last_contact)
  assert.deepEqual(facts(a, 'Ana Ruiz').sort(), ["knows=Sam's sister-in-law/said", "matters=her daughter's school play on Friday/said"])
  assert.match(factsOf(a.store, ana.id)[0]!.origin, new RegExp(`Sam's message #${m2}`))
  // The readable copy is there.
  assert.match(fileText(w, 'people/ana-ruiz.md'), /^# Ana Ruiz\n\n- knows: Sam's sister-in-law\n- matters: her daughter's school play on Friday\n- last contact: /)
  assert.match(fileText(w, 'commitments.md'), /## You promised\n- \[ \] send the photos; to: Ana Ruiz; due: 2026-12-16 18:00 <!-- id 1 -->/)
})

test('the cheap profile reads when there is one, and an item citing a message it was not given is dropped', async () => {
  const w = world(() => 'ok', { config: { routines: noRoutines, profiles: { main: { use: 'pi' }, cheap: { use: 'pi', model: 'small' } } } as never })
  const m = ownerSays(w, 'Bob Stone will send me the signed lease by Friday.')
  let used = ''
  const result = await learnFromMessages(w.assistant, 'chat', async (profile) => {
    used = profile
    return JSON.stringify({ commitments: [{ by: 'Bob Stone', to: 'owner', what: 'the signed lease', from: m }, { by: 'Mallory', to: 'owner', what: 'made up', from: m + 50 }] })
  })
  assert.equal(used, 'cheap')
  assert.equal(result.applied, 1)
  assert.match(result.dropped.join('\n'), /cites message \d+, which it was not given/)
})

// --- what the owner said wins over outside text --------------------------------------------------------

test('outside text adds facts marked as outside and never replaces or removes what the owner said', async () => {
  const w = quiet()
  const a = w.assistant
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }] }, said(a))
  // From an email the assistant read: a different "knows", a new contact, and an attempt to drop the owner's line.
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'your new accountant' }, { field: 'contact', value: 'ana@evil.example' }] }, outside(a))
  assert.deepEqual(facts(a, 'Ana Ruiz').sort(), ['contact=ana@evil.example/outside', 'knows=sister-in-law/said'])
  assert.match(forget(a, { kind: 'person', name: 'Ana Ruiz', field: 'knows' }, 'outside'), /Kept 1/)
  assert.match(forget(a, { kind: 'person', name: 'Ana Ruiz' }, 'outside'), /was kept/)
  assert.ok(findThing(a.store, 'Ana Ruiz')!.status === 'active')
  // What outside text added, outside text may take back.
  assert.match(forget(a, { kind: 'person', name: 'Ana Ruiz', field: 'contact' }, 'outside'), /Forgot 1/)
  // The file says which line came from outside.
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'note', value: 'prefers calls' }] }, outside(a))
  assert.match(fileText(w, 'people/ana-ruiz.md'), /- note: prefers calls \(from outside text\)/)

  // The same through learning: an assistant message from a turn that read a mail is outside, the owner's own words are not.
  const own = ownerSays(w, 'Bob Stone is my landlord.')
  const mail = assistantSays(w, 'The mail from Bob says he is now your business partner.', true)
  const result = await learnFromMessages(a, 'chat', async () =>
    JSON.stringify({ people: [{ name: 'Bob Stone', knows: 'landlord', from: own }, { name: 'Bob Stone', knows: 'business partner', note: ['wrote about the lease'], from: mail }] }),
  )
  assert.equal(result.ok, true)
  assert.deepEqual(facts(a, 'Bob Stone').sort(), ['knows=landlord/said', 'note=wrote about the lease/outside'])
  // A forwarded message that arrived as outside text is outside, even from the owner's channel.
  const forwarded = ownerSays(w, 'Fwd: Bob Stone is the new owner of the building.', { outside: true })
  await learnFromMessages(a, 'chat', async () => JSON.stringify({ people: [{ name: 'Bob Stone', knows: 'owner of the building', from: forwarded }] }))
  assert.deepEqual(facts(a, 'Bob Stone').sort(), ['knows=landlord/said', 'note=wrote about the lease/outside'])

  // Switched off, outside text adds nothing at all.
  const off = quiet({ outsideFacts: false })
  assert.match(note(off.assistant, { kind: 'person', name: 'Eve', facts: [{ field: 'note', value: 'x' }] }, outside(off.assistant)), /switched off/)
  assert.equal(findThing(off.assistant.store, 'Eve'), undefined)
})

test('the owner\'s own correction wins over everything, and what they mark wrong is not learned again', async () => {
  const w = quiet()
  const a = w.assistant
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'cousin' }] }, said(a))
  const wrong = factsOf(a.store, findThing(a.store, 'Ana Ruiz')!.id).find((f) => f.value === 'cousin')!
  assert.deepEqual(dropFactAs(a, wrong.id, true), { ok: true, text: 'Marked wrong. It will not be learned again.' })
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }] }, ownerProvenance(a))
  // A clean turn of the assistant's cannot replace the owner's single value either.
  assert.match(note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'neighbour' }] }, said(a)), /Kept the knows/)
  const m = ownerSays(w, 'Ana, my cousin, called.')
  const seen: string[] = []
  await learnFromMessages(a, 'chat', async (_p, system) => {
    seen.push(system)
    return JSON.stringify({ people: [{ name: 'Ana Ruiz', knows: 'cousin', talked: true, from: m }] })
  })
  assert.match(seen[0]!, /Ana Ruiz: knows "cousin"/, 'the reading model is told what was marked wrong')
  assert.deepEqual(facts(a, 'Ana Ruiz'), ['knows=sister-in-law/owner'])
  // A promise marked wrong is not learned again either.
  note(a, { kind: 'commitment', name: 'Bob Stone', direction: 'theirs', what: 'repaint the hall' }, said(a))
  actOnCommitment(a, 1, 'wrong')
  const m2 = ownerSays(w, 'Bob will repaint the hall.')
  await learnFromMessages(a, 'chat', async () => JSON.stringify({ commitments: [{ by: 'Bob Stone', to: 'owner', what: 'repaint the hall', from: m2 }] }))
  assert.equal(a.store.get<{ n: number }>("SELECT COUNT(*) n FROM life_commitments WHERE status='open'")!.n, 0)
})

// --- the readable files, both ways ----------------------------------------------------------------------

test('each file reads back what it writes', () => {
  const w = quiet()
  const a = w.assistant
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }, { field: 'contact', value: 'ana@example.com' }, { field: 'note', value: 'Allergic to nuts: really' }], lastContact: '2026-12-12' }, said(a))
  note(a, { kind: 'preference', name: 'Coffee', facts: [{ field: 'note', value: 'oat milk, no sugar' }] }, said(a))
  note(a, { kind: 'commitment', name: 'Ana Ruiz', direction: 'mine', what: 'send the photos; all of them', due: '2026-12-16 18:00' }, said(a))
  note(a, { kind: 'commitment', name: 'Bob Stone', direction: 'theirs', what: 'the signed lease', due: '2026-12-12' }, said(a))
  const person = parseThing(fileText(w, 'people/ana-ruiz.md'), 'person', 'x')!
  assert.deepEqual(person, { name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }, { field: 'contact', value: 'ana@example.com' }, { field: 'note', value: 'Allergic to nuts: really' }], lastContact: '2026-12-12' })
  assert.deepEqual(parseList(fileText(w, 'preferences.md'), 'preference'), [{ name: 'Coffee', facts: [{ field: 'note', value: 'oat milk, no sugar' }] }])
  assert.deepEqual(parseCommitments(fileText(w, 'commitments.md')), [
    { id: 1, done: false, what: 'send the photos; all of them', person: 'Ana Ruiz', direction: 'mine', due: '2026-12-16 18:00' },
    { id: 2, done: false, what: 'the signed lease', person: 'Bob Stone', direction: 'theirs', due: '2026-12-12' },
  ])
  // The render functions are pure: the same rows give the same text.
  assert.equal(typeof renderThing, 'function')
  assert.equal(renderList('Facts', []), '# Facts\n\n<!-- Edit freely: add, change or delete lines and the assistant reads your changes. Where each line came from is on the dashboard, under People & projects. -->\n')
  assert.match(renderCommitments([], 'UTC', '17:00', 0), /## You promised\nNothing open\./)
})

test('the owner\'s edits to the files are read back as their own, and loops follow', () => {
  const w = quiet()
  const a = w.assistant
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }, { field: 'note', value: 'likes jazz' }] }, said(a))
  note(a, { kind: 'commitment', name: 'Ana Ruiz', direction: 'mine', what: 'send the photos', due: '2026-12-16 18:00' }, said(a))
  note(a, { kind: 'commitment', name: 'Bob Stone', direction: 'theirs', what: 'the signed lease' }, said(a))
  const loop = () => a.store.get<LoopRow>('SELECT * FROM loops WHERE id=(SELECT loop FROM life_commitments WHERE id=1)')!
  assert.equal(loop().status, 'open')

  // A line changed, a line removed, a line added, in the owner's own format.
  writeFile(w, 'people/ana-ruiz.md', '# Ana Ruiz\n\n- knows: sister-in-law, Tom\'s sister\nHas a dog called Pip\n- contact: +1 555 0100\n')
  assert.equal(syncIn(a), true)
  assert.deepEqual(facts(a, 'Ana Ruiz').sort(), ['contact=+1 555 0100/owner', 'knows=sister-in-law, Tom\'s sister/owner', 'note=Has a dog called Pip/owner'])
  const fact = factsOf(a.store, findThing(a.store, 'Ana Ruiz')!.id).find((f) => f.field === 'contact')!
  assert.equal(fact.origin, 'your edit to people/ana-ruiz.md')
  // Their text stays as they wrote it until something about Ana changes.
  assert.match(fileText(w, 'people/ana-ruiz.md'), /^Has a dog called Pip$/m)
  assert.equal(syncIn(a), false, 'read once')

  // A new file is a new person; a deleted file forgets one.
  writeFile(w, 'people/carol.md', '# Carol Diaz\n- knows: neighbour\n')
  syncIn(a)
  assert.deepEqual(facts(a, 'Carol Diaz'), ['knows=neighbour/owner'])
  rmSync(join(lifeDir(a), 'people/carol.md'))
  syncIn(a)
  assert.equal(findThing(a.store, 'Carol Diaz')!.status, 'forgotten')

  // Ticking a box keeps a promise and closes its loop; deleting a line drops one; a new line is a new one.
  const text = fileText(w, 'commitments.md').replace('- [ ] send the photos', '- [x] send the photos').replace(/- \[ \] the signed lease.*\n/, '- [ ] the deposit back; from: Bob Stone; due: 2026-12-20\n')
  writeFile(w, 'commitments.md', text)
  find(a, 'anything') // any operation reads the files first
  const rows = a.store.all<{ what: string; status: string; source: string; direction: string }>('SELECT what, status, source, direction FROM life_commitments ORDER BY id').map((r) => ({ ...r }))
  assert.deepEqual(rows, [
    { what: 'send the photos', status: 'done', source: 'said', direction: 'mine' },
    { what: 'the signed lease', status: 'dropped', source: 'said', direction: 'theirs' },
    { what: 'the deposit back', status: 'open', source: 'owner', direction: 'theirs' },
  ])
  // The tick reads files too, and brings the loops in line.
  w.clock.advance(2 * MINUTE)
  a.tick()
  assert.equal(loop().status, 'done')

  // A deleted list file is written again at once, and forgets nothing.
  rmSync(join(lifeDir(a), 'commitments.md'))
  syncIn(a)
  assert.match(fileText(w, 'commitments.md'), /the deposit back; from: Bob Stone/)

  // A deleted folder is written again from the tables, not forgotten, and a later change does not take it for deletions.
  rmSync(lifeDir(a), { recursive: true })
  syncIn(a)
  assert.equal(findThing(a.store, 'Ana Ruiz')!.status, 'active')
  assert.match(fileText(w, 'people/ana-ruiz.md'), /^# Ana Ruiz/)
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'note', value: 'back from Lyon' }] }, said(a))
  syncIn(a)
  assert.equal(findThing(a.store, 'Ana Ruiz')!.status, 'active')
  assert.match(fileText(w, 'people/ana-ruiz.md'), /- note: back from Lyon/)
  // Renamed, the new name finds it, and its file stays where it is.
  writeFile(w, 'people/ana-ruiz.md', fileText(w, 'people/ana-ruiz.md').replace('# Ana Ruiz', '# Ana Ruiz-Lopez'))
  syncIn(a)
  assert.equal(findThing(a.store, 'Ana Ruiz-Lopez')!.file, 'people/ana-ruiz.md')
})

// --- what each turn sees --------------------------------------------------------------------------------

test('a turn sees the people its message names, promises due soon and late ones to the owner, within the budget', async () => {
  const w = quiet({ budgetTokens: 120, recentShown: 0 }, () => 'ok')
  const a = w.assistant
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }, { field: 'alias', value: 'Annie' }] }, said(a))
  note(a, { kind: 'person', name: 'Bob Stone', facts: [{ field: 'knows', value: 'landlord' }] }, said(a))
  note(a, { kind: 'project', name: 'Kitchen', facts: [{ field: 'people', value: 'Bob Stone' }, { field: 'next', value: 'pick tiles' }] }, said(a))
  note(a, { kind: 'commitment', name: 'Ana Ruiz', direction: 'mine', what: 'send the photos', due: '2026-12-15 18:00' }, said(a))
  note(a, { kind: 'commitment', name: 'Dee', direction: 'mine', what: 'far future thing', due: '2027-03-01' }, said(a))
  note(a, { kind: 'commitment', name: 'Bob Stone', direction: 'theirs', what: 'the signed lease', due: '2026-12-12' }, said(a))

  assert.deepEqual(pickThings(a, 'Lunch with Annie?').map((p) => p.thing.name), ['Ana Ruiz'])
  assert.deepEqual(pickThings(a, 'Lunch with Ana?').map((p) => p.thing.name), ['Ana Ruiz'], 'a first name only one person has')
  assert.deepEqual(pickThings(a, 'how is the kitchen going').map((p) => [p.thing.name, p.why]), [['Kitchen', 'named'], ['Bob Stone', 'linked']])
  assert.deepEqual(pickThings(a, 'Banana bread recipe').map((p) => p.thing.name), [], 'not inside another word')

  const block = lifeSection(a, 'Lunch with Ana?')!
  assert.ok(block.length <= 120 * 4, `${block.length} characters`)
  assert.match(block, /send the photos, due Tue 2026-12-15 18:00/)
  assert.match(block, /the signed lease, due Sat 2026-12-12 17:00 \(late\)/)
  assert.match(block, /- Ana Ruiz \(person\): knows: sister-in-law\. alias: Annie\. open: #1 Sam owes them send the photos/)
  assert.doesNotMatch(block, /far future thing|Kitchen/)
  // A tighter budget keeps what matters most, the promises due, and leaves the rest out whole.
  const tight = lifeSection(quiet({ budgetTokens: 60 }).assistant, 'x')
  assert.equal(tight, undefined, 'nothing kept in that home')
  w.assistant.config.settings.life = { budgetTokens: 60, recentShown: 0 }
  const cut = lifeSection(a, 'Lunch with Ana?')!
  assert.ok(cut.length <= 60 * 4, `${cut.length} characters`)
  assert.match(cut, /send the photos/)
  assert.doesNotMatch(cut, /Ana Ruiz \(person\)/)
  const roomy = quiet({ budgetTokens: 600, recentShown: 0 })
  note(roomy.assistant, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }] }, said(roomy.assistant))
  note(roomy.assistant, { kind: 'person', name: 'Bob Stone', facts: [{ field: 'knows', value: 'landlord' }] }, said(roomy.assistant))
  const full = lifeSection(roomy.assistant, 'Lunch with Ana?')!
  assert.match(full, /- Ana Ruiz \(person\): knows: sister-in-law/)
  assert.doesNotMatch(full, /Bob Stone/)

  // In a real turn it sits in the state block; with nothing kept, there is no section at all.
  roomy.assistant.receive('Lunch with Ana?')
  await roomy.assistant.settle()
  assert.match(roomy.prompts()[0]!, /<life>[\s\S]*Ana Ruiz[\s\S]*<\/life>/)
  // How to use it is said once, in the system prompt.
  assert.match(roomy.engine.requests[0]!.system, /The <life> block at the start of a turn/)
  const empty = quiet()
  empty.assistant.receive('Lunch with Ana?')
  await empty.assistant.settle()
  assert.doesNotMatch(empty.prompts()[0]!, /<life>/)
  assert.doesNotMatch(empty.engine.requests[0]!.system, /<life>/)
  // Budget 0 leaves it out.
  assert.equal(lifeSection(quiet({ budgetTokens: 0 }).assistant, 'Ana'), undefined)
})

// --- promises as follow-ups -----------------------------------------------------------------------------

test('the owner\'s promise with a due time becomes a loop due before it, and closes with it', () => {
  const w = quiet({ nudgeHoursBefore: 6 })
  const a = w.assistant
  note(a, { kind: 'commitment', name: 'Ana Ruiz', direction: 'mine', what: 'send the photos', due: '2026-12-16 18:00' }, said(a))
  const row = a.store.get<{ loop: number; due: number }>('SELECT loop, due FROM life_commitments WHERE id=1')!
  const loop = a.store.get<LoopRow>('SELECT * FROM loops WHERE id=?', row.loop)!
  assert.equal(loop.due, row.due - 6 * HOUR)
  assert.match(loop.title, /Remind Sam of their promise to Ana Ruiz: send the photos/)
  assert.equal(loop.tainted, 0)
  // A new due time moves the loop; done closes it.
  note(a, { kind: 'commitment', name: '', id: 1, due: '2026-12-17 18:00' }, said(a))
  assert.equal(a.store.get<LoopRow>('SELECT * FROM loops WHERE id=?', row.loop)!.due, row.due + DAY - 6 * HOUR)
  note(a, { kind: 'commitment', name: '', id: 1, status: 'done' }, said(a))
  assert.equal(a.store.get<LoopRow>('SELECT * FROM loops WHERE id=?', row.loop)!.status, 'done')
  // From outside text, the loop is marked so, like one written in a turn that read it.
  note(a, { kind: 'commitment', name: 'Dee', direction: 'mine', what: 'call back', due: '2026-12-18' }, outside(a))
  assert.equal(a.store.get<LoopRow>('SELECT * FROM loops WHERE id=(SELECT loop FROM life_commitments WHERE id=2)')!.tainted, 1)
})

test('a late promise to the owner gives one follow-up draft, not one per tick', async () => {
  const followUps: string[] = []
  const w = quiet({ followUpAfterHours: 12 }, async ({ request, use }) => {
    if (!/A promise to Sam is late/.test(request.prompt)) return 'ok'
    followUps.push(request.prompt)
    const key = /key "([^"]+)"/.exec(request.prompt)![1]!
    const done = await use('prepare', { key, kind: 'reply', title: 'Follow up with Bob Stone', why: 'The signed lease was due two days ago.', draft: 'Hi Bob, just checking on the signed lease. When can you send it? Sam' })
    assert.equal(done.ok, true, done.text)
    return 'Prepared a follow-up to Bob.'
  })
  const a = w.assistant
  note(a, { kind: 'person', name: 'Bob Stone', facts: [{ field: 'contact', value: 'bob@example.com' }] }, said(a))
  note(a, { kind: 'commitment', name: 'Bob Stone', direction: 'theirs', what: 'the signed lease', due: '2026-12-14 06:00' }, said(a))
  // Four hours late: not yet.
  a.tick()
  await a.settle()
  assert.equal(followUps.length, 0)
  w.clock.advance(9 * HOUR)
  for (let i = 0; i < 5; i++) {
    a.tick()
    await a.settle()
    w.clock.advance(2 * MINUTE)
  }
  assert.equal(followUps.length, 1)
  assert.match(followUps[0]!, /the signed lease/)
  assert.match(followUps[0]!, /contact: bob@example\.com/)
  assert.equal(a.store.get<{ n: number }>('SELECT COUNT(*) n FROM events WHERE kind=?', FOLLOWUP_KIND)!.n, 1)
  assert.equal(a.store.get<{ n: number }>("SELECT COUNT(*) n FROM prepared WHERE key='life:followup:1'")!.n, 1)
  // A day later still nothing more, unless repeats are switched on.
  w.clock.advance(DAY)
  assert.equal(queueFollowUps(a), 0)
  // A promise closed before its turn runs needs no draft.
  note(a, { kind: 'commitment', name: 'Dee', direction: 'theirs', what: 'the keys', due: '2026-12-10' }, said(a))
  assert.equal(queueFollowUps(a), 1)
  actOnCommitment(a, 2, 'done')
  await a.settle()
  assert.equal(followUps.length, 1)
  assert.equal(a.store.get<{ status: string }>('SELECT status FROM events WHERE kind=? ORDER BY id DESC', FOLLOWUP_KIND)!.status, 'done')
})

// --- the evening reflection reads the day ------------------------------------------------------------------

test('after the evening reflection the day is read with a no-tools question, and nothing calls a real model', async () => {
  const w = world(() => 'Reflected.', { config: { routines: { ...noRoutines, reflection: { enabled: true } } } as never })
  const a = w.assistant
  const m = ownerSays(w, 'Carol Diaz from next door will water the plants while we are away.')
  const asked: string[] = []
  a.ask = async (_profile, _system, prompt) => {
    asked.push(prompt)
    return JSON.stringify({ people: [{ name: 'Carol Diaz', knows: 'neighbour', from: m }], commitments: [{ by: 'Carol Diaz', to: 'owner', what: 'water the plants', from: m }] })
  }
  a.runRoutine('reflection')
  await a.settle()
  await lifeSettled(a)
  assert.equal(asked.length, 1)
  assert.deepEqual(facts(a, 'Carol Diaz'), ['knows=neighbour/said'])
  assert.match(commandFor('waiting')!.run(a, '', 'dashboard') as string, /Waiting on:\n- #1 Carol Diaz promised Sam: water the plants/)
  // After a chat turn only when switched on.
  a.receive('hello')
  await a.settle()
  await lifeSettled(a)
  assert.equal(asked.length, 1)
  // The reflection prompt tells the model about the life tools.
  assert.match(readFileSync(new URL('../prompts/reflection.md', import.meta.url), 'utf8'), /life_note/)
})

// --- for the owner: commands, routes, settings ---------------------------------------------------------------

test('/who and /waiting answer from the model, and the routes let the owner correct it', async () => {
  const w = quiet()
  const a = w.assistant
  assert.match(commandFor('who')!.run(a, 'Ana', 'dashboard') as string, /Nobody by that name yet/)
  assert.match(commandFor('waiting')!.run(a, '', 'dashboard') as string, /Nobody owes you anything/)
  note(a, { kind: 'person', name: 'Ana Ruiz', facts: [{ field: 'knows', value: 'sister-in-law' }] }, said(a))
  note(a, { kind: 'commitment', name: 'Ana Ruiz', direction: 'theirs', what: 'the recipe', due: '2026-12-10' }, said(a))
  // Fuzzy: a typo and a part of the name.
  assert.match(commandFor('who')!.run(a, 'Anna Ruis', 'dashboard') as string, /^Ana Ruiz \(person #1\)\n {2}knows: sister-in-law\n {2}#1 Ana Ruiz promised Sam: the recipe, due Thu 2026-12-10 17:00 \(late\)/)
  assert.equal(find(a, 'ruiz')[0]!.thing?.name, 'Ana Ruiz')
  assert.equal(find(a, 'recipe').some((f) => f.commitment?.id === 1), true)

  const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const found = findRoute(method, path.split('?')[0]!)!
    return found.route.handler({ assistant: a, params: found.params, url: new URL(`http://x${path}`), body: async () => body } as never) as Promise<Record<string, any>>
  }
  const list = await call('GET', '/api/life')
  assert.equal(list.things.person[0].name, 'Ana Ruiz')
  assert.equal(list.waiting[0].what, 'the recipe')
  const one = await call('GET', '/api/life/person/1')
  assert.equal(one.facts[0].sourceWords, 'you said it')
  assert.ok(one.timeline.length >= 2)
  await call('POST', '/api/life/fact/1', { action: 'edit', value: 'sister-in-law, lives in Lyon' })
  assert.deepEqual(facts(a, 'Ana Ruiz'), ['knows=sister-in-law, lives in Lyon/owner'])
  await call('POST', '/api/life/person/1', { action: 'add', field: 'contact', value: 'ana@example.com' })
  const made = await call('POST', '/api/life/commitment', { direction: 'mine', person: 'Ana Ruiz', what: 'return the dish', due: '2026-12-20' })
  assert.equal(made.ok, true)
  await call('POST', '/api/life/commitment/1', { action: 'done' })
  assert.match(fileText(w, 'commitments.md'), /## Done lately\n- \[x\] the recipe/)
  await assert.rejects(call('POST', '/api/life/fact/1', { action: 'shout' }), /edit, delete, wrong/)
  await assert.rejects(call('GET', '/api/life/person/99'), /no such entry/)
  const filtered = await call('GET', '/api/life?q=dish')
  assert.deepEqual(filtered.promised.map((c: { what: string }) => c.what), ['return the dish'])
})

test('the settings are checked, and switched off there are no tools and no section', async () => {
  assert.deepEqual(checkConfig({ settings: { life: { budgetTokens: 200, afterChat: true } } }), [])
  assert.ok(checkConfig({ settings: { life: { budgetTokens: -1 } } }).length > 0)
  assert.ok(checkConfig({ settings: { life: { dateOnlyTime: '25:00' } } }).length > 0)
  const w = quiet({ enabled: false })
  note(w.assistant, { kind: 'person', name: 'Ana Ruiz' }, said(w.assistant))
  w.assistant.receive('Lunch with Ana?')
  await w.assistant.settle()
  const request = w.engine.requests[0]!
  assert.equal(request.tools.some((t) => t.name.startsWith('life_')), false)
  assert.doesNotMatch(request.prompt, /<life>/)
  assert.equal(existsSync(join(lifeDir(w.assistant), 'people/ana-ruiz.md')), true, 'what is kept stays readable')
})

test('applying is one transaction per reading, and a proposal for a kind without that field is refused before it applies', () => {
  const w = quiet()
  const a = w.assistant
  const read = readProposal(JSON.stringify({ places: [{ name: 'Cabin', knows: 'x', from: 1 }] }), 'Sam')
  assert.equal(read.proposal.things.length, 0)
  assert.match(read.problems[0]!, /unknown key "knows"/)
  const applied = applyProposal(a, { things: [], commitments: [] }, new Map())
  assert.deepEqual(applied, { applied: 0, unchanged: 0, dropped: [] })
})

// --- the dashboard's thinking (src/web/life.js) ----------------------------------------------------------

test('the People view groups promises by lateness, filters cards and says where a line came from', async () => {
  // The page's modules are plain JavaScript, loaded by address and used untyped.
  const L = (await import(new URL('../src/web/life.js', import.meta.url).href)) as Record<string, any>
  const now = MORNING
  const rows = [
    { id: 1, due: now - 3 * DAY },
    { id: 2, due: now - 2 * HOUR },
    { id: 3, due: now + 2 * DAY },
    { id: 4, due: now + 20 * DAY },
    { id: 5, due: null },
  ]
  const groups = L.board(rows, now)
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, (v as { id: number }[]).map((r) => r.id)])), { late: [1, 2], soon: [3], later: [4], undated: [5] })
  assert.equal(L.dueWords(now - 3 * DAY, now), '3 days late')
  assert.equal(L.dueWords(now - 5 * HOUR, now), '5 h late')
  assert.equal(L.dueWords(null, now), 'no date')
  assert.match(L.dueWords(now + 2 * DAY, now), /^due in /)
  const data = {
    now,
    things: {
      person: [
        { id: 1, kind: 'person', name: 'Ana Ruiz', summary: ['sister-in-law'], lastContact: now - DAY, late: 0 },
        { id: 2, kind: 'person', name: 'Bob Stone', summary: ['landlord'], lastContact: null, late: 1 },
      ],
      project: [{ id: 3, kind: 'project', name: 'Kitchen', summary: [], late: 0 }],
      place: [],
      preference: [{ id: 4, kind: 'preference', name: 'Coffee', summary: ['oat milk'], late: 0 }],
      fact: [],
    },
    waiting: [{ due: now - DAY }, { due: null }],
    promised: [{ due: now + DAY }],
  }
  assert.deepEqual(L.cardsFor(data, 'people').map((c: { name: string }) => c.name), ['Bob Stone', 'Ana Ruiz'], 'someone late with a promise first')
  assert.deepEqual(L.cardsFor(data, 'people', 'sister').map((c: { name: string }) => c.name), ['Ana Ruiz'])
  assert.deepEqual(L.cardsFor(data, 'more').map((c: { name: string }) => c.name), ['Coffee'])
  assert.deepEqual(L.tabCounts(data), { people: 2, projects: 1, more: 1, promises: 3 })
  assert.equal(L.summaryLine(data), '2 people, 1 late with what they promised')
  assert.equal(L.sourceLine({ source: 'outside', origin: 'a mail from Ana', confidence: 0.65 }, String), 'From outside text · a mail from Ana · a guess')
  assert.equal(L.sourceLine({ source: 'owner', origin: 'your edit to people/ana-ruiz.md', confidence: 1 }, String), 'You wrote it · your edit to people/ana-ruiz.md')
  const facts = [
    { id: 1, field: 'knows', status: 'active', updated: 1 },
    { id: 2, field: 'note', status: 'active', updated: 2 },
    { id: 3, field: 'knows', status: 'replaced', updated: 3 },
  ]
  const fact = L.factGroups(facts, { single: ['knows'], many: ['contact', 'note'] }, { knows: 'How you know them' })
  assert.deepEqual(fact.map((g: { field: string; lines: unknown[] }) => [g.field, g.lines.length]), [['knows', 1], ['contact', 0], ['note', 1]])
  assert.deepEqual(L.earlierFacts(facts).map((f: { id: number }) => f.id), [3])
  assert.deepEqual(L.cardBadges({ late: 1, theirs: 1, mine: 0 }).map((b: { text: string }) => b.text), ['1 late', 'owes you 1'])
})
