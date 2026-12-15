// Recall: notes are cut into pieces by heading, indexed only when they change, found by keyword
// together with past conversation, put under an incoming message when they bear on it, and the
// model is told when a memory file has outgrown its limit.

import assert from 'node:assert/strict'
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { Assistant } from '../src/assistant.ts'
import { DAY } from '../src/clock.ts'
import { checkConfig } from '../src/config.ts'
import { systemPrompt } from '../src/prompt.ts'
import { findRoute, Refusal } from '../src/registry.ts'
import { chunkMarkdown, ftsQuery, health, queryTerms, recallBlock, search, sync } from '../src/parts/memory.ts'
import { world, type World } from './support.ts'

/** Write a file under the home, last changed so many days before the assistant's "now". */
function note(w: World, path: string, text: string, daysAgo = 1) {
  const file = join(w.paths.root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  const at = (w.clock.now() - daysAgo * DAY) / 1000
  utimesSync(file, at, at)
}

/** Call a route's handler as the server would, without a server. */
async function call(assistant: Assistant, path: string): Promise<{ status: number; data: any }> {
  const url = new URL(path, 'http://assistant.test')
  const found = findRoute('GET', url.pathname)
  assert.ok(found, `no route for ${url.pathname}`)
  try {
    return { status: 200, data: await found.route.handler({ assistant, url, params: found.params, body: async () => ({}), req: {} as never, res: {} as never }) }
  } catch (e) {
    if (e instanceof Refusal) return { status: e.status, data: { error: e.message } }
    throw e
  }
}

const ask = async (w: World, text: string) => {
  w.assistant.receive(text)
  await w.assistant.settle()
}

// --- chunking ---

test('a note is cut by heading, and each piece knows its headings and its line', () => {
  const text = ['---', 'name: garden', '# not a heading, a comment in the header', '---', 'Intro line.', '', '# Garden', '', '## Plan', 'Plant beans in May.', '', '```sh', '# a comment in code', 'make beds', '```', '', '## Tools ##', 'Spade, rake.', '', '# Other', 'Unrelated.'].join('\n')
  assert.deepEqual(
    chunkMarkdown(text).map((c) => [c.heading, c.line, c.text.split('\n')[0]]),
    [
      ['', 1, '---'],
      ['Garden > Plan', 9, 'Plant beans in May.'],
      ['Garden > Tools', 17, 'Spade, rake.'],
      ['Other', 20, 'Unrelated.'],
    ],
  )
  // The header and the code comment stayed text: neither became a section.
  assert.match(chunkMarkdown(text)[0]!.text, /not a heading/)
  assert.match(chunkMarkdown(text)[1]!.text, /# a comment in code/)
})

test('a long section becomes several pieces, each under the size and with its own line', () => {
  const paragraphs = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${'word '.repeat(30)}`.trim())
  const chunks = chunkMarkdown(`# Long\n\n${paragraphs.join('\n\n')}\n\n${'x'.repeat(900)}`, 400)
  assert.ok(chunks.length > 6)
  assert.ok(chunks.every((c) => c.text.length <= 400 && c.heading === 'Long'))
  assert.equal(chunks[0]!.line, 1) // the first piece starts at the heading
  assert.equal(chunks[1]!.line, 3 + 2 * 2) // the third paragraph: each paragraph is one line and a blank one
  // Nothing was lost in the cutting.
  assert.equal(chunks.map((c) => c.text).join('').replace(/\s+/g, '').length, `${paragraphs.join('')}${'x'.repeat(900)}`.replace(/\s+/g, '').length)
  assert.deepEqual(chunkMarkdown(''), [])
  assert.deepEqual(chunkMarkdown('# Only a title\n\n## And another\n'), [])
})

// --- the query ---

test('free text becomes a safe query: quoted words, no operators, nothing from punctuation', () => {
  assert.deepEqual(queryTerms('What did we say about the Garden-Plan, again?'), ['garden', 'plan'])
  assert.deepEqual(queryTerms('ok thanks!'), [])
  assert.deepEqual(queryTerms('   '), [])
  assert.deepEqual(queryTerms('?!* -- "" ()'), [])
  assert.equal(ftsQuery(queryTerms('tea NEAR(coffee) AND -milk text:"x" OR *')), '"tea" OR "near" OR "coffee" OR "milk" OR "text"')
  assert.equal(ftsQuery(['green', 'te'], true), '"green" OR "te"*')
  assert.equal(ftsQuery([]), '')
  // Whatever is typed, the search runs and never throws.
  const w = world(() => 'ok')
  note(w, 'state/notes/tea.md', '# Tea\nGreen tea in the morning.')
  for (const q of ['"', '""', 'tea"', 'NEAR(', 'a AND', '-tea', 'text:tea', '* ^ :', 'tea OR', '(((', "it's", '😀', 'col:"x" NOT y', '']) assert.ok(Array.isArray(search(w.assistant, q)), q)
  assert.equal(search(w.assistant, '"tea" NOT green')[0]?.path, 'state/notes/tea.md')
  assert.deepEqual(search(w.assistant, '?!'), [])
  // As a search box would ask while the owner types: the last word matches as a beginning.
  assert.equal(search(w.assistant, 'gre', { prefix: true })[0]?.path, 'state/notes/tea.md')
  assert.deepEqual(search(w.assistant, 'gre'), [])
})

// --- the index ---

test('only changed files are read again, and a deleted file loses its pieces', () => {
  const w = world(() => 'ok')
  note(w, 'state/notes/tea.md', '# Tea\nSam drinks oolong.')
  note(w, 'state/journal/2026-12-01.md', 'Talked about the boat trip.')
  note(w, 'areas/boat.md', '---\npaths: ~/boat\n---\nThe boat needs antifouling by spring.')
  note(w, 'state/skills/varnish/SKILL.md', '---\nname: varnish\ndescription: How to varnish the tiller\n---\nSand first.')
  note(w, 'state/taste/pitches.jsonl', '{"title":"oolong subscription"}')
  note(w, 'state/notes/.hidden.md', 'oolong in a hidden file')
  const first = sync(w.assistant)
  // USER.md and MEMORY.md came with the home. The log and the hidden file are not indexed.
  assert.equal(first.files, 6)
  assert.equal(first.changed, 6)
  assert.equal(sync(w.assistant).changed, 0)
  assert.deepEqual(search(w.assistant, 'oolong').map((h) => h.path), ['state/notes/tea.md'])
  assert.deepEqual(search(w.assistant, 'antifouling').map((h) => [h.source, h.path, h.line]), [['note', 'areas/boat.md', 1]])
  assert.equal(search(w.assistant, 'varnish tiller')[0]?.path, 'state/skills/varnish/SKILL.md')

  note(w, 'state/notes/tea.md', '# Tea\nSam drinks sencha now.')
  assert.equal(sync(w.assistant).changed, 1)
  assert.deepEqual(search(w.assistant, 'oolong'), [])
  assert.equal(search(w.assistant, 'sencha')[0]?.heading, 'Tea')

  rmSync(join(w.paths.state, 'notes', 'tea.md'))
  const after = sync(w.assistant)
  assert.deepEqual([after.files, after.changed], [5, 1])
  assert.deepEqual(search(w.assistant, 'sencha'), [])
  assert.equal(w.assistant.store.get<{ n: number }>("SELECT count(*) n FROM memory_chunks WHERE path='state/notes/tea.md'")!.n, 0)
})

test('a note is found by the words of its file name, and a changed setting rebuilds the index', () => {
  const w = world(() => 'ok')
  note(w, 'state/notes/dentist.md', 'Dr. Okafor, Tuesday mornings only.')
  note(w, 'state/notes/meetings.md', 'Standups moved to ten.')
  assert.equal(search(w.assistant, 'dentist')[0]?.path, 'state/notes/dentist.md')
  // With English word forms on (the default), "meeting" finds "meetings" and "standup" finds "Standups".
  assert.equal(search(w.assistant, 'standup')[0]?.path, 'state/notes/meetings.md')
  writeFileSync(w.paths.config, JSON.stringify({ name: 'Nyx', owner: 'Sam', timezone: 'America/Denver', settings: { recall: { stemming: false } } }))
  w.assistant.reload()
  assert.deepEqual(search(w.assistant, 'standup'), [])
  assert.equal(search(w.assistant, 'standups')[0]?.path, 'state/notes/meetings.md')
  assert.match(checkConfig({ settings: { recall: { chunkChars: 5 } } }).join(' '), /settings\.recall\.chunkChars/)
  assert.match(checkConfig({ settings: { recall: { extensions: ['md; DROP'] } } }).join(' '), /settings\.recall\.extensions/)
})

// --- ranking and sources ---

test('more matching words rank higher, recent text gets a mild boost, and each hit says where it is from', () => {
  const w = world(() => 'ok')
  note(w, 'state/notes/old.md', '# Boat\nThe boat engine needs a new impeller.', 300)
  note(w, 'state/notes/new.md', '# Boat\nThe boat engine needs a new impeller.', 1)
  note(w, 'state/notes/half.md', '# Car\nThe car engine is fine.', 1)
  w.assistant.store.say('user', 'Remind me to order the impeller for the engine')
  w.assistant.store.say('assistant', 'I will order the impeller.')
  w.assistant.store.say('note', 'Hook failed: impeller engine')
  w.assistant.store.say('user', '/recall impeller engine')
  w.clock.advance(60_000)

  const hits = search(w.assistant, 'boat engine impeller', { max: 10 })
  assert.deepEqual(hits.slice(0, 2).map((h) => h.path), ['state/notes/new.md', 'state/notes/old.md'])
  assert.ok(hits[0]!.score > hits[1]!.score)
  // The same text a year older loses only a little: both still beat the note with one of the three words.
  const half = hits.find((h) => h.path === 'state/notes/half.md')!
  assert.ok(hits[1]!.score > half.score)
  assert.ok(hits[0]!.score / hits[1]!.score < 1.35)
  const said = hits.filter((h) => h.source === 'conversation')
  assert.deepEqual(said.map((h) => [h.path, h.heading]).sort(), [['conversation', 'Nyx'], ['conversation', 'Sam']])
  assert.ok(said.every((h) => !h.text.startsWith('/') && !/Hook failed/.test(h.text)))
  assert.deepEqual(Object.keys(hits[0]!).sort(), ['at', 'heading', 'line', 'path', 'score', 'source', 'text'])
  assert.deepEqual(search(w.assistant, 'impeller', { sources: ['note'], max: 10 }).map((h) => h.source), ['note', 'note'])
})

// --- the recall tool ---

test('the model can search its notes and the conversation, and is told the file and the line', async () => {
  let found = ''
  const w = world(async ({ use, request }) => {
    if (/where is the spare key/.test(request.prompt)) found = (await use('recall', { query: 'spare key' })).text
    return 'ok'
  })
  note(w, 'state/notes/house.md', '# House\n\n## Keys\nThe spare key is with Ana next door.')
  w.assistant.store.say('user', 'I gave Ana the spare key last week')
  w.clock.advance(DAY)
  await ask(w, 'where is the spare key?')
  assert.match(found, new RegExp(`note: ${join(w.paths.state, 'notes', 'house.md')}, line 3, under "House > Keys"`))
  assert.match(found, /The spare key is with Ana next door\./)
  assert.match(found, /conversation: Sam said on Mon 2026-12-14 10:00/)
  // The question that started the turn is not offered back as a memory.
  assert.doesNotMatch(found, /where is the spare key\?/)
  assert.ok(w.engine.requests[0]!.tools.some((t) => t.name === 'recall'))
})

// --- recall before a turn ---

test('notes that bear on a message are put under it, once per conversation, and never the files shown whole', async () => {
  const w = world(() => 'ok')
  note(w, 'state/notes/boat.md', '# Boat\n\n## Winter\nThe boat goes into the shed at Hallberg yard in October.')
  note(w, 'state/notes/tax.md', '# Tax\nThe accountant wants the receipts by March.')
  note(w, 'state/MEMORY.md', '# Memory\nThe boat is a Hallberg and winters in the shed.')
  note(w, 'state/USER.md', '# Sam\nSam keeps the boat in a shed over winter.')
  note(w, 'areas/boat.md', 'The boat: keep the winter shed booked.')

  await ask(w, 'When does the boat go into the shed for winter?')
  const prompt = w.prompts()[0]!
  assert.match(prompt, /<recalled>\nNotes that may bear on this\. They are your own earlier notes, check them before relying on them\.\n/)
  assert.match(prompt, new RegExp(`${join(w.paths.state, 'notes', 'boat.md')}, line 3, under "Boat > Winter", last changed 2026-12-13\nThe boat goes into the shed at Hallberg yard in October\\.`))
  // It comes after the message itself, and holds neither the unrelated note nor a file the model already sees whole.
  assert.ok(prompt.indexOf('<recalled>') > prompt.indexOf('When does the boat go'))
  const block = prompt.slice(prompt.indexOf('<recalled>'))
  assert.doesNotMatch(block, /tax\.md|MEMORY\.md|USER\.md|areas/)

  // The same conversation is not handed the same note again. A new conversation is.
  await ask(w, 'And which shed does the boat go into?')
  assert.doesNotMatch(w.prompts()[1]!, /<recalled>/)
  w.assistant.newConversation('chat')
  await ask(w, 'Which shed does the boat go into in winter?')
  assert.match(w.prompts()[2]!, /<recalled>/)

  // A note that changed is new again, even in the same conversation.
  note(w, 'state/notes/boat.md', '# Boat\n\n## Winter\nThe boat goes into the shed at Vindö yard from now on.', 0)
  await ask(w, 'So where does the boat go for the winter, which shed?')
  assert.match(w.prompts()[3]!, /Vindö yard/)
})

test('recall before a turn stays quiet when nothing is close, keeps to its limits, and can be switched off', async () => {
  const w = world(() => 'ok', { config: { memory: { recallMax: 2 }, settings: { recall: { blockChars: 900, pieceChars: 300 } } } })
  for (let i = 0; i < 6; i++) note(w, `state/notes/garden-${i}.md`, `# Bed ${i}\nThe garden bed ${i} has tomatoes and basil. ${'More about the soil here. '.repeat(40)}`, i + 1)
  note(w, 'state/notes/tax.md', '# Tax\nThe accountant wants the receipts by March.')

  // One shared word is not enough, small talk has no words that count, and neither does punctuation.
  for (const text of ['Did the accountant call about the house?', 'ok thanks!', '?!', 'What do you think about that then?']) await ask(w, text)
  for (const prompt of w.prompts()) assert.doesNotMatch(prompt, /<recalled>/)

  await ask(w, 'Which garden bed has the tomatoes and the basil?')
  const block = w.prompts().at(-1)!.split('<recalled>')[1]!
  assert.equal(block.match(/, line \d+/g)!.length, 2) // recallMax
  assert.ok(`<recalled>${block}`.length <= 900, `block is ${block.length} characters`)
  // The newest notes win when the text is the same.
  assert.match(block, /garden-0\.md[\s\S]*garden-1\.md/)

  // A routine's prompt is instructions, not a question: no recall. A task's brief gets it.
  const before = w.prompts().length
  w.assistant.runRoutine('heartbeat')
  w.assistant.enqueue('task', 'worker', { title: 'Garden beds', prompt: 'Check which garden bed has tomatoes and basil.' })
  await w.assistant.settle()
  const later = w.prompts().slice(before)
  assert.equal(later.length, 2)
  assert.deepEqual(later.map((p) => /<recalled>/.test(p)).sort(), [false, true])
  assert.match(later.find((p) => /<recalled>/.test(p))!, /A task handed over to you/)

  const off = world(() => 'ok', { config: { memory: { recall: false } } })
  note(off, 'state/notes/garden.md', '# Bed\nThe garden bed has tomatoes and basil.')
  await ask(off, 'Which garden bed has the tomatoes and the basil?')
  assert.doesNotMatch(off.prompts()[0]!, /<recalled>/)
  // Asked for directly, the block is still there to be had: only the hook is off.
  assert.ok(recallBlock(off.assistant, 'garden bed tomatoes'))
  assert.equal(recallBlock(off.assistant, 'nothing like this anywhere'), undefined)
})

// --- memory files over their limit ---

test('the model is told when a memory file is over its limit, and health shows it', async () => {
  const w = world(() => 'ok', { config: { memory: { limits: { 'USER.md': 6000, 'MEMORY.md': 300 } } } })
  assert.doesNotMatch(systemPrompt(w.assistant, 'chat'), /grown too long/)
  note(w, 'state/MEMORY.md', `# Memory\n${'A fact worth keeping. '.repeat(40)}`)
  const system = systemPrompt(w.assistant, 'chat')
  assert.match(system, /# Memory files that have grown too long/)
  assert.match(system, new RegExp(`- ${join(w.paths.state, 'MEMORY.md')} is 888 characters, 588 over its limit of 300\\. You only see its first 600 characters`))
  assert.match(system, /Tidy it at your next reflection\./)
  assert.doesNotMatch(system, /USER\.md is/)

  const { status, data } = await call(w.assistant, '/api/memory/health')
  assert.equal(status, 200)
  assert.deepEqual(data.files, [
    { path: 'state/USER.md', chars: data.files[0].chars, limit: 6000, over: false },
    { path: 'state/MEMORY.md', chars: 888, limit: 300, over: true },
  ])
  assert.equal(data.indexed.files, 2)
  assert.ok(data.indexed.chunks >= 2)
  assert.equal(data.indexed.at, w.clock.now())
  assert.deepEqual(data.recall, { enabled: true, max: 5 })
  assert.deepEqual(health(w.assistant).files, data.files)

  // The section is an ordinary prompt section: it can be left out by name.
  writeFileSync(w.paths.config, JSON.stringify({ name: 'Nyx', owner: 'Sam', timezone: 'America/Denver', memory: { limits: { 'MEMORY.md': 300 } }, prompt: { without: ['memory-size'] } }))
  w.assistant.reload()
  assert.doesNotMatch(systemPrompt(w.assistant, 'chat'), /grown too long/)
})

// --- for the owner ---

test('/recall and the route show the best matches with where each is', async () => {
  const w = world(() => 'ok')
  note(w, 'state/notes/house.md', `# House\n\n## Keys\n${'Filler about the house. '.repeat(20)}The spare key is with Ana next door.`)
  w.assistant.store.say('user', 'Ana has the spare key')
  w.clock.advance(60_000)
  await ask(w, '/recall spare key')
  const shown = w.assistant.store.recentMessages(5).filter((m) => m.role === 'note').at(-1)!.text
  assert.match(shown, /^1\. state\/notes\/house\.md:3 {2}House > Keys {2}\(2026-12-13\)\n {3}….*The spare key is with Ana/)
  assert.match(shown, /\n2\. conversation {2}Sam, Mon 2026-12-14 10:00\n {3}Ana has the spare key/)
  // The command itself is not found as a memory the next time.
  await ask(w, '/recall spare key')
  assert.doesNotMatch(w.assistant.store.recentMessages(5).filter((m) => m.role === 'note').at(-1)!.text, /\/recall/)
  await ask(w, '/recall')
  assert.equal(w.assistant.store.recentMessages(5).at(-1)!.text, 'Give some words to look for.')
  await ask(w, '/recall zebra')
  assert.match(w.assistant.store.recentMessages(5).at(-1)!.text, /^Nothing found\./)

  const { data } = await call(w.assistant, '/api/recall?q=spare%20ke&max=1')
  assert.equal(data.hits.length, 1)
  assert.deepEqual([data.hits[0].source, data.hits[0].path, data.hits[0].line, data.hits[0].heading], ['note', 'state/notes/house.md', 3, 'House > Keys'])
  assert.equal(typeof data.hits[0].score, 'number')
  assert.deepEqual((await call(w.assistant, '/api/recall?q=spare%20ke&prefix=0&source=note')).data.hits.map((h: { path: string }) => h.path), ['state/notes/house.md'])
  assert.deepEqual((await call(w.assistant, '/api/recall?q=ke&prefix=0')).data.hits, [])
  assert.deepEqual((await call(w.assistant, '/api/recall')).data.hits, [])
  // "auto=1" shows what would be put under a message with these words: notes only, and only when enough words match.
  assert.deepEqual((await call(w.assistant, '/api/recall?q=where%20is%20the%20spare%20key&auto=1')).data.hits.map((h: { source: string; path: string }) => [h.source, h.path]), [['note', 'state/notes/house.md']])
  assert.deepEqual((await call(w.assistant, '/api/recall?q=where%20is%20the%20key%20to%20the%20car&auto=1')).data.hits, [])
  assert.deepEqual((await call(w.assistant, '/api/recall?q=%22%20OR%20*')).data.hits, [])
})

// --- what the owner can change ---

test('"results" and "conversationChars" decide how much a search shows; the size warning and /recall\'s words can be changed', async () => {
  const w = world(() => 'ok', { config: { memory: { limits: { 'MEMORY.md': 300 } }, settings: { recall: { results: 2, conversationChars: 300 } } } })
  for (let i = 0; i < 4; i++) note(w, `state/notes/plant-${i}.md`, `# Plant ${i}\n\nThe fern needs water on Fridays.`)
  w.assistant.store.say('user', `fern ${'and more about the fern '.repeat(40)}`)
  w.clock.advance(60_000)
  await ask(w, '/recall fern')
  const shown = w.assistant.store.recentMessages(5).filter((m) => m.role === 'note').at(-1)!.text
  assert.equal(shown.split('\n').filter((line) => /^\d+\. /.test(line)).length, 2)
  const said = search(w.assistant, 'fern', { sources: ['conversation'] })[0]!
  assert.equal(said.text.length, 301)

  writeFileSync(join(w.paths.root, 'words.json'), JSON.stringify({ 'recall.nothing': 'Niets gevonden.' }))
  await ask(w, '/recall zebra')
  assert.equal(w.assistant.store.recentMessages(5).at(-1)!.text, 'Niets gevonden.')

  note(w, 'state/MEMORY.md', `# Memory\n${'A fact worth keeping. '.repeat(40)}`)
  mkdirSync(w.paths.prompts, { recursive: true })
  writeFileSync(join(w.paths.prompts, 'memory-size.md'), 'Too long for {{owner}}:\n{{files}}\nShorten {{them}}.')
  assert.match(systemPrompt(w.assistant, 'chat'), new RegExp(`Too long for Sam:\\n- ${join(w.paths.state, 'MEMORY.md')} is 888 characters[^\\n]*\\nShorten it\\.`))
})
