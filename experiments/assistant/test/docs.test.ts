// The pages a new owner reads must be true. This file checks what can be checked by code:
//   - the two generated pages (docs/configuration.md, the lower half of docs/map.md) are current
//   - every settings and rules example marked as checkable passes the real check
//   - every extension example marked as loadable loads, and registers something
//   - every command a page tells the reader to type exists
//   - every link between pages points at a file that is there
//
// Marking an example: write the fence as ```json config (a piece of config.json), ```json policy
// (a piece of policy.json) or ```ts extension (a whole extension file). Unmarked fences are not
// checked, so a fragment that is not a whole object stays unmarked. In an extension example,
// ASSISTANT stands for the folder of the checkout.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadParts } from '../src/builtin.ts'
import { inspectExtensions } from '../src/cli/extensions.ts'
import { BEGIN, END, generatedMap, generatedSettings, MAP_FILE, SETTINGS_FILE, withGenerated } from '../src/cli/map.ts'
import { checkConfig, checkPolicy } from '../src/config.ts'
import { cliCommand } from '../src/registry.ts'
import { makeHome, world } from './support.ts'

const checkout = fileURLToPath(new URL('../', import.meta.url))
const pages = ['README.md', 'CHANGELOG.md', ...readdirSync(join(checkout, 'docs')).filter((f) => f.endsWith('.md')).map((f) => join('docs', f))]
const read = (page: string) => readFileSync(join(checkout, page), 'utf8')

