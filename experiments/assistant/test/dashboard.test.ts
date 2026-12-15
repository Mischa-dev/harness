// The dashboard, as far as it can be checked without a browser: every file the page loads is
// served with the right type and a strict content policy, nothing in the page's code can turn
// text into markup, and the pure modules (markdown, settings paths, diffs, chart maths, wording,
// the search behind "Jump to") do what the views rely on. The three small routes the page added
// are checked here too, and so is the rule that one class name has one job.
//
// A new pure helper in src/web/ gets a test here; how a view looks is checked by looking at it
// (docs/dashboard.md says how).

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { startServer } from '../src/server.ts'
import { world } from './support.ts'

const WEB = new URL('../src/web/', import.meta.url)
/** The page's modules are plain JavaScript, so they are loaded by address and used untyped. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (name: string) => import(new URL(name, WEB).href) as Promise<Record<string, any>>
const source = (name: string) => readFileSync(new URL(name, WEB), 'utf8')

const open: { close(): Promise<void> }[] = []
after(async () => {
  for (const s of open) await s.close()
})

async function serve(script: Parameters<typeof world>[0] = () => 'ok', options: Parameters<typeof world>[1] = {}) {
  const w = world(script, options)
  const server = await startServer(w.assistant, { port: 0 })
  open.push(server)
  const get = (path: string) => fetch(server.url.replace(/\/$/, '') + path, { headers: { authorization: `Bearer ${server.key}` }, redirect: 'manual' })
  const post = (path: string, body: unknown) => fetch(server.url.replace(/\/$/, '') + path, { method: 'POST', headers: { authorization: `Bearer ${server.key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { ...w, server, get, post }
}

// --- what the server hands the browser ----------------------------------------------------------------

test('every file the page loads is served, with its type and the strict content policy', async () => {
  const { get } = await serve()
  const page = await get('/')
  assert.equal(page.status, 200)
  const html = await page.text()
  const policy = page.headers.get('content-security-policy') ?? ''
  assert.match(policy, /default-src 'self'/)
  assert.match(policy, /script-src 'self'(;|$)/)
  assert.match(policy, /style-src 'self'(;|$)/)
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|\*/)

  // Start from the page and follow every import, as the browser does.
  const seen = new Set<string>()
  const queue = [...html.matchAll(/(?:src|href)="\/web\/([\w.-]+)"/g)].map((m) => m[1]!)
  assert.ok(queue.includes('app.js') && queue.includes('style.css'), 'the page names its script and its stylesheet')
  const types: Record<string, RegExp> = { js: /^text\/javascript/, css: /^text\/css/, svg: /^image\/svg\+xml/, html: /^text\/html/ }
  while (queue.length) {
    const name = queue.pop()!
    if (seen.has(name)) continue
    seen.add(name)
    const res = await get(`/web/${name}`)
    assert.equal(res.status, 200, `${name} is served`)
    assert.match(res.headers.get('content-type') ?? '', types[name.split('.').pop()!]!, `${name} has its type`)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    const text = await res.text()
    if (name.endsWith('.js')) for (const m of text.matchAll(/(?:from|import)\s*\(?\s*'\.\/([\w.-]+)'/g)) queue.push(m[1]!)
  }
  // And nothing in the folder is left over: a file nobody loads is a file nobody maintains.
  const files = readdirSync(WEB).filter((f) => f !== 'index.html')
  assert.deepEqual(files.filter((f) => !seen.has(f)), [], 'every file in src/web is loaded by the page')
})

