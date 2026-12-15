// The generated half of "where to change what" (docs/map.md): every setting, built-in preset,
// prompt file, part, tool, command, prompt section, hook, wake, channel kind, service and route,
// read from the schema, the presets and prompts folders and the registry, so the page cannot
// fall behind the code.
//
// generatedMap() returns that half as markdown. "map --write" puts it between the two marker
// lines in docs/map.md and refreshes docs/configuration.md; a test fails when the committed
// pages differ from what this produces. The hand-written half of docs/map.md (the table that
// starts from what an owner wants to change) is above the markers and is never touched.
//
// To describe a new prompt file or hook here, add a line to PROMPTS or HOOKS below. Everything
// else is picked up by itself.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Assistant } from '../assistant.ts'
import { defaultConfig } from '../config.ts'
import { builtinPrompts, initHome, resolvePaths } from '../home.ts'
import { listPresets } from '../layers.ts'
import { buildTools, channelKindNames, cliList, commandList, engineNames, hookList, providedNames, routeList, sectionList, wakeKinds } from '../registry.ts'
import { toolContext } from './extensions.ts'
import { browserDeps } from '../browser/session.ts'
import { reword } from './io.ts'
import { changeSentence } from './presets.ts'
import { fullDefaults, settingsDoc, settingsMarkdown } from './settings.ts'

export const checkout = fileURLToPath(new URL('../../', import.meta.url))
export const MAP_FILE = join(checkout, 'docs', 'map.md')
export const SETTINGS_FILE = join(checkout, 'docs', 'configuration.md')
export const BEGIN = '<!-- generated: everything below this line comes from "assistant map --write". Do not edit it by hand. -->'
export const END = '<!-- end of the generated part -->'

const COMMON = '`{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`'
const ROUTINE = `${COMMON}, and \`{{day}}\`, \`{{today}}\` (today's conversation and activity), \`{{taste}}\` (how past ideas were judged), \`{{area}}\` (the area whose turn it is)`

/** What each prompt file is for, and the placeholders it may use. A file not listed here is described by the part that owns it. */
const PROMPTS: Record<string, { use: string; placeholders?: string }> = {
  'system.md': { use: 'How it behaves in general: the core of the system prompt, every turn.', placeholders: `${COMMON}, and \`{{initiative}}\` (the words for the current level)` },
  'initiative.md': { use: 'What each initiative level means, one "## 1" to "## 4" section each. The section for the level in force is put into system.md.', placeholders: COMMON },
  'SOUL.md': { use: 'The starting text of the home\'s `SOUL.md` (its character). Copied once at setup: edit `SOUL.md` in the home.' },
  'USER.md': { use: 'The starting text of `state/USER.md` (what it knows about you). Copied once at setup.' },
  'MEMORY.md': { use: 'The starting text of `state/MEMORY.md` (facts for every session). Copied once at setup.' },
  'first-run.md': { use: 'Added to your very first message, so it introduces itself and asks what it needs to know.', placeholders: COMMON },
  'heartbeat.md': { use: 'The `heartbeat` routine: look at what is due.', placeholders: ROUTINE },
  'morning.md': { use: 'The `morning` routine: the morning brief.', placeholders: ROUTINE },
  'sweep.md': { use: 'The `sweep` routine: find work worth doing that nobody asked for.', placeholders: ROUTINE },
  'reflection.md': { use: 'The `reflection` routine: tidy memory and write the handoff note in the evening.', placeholders: ROUTINE },
  'improve.md': { use: 'The `improve` routine: look at how it works and propose changes to itself.', placeholders: ROUTINE },
  'triage.md': { use: 'What the cheap triage model is told when a source or a hook brings something: ACT or IGNORE. Used when `triage.profile` is set.' },
  'source.md': { use: 'What it is told when a source has something new. One source can name its own file with `sources.<name>.prompt`.', placeholders: '`{{source}}`, `{{kind}}`, `{{count}}`, `{{note}}`, `{{items}}`, `{{owner}}`, `{{name}}`' },
  'pitch-review.md': { use: 'What the reviewer of ideas is told. Used when `pitches.review` names a profile.' },
  'second-opinion.md': { use: 'What the second model is told by the `second_opinion` tool. Used when `secondOpinion.profile` is set.' },
  'prepared.md': { use: 'Added to the system prompt by the prepared-work part: when to get something ready before you ask, and how.' },
  'prepared-brief.md': { use: 'The line a routine is given about prepared work that waits: a "## brief" section for the morning brief, a "## digest" section for the others.' },
  'prepared-do.md': { use: 'What it is told when you press "do it" on something it prepared.' },
  'handoff-accepted.md': { use: 'What it is told when you accept a request another person of the household passed over.' },
  'judge.md': { use: 'What the exam\'s judge is told when a scenario asks for a judgement in words (docs/exam.md).' },
}

/** What each hook is, for the list of moments code can run at. */
const HOOKS: Record<string, string> = {
  start: 'Once, when the assistant starts.',
  stop: 'Once, when it stops.',
  tick: 'Every few seconds. Anything on a timer lives here.',
  'turn:before': 'Before a turn runs. May add to what the model is told.',
  'turn:after': 'After a turn, whether it worked or not.',
  message: 'Every message stored in the conversation.',
  request: 'A last look at the request before it goes to the engine.',
}

