// "map": where to change what. Every setting, prompt file, part, tool, command, prompt
// section, hook and route there is, read from the schema, the prompts folder and the
// registry (src/cli/map.ts), and a search over the whole page docs/map.md.
//
//   map                    the generated lists, as text
//   map <words>            the rows of docs/map.md that mention every word ("map quiet hours")
//   map --markdown         the generated lists as markdown
//   map --write            in the checkout: refresh docs/map.md and docs/configuration.md
//
// The page has a hand-written half (what an owner wants to change, and the exact place) and
// a generated half. A test fails when the committed page differs from what this produces.

import { existsSync, readFileSync } from 'node:fs'
import { flag, noStrayOptions } from '../cli/args.ts'
import { command, fail, json, next, out, paint } from '../cli/io.ts'
import { generatedMap, MAP_FILE, mapRows, withGenerated, writeGenerated } from '../cli/map.ts'

/** Markdown as a terminal shows it: no backticks, no link syntax. */
const plain = (text: string) => text.replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')

command({
  name: 'map',
  usage: 'map [words] | map --markdown | map --write',
  summary: 'Where to change what: find the setting, prompt file, rule or plug point for a thing',
  group: 'Settings and rules',
  details:
    'Give a word or two and it lists the rows of docs/map.md that mention them all: the thing you want to change, and the exact place (a setting\'s path, a prompt file, a rule, a plug point). ' +
    'Without words it prints the lists that are generated from the code: every setting, prompt file, part, tool, command, prompt section, hook and route. ' +
    '--markdown prints those lists as they stand in docs/map.md. --write refreshes docs/map.md and docs/configuration.md in the checkout, which is what to run after adding a setting, a tool or a part.',
  examples: ['map quiet hours', 'map model', 'map sandbox', 'map prompt', 'map', 'map --markdown', 'map --write'],
  run({ paths, args }) {
    const asJson = flag(args, 'json')
    const markdown = flag(args, 'markdown')
    const write = flag(args, 'write')
    noStrayOptions(args, 'map')
    if (write) {
      const changed = writeGenerated()
      return out(changed.length ? `Refreshed:\n${changed.map((f) => `  ${f}`).join('\n')}` : 'docs/map.md and docs/configuration.md are already current.')
    }
    const generated = generatedMap()
    if (markdown) return out(generated.trimEnd())
    // The whole page, with the generated half as it is right now, so a search never reads a stale list.
    const page = existsSync(MAP_FILE) ? withGenerated(readFileSync(MAP_FILE, 'utf8'), generated) : generated
    const words = args.map((w) => w.toLowerCase())
    const rows = mapRows(page).filter((row) => words.every((w) => plain(row.cells.join(' ')).toLowerCase().includes(w)))
    if (asJson) return json(rows)
    if (words.length && !rows.length) fail(`Nothing in the map mentions "${args.join(' ')}". Try one word, or read the page: ${MAP_FILE}`)
    // Without words: only the generated lists, which is what cannot be read off the page's first half.
    const shown = words.length ? rows : mapRows(generated)
    let section = ''
    for (const row of shown) {
      if (row.section !== section) out(`${section ? '\n' : ''}${paint.bold(plain((section = row.section)))}`)
      const [first, ...rest] = row.cells.map(plain)
      out(`  ${paint.cyan(first ?? '')}${rest.filter(Boolean).map((c) => `\n      ${c}`).join('')}`)
    }
    if (words.length) out(paint.dim(`\nThe whole page: ${MAP_FILE}\nA setting in full: ${next(paths, 'config doc <setting>')}`))
  },
})