type Fence = { page: string; line: number; tag: string; text: string }
/** Every fenced block of every page, with the words after the opening fence as its tag. */
function fences(): Fence[] {
  const found: Fence[] = []
  for (const page of pages) {
    const lines = read(page).split('\n')
    let open: Fence | undefined
    lines.forEach((line, i) => {
      const fence = /^\s*```(.*)$/.exec(line)
      if (!fence) return void (open && (open.text += `${line}\n`))
      if (open) {
        found.push(open)
        open = undefined
      } else open = { page, line: i + 1, tag: fence[1]!.trim(), text: '' }
    })
  }
  return found
}
const where = (f: Fence) => `${f.page}:${f.line}`

test('docs/configuration.md is what the settings schema generates', async () => {
  await loadParts()
  assert.equal(readFileSync(SETTINGS_FILE, 'utf8'), generatedSettings(), 'docs/configuration.md is out of date. Refresh it with: node main.ts map --write')
})

test('the generated half of docs/map.md is current, and the page still has its hand-written half', async () => {
  await loadParts()
  const page = readFileSync(MAP_FILE, 'utf8')
  assert.equal(page, withGenerated(page, generatedMap()), 'docs/map.md is out of date. Refresh it with: node main.ts map --write')
  // The hand-written half covers what an owner looks for. A row may move, but none of these may vanish.
  const hand = page.slice(0, page.indexOf(BEGIN))
  assert.ok(page.indexOf(END) > page.indexOf(BEGIN))
  for (const place of [
    'profiles.main.model', 'profiles.<name>.fallback', 'lanes.background.profile', 'initiative', 'routines.<name>.cron', 'routines.<name>.prompt', 'quietHours', 'limits.notifyPerDay',
    'limits.dailyCost', 'limits.dailyTokens', 'limits.dailyTurns', 'rules allow', 'limits.approvalWaitSeconds', 'sandbox.mode', 'settings.redact', 'memory.limits', 'settings.recall',
    'settings.history', 'areas/', '"kind": "url"', '"kind": "feed"', '"kind": "file"', '"kind": "command"', '"kind": "mcp"', '"kind": "imap"', 'settings.hooks.<name>', 'settings.web.allow',
    'search.provider', '"kind": "telegram"', '"kind": "ntfy"', '"webhook"', '"discord"', '"slack"', '"kind": "desktop"', 'settings.voice.provider', 'settings.prepared.enabled',
    'settings.handoff.enabled', 'household', 'settings.exam.maxCost', '`host`, `port`', 'parts.without', 'tools.disabled', 'prompt.without', 'config.local.json', 'keys set', 'extensions/',
    // What makes it a different assistant per person.
    '`presets`', 'presets/<name>/', '`extends`', 'household add <name> --preset', 'mode <name> 2h', 'modes.<name>', 'modes.<name>.when', 'settings.style.length', 'settings.style.channels.<channel>',
    'prompts/style.md', 'words.json', 'words set <key>', 'preset diff', 'preset save',
    // How much it does by itself, and its hands.
    'setup --power', 'preset add careful', 'afterOutside', 'rules guard off', 'settings.agents.<name>', 'settings.browser.enabled', 'settings.secrets.<name>', 'settings.self.files',
    'settings.self.code', 'settings.tuning.apply', 'settings.mail.host', 'settings.prepared.act',
  ])
    assert.ok(hand.includes(place), `docs/map.md no longer says where to change: ${place}`)
})

test('every settings and rules example marked as checkable passes the check', async () => {
  await loadParts()
  const marked = fences().filter((f) => f.tag === 'json config' || f.tag === 'json policy')
  // The README and the pages for people who change things each carry at least one.
  assert.ok(marked.some((f) => f.page === 'README.md'), 'README.md has no ```json config example')
  for (const fence of marked) {
    let value: unknown
    try {
      value = JSON.parse(fence.text)
    } catch (e) {
      assert.fail(`${where(fence)}: the example is not JSON: ${(e as Error).message}`)
    }
    const problems = fence.tag === 'json policy' ? checkPolicy(value) : checkConfig(value)
    assert.deepEqual(problems, [], `${where(fence)}: the example does not pass the ${fence.tag === 'json policy' ? 'rules' : 'settings'} check`)
  }
})

test('every extension example loads and registers something', async () => {
  await loadParts()
  const examples = fences().filter((f) => f.tag === 'ts extension')
  assert.ok(examples.length >= 15, `expected an example for every plug point, found ${examples.length}`)
  const paths = makeHome()
  mkdirSync(paths.extensions, { recursive: true })
  examples.forEach((fence, i) => writeFileSync(join(paths.extensions, `example-${String(i).padStart(2, '0')}.ts`), fence.text.replaceAll("'ASSISTANT/", `'${checkout}`)))
  const { assistant } = world(() => 'ok', { paths })
  try {
    const reports = await inspectExtensions(assistant)
    assert.equal(reports.length, examples.length)
    reports.forEach((report, i) => {
      const fence = examples[i]!
      assert.ok(report.ok, `${where(fence)}: the example does not load: ${report.error} (${report.at ?? 'no line'})`)
      // An example that imports a part's own register function registers there, which the stand-in registry does not see.
      if (!/from 'ASSISTANT\//.test(fence.text)) assert.ok(report.registered.length > 0, `${where(fence)}: the example registers nothing`)
    })
    // Between them the examples cover every function an extension is handed.
    const used = new Set(reports.flatMap((r) => r.registered.map((x) => x.what)))
    for (const what of ['tool', 'wake', 'channel kind', 'chat command', 'prompt section', 'hook', 'shell wrapper', 'result filter', 'route', 'settings', 'terminal command', 'reader of incoming messages', 'cards', 'state for the dashboard', 'engine'])
      assert.ok(used.has(what), `docs/extending.md has no loadable example that registers a ${what}`)
    const hooks = new Set(reports.flatMap((r) => r.registered.filter((x) => x.what === 'hook').flatMap((x) => x.names)))
    assert.deepEqual([...hooks].sort(), ['message', 'request', 'start', 'stop', 'tick', 'turn:after', 'turn:before'])
  } finally {
    assistant.store.close()
  }
})

test('every command a page tells the reader to type exists', async () => {
  await loadParts()
  const missing: string[] = []
  for (const fence of fences().filter((f) => f.tag === 'sh' || f.tag === 'bash' || f.tag === '')) {
    for (const line of fence.text.split('\n')) {
      const typed = /^\s*(?:assistant|node main\.ts)\s+([a-z][\w-]*)/.exec(line)
      // Commands an example extension adds are not built in.
      if (typed && !cliCommand(typed[1]!) && !(fence.page === join('docs', 'extending.md') && typed[1] === 'loops')) missing.push(`${where(fence)}: ${line.trim()}`)
    }
  }
  assert.deepEqual(missing, [], 'these pages name a command that does not exist')
})

test('links between the pages point at files that exist, and the index lists every page', () => {
  const broken: string[] = []
  for (const page of pages) {
    for (const [, target] of read(page).matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (!existsSync(resolve(checkout, dirname(page), target!))) broken.push(`${page} links to ${target}`)
    }
  }
  assert.deepEqual(broken, [])
  const index = read(join('docs', 'README.md'))
  for (const page of pages.filter((p) => p.startsWith('docs') && p !== join('docs', 'README.md'))) assert.ok(index.includes(`(${page.slice(5)})`), `docs/README.md does not list ${page}`)
})

test('what the owner reads has no em-dashes and names no other coding agent as the backend', () => {
  for (const page of ['README.md', 'CHANGELOG.md', 'docs/README.md', 'docs/map.md', 'docs/configuration.md', 'docs/architecture.md', 'docs/extending.md', 'docs/glossary.md', 'docs/cli.md', 'docs/running.md', 'docs/personalising.md']) {
    const text = read(page)
    assert.equal(text.includes(String.fromCharCode(0x2014)), false, `${page} has an em-dash`)
    assert.doesNotMatch(text, /claude code/i, page)
  }
})

test('the guide to making it yours goes through every layer, says what wins, and the README shows it on its first screen', () => {
  const guide = read(join('docs', 'personalising.md'))
  // Each step links to its detailed page, in the order a person meets them.
  const steps = ['presets.md', 'configuration.md', 'style.md', 'modes.md', 'words.md', 'tuning.md'].map((page) => guide.indexOf(`(${page})`))
  assert.ok(steps.every((at) => at > 0), 'docs/personalising.md does not link to every detailed page')
  assert.deepEqual([...steps].sort((a, b) => a - b), steps, 'the steps are not in the order a person meets them')
  // One table says what wins over what, for each kind of thing a layer can change.
  const table = guide.slice(guide.indexOf('## What wins over what'))
  for (const what of ['| Settings |', '| Rules |', '| Prompt files |', '| Character |', '| Sentences |']) assert.ok(table.includes(what), `the table of what wins has no row ${what}`)
  // The README says it right after what it is, with the three commands that show it, before the install steps.
  const readme = read('README.md')
  const first = readme.slice(0, readme.indexOf('## What it needs'))
  for (const typed of ['setup --preset', 'preset list', 'mode focus 2h', 'docs/personalising.md']) assert.ok(first.includes(typed), `the README's first screen does not show ${typed}`)
  // And, before anything else, that it acts without asking, the one guard, and how to have it ask.
  const opening = readme.slice(0, readme.indexOf('**It becomes a different assistant'))
  for (const said of ['without asking', 'outside-text guard', 'preset add careful', 'docs/security.md']) assert.ok(opening.includes(said), `the README's opening does not say ${said}`)
  // The power choice is the guide's first step.
  assert.ok(guide.indexOf('## 1. Choose how much it may do by itself') > 0, 'docs/personalising.md does not start with the power choice')
  assert.ok(read(join('docs', 'README.md')).indexOf('security.md') < read(join('docs', 'README.md')).indexOf('presets.md'), 'docs/README.md does not list how much it may do before the presets')
})
