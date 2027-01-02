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
//
// The second half of this file is for the owner's side (the routes and commands in
// src/parts/words.ts and src/parts/cli-words.ts): changing the home's own words.json, checking
// a rewording against the default, and writing a file to translate. docs/words.md is the guide.

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomic, type Paths } from './home.ts'
import { allLayered, resolvePresets } from './layers.ts'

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

/** One line of one words.json. Every layer's lines are kept, so a mistake in a preset shows even while the home's own wording hides it. */
type Entry = { key: string; text: string; from: string; file: string }
type Loaded = { stamp: string; over: Map<string, { text: string; from: string }>; entries: Entry[]; unreadable: string[] }
const loaded = new Map<string, Loaded>()

function load(root: string): Loaded {
  const files = allLayered(root, 'words.json')
  // Read again only when a file changed, appeared or went: an edit applies to the very next sentence.
  const stamp = files
    .map((f) => {
      const s = statSync(f.file, { throwIfNoEntry: false })
      return `${f.file}:${s?.mtimeMs ?? 0}:${s?.size ?? 0}`
    })
    .join('|')
  const known = loaded.get(root)
  if (known?.stamp === stamp) return known
  const over = new Map<string, { text: string; from: string }>()
  const entries: Entry[] = []
  const unreadable: string[] = []
  for (const { file, from } of files) {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('must be a JSON object of "key": "sentence"')
      for (const [key, text] of Object.entries(value)) {
        if (key === '$schema') continue
        if (typeof text !== 'string') unreadable.push(`${file}: "${key}" must be text`)
        else {
          over.set(key, { text, from })
          entries.push({ key, text, from, file })
        }
      }
    } catch (e) {
      // A words file that cannot be read changes nothing: the wording below it stays.
      unreadable.push(`${file}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const out = { stamp, over, entries, unreadable }
  loaded.set(root, out)
  return out
}

const rootOf = (where: Paths | string) => (typeof where === 'string' ? where : where.root)

const VALUE = /\{\{(\w+)\}\}/g

/** The sentence in force for a home, with its values filled in. An unknown key is a mistake in the code and throws. */
export function say(where: Paths | string, key: string, values: Record<string, string | number> = {}): string {
  const word = words.get(key)
  if (!word) throw Error(`No sentence is registered as "${key}". Register it with registerWords.`)
  const text = load(rootOf(where)).over.get(key)?.text ?? word.text
  return text.replace(VALUE, (all, name: string) => (name in values ? String(values[name]) : all))
}

export type WordInForce = Word & { default: string; from?: string }

/** Every sentence as this home says it: the wording in force, the default, and which layer changed it ("home", "preset x"). */
export function wordsOf(where: Paths | string): WordInForce[] {
  const { over } = load(rootOf(where))
  return wordList().map((w) => ({ ...w, default: w.text, text: over.get(w.key)?.text ?? w.text, ...(over.has(w.key) ? { from: over.get(w.key)!.from } : {}) }))
}

// --- checking a rewording ---------------------------------------------------------------------------
// A sentence's values are part of what it says: "{{count}} waiting" without {{count}} still
// reads fine and is wrong. Nothing fails when a rewording loses one, so the check names it.

/** The values a sentence fills in, each once, in the order they appear. */
export const valuesIn = (text: string): string[] => [...new Set([...text.matchAll(VALUE)].map((m) => m[1]!))]

/**
 * How a rewording differs from the default in the values it uses. `dropped`: the default
 * fills them in and this wording leaves them out. `invented`: this wording names them and
 * nothing fills them in, so the owner would see the braces. Both empty for an unknown key.
 */
export function checkValues(key: string, text: string): { dropped: string[]; invented: string[] } {
  const word = words.get(key)
  if (!word) return { dropped: [], invented: [] }
  const mine = valuesIn(text)
  const theirs = valuesIn(word.text)
  return { dropped: theirs.filter((v) => !mine.includes(v)), invented: mine.filter((v) => !theirs.includes(v)) }
}

const braces = (names: string[]) => names.map((n) => `{{${n}}}`).join(' and ')

/** The same check as lines for a person: one for what was left out, one for what nothing fills in. */
export function valueProblems(key: string, text: string): string[] {
  const { dropped, invented } = checkValues(key, text)
  return [
    ...(dropped.length ? [`"${key}" leaves out ${braces(dropped)}, which the default wording fills in`] : []),
    ...(invented.length ? [`"${key}" uses ${braces(invented)}, which nothing fills in for this sentence, so it would be shown as written`] : []),
  ]
}

/**
 * What is wrong with this home's words files, through every layer: files that cannot be
 * read, keys that name no sentence, and rewordings that drop or invent a {{value}}.
 * Worked out when asked, so a sentence a part registered a moment ago counts.
 */
export function wordProblems(where: Paths | string): string[] {
  const { unreadable, entries } = load(rootOf(where))
  const found = [...unreadable]
  for (const e of entries) if (!words.has(e.key)) found.push(`${e.file} names "${e.key}", which is not a sentence the assistant has`)
  for (const e of entries) for (const line of valueProblems(e.key, e.text)) found.push(`${e.file}: ${line}`)
  return found
}

// --- the home's own words.json ----------------------------------------------------------------------
// The owner's rewordings live in <home>/words.json. Everything that changes it goes through
// changeHomeWords, so the file is replaced whole (never half written), the other entries are
// kept, and a file with a mistake in it is never written over.

export const homeWordsFile = (where: Paths | string) => join(rootOf(where), 'words.json')

/** The home's own words.json as it stands, or {} when there is none. Throws, without changing anything, when the file is there and cannot be read. */
export function readHomeWords(where: Paths | string): Record<string, unknown> {
  const file = homeWordsFile(where)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw Error(`${file} cannot be read: ${e instanceof Error ? e.message : String(e)}`)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (e) {
    throw Error(`${file} is not valid JSON (${e instanceof Error ? e.message : String(e)}). Fix or remove it first. Nothing was changed.`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`${file} must be a JSON object of "key": "sentence". Fix or remove it first. Nothing was changed.`)
  return value as Record<string, unknown>
}

/** Change the home's own words.json: read it, apply the change, write it back whole. */
export function changeHomeWords(where: Paths | string, change: (file: Record<string, unknown>) => void) {
  const value = readHomeWords(where)
  change(value)
  writeAtomic(homeWordsFile(where), JSON.stringify(value, null, 2) + '\n')
  // Two writes in the same millisecond would look like no change to the reader above.
  loaded.delete(rootOf(where))
}

/** Why this text cannot be the wording of this sentence, or undefined when it can. A dropped value does not stop it: valueProblems names that. */
export function wordingRefusal(key: string, text: unknown): string | undefined {
  if (!words.has(key)) return `There is no sentence called "${key}".`
  if (typeof text !== 'string' || !text.trim()) return `Give the new wording of "${key}" as text. To go back to the default, reset it instead.`
  const { invented } = checkValues(key, text)
  if (invented.length) {
    const known = valuesIn(words.get(key)!.text)
    return `"${key}" has no value called ${braces(invented)}, so it would be shown as written. ${known.length ? `Its values are ${braces(known)}.` : 'This sentence has no values.'}`
  }
  return undefined
}

/** Reword one sentence for this home. Throws with the reason when the wording cannot be used. */
export function setHomeWord(where: Paths | string, key: string, text: string) {
  const refusal = wordingRefusal(key, text)
  if (refusal) throw Error(refusal)
  changeHomeWords(where, (file) => void (file[key] = text))
}

/** Take the home's own wording of a sentence away, so the preset's or the default applies again. False when the home had none. */
export function resetHomeWord(where: Paths | string, key: string): boolean {
  if (!(key in readHomeWords(where))) return false
  changeHomeWords(where, (file) => void delete file[key])
  return true
}

// --- a file to translate, and taking one in ---------------------------------------------------------

/** What a preset rewords, with the presets it extends under it. Throws when there is no such preset or its file cannot be read. */
export function presetWords(where: Paths | string, name: string): Record<string, string> {
  const { stack, problems } = resolvePresets(rootOf(where), [name])
  if (problems.length || !stack.length) throw Error(problems[0] ?? `There is no preset called "${name}".`)
  const out: Record<string, string> = {}
  for (const preset of stack) {
    const file = join(preset.dir, 'words.json')
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue
    let value: unknown
    try {
      value = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      throw Error(`${file} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
    }
    for (const [key, text] of Object.entries((value ?? {}) as Record<string, unknown>)) if (key !== '$schema' && typeof text === 'string') out[key] = text
  }
  return out
}