const cell = (text: string) => text.replaceAll('|', '\\|').replace(/\s+/g, ' ').trim()
const firstSentence = (text: string) => /^.*?[.!?](?=\s|$)/s.exec(text.replace(/\s+/g, ' ').trim())?.[0] ?? text.replace(/\s+/g, ' ').trim()
const tableOf = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n')

/** The comment that opens a source file, as one line: what the file says it is. */
function headerOf(file: string): string {
  const lines: string[] = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.startsWith('//')) break
    const text = line.replace(/^\/\/ ?/, '')
    // The first paragraph says what the file is. What follows a blank comment line is detail.
    if (!text.trim() && lines.length) break
    lines.push(text)
  }
  return firstSentence(lines.join(' '))
}

/** The assistant's own tools with defaults, and the ones that only exist once a setting is on. */
function toolRows(): string[][] {
  const root = mkdtempSync(join(tmpdir(), 'assistant-map-'))
  const rows = new Map<string, string[]>()
  // The browser tools exist only where Playwright is installed. The page must not depend on this machine, so
  // the first pass acts as if it were missing and the second as if it were found.
  const locate = browserDeps.locate
  try {
    // Twice: as a new home has it, then with the settings that switch optional tools on.
    for (const [over, note] of [[{}, ''], [{ search: { provider: 'duckduckgo' }, secondOpinion: { profile: 'main' } }, ' Only offered once its setting is on.']] as const) {
      browserDeps.locate = note ? () => 'playwright' : () => undefined
      const paths = resolvePaths(join(root, note ? 'on' : 'plain'))
      initHome(paths, { name: 'Assistant', owner: 'the owner', timezone: 'UTC', ...over })
      const assistant = new Assistant({ paths })
      try {
        for (const tool of buildTools(toolContext(assistant))) if (!rows.has(tool.name)) rows.set(tool.name, [`\`${tool.name}\``, `${firstSentence(tool.description)}${note}`])
      } finally {
        assistant.store.close()
      }
    }
  } finally {
    browserDeps.locate = locate
    rmSync(root, { recursive: true, force: true })
  }
  return [...rows.values()]
}