test('the page and its code have nothing inline and no way to turn text into markup', () => {
  const html = source('index.html')
  assert.match(html, /<title>Assistant<\/title>/)
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script')
  assert.doesNotMatch(html, /<style|\sstyle=/, 'no inline style')
  assert.doesNotMatch(html, /\son\w+=/, 'no inline event handler')
  assert.doesNotMatch(html, /https?:\/\//, 'nothing is fetched from elsewhere')
  assert.doesNotMatch(source('style.css'), /url\(|@import|https?:\/\//, 'the stylesheet fetches nothing')
  for (const file of readdirSync(WEB).filter((f) => f.endsWith('.js'))) {
    const code = source(file)
    assert.doesNotMatch(code, /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc)\b/, `${file} never sets markup from text`)
    assert.doesNotMatch(code, /\beval\s*\(|new Function\b|setTimeout\s*\(\s*['"`]/, `${file} never runs text as code`)
    assert.doesNotMatch(code, /assistant_key|[?&]key=/, `${file} never touches the key`)
    // The one outside address allowed is the SVG namespace, which is a name and is never fetched.
    assert.deepEqual([...code.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => m[0]).filter((u) => u !== 'http://www.w3.org/2000/svg'), [], `${file} names no outside address`)
  }
})

// --- the routes the page added --------------------------------------------------------------------------

test('GET /api/turns sums up several turns at once', async () => {
  const { assistant, get } = await serve(async ({ use }) => {
    await use('loop_open', { title: 'Call the bank' })
    await use('bash', { command: 'git push origin main' })
    return 'Done.'
  })
  const { event } = assistant.receive('Remind me   to call\nthe bank.')
  await assistant.settle()
  const { turns } = (await (await get(`/api/turns?ids=${event},999,abc`)).json()) as { turns: Record<string, unknown>[] }
  assert.equal(turns.length, 1)
  const [turn] = turns
  assert.equal(turn!.id, event)
  assert.equal(turn!.status, 'done')
  assert.equal(turn!.tools, 1, 'the call that ran')
  assert.equal(turn!.refused, 1, 'the call the rules held back')
  assert.equal(turn!.said, 'Remind me to call the bank.')
  assert.equal(typeof turn!.tokens, 'number')
  assert.deepEqual(((await (await get('/api/turns')).json()) as { turns: unknown[] }).turns, [])
})

test('GET /api/prompt-sections shows each section of the prompt on its own', async () => {
  const { get } = await serve()
  const { lane, sections } = (await (await get('/api/prompt-sections?lane=chat')).json()) as { lane: string; sections: { name: string; where: string; off: boolean; text: string }[] }
  assert.equal(lane, 'chat')
  assert.ok(sections.length > 3)
  assert.ok(sections.every((s) => (s.where === 'system' || s.where === 'state') && typeof s.text === 'string'))
  const whole = ((await (await get('/api/prompt-preview?lane=chat')).json()) as { system: string }).system
  const first = sections.find((s) => s.where === 'system' && s.text.length > 40)!
  assert.ok(whole.includes(first.text.slice(0, 40)), 'a section is a piece of the whole prompt')
})

test('POST /api/policy/check names what is wrong with rules without saving them', async () => {
  const { post, get } = await serve()
  const before = await (await get('/api/policy')).text()
  const good = (await (await post('/api/policy/check', { file: { mode: 'trusted' } })).json()) as { problems: string[] }
  assert.deepEqual(good.problems, [])
  const bad = (await (await post('/api/policy/check', { file: { mode: 'reckless' } })).json()) as { problems: string[] }
  assert.ok(bad.problems.length > 0)
  assert.equal(await (await get('/api/policy')).text(), before, 'checking changes nothing')
})

// --- markdown: outside text stays text ---------------------------------------------------------------------

test('markdown: what a model writes is escaped, whatever it writes', async () => {
  const { parse, toHtml, safeUrl } = await load('markdown.js')
  const html = (text: string) => toHtml(parse(text)) as string
  assert.equal(html('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>')
  assert.equal(html('**bold** and *soft* and `a<b`'), '<p><strong>bold</strong> and <em>soft</em> and <code>a&lt;b</code></p>')
  assert.equal(html('```html\n<script>alert(1)</script>\n```'), '<pre><code>&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>')
  assert.equal(html('# One <b>\n\ntext'), '<h1>One &lt;b&gt;</h1><p>text</p>')
  // A fence the model never closed still ends up as code, not as a page full of stray markup.
  assert.match(html('```\n<b>unclosed'), /^<pre><code>&lt;b&gt;unclosed<\/code><\/pre>$/)

  // Links: only addresses that are safe to open, always in a new tab that cannot reach this one.
  assert.equal(html('[site](https://example.com/a?b=1&c=2)'), '<p><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">site</a></p>')
  assert.equal(html('[x](javascript:alert(1))'), '<p>x</p>')
  assert.doesNotMatch(html('[x](data:text/html,<script>1</script>) [y](vbscript:z) [z](//evil.example)'), /<a |<script/)
  assert.doesNotMatch(html('[q](https://a.example/"onmouseover="x)'), /"onmouseover="/)
  assert.equal(safeUrl('https://a.example'), 'https://a.example')
  assert.equal(safeUrl('mailto:a@b.example'), 'mailto:a@b.example')
  for (const url of ['JaVaScript:x', ' javascript:x', 'java\tscript:x', 'data:text/html,x', 'file:///etc/passwd', '/api/stop', '']) assert.equal(safeUrl(url), null, url)
})

test('markdown: lists, tables and quotes come out as their own blocks', async () => {
  const { parse, toHtml } = await load('markdown.js')
  const html = (text: string) => toHtml(parse(text)) as string
  assert.equal(html('- a\n- b\n  - c'), '<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>')
  assert.match(html('1. one\n2. two'), /^<ol><li>one<\/li><li>two<\/li><\/ol>$/)
  assert.equal(html('| a | b |\n|---|--:|\n| 1 | <2> |'), '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>&lt;2&gt;</td></tr></tbody></table>')
  assert.match(html('> quoted\n\nafter'), /^<blockquote><p>quoted<\/p><\/blockquote><p>after<\/p>$/)
  assert.equal(html('one\ntwo'), '<p>one<br>two</p>')
  assert.equal(html(''), '')
})

// --- settings: paths, defaults, problems ----------------------------------------------------------------------

test('schema helpers: a change is written only where it differs from the default', async () => {
  const S = await load('schema.js')
  const defaults = { limits: { notifyPerDay: 8, dailyCost: 0 }, name: 'Assistant' }
  const file: Record<string, unknown> = {}
  S.change(file, defaults, ['limits', 'notifyPerDay'], 6)
  assert.deepEqual(file, { limits: { notifyPerDay: 6 } })
  // Back to the default: the key goes, and so does the group it left empty.
  S.change(file, defaults, ['limits', 'notifyPerDay'], 8)
  assert.deepEqual(file, {})
  S.set(file, ['profiles', 'main', 'use'], 'pi')
  assert.equal(S.get(file, ['profiles', 'main', 'use']), 'pi')
  assert.equal(S.get(file, ['profiles', 'none', 'use']), undefined)
  S.unset(file, ['profiles', 'main', 'use'])
  assert.deepEqual(file, {})
  assert.deepEqual(S.merge({ a: { b: 1, c: 2 }, d: [1] }, { a: { c: 3 }, d: [2] }), { a: { b: 1, c: 3 }, d: [2] })
  assert.ok(S.equal({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }))
  assert.ok(!S.equal({ a: [1, 2] }, { a: [2, 1] }))
})

test('schema helpers: each kind of setting gets its kind of input, and problems find their field', async () => {
  const S = await load('schema.js')
  assert.equal(S.kindOf({ type: 'boolean' }), 'boolean')
  assert.equal(S.kindOf({ type: 'integer', minimum: 0 }), 'number')
  assert.equal(S.kindOf({ type: 'string' }), 'string')
  assert.equal(S.kindOf({ anyOf: [{ const: 'careful', type: 'string' }, { const: 'trusted', type: 'string' }] }), 'choice')
  assert.equal(S.kindOf({ type: 'array', items: { type: 'string' } }), 'list')
  assert.equal(S.kindOf({ anyOf: [{ type: 'array', items: [{ type: 'string' }, { type: 'string' }] }, { type: 'null' }] }), 'nullable')
  assert.equal(S.kindOf({ type: 'object', properties: { a: { type: 'string' } } }), 'object')
  assert.equal(S.kindOf({ type: 'object', patternProperties: { '^.*$': { type: 'object', properties: { use: { type: 'string' } } } } }), 'record')
  assert.equal(S.kindOf({}), 'json')
  assert.deepEqual(S.choices({ anyOf: [{ const: 'off' }, { const: 'auto' }] }), ['off', 'auto'])

  const byPath = S.problemsByPath(['limits.notifyPerDay: must be >= 0', 'lanes.chat.profile: there is no profile called "x"', 'something with no field'])
  assert.deepEqual(byPath.get('limits.notifyPerDay'), ['must be >= 0'])
  assert.deepEqual(byPath.get(''), ['something with no field'])
  assert.deepEqual(S.problemsUnder(byPath, ['lanes']), [{ where: 'lanes.chat.profile', message: 'there is no profile called "x"' }])
  assert.deepEqual(S.problemsUnder(byPath, ['profiles']), [])
  assert.ok(S.matches('quiet', ['quietHours'], ''))
  assert.ok(S.matches('unprompted', ['limits', 'notifyPerDay'], 'Most unprompted messages a day.'))
  assert.ok(!S.matches('telegram', ['limits', 'notifyPerDay'], 'Most unprompted messages a day.'))
})

// --- diffs, chart maths, wording ----------------------------------------------------------------------------------

test('diff: lines are marked added, removed or the same', async () => {
  const D = await load('diff.js')
  const lines = D.lineDiff('a\nb\nc', 'a\nx\nc')
  assert.deepEqual(lines, [{ type: 'same', text: 'a' }, { type: 'del', text: 'b' }, { type: 'add', text: 'x' }, { type: 'same', text: 'c' }])
  assert.deepEqual(D.tally(lines), { added: 1, removed: 1 })
  assert.deepEqual(D.lineDiff('same', 'same').map((l: { type: string }) => l.type), ['same'])
  // An approval card already carries "+" and "-" lines: they are sorted, not compared again.
  assert.deepEqual(D.classify('- old\n+ new').map((l: { type: string }) => l.type), ['del', 'add'])
  // Far from a change, unchanged lines are folded away.
  const long = D.withContext(D.lineDiff(Array.from({ length: 30 }, (_v, i) => `line ${i}`).join('\n'), Array.from({ length: 30 }, (_v, i) => (i === 15 ? 'changed' : `line ${i}`)).join('\n')), 2)
  assert.ok(long.length < 12 && long.some((l: { type: string }) => l.type === 'add'))
})

test('diff: a change from the history is read without its git lines', async () => {
  const D = await load('diff.js')
  const patch = ['diff --git a/state/USER.md b/state/USER.md', 'index 7b17fbd..2c1a9e0 100644', '--- a/state/USER.md', '+++ b/state/USER.md', '@@ -3,2 +3,2 @@ # Sam', ' - Works on the app most mornings.', '-- Prefers short answers.', '+- Prefers short answers, with the number first.', 'diff --git a/state/notes/new.md b/state/notes/new.md', 'new file mode 100644', 'index 0000000..e69de29', '--- /dev/null', '+++ b/state/notes/new.md', '@@ -0,0 +1 @@', '+--- a line that only looks like a header'].join('\n')
  const files = D.readPatch(patch)
  assert.deepEqual(files.map((f: { path: string }) => f.path), ['state/USER.md', 'state/notes/new.md'])
  const shown = JSON.stringify(files)
  assert.doesNotMatch(shown, /diff --git|index [0-9a-f]{7}|new file mode|@@/, 'no git plumbing is left')
  assert.deepEqual(files[0].lines.map((l: { type: string }) => l.type), ['skip', 'same', 'del', 'add'])
  assert.equal(files[0].lines[0].text, 'from line 3')
  assert.equal(files[0].lines[2].text, '- Prefers short answers.')
  // Inside a change, a line that starts with dashes is content, not the start of a file.
  assert.deepEqual(files[1].lines.at(-1), { type: 'add', text: '--- a line that only looks like a header' })
  assert.deepEqual(D.readPatch(''), [])
})

test('charts: the axis ends on a round number and stacks sit on top of each other', async () => {
  const C = await load('charts.js')
  const axis = C.niceTicks(3.4)
  assert.equal(axis.ticks[0], 0)
  assert.ok(axis.top >= 3.4 && axis.ticks.at(-1) === axis.top)
  assert.ok(C.niceTicks(0).top > 0, 'an empty chart still has an axis')
  assert.ok(C.niceTicks(61234).top >= 61234)
  assert.deepEqual(C.stackUp([1, 2, 0, 3]), [{ from: 0, to: 1 }, { from: 1, to: 3 }, { from: 3, to: 3 }, { from: 3, to: 6 }])
})

test('wording: times, sums and schedules read as a person would say them', async () => {
  const F = await load('format.js')
  assert.equal(F.duration(12_000), '12s')
  assert.equal(F.duration(245_000), '4m 05s')
  assert.equal(F.duration(2 * 3_600_000 + 10 * 60_000), '2h 10m')
  assert.equal(F.money(0), '$0')
  assert.equal(F.money(0.0042), '$0.0042')
  assert.equal(F.money(12.5), '$12.50')
  assert.equal(F.compact(1284), '1,284')
  assert.equal(F.compact(12_900), '12.9K')
  assert.equal(F.plural(1, 'tool'), '1 tool')
  assert.equal(F.plural(4, 'tool'), '4 tools')
  assert.equal(F.relative(5 * 60_000, 0), 'in 5 min')
  assert.equal(F.relative(0, 3 * 3_600_000), '3 h ago')
  assert.match(F.cronText('15 8 * * *'), /^every day at 8:15/)
  assert.match(F.cronText('0 10 * * 6'), /^Saturdays at 10:00/)
  assert.match(F.cronText('30 9 * * 1-5'), /^weekdays at 9:30/)
  assert.equal(F.cronText('*/5 * * * *'), 'cron */5 * * * *')
  assert.equal(F.cronText('every 30 min'), 'every 30 min')
  assert.equal(F.isoDay(Date.UTC(2026, 11, 14, 17), 'America/Denver'), '2026-12-14')
})

test('wording: the page explains its own words, and history says who changed what', async () => {
  const W = await load('words.js')
  // The words a new owner will not know each have one plain line.
  for (const word of ['lane', 'profile', 'open loop', 'sweep', 'idea', 'Bash(complex)', 'taintedMemory', 'outside content', 'hook', 'handoff']) {
    const text = W.explain(word)
    assert.ok(typeof text === 'string' && text.length > 20 && !text.includes('\n'), `"${word}" is explained in one line`)
    assert.doesNotMatch(text, /https?:\/\/|—/, `"${word}" links nowhere and uses no dash for a pause`)
  }
  assert.equal(W.explain('Lane'), W.explain('lane'))
  assert.equal(W.explain('no such word'), undefined)
  assert.equal(W.kindWord('pitch'), 'idea')
  assert.equal(W.kindWord('chat'), 'message')
  assert.equal(W.kindWord('something new'), 'something new')

  const files = [{ path: 'state/USER.md', added: 1, removed: 1 }]
  const routine = W.historyLine({ message: 'routine #18 (background lane): reflection', by: 'assistant', files }, 'Nyx')
  assert.deepEqual(routine, { what: 'USER.md changed', who: 'Nyx changed it during the reflection routine, in the background lane.', event: 18 })
  const chat = W.historyLine({ message: 'chat #4 (chat lane): Remember that I prefer tea', by: 'assistant', files }, 'Nyx')
  assert.match(chat.who, /^Nyx changed it while answering "Remember that I prefer tea", in the chat lane\.$/)
  assert.doesNotMatch(JSON.stringify([routine, chat]), /#\d+ \(/, 'the raw subject is not shown')
  assert.match(W.historyLine({ message: 'edited by hand', by: 'owner', files }).who, /^You changed it by hand/)
  assert.match(W.historyLine({ message: 'changed while the assistant was not running', by: 'start', files }).who, /not running/)
  assert.equal(W.historyLine({ message: 'restored state/USER.md to how it was in a1b2c3d', by: 'restore', files }).what, 'USER.md was put back to an earlier version')
  assert.match(W.historyLine({ message: 'undid a1b2c3d: routine #18 (background lane): reflection', by: 'undo', files }, 'Nyx').who, /^You undid it\. .*reflection routine/)
  assert.equal(W.historyLine({ message: 'routine #2 (background lane): sweep', by: 'assistant', files: [{ path: 'a' }, { path: 'b' }, { path: 'c' }] }, 'Nyx').what, '3 files changed')
})

test('jump: a search finds settings at any depth, by name, by description and by what a group may hold', async () => {
  const P = await load('palette.js')
  const S = await load('schema.js')
  const schema = {
    type: 'object',
    properties: {
      limits: { type: 'object', description: 'Ceilings.', properties: { dailyCost: { type: 'number', description: 'Stop unasked work once the day costs this much.' }, dailyTurns: { type: 'integer', description: 'Most model calls in a day.' } } },
      routines: { type: 'object', description: 'Things done on a timer.', patternProperties: { '^.*$': { type: 'object', properties: { cron: { type: 'string', description: 'When to run.' } } } } },
      channels: { type: 'object', description: 'Other ways to reach you.', patternProperties: { '^.*$': { type: 'object', description: 'One channel.', properties: { kind: { type: 'string', description: 'Such as "telegram" or "ntfy".' } } } } },
    },
  }
  const value = { limits: { dailyCost: 4, dailyTurns: 500 }, routines: { morning: { cron: '15 8 * * *' } }, channels: {} }
  const flat = S.flatten(schema, value)
  const paths = flat.map((f: { path: string[] }) => f.path.join('.'))
  for (const path of ['limits.dailyCost', 'routines.morning', 'routines.morning.cron', 'channels']) assert.ok(paths.includes(path), `${path} is indexed`)
  // No channel exists yet, so nothing below "channels" has a path. What an entry may hold still finds the group.
  assert.match(flat.find((f: { path: string[] }) => f.path.join('.') === 'channels').more, /telegram/)

  const entries = [
    { kind: 'Go to', label: 'Usage', hint: '' },
    ...flat.filter((f: { path: string[] }) => f.path.length).map((f: { path: string[]; description: string; more: string }) => ({ kind: 'Setting', label: f.path.join('.'), hint: f.description, words: f.more })),
    { kind: 'Routine', label: 'morning', hint: 'every day at 8:15' },
    { kind: 'Prompt', label: 'morning.md', hint: 'Built in' },
    { kind: 'Command', label: '/usage', hint: 'Turns, tokens and cost' },
  ]
  const found = (query: string) => P.rank(entries, query).map((e: { label: string }) => e.label)
  assert.equal(found('dailyCost')[0], 'limits.dailyCost')
  assert.deepEqual(found('telegram'), ['channels'])
  assert.deepEqual(new Set(found('morning')), new Set(['morning', 'morning.md', 'routines.morning', 'routines.morning.cron']))
  assert.equal(found('morning')[0], 'morning', 'an exact name comes first')
  assert.ok(found('cost').includes('limits.dailyCost') && found('cost').includes('/usage'), 'a word in a name or in a description both count')
  assert.ok(found('cost').indexOf('limits.dailyCost') < found('cost').indexOf('/usage'), 'a match in the name comes before a match in the description')
  assert.deepEqual(found('daily turns'), ['limits.dailyTurns'], 'every word must be there, in any order')
  assert.deepEqual(found('nothing like this'), [])
})

// --- "Make it yours" (yours.js) ---------------------------------------------------------------------------

type Any = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const preset = (name: string, changes: Any = {}, more: Any = {}) => ({ name, description: '', builtin: true, extends: [], inUse: false, problems: [], changes: { settings: [], rules: [], prompts: [], soul: false, words: 0, skills: [], ...changes }, ...more })

test('yours: the stack brings in what a preset extends first, applies each once, and moves one place at a time', async () => {
  const Y = await load('yours.js')
  const byName = new Map([preset('short'), preset('mine', {}, { extends: ['short'] }), preset('loop', {}, { extends: ['loop2'] }), preset('loop2', {}, { extends: ['loop'] })].map((p) => [p.name, p]))
  assert.deepEqual(Y.resolveStack(['mine', 'short'], byName), { stack: ['short', 'mine'], missing: [] }, 'what is extended comes first, and only once')
  assert.deepEqual(Y.resolveStack(['gone', 'mine'], byName).missing, ['gone'])
  assert.deepEqual(Y.resolveStack(['loop'], byName).stack, ['loop2', 'loop'], 'a preset that extends itself in a ring does not loop forever')

  const list = ['a', 'b', 'c']
  assert.deepEqual(Y.moveInStack(list, 'a', 'up'), ['b', 'a', 'c'], '"up" is towards winning: later in the list')
  assert.deepEqual(Y.moveInStack(list, 'c', 'up'), list, 'the top one cannot go higher')
  assert.deepEqual(Y.moveInStack(list, 'a', 'down'), list)
  assert.deepEqual(list, ['a', 'b', 'c'], 'the list itself is never changed in place')
  assert.deepEqual(Y.addToStack(list, 'b'), list)
  assert.deepEqual(Y.addToStack(list, 'd'), ['a', 'b', 'c', 'd'], 'an added preset lies over the others')
  assert.deepEqual(Y.removeFromStack(list, 'b'), ['a', 'c'])

  // Drawn with the winner on top: modes, your own files, the presets from the last named, then what ships.
  const rows = Y.stackRows(['short', 'mine'], byName, [{ name: 'focus', until: 5 }])
  assert.deepEqual(rows.map((r: Any) => r.name ?? r.kind), ['focus', 'own', 'mine', 'short', 'base'])
  assert.deepEqual(rows.filter((r: Any) => r.kind === 'preset').map((r: Any) => [r.place, r.canUp, r.canDown]), [[2, false, true], [1, true, false]])
  assert.deepEqual(Y.stackRows(['mine'], byName).find((r: Any) => r.name === 'mine').brings, ['short'], 'a row says what comes along with it')
})

test('yours: the before and after list says exactly what changes for this home, and what your own files hold back', async () => {
  const Y = await load('yours.js')
  const presets = [
    preset('base', { settings: [{ path: 'initiative', value: 3 }, { path: 'limits.notifyPerDay', value: 8 }], prompts: ['morning.md'], rules: [{ list: 'alwaysAsk', rule: 'Bash(docker *)' }] }),
    preset('terse', { settings: [{ path: 'initiative', value: 1 }, { path: 'settings.style.length', value: 'brief' }], prompts: ['morning.md', 'sweep.md'], words: 4, soul: true, skills: ['release'] }),
  ]
  const p = Y.previewStack({ presets, before: ['base'], after: ['base', 'terse'], file: { settings: { style: { length: 'thorough' } } }, defaults: { initiative: 2, settings: { style: { length: 'normal' } } }, ownPrompts: ['sweep.md'] })
  assert.deepEqual(p.added, ['terse'])
  assert.deepEqual(p.removed, [])
  assert.deepEqual(p.settings.find((s: Any) => s.path === 'initiative'), { path: 'initiative', before: 3, after: 1, from: 'terse', was: 'base' })
  const held = p.settings.find((s: Any) => s.path === 'settings.style.length')
  assert.equal(held.held, true, 'a setting you set yourself stays, and the row says so')
  assert.equal(held.after, 'thorough')
  assert.equal(held.wanted, 'brief')
  assert.equal(p.settings.some((s: Any) => s.path === 'limits.notifyPerDay'), false, 'what does not change is not listed')
  assert.deepEqual(p.prompts.map((x: Any) => [x.name, x.before, x.after, x.held]), [['morning.md', 'base', 'terse', false], ['sweep.md', null, 'terse', true]])
  assert.deepEqual(p.character, { before: null, after: 'terse' })
  assert.deepEqual(p.words, [{ preset: 'terse', count: 4, change: 'added' }])
  assert.deepEqual(p.skills, [{ name: 'release', change: 'added' }])
  assert.equal(p.count, 5, 'held rows do not count as changes: initiative, a prompt, the character, the words, a skill')

  // Taking a preset away: its settings go back to the defaults, its rules go.
  const back = Y.previewStack({ presets, before: ['base'], after: [], defaults: { initiative: 2, limits: { notifyPerDay: 5 } } })
  assert.deepEqual(back.settings.map((s: Any) => [s.path, s.before, s.after, s.from]), [['initiative', 3, 2, null], ['limits.notifyPerDay', 8, 5, null]])
  assert.deepEqual(back.rules, [{ list: 'alwaysAsk', rule: 'Bash(docker *)', from: 'base', change: 'removed' }])

  // The same presets in another order: only what the winner decides differently is listed.
  const order = Y.previewStack({ presets, before: ['base', 'terse'], after: ['terse', 'base'], defaults: {} })
  assert.equal(order.moved, true)
  assert.deepEqual(order.settings.map((s: Any) => [s.path, s.before, s.after]), [['initiative', 1, 3]])
  assert.deepEqual(Y.previewStack({ presets, before: [], after: ['nope'] }).missing, ['nope'])
})

test('yours: what is different is grouped, says who decided each line, and leads to where it is edited', async () => {
  const Y = await load('yours.js')
  assert.deepEqual(Y.sourceOf('preset quiet'), { kind: 'preset', name: 'quiet', label: 'the preset quiet', short: 'preset quiet' })
  assert.equal(Y.sourceOf('home').kind, 'you')
  assert.equal(Y.sourceOf('mode night').kind, 'mode')
  assert.equal(Y.sourceOf('local').kind, 'local')
  assert.equal(Y.sourceOf('environment').kind, 'environment')
  assert.equal(Y.sourceOf(undefined).kind, 'builtin')

  const d = Y.groupDifferences({
    settings: [{ path: 'initiative', value: 1, default: 2, from: 'mode focus' }, { path: 'limits.notifyPerDay', value: 3, default: 8, from: 'home' }, { path: 'port', value: 9000, default: 7450, from: 'local' }],
    prompts: [{ name: 'morning.md', from: 'preset sam' }],
    rules: [{ list: 'alwaysAsk', rule: 'Bash(docker *)', from: 'home' }],
    words: [{ key: 'approvals.approved', text: 'Done.', default: 'Approved.', from: 'home' }],
    soul: { from: null },
  })
  assert.deepEqual(d.groups.map((g: Any) => [g.id, g.items.length]), [['settings', 3], ['prompts', 1], ['rules', 1], ['words', 1]], 'an empty group is left out, and so is a character that is as it ships')
  assert.equal(d.total, 6)
  assert.deepEqual(d.sources.map((s: Any) => [s.kind, s.count]), [['you', 3], ['preset', 1], ['mode', 1], ['local', 1]])
  const place = (group: string, key: string) => d.groups.find((g: Any) => g.id === group).items.find((i: Any) => i.key === key).place
  assert.deepEqual(place('settings', 'initiative'), ['yours', 'modes', 'focus'], 'a mode is changed under Modes')
  assert.deepEqual(place('settings', 'limits.notifyPerDay'), ['settings', 'config', 'limits.notifyPerDay'], 'your own setting opens at that setting')
  assert.equal(place('settings', 'port'), null, 'what is set on the machine has no place to edit here')
  assert.deepEqual(place('prompts', 'morning.md'), ['yours', 'character', 'sam'])
  assert.deepEqual(place('words', 'approvals.approved'), ['yours', 'words', 'approvals.approved'])
  assert.deepEqual(Y.groupDifferences({}), { groups: [], total: 0, sources: [] }, 'a fresh assistant has nothing to list')
  const modes = Y.groupDifferences({ settings: [{ path: 'modes.focus.description', value: 'Heads down.', from: 'preset everyday' }, { path: 'modes.focus.config.initiative', value: 1, from: 'preset everyday' }, { path: 'modes.night.config.initiative', value: 1, from: 'home' }] })
  assert.deepEqual(modes.groups[0].items.map((i: Any) => [i.title, i.now, i.place]), [['The mode "focus"', '2 settings of its own, used while it is on', ['yours', 'modes', 'focus']], ['The mode "night"', 'one setting of its own, used while it is on', ['yours', 'modes', 'night']]], 'a mode\'s own settings are one line per mode, leading to it')
})

test('yours: modes read as words, and "until tonight" becomes "until tomorrow morning" late in the evening', async () => {
  const Y = await load('yours.js')
  assert.equal(Y.scheduleWords({ from: '07:30', to: '08:45', days: ['mon', 'tue', 'wed', 'thu', 'fri'] }), 'on weekdays from 07:30 to 08:45')
  assert.equal(Y.scheduleWords({ from: '22:00', to: '07:00' }), 'every day from 22:00 to 07:00')
  assert.equal(Y.scheduleWords({ from: '10:00', to: '12:00', days: ['sat', 'sun'] }), 'at weekends from 10:00 to 12:00')
  assert.equal(Y.scheduleWords(null), '')
  assert.match(Y.scheduleWords({ odd: 1 }), /odd 1/, 'a shape it does not know is still read out')

  const at = (hour: number, minute = 0) => Date.UTC(2026, 11, 14, hour, minute)
  const afternoon = Y.quickChoices(at(15), 'UTC')
  assert.deepEqual(afternoon.map((c: Any) => [c.id, c.minutes]), [['hour', 60], ['tonight', 7 * 60], ['open', null]])
  const late = Y.quickChoices(at(21, 30), 'UTC')
  assert.deepEqual(late[1], { id: 'morning', label: 'Until tomorrow morning', minutes: 9.5 * 60, says: 'until 7 am' }, 'with less than 45 minutes to 10 pm, the long choice is the next morning')
  assert.equal(Y.quickChoices(at(23, 0), 'Europe/Amsterdam')[1].minutes, 7 * 60, 'the time of day is where the assistant lives')

  assert.deepEqual(Y.modesOn([{ name: 'focus', until: 9, why: 'you' }], [{ name: 'focus', description: 'Heads down.', on: true }, { name: 'night', on: false }]), [{ name: 'focus', until: 9, why: 'you', description: 'Heads down.' }])
  assert.deepEqual(Y.modesOn(undefined, [{ name: 'night', on: true, until: null }]).map((m: Any) => m.name), ['night'], 'without the state, the list says which are on')
  assert.equal(Y.modeLine({ on: true, why: 'you' }), 'On until you switch it off.')
  assert.equal(Y.modeLine({ on: true, why: 'schedule' }, '8:45 AM'), 'On until 8:45 AM. Its schedule switched it on.')
})

test('yours: what a preset changes reads in groups, words are found and checked, and a change reads as lines', async () => {
  const Y = await load('yours.js')
  const groups = Y.changeGroups({ settings: [{ path: 'settings.style.length', value: 'brief' }], rules: [{ list: 'deny', rule: 'Bash' }, { list: 'deny', rule: 'web_fetch' }], prompts: ['morning.md'], soul: true, words: 1 })
  assert.deepEqual(groups.map((g: Any) => g.id), ['settings', 'rules', 'prompts', 'character', 'words'])
  assert.equal(groups[0].lines[0].text, 'Style › Length: brief', 'a part\'s setting reads without "settings" in front')
  assert.equal(groups[1].lines[0].text, 'Never allowed: Bash, web_fetch', 'rules of one list are one line')
  assert.equal(Y.changeSummary({ settings: [1, 2], words: 1 }), '2 settings · 1 sentence')

  const words = [
    { key: 'approvals.approved', part: 'approvals', text: 'Done.', default: 'Approved.', from: 'home' },
    { key: 'approvals.declined', part: 'approvals', text: 'Declined.', default: 'Declined.' },
    { key: 'modes.on', part: 'modes', text: 'Mode "{{name}}" is on.', default: 'Mode "{{name}}" is on.' },
  ]
  assert.deepEqual(Y.filterWords(words, 'approved').map((w: Any) => w.key), ['approvals.approved'], 'the default wording is searched too')
  assert.deepEqual(Y.filterWords(words, '', 'changed').map((w: Any) => w.key), ['approvals.approved'])
  assert.deepEqual(Y.groupWords(words).map((g: Any) => [g.part, g.words.length, g.changed]), [['approvals', 2, 1], ['modes', 1, 0]])
  assert.deepEqual(Y.placeholderNotes('{{count}} waiting for {{name}}', 'Waiting: {{count}} {{who}}'), { missing: ['name'], unknown: ['who'] })

  assert.deepEqual(Y.changeView({ file: 'config.json', path: 'routines.morning.cron', before: '30 7 * * *', after: '45 7 * * *' }).short, { before: '30 7 * * *', after: '45 7 * * *' })
  const long = Y.changeView({ file: 'prompts/x.md', before: 'one\ntwo\nthree', after: 'one\n2\nthree' })
  assert.equal(long.short, null)
  assert.deepEqual([long.added, long.removed], [1, 1])
  assert.equal(Y.changeView({ file: 'prompts/heartbeat.md', path: 'heartbeat.md', before: 'a', after: 'b' }).where, 'prompts/heartbeat.md', 'a prompt is named once')
  assert.deepEqual(Y.changeView({ file: 'new.md', before: '', after: 'a\nb' }).lines.map((l: Any) => l.type), ['add', 'add'], 'a new file is all added lines')

  const card = { type: 'part', part: 'tuning', id: 't7', actions: [{ id: 'apply', label: 'Apply', primary: true }, { id: 'skip', label: 'Skip' }] }
  assert.deepEqual(Y.proposalActions({ id: 't7' }, [card]), { card: 't7', actions: card.actions }, 'the part\'s own buttons are pressed when its card is there')
  assert.deepEqual(Y.proposalActions({ id: 3 }, []).actions.map((a: Any) => a.id), ['apply', 'later', 'never'])
  assert.equal(Y.proposalOpen({ status: 'open' }), true)
  assert.equal(Y.proposalOpen({ status: 'applied' }), false)

  assert.deepEqual(Y.promptSource({ from: 'preset quiet' }), { kind: 'preset', name: 'quiet', label: 'preset quiet' })
  assert.equal(Y.promptSource({ from: 'home' }).kind, 'yours')
  assert.equal(Y.promptSource({ changed: true }).kind, 'yours', 'without "from", an edited copy is yours')
  assert.equal(Y.promptSource({ changed: false }).kind, 'builtin')

  const notes = Y.optionNotes('How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning.', ['brief', 'normal', 'thorough'])
  assert.deepEqual(notes, { brief: 'A few sentences.', normal: 'As long as the answer needs.', thorough: 'The answer, then the reasoning.' })
  assert.deepEqual(Y.optionNotes('plain: plain text only. markdown: lists and tables.', ['markdown', 'plain']), { plain: 'Plain text only.', markdown: 'Lists and tables.' }, 'an option whose line starts with its own name is still split right')
  assert.deepEqual(Y.optionNotes('never, sometimes or often.', ['never', 'sometimes', 'often']), {}, 'a description that does not explain each option gives nothing')
})

test('one class name has one job', () => {
  const css = source('style.css')
  const scripts = readdirSync(WEB).filter((f) => f.endsWith('.js'))
  // A state the page puts on <body> (the phone keyboard is open, say) must not also be the name of a part
  // of the page: "typing" once was both, and the dots of the chat took the layout of the whole page.
  const states = new Set<string>()
  for (const file of scripts) for (const m of source(file).matchAll(/document\.body\.classList\.(?:add|remove|toggle)\(\s*'([\w-]+)'/g)) states.add(m[1]!)
  assert.ok(states.has('keyboard-open'), 'the check found the states the page sets on body')
  for (const name of states) {
    const uses = [...css.matchAll(new RegExp(`([\\w-]*)\\.${name}(?![\\w-])`, 'g'))].map((m) => m[1])
    assert.ok(uses.length > 0, `body.${name} is styled`)
    assert.deepEqual(uses.filter((before) => before !== 'body'), [], `.${name} is only ever a state of body`)
    for (const file of scripts) assert.doesNotMatch(source(file), new RegExp(`class: '(?:[\\w-]+ )*${name}(?: [\\w-]+)*'`), `${file} draws nothing with the class ${name}`)
  }
  // A class made from data (the kind of a draft, the kind of a step) carries "kind" in its name, so a
  // kind called "note" or "head" can never land on the class of another part.
  assert.match(source('prepared.js'), /`prep prep-kind-\$\{/)
  assert.match(source('inspector.js'), /`step step-kind-\$\{/)
  for (const kind of ['reply', 'document', 'action', 'note']) assert.doesNotMatch(css, new RegExp(`\\.prep-${kind}(?![\\w-])`), `.prep-${kind} is not a class of its own`)
})