/**
 * A words.json with every sentence, ready to translate or to pass on: each as this home says
 * it (the default where nothing rewords it), or with `from`, as that preset says it. `missing`
 * keeps only the sentences that have no rewording yet, with their default wording: in that
 * preset, or without `from`, anywhere in this home's layers.
 */
export function wordsTemplate(where: Paths | string, options: { missing?: boolean; from?: string } = {}): Record<string, string> {
  const reworded = options.from !== undefined ? presetWords(where, options.from) : Object.fromEntries([...load(rootOf(where)).over].map(([key, w]) => [key, w.text]))
  const out: Record<string, string> = {}
  for (const word of wordList()) {
    if (!options.missing) out[word.key] = reworded[word.key] ?? word.text
    else if (!(word.key in reworded)) out[word.key] = word.text
  }
  return out
}

export type Imported = {
  /** The sentences whose wording was written to the home's words.json. */
  set: string[]
  /** Lines that still had the default wording: left out, so a later change to the default still arrives. */
  same: string[]
  /** Why nothing was written. Empty when the file was taken in. */
  problems: string[]
  /** Rewordings that were taken in and leave out a value the default fills in. */
  warnings: string[]
}

/**
 * Take a translated words.json into the home's own. All or nothing: one line that cannot be
 * used (an unknown key, a value that is not text, a {{value}} nothing fills in) and the
 * home's file stays as it was. Lines equal to the default wording are skipped.
 */
export function importWords(where: Paths | string, value: unknown): Imported {
  const result: Imported = { set: [], same: [], problems: [], warnings: [] }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    result.problems.push('The file must be a JSON object of "key": "sentence".')
    return result
  }
  const take: [string, string][] = []
  for (const [key, text] of Object.entries(value)) {
    if (key === '$schema') continue
    const refusal = wordingRefusal(key, text)
    if (refusal) result.problems.push(refusal)
    else if (text === words.get(key)!.text) result.same.push(key)
    else {
      take.push([key, text as string])
      result.warnings.push(...valueProblems(key, text as string))
    }
  }
  if (result.problems.length) {
    result.warnings = []
    return result
  }
  if (take.length) changeHomeWords(where, (file) => void Object.assign(file, Object.fromEntries(take)))
  result.set = take.map(([key]) => key)
  return result
}
