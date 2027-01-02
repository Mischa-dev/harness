// Words: the sentences the code says, as the owner rewords them. These tests pin the routes and
// commands that write the home's words.json (other entries kept, a broken file never written
// over), the check that catches a lost or made-up {{value}}, the export and import round trip,
// and the Spanish preset that is the worked example of a language.

import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { context } from '../src/cli/args.ts'
import { recordIo, withIo } from '../src/cli/io.ts'
import type { Paths } from '../src/home.ts'
import { builtinPresets } from '../src/layers.ts'
import { cliCommand } from '../src/registry.ts'
import { startServer } from '../src/server.ts'
import { checkValues, homeWordsFile, registerWords, say, wordList, wordProblems, wordsOf } from '../src/words.ts'
import { STYLE_DEFAULTS } from '../src/parts/style.ts'
import { systemPrompt } from '../src/prompt.ts'
import { makeHome, until, world, type Settings } from './support.ts'

// Sentences of this test's own, so nothing here depends on another part's wording.
registerWords('wordtest', {
  waiting: '{{count}} waiting for {{name}}.',
  plain: 'All quiet.',
})

const open: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of open) await s.close()
})

const homeFile = (paths: Paths) => JSON.parse(readFileSync(homeWordsFile(paths), 'utf8')) as Record<string, string>

async function cli(paths: Paths, line: string[]) {
  const [name, ...args] = line
  const recorded = recordIo()
  await withIo(recorded, () => cliCommand(name!)!.run(context(paths, args)))
  return recorded
}