/** The presets that ship in the checkout, read with a home that has none of its own. */
function builtinPresetRows(): string[][] {
  const root = mkdtempSync(join(tmpdir(), 'assistant-map-'))
  try {
    return listPresets(root).map((p) => [`\`${p.name}\``, p.problems.length ? `Cannot be used: ${p.problems.join('; ')}` : p.description || 'No description.', `${p.extends.length ? `Builds on ${p.extends.map((e) => `\`${e}\``).join(', ')}. ` : ''}${p.problems.length ? '' : changeSentence(p)}`])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** The placeholders a prompt file uses, read from the file, for the files this page has no hand-written list for. */
const namedIn = (file: string) => [...new Set(readFileSync(join(builtinPrompts, file), 'utf8').match(/\{\{\w+\}\}/g) ?? [])].map((p) => `\`${p}\``).join(', ')

/** The generated half of docs/map.md, as markdown. The same on every machine. */
export function generatedMap(): string {
  const defaults = fullDefaults()
  const settings = settingsDoc(defaults, defaults).filter((e) => !e.section)
  const routines = defaultConfig().routines
  const prompts = readdirSync(builtinPrompts).filter((f) => f.endsWith('.md')).sort()
  const parts = readdirSync(join(checkout, 'src', 'parts')).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts')).sort()
  const used = (file: string) => Object.entries(routines).filter(([, r]) => r.prompt === file).map(([name]) => name)
  const out = [
    '## Every setting',
    '',
    'By its path, as `assistant config get`, `config set` and `config doc` name it. `<name>` stands for the name of an entry, such as a profile or a routine. Types and defaults are in [configuration.md](configuration.md).',
    '',
    tableOf(['Setting', 'What it does'], settings.map((e) => [`\`${e.path}\``, reword(e.description, 'assistant')])),
    '',
    '## Every built-in preset',
    '',
    'Presets in the checkout\'s `presets/` folder. Name the ones to use in `presets` (`assistant setup --preset <names>`); each lies over the one before, and the home\'s own files lie over all of them. A folder of the same name in the home\'s `presets/` is used in place of a built-in one. [personalising.md](personalising.md) explains them.',
    '',
    tableOf(['Preset', 'What it is', 'What it changes'], builtinPresetRows()),
    '',
    '## Every prompt file',
    '',
    'The built-in files are in `prompts/` in the checkout. To change one, put a file of the same name in the home\'s `prompts/` folder: the home\'s copy wins, and it is read fresh for every turn. `assistant prompt --routine <name>` prints a routine\'s file with its placeholders filled in.',
    '',
    tableOf(['File', 'What it is for', 'Placeholders it may use'], prompts.map((f) => [`\`${f}\``, PROMPTS[f]?.use ?? `Used by the part it is named after: see that part's page in [the index](README.md).${used(f).length ? ` The \`${used(f).join('`, `')}\` routine.` : ''}`, PROMPTS[f]?.placeholders ?? namedIn(f)])),
    '',
    '## Every part',
    '',
    'An add-on part is one file in `src/parts/`. Leave one out by its name: `assistant config set parts.without \'["sandbox"]\'`. The assistant then starts without it, and its settings, tools, commands and routes are gone with it.',
    '',
    tableOf(['Part', 'What it is'], parts.map((f) => [`\`${f.slice(0, -3)}\``, headerOf(join(checkout, 'src', 'parts', f))])),
    '',
    '## Every tool of its own',
    '',
    'These are the tools the assistant itself gives the model, beside the engine\'s shell and file tools and the tools of connected servers. Switch one off everywhere with `tools.disabled`, or for one lane with `lanes.<name>.withoutTools`.',
    '',
    tableOf(['Tool', 'What it does'], toolRows()),
    '',
    '## Every chat command',
    '',
    'Typed as a message, from any channel. They are answered by code, with no model call.',
    '',
    tableOf(['Command', 'What it does'], commandList().map((c) => [`\`/${c.usage ?? c.name}\``, c.description])),
    '',
    '## Every terminal command',
    '',
    tableOf(['Command', 'What it does'], cliList().map((c) => [`\`assistant ${c.name}\``, c.summary])),
    '',
    '## Every prompt section',
    '',
    'The system prompt and the state block are built from these, lowest order first. Leave one out with `prompt.without`.',
    '',
    tableOf(['Where', 'Order', 'Section'], sectionList().map((s) => [s.where, String(s.order), `\`${s.name}\``])),
    '',
    '## Every hook',
    '',
    'Moments at which code of a part or an extension runs (`registerHook`). The number is how many are registered by the parts that ship with it.',
    '',
    tableOf(['Hook', 'When', 'Registered'], hookList().map((h) => [`\`${h.name}\``, HOOKS[h.name] ?? '', String(h.count)])),
    '',
    '## What can wake it, how it reaches you, what runs the model',
    '',
    tableOf(['What', 'The ones there are'], [
      ['Kinds of event that start a turn (`registerWake`)', wakeKinds().map((k) => `\`${k}\``).join(', ')],
      ['Kinds of channel (`registerChannelKind`)', channelKindNames().map((k) => `\`${k}\``).join(', ')],
      ['Engines (`registerEngine`)', engineNames().map((k) => `\`${k}\``).join(', ')],
    ]),
    '',
    '## Every service parts offer',
    '',
    'Functions a part offers by name with `provide`, for other parts and extensions to pick up with `use` ([extending.md](extending.md)). A name is missing here when the part that offers it is left out.',
    '',
    tableOf(['Name'], providedNames().sort().map((n) => [`\`${n}\``])),
    '',
    '## Every route',
    '',
    'The HTTP API behind the dashboard and the terminal commands. Everything under `/api/` needs the dashboard key.',
    '',
    '```',
    ...routeList().map((r) => `${r.method.padEnd(6)} ${r.pattern}`),
    '```',
  ]
  return out.join('\n') + '\n'
}

/** docs/map.md with its generated half replaced. The hand-written half above the marker is kept as it is. */
export function withGenerated(page: string, generated: string): string {
  const from = page.indexOf(BEGIN)
  const to = page.indexOf(END)
  if (from < 0 || to < from) throw Error(`docs/map.md has lost its marker lines. It needs "${BEGIN}" and, after it, "${END}".`)
  return `${page.slice(0, from + BEGIN.length)}\n\n${generated}\n${page.slice(to)}`
}

/** The settings reference as it should be committed. */
export const generatedSettings = () => settingsMarkdown(settingsDoc(fullDefaults(), fullDefaults()), 'assistant')

/** Refresh both generated pages in the checkout. Returns the files that changed. */
export function writeGenerated(): string[] {
  const changed: string[] = []
  const put = (file: string, text: string) => {
    if (existsSync(file) && readFileSync(file, 'utf8') === text) return
    writeFileSync(file, text)
    changed.push(file)
  }
  put(MAP_FILE, withGenerated(readFileSync(MAP_FILE, 'utf8'), generatedMap()))
  put(SETTINGS_FILE, generatedSettings())
  return changed
}

/** One row of a table in docs/map.md, with the heading it stands under. */
export type MapRow = { section: string; cells: string[] }

/** Every table row of the map, hand-written and generated, for searching from the terminal. */
export function mapRows(page: string): MapRow[] {
  const rows: MapRow[] = []
  let section = ''
  const dashes = (line: string | undefined) => !!line && /^\|[-| :]+\|$/.test(line)
  const lines = page.split('\n')
  lines.forEach((line, i) => {
    const heading = /^#{2,3} (.+)$/.exec(line)
    if (heading) section = heading[1]!
    // The line above a line of dashes names the columns: not a row.
    if (!line.startsWith('|') || dashes(line) || dashes(lines[i + 1])) return
    rows.push({ section, cells: line.slice(1, line.lastIndexOf('|')).split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|')) })
  })
  return rows
}
