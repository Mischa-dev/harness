// The owner's side of words: seeing every sentence the assistant's own code says, and
// rewording one, from the dashboard or from chat. The catalogue itself is src/words.ts, the
// terminal commands are src/parts/cli-words.ts, and docs/words.md is the owner's guide.
//
//   GET    /api/words          every sentence: the wording in force, the default, where it comes from
//   PUT    /api/words/:key     { text }: reword one in the home's own words.json
//   DELETE /api/words/:key     take the home's wording away, so the preset's or the default applies
//   /words <search>            in chat: the sentences that match, and where each wording comes from
//
// Only the home's own words.json is ever written here. A preset's file is the preset's: the
// home's wording lies over it. The assistant's own tools cannot write any of these files
// (words.json is on the protected list in src/assistant.ts), because a button that says "No"
// and means "Approve" would undo every card.

import type { Assistant } from '../assistant.ts'
import { provide, refuse, registerCommand, registerRoute, type RouteHandler } from '../registry.ts'
import { readHomeWords, registerWords, resetHomeWord, say, setHomeWord, valueProblems, wordingRefusal, wordProblems, wordsOf, type WordInForce } from '../words.ts'

// What "/words" itself says.
registerWords('words', {
  summary: { text: '{{count}} sentences, {{changed}} of them reworded. "/words <search>" shows the ones that match, with where each wording comes from.', note: 'The answer to "/words" with nothing after it.' },
  none: 'No sentence matches "{{search}}".',
  'line-default': { text: '{{key}}: "{{text}}" (the default wording)', note: 'One line per sentence found. {{key}} is its name in words.json.' },
  'line-changed': { text: '{{key}}: "{{text}}" (from {{from}}; the default is "{{default}}")', note: '{{from}} is one of the two sentences below.' },
  'from-home': 'your own words.json',
  'from-preset': { text: 'the preset {{name}}', note: 'Also used for a preset a mode switched on.' },
  more: 'And {{count}} more. Add a word to the search to narrow it.',
  problems: { text: 'The words files have {{count}} problems. The dashboard lists them, and so does "words check" in the terminal.', note: 'Added under the answer when a words.json has a mistake.' },
})

/** Sentences whose key, wording or default has every word of the search in it, in any case. */
export function searchWords(all: WordInForce[], search: string): WordInForce[] {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean)
  return all.filter((w) => {
    const hay = `${w.key}\n${w.text}\n${w.default}`.toLowerCase()
    return terms.every((term) => hay.includes(term))
  })
}

// An extension in the home cannot import src/words.ts by path, so the catalogue is offered by
// name: use('words').registerWords('myext', { ... }), then use('words').say(assistant.paths, 'myext.key').
provide('words', { registerWords, say })

// --- routes -----------------------------------------------------------------------------------------

const view = (assistant: Assistant, key: string) => wordsOf(assistant.paths).find((w) => w.key === key) ?? null

/** GET /api/words?search= */
const listRoute: RouteHandler = ({ assistant, url }) => {
  const all = wordsOf(assistant.paths)
  const search = url.searchParams.get('search') ?? ''
  return { words: search.trim() ? searchWords(all, search) : all, problems: wordProblems(assistant.paths) }
}

/** The home's file as it stands. One that cannot be read is never written over: the owner fixes it first. */
function homeFile(assistant: Assistant): Record<string, unknown> {
  try {
    return readHomeWords(assistant.paths)
  } catch (e) {
    throw refuse(409, e instanceof Error ? e.message : String(e))
  }
}

/** PUT /api/words/:key { text } */
const setRoute: RouteHandler = async ({ assistant, params, body }) => {
  const key = params.key ?? ''
  const { text } = await body()
  const refusal = wordingRefusal(key, text)
  if (refusal) throw refuse(view(assistant, key) ? 400 : 404, refusal)
  homeFile(assistant)
  setHomeWord(assistant.paths, key, text as string)
  assistant.changed('words')
  // A value left out is allowed (it can be meant), and said, because it can also be a slip.
  return { ok: true, word: view(assistant, key), problems: valueProblems(key, text as string) }
}

/** DELETE /api/words/:key */
const resetRoute: RouteHandler = ({ assistant, params }) => {
  const key = params.key ?? ''
  // A line for a sentence that no longer exists can be removed too: that is how a stale one is cleaned up.
  if (!view(assistant, key) && !(key in homeFile(assistant))) throw refuse(404, `There is no sentence called "${key}".`)
  homeFile(assistant)
  const removed = resetHomeWord(assistant.paths, key)
  if (removed) assistant.changed('words')
  return { ok: true, removed, word: view(assistant, key) }
}

registerRoute('GET', '/api/words', listRoute)
registerRoute('PUT', '/api/words/:key', setRoute)
registerRoute('DELETE', '/api/words/:key', resetRoute)

// --- "/words" in chat -------------------------------------------------------------------------------

/** Most lines one answer shows: a chat answer is stored and sent to every channel, so it stays short. */
const SHOWN = 15

registerCommand({
  name: 'words',
  usage: 'words [search]',
  description: 'The sentences the assistant itself says (cards, buttons, notices) that match a word, and where each wording comes from.',
  run: (assistant, args) => {
    const { paths } = assistant
    const all = wordsOf(paths)
    const problems = wordProblems(paths).length
    const tail = problems ? `\n\n${say(paths, 'words.problems', { count: problems })}` : ''
    if (!args.trim()) return say(paths, 'words.summary', { count: all.length, changed: all.filter((w) => w.from).length }) + tail
    const found = searchWords(all, args)
    if (!found.length) return say(paths, 'words.none', { search: args.trim() }) + tail
    const from = (layer: string) => (layer.startsWith('preset ') ? say(paths, 'words.from-preset', { name: layer.slice('preset '.length) }) : say(paths, 'words.from-home'))
    const line = (w: WordInForce) => (w.from ? say(paths, 'words.line-changed', { key: w.key, text: w.text, from: from(w.from), default: w.default }) : say(paths, 'words.line-default', { key: w.key, text: w.text }))
    const lines = found.slice(0, SHOWN).map(line)
    if (found.length > SHOWN) lines.push(say(paths, 'words.more', { count: found.length - SHOWN }))
    return lines.join('\n') + tail
  },
})
