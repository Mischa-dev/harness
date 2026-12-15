// Words: the sentences the assistant's own code says to the owner (a card's title, a button,
// "Approved. It goes ahead now.", the line after a restart), kept where they can be changed.
//
// What the model is told lives in prompt files. This is the other half: text that code writes
// without the model. Each part registers its sentences with their default wording; a home or
// a preset replaces any of them in a words.json, so the assistant can speak another language,
// or in another manner, without a line of code changing.
//
//   registerWords('approvals', { approved: 'Approved. It goes ahead now.', waiting: '{{count}} waiting for your answer.' })
//   say(paths, 'approvals.approved')                    -> the sentence in force for that home
//   say(paths, 'approvals.waiting', { count: 3 })
//
//   words.json   { "approvals.approved": "Goedgekeurd. Het gaat nu door." }
//
// words.json is looked for in every layer (src/layers.ts) and merged: a mode's presets win
// over the home's own file, which wins over the home's presets, which win over the defaults.
// To see every sentence there is: wordList(). To add one: registerWords in the part that says it.

import { readFileSync, statSync } from 'node:fs'
import type { Paths } from './home.ts'
import { allLayered } from './layers.ts'

export type Word = { key: string; part: string; text: string; note?: string }

const words = new Map<string, Word>()

/**
 * A part's sentences, by a short key. `{{name}}` marks a value filled in when it is said.
 * Give `{ text, note }` where a translator needs to know what a value is or where the line shows.
 */
export function registerWords(part: string, entries: Record<string, string | { text: string; note?: string }>) {
  for (const [short, entry] of Object.entries(entries)) {
    const key = `${part}.${short}`
    words.set(key, typeof entry === 'string' ? { key, part, text: entry } : { key, part, text: entry.text, note: entry.note })
  }
}

/** Every sentence that can be changed, with its default wording. */
export const wordList = (): Word[] => [...words.values()].sort((a, b) => a.key.localeCompare(b.key))

type Loaded = { stamp: string; over: Map<string, { text: string; from: string }>; problems: string[] }
const loaded = new Map<string, Loaded>()

function load(root: string): Loaded {
  const files = allLayered(root, 'words.json')
  // Read again only when a file changed, appeared or went: an edit applies to the very next sentence.
  const stamp = files.map((f) => `${f.file}:${statSync(f.file, { throwIfNoEntry: false })?.mtimeMs ?? 0}`).join('|')
  const known = loaded.get(root)
  if (known?.stamp === stamp) return known
  const over = new Map<string, { text: string; from: string }>()
  const problems: string[] = []
  for (const { file, from } of files) {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('must be a JSON object of "key": "sentence"')
      for (const [key, text] of Object.entries(value)) {
        if (key === '$schema') continue
        if (typeof text !== 'string') problems.push(`${file}: "${key}" must be text`)
        else over.set(key, { text, from })
      }
    } catch (e) {
      // A words file that cannot be read changes nothing: the wording below it stays.
      problems.push(`${file}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  for (const key of over.keys()) if (!words.has(key)) problems.push(`words.json names "${key}", which is not a sentence the assistant has`)
  const out = { stamp, over, problems }
  loaded.set(root, out)
  return out
}

const rootOf = (where: Paths | string) => (typeof where === 'string' ? where : where.root)

/** The sentence in force for a home, with its values filled in. An unknown key is a mistake in the code and throws. */
export function say(where: Paths | string, key: string, values: Record<string, string | number> = {}): string {
  const word = words.get(key)
  if (!word) throw Error(`No sentence is registered as "${key}". Register it with registerWords.`)
  const text = load(rootOf(where)).over.get(key)?.text ?? word.text
  return text.replace(/\{\{(\w+)\}\}/g, (all, name: string) => (name in values ? String(values[name]) : all))
}

/** Every sentence as this home says it: the wording in force, the default, and which layer changed it ("home", "preset x"). */
export function wordsOf(where: Paths | string): (Word & { default: string; from?: string })[] {
  const { over } = load(rootOf(where))
  return wordList().map((w) => ({ ...w, default: w.text, text: over.get(w.key)?.text ?? w.text, ...(over.has(w.key) ? { from: over.get(w.key)!.from } : {}) }))
}

/** What is wrong with this home's words files: unreadable ones, and keys that name no sentence. */
export const wordProblems = (where: Paths | string): string[] => load(rootOf(where)).problems