test('the routes list every sentence, reword one in the home\'s words.json, and take it away again', async () => {
  const w = world(() => 'ok')
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(server.url.replace(/\/$/, '') + path, {
      method,
      headers: { authorization: `Bearer ${server.key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, data: (await res.json()) as any }
  }

  let listed = await call('/api/words')
  assert.equal(listed.status, 200)
  assert.deepEqual(listed.data.problems, [])
  assert.deepEqual(
    listed.data.words.find((x: { key: string }) => x.key === 'wordtest.waiting'),
    { key: 'wordtest.waiting', part: 'wordtest', text: '{{count}} waiting for {{name}}.', default: '{{count}} waiting for {{name}}.' },
  )
  assert.equal(listed.data.words.length, wordList().length)

  // An entry the owner wrote by hand stays when another is changed.
  writeFileSync(homeWordsFile(w.paths), JSON.stringify({ 'wordtest.plain': 'Nothing doing.' }))
  const put = await call('/api/words/wordtest.waiting', 'PUT', { text: 'Still {{count}} for {{name}}.' })
  assert.equal(put.status, 200)
  assert.deepEqual(put.data.word, { key: 'wordtest.waiting', part: 'wordtest', text: 'Still {{count}} for {{name}}.', default: '{{count}} waiting for {{name}}.', from: 'home' })
  assert.deepEqual(homeFile(w.paths), { 'wordtest.plain': 'Nothing doing.', 'wordtest.waiting': 'Still {{count}} for {{name}}.' })
  assert.equal(say(w.paths, 'wordtest.waiting', { count: 2, name: 'Ana' }), 'Still 2 for Ana.')
  assert.ok(w.live.some((e) => JSON.stringify(e).includes('words')), 'open screens are told')

  // Leaving a value out is allowed and said; a value nothing fills in is refused; so is an unknown sentence.
  const dropped = await call('/api/words/wordtest.waiting', 'PUT', { text: 'Some waiting.' })
  assert.equal(dropped.status, 200)
  assert.match(dropped.data.problems.join(' '), /leaves out \{\{count\}\} and \{\{name\}\}/)
  const invented = await call('/api/words/wordtest.waiting', 'PUT', { text: '{{count}} waiting since {{when}}.' })
  assert.equal(invented.status, 400)
  assert.match(invented.data.error, /no value called \{\{when\}\}/)
  assert.equal((await call('/api/words/nothing.here', 'PUT', { text: 'x' })).status, 404)
  assert.equal((await call('/api/words/wordtest.plain', 'PUT', { text: '  ' })).status, 400)
  assert.equal(homeFile(w.paths)['wordtest.waiting'], 'Some waiting.')

  // Reset takes the home's line away and leaves the rest.
  const reset = await call('/api/words/wordtest.waiting', 'DELETE')
  assert.deepEqual([reset.status, reset.data.removed, reset.data.word.text], [200, true, '{{count}} waiting for {{name}}.'])
  assert.deepEqual(homeFile(w.paths), { 'wordtest.plain': 'Nothing doing.' })
  assert.equal((await call('/api/words/wordtest.waiting', 'DELETE')).data.removed, false)
  assert.equal((await call('/api/words/nothing.here', 'DELETE')).status, 404)

  // A words.json with a mistake in it is never written over: the owner would lose what they wrote.
  writeFileSync(homeWordsFile(w.paths), '{ "wordtest.plain": "half')
  assert.equal((await call('/api/words/wordtest.waiting', 'PUT', { text: '{{count}} for {{name}}.' })).status, 409)
  assert.equal((await call('/api/words/wordtest.plain', 'DELETE')).status, 409)
  assert.equal(readFileSync(homeWordsFile(w.paths), 'utf8'), '{ "wordtest.plain": "half')
  listed = await call('/api/words')
  assert.match(listed.data.problems.join(' '), /words\.json/)

  // In chat, "/words <search>" shows the matches and where each wording comes from.
  writeFileSync(homeWordsFile(w.paths), JSON.stringify({ 'wordtest.plain': 'Nothing doing.' }))
  w.assistant.receive('/words wordtest')
  await until(() => w.assistant.store.recentMessages(10).some((m) => m.role !== 'user' && m.text.includes('wordtest.plain')), 'the /words answer')
  const answer = w.assistant.store.recentMessages(10).find((m) => m.role !== 'user' && m.text.includes('wordtest.plain'))!.text
  assert.match(answer, /wordtest\.plain: "Nothing doing\." \(from your own words\.json; the default is "All quiet\."\)/)
  assert.match(answer, /wordtest\.waiting: "\{\{count\}\} waiting for \{\{name\}\}\." \(the default wording\)/)
})

test('the check names a rewording that drops or invents a value, in any layer', () => {
  assert.deepEqual(checkValues('wordtest.waiting', '{{name}} has {{count}} waiting.'), { dropped: [], invented: [] })
  assert.deepEqual(checkValues('wordtest.waiting', 'Waiting for {{who}}.'), { dropped: ['count', 'name'], invented: ['who'] })

  const paths = makeHome()
  writeFileSync(homeWordsFile(paths), JSON.stringify({ 'wordtest.waiting': 'Waiting for {{who}}.', 'wordtest.plain': 'Calm.', 'wordtest.gone': 'x' }))
  const found = wordProblems(paths).join('\n')
  assert.match(found, /"wordtest\.waiting" leaves out \{\{count\}\} and \{\{name\}\}/)
  assert.match(found, /"wordtest\.waiting" uses \{\{who\}\}, which nothing fills in/)
  assert.match(found, /names "wordtest\.gone", which is not a sentence/)
  assert.doesNotMatch(found, /wordtest\.plain/)
  // An invented value is shown as written rather than lost.
  assert.equal(say(paths, 'wordtest.waiting', { count: 1, name: 'Ana' }), 'Waiting for {{who}}.')
})

test('a words file exported, translated and imported comes back as the home\'s wording', async () => {
  const from = makeHome()
  const exported = await cli(from, ['words', 'export'])
  assert.equal(exported.code, 0)
  const template = JSON.parse(exported.stdout) as Record<string, string>
  assert.deepEqual(Object.keys(template), wordList().map((w) => w.key))
  assert.equal(template['wordtest.waiting'], '{{count}} waiting for {{name}}.')

  // One line translated, the rest left as they were.
  template['wordtest.waiting'] = '{{count}} esperando a {{name}}.'
  const file = join(from.root, 'translated.json')
  writeFileSync(file, JSON.stringify(template))
  const into = makeHome()
  writeFileSync(homeWordsFile(into), JSON.stringify({ 'wordtest.plain': 'Kept.' }))
  const imported = await cli(into, ['words', 'import', file])
  assert.equal(imported.code, 0, imported.stderr)
  assert.match(imported.stdout, /1 sentence reworded/)
  // Lines with the default wording are left out, so a later change to the default still arrives.
  assert.deepEqual(homeFile(into), { 'wordtest.plain': 'Kept.', 'wordtest.waiting': '{{count}} esperando a {{name}}.' })
  assert.equal(say(into, 'wordtest.waiting', { count: 3, name: 'Ana' }), '3 esperando a Ana.')
  const back = JSON.parse((await cli(into, ['words', 'export'])).stdout) as Record<string, string>
  assert.equal(back['wordtest.waiting'], '{{count}} esperando a {{name}}.')
  assert.equal(JSON.parse((await cli(into, ['words', 'export', '--missing'])).stdout)['wordtest.waiting'], undefined)

  // One line that cannot be used and nothing is taken in.
  writeFileSync(file, JSON.stringify({ 'wordtest.waiting': 'x {{count}} {{name}}', 'wordtest.plain': 'Hi {{nobody}}.' }))
  const refused = await cli(into, ['words', 'import', file])
  assert.equal(refused.code, 1)
  assert.match(refused.stderr, /Nothing was taken in[\s\S]*\{\{nobody\}\}/)
  assert.deepEqual(homeFile(into), { 'wordtest.plain': 'Kept.', 'wordtest.waiting': '{{count}} esperando a {{name}}.' })

  // set, reset and check from the terminal.
  assert.equal((await cli(into, ['words', 'set', 'wordtest.plain', 'Very', 'calm.'])).code, 0)
  assert.equal(say(into, 'wordtest.plain'), 'Very calm.')
  assert.equal((await cli(into, ['words', 'set', 'wordtest.plain', 'Hi', '{{nobody}}'])).code, 1)
  assert.equal((await cli(into, ['words', 'reset', 'wordtest.plain'])).code, 0)
  assert.equal(say(into, 'wordtest.plain'), 'All quiet.')
  assert.equal((await cli(into, ['words', 'check'])).code, 0)
  writeFileSync(homeWordsFile(into), JSON.stringify({ 'wordtest.waiting': 'none' }))
  const checked = await cli(into, ['words', 'check'])
  assert.equal(checked.code, 1)
  assert.match(checked.stderr, /leaves out/)
})

test('the Spanish preset rewords only sentences that exist and keeps every value of each', () => {
  const spanish = JSON.parse(readFileSync(join(builtinPresets, 'lang-es', 'words.json'), 'utf8')) as Record<string, string>
  const known = new Set(wordList().map((w) => w.key))
  for (const [key, text] of Object.entries(spanish)) {
    assert.ok(known.has(key), `lang-es rewords "${key}", which is not a sentence the assistant has`)
    assert.deepEqual(checkValues(key, text), { dropped: [], invented: [] }, `lang-es keeps the values of "${key}"`)
  }
})

test('a home using lang-es says its sentences in Spanish and is told to write in Spanish', async () => {
  const w = world(() => 'ok', { config: { presets: ['lang-es'] } as Settings })
  assert.equal(say(w.paths, 'approvals.approved'), 'Aprobado.')
  assert.equal(wordsOf(w.paths).find((x) => x.key === 'approvals.approved')!.from, 'preset lang-es')
  // The home's own wording still wins over the preset's.
  writeFileSync(homeWordsFile(w.paths), JSON.stringify({ 'approvals.approved': 'Vale.' }))
  assert.equal(say(w.paths, 'approvals.approved'), 'Vale.')
  assert.match(systemPrompt(w.assistant, 'chat'), /Write in Spanish/)
  assert.equal(STYLE_DEFAULTS.language, '')
  // What the preset leaves out keeps the default, and "export --missing --from lang-es" lists exactly that.
  const missing = JSON.parse((await cli(w.paths, ['words', 'export', '--missing', '--from', 'lang-es'])).stdout) as Record<string, string>
  assert.equal(missing['wordtest.plain'], 'All quiet.')
  assert.equal(missing['approvals.approved'], undefined)
  assert.equal(say(w.paths, 'wordtest.plain'), 'All quiet.')
})
