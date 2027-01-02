// "words": see and change the sentences the assistant's own code says, from the terminal.
//
//   words list [search]                        every sentence, the wording in force, and where it comes from
//   words set <key> <text>                     reword one in the home's words.json
//   words reset <key>                          take the home's wording away again
//   words check                                what is wrong with the words files, through every layer
//   words export [--missing] [--from <preset>] a words.json to translate, on standard output
//   words import <file>                        take a translated file into the home's words.json
//
// Everything here works on the files, so the assistant does not have to be running, and a
// running one says the new wording from its next sentence on. The logic is in src/words.ts;
// this file only reads the command and prints. docs/words.md is the guide.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { flag, noStrayOptions, option } from '../cli/args.ts'
import { command, fail, json, misuse, needHome, next, oneLine, out, paint, prog, table } from '../cli/io.ts'
import type { Paths } from '../home.ts'
import { homeWordsFile, importWords, resetHomeWord, setHomeWord, valueProblems, wordProblems, wordsOf, wordsTemplate, type WordInForce } from '../words.ts'
import { searchWords } from './words.ts'

const problemsText = (found: string[]) => found.map((p) => `  ${p}`).join('\n')

/** Sentences an extension in the home registers are only known once the assistant has loaded it, which the terminal does not do. */
const hasExtensions = (paths: Paths) => existsSync(paths.extensions) && readdirSync(paths.extensions).some((file) => /\.(ts|mjs|js)$/.test(file))

const origin = (word: WordInForce) => (!word.from ? 'default' : word.from === 'home' ? 'your words.json' : word.from)

command({
  name: 'words',
  usage: 'words list [search] [--changed] | set <key> <text> | reset <key> | check | export [--missing] [--from <preset>] | import <file>',
  summary: 'See and reword the sentences the assistant itself says: cards, buttons, notices',
  group: 'Settings and rules',
  details:
    'These are the sentences its own code writes, without the model: a card\'s title, a button, the line after a press. What the model is told is in the prompt files instead. ' +
    'A key names one sentence, such as telegram.approved, and {{name}} in a sentence is a value filled in when it is said: keep those as they are. ' +
    '"set" and "import" write the words.json in your home, which wins over any preset. "export" prints every sentence as this home says it; with --from, as that preset says it; with --missing, only the sentences not reworded yet (in that preset, or in this home) with their default wording, ready to translate. ' +
    '"import" takes nothing in when one line cannot be used, and skips lines that still have the default wording. ' +
    'Sentences that an extension in your home adds are known only while the assistant runs: reword those on the dashboard.',
  examples: [
    'words list',
    'words list approve',
    'words list --changed',
    'words set telegram.approved "Fine. On it."',
    'words reset telegram.approved',
    'words check',
    'words export > words.json',
    'words export --missing --from lang-es > todo.json',
    'words import words.json',
  ],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const changed = flag(args, 'changed')
    const missing = flag(args, 'missing')
    const from = option(args, 'from')
    noStrayOptions(args, 'words')
    const [verb = 'list', ...rest] = args
    needHome(paths)

    if (verb === 'list') {
      const all = wordsOf(paths)
      const search = rest.join(' ')
      const found = (search.trim() ? searchWords(all, search) : all).filter((w) => !changed || w.from)
      if (asJson) return json(found)
      if (!found.length) return out(search.trim() ? `No sentence matches "${search.trim()}".` : changed ? 'No sentence is reworded: every one has its default wording.' : 'No sentences are registered.')
      out(table([['Sentence', 'Says', 'From'], ...found.map((w) => [w.key, oneLine(w.text, 90), w.from ? origin(w) : paint.dim('default')])]))
      return out(paint.dim(`\n${found.length} of ${all.length} sentences, ${all.filter((w) => w.from).length} reworded. Reword one with: ${next(paths, 'words set <key> <text>')}`))
    }

    if (verb === 'set') {
      const [key, ...words] = rest
      if (!key || !words.length) misuse(`Usage: ${prog()} words set <key> <text>`)
      const text = words.join(' ')
      try {
        setHomeWord(paths, key, text)
      } catch (e) {
        fail(`Not saved. ${e instanceof Error ? e.message : String(e)}`)
      }
      const now = wordsOf(paths).find((w) => w.key === key)!
      const warnings = valueProblems(key, text)
      if (asJson) return json({ key, text, file: homeWordsFile(paths), inForce: now.text, problems: warnings })
      out(`${key} now says "${text}". Saved in ${homeWordsFile(paths)}.`)
      for (const line of warnings) out(paint.yellow(`Check this: ${line}.`))
      return
    }

    if (verb === 'reset') {
      const [key] = rest
      if (!key) misuse(`Usage: ${prog()} words reset <key>`)
      let removed = false
      try {
        removed = resetHomeWord(paths, key)
      } catch (e) {
        fail(`Nothing was changed. ${e instanceof Error ? e.message : String(e)}`)
      }
      const now = wordsOf(paths).find((w) => w.key === key)
      if (asJson) return json({ key, removed, inForce: now?.text ?? null, from: now ? origin(now) : null })
      if (!removed) return out(`Your words.json does not reword ${key}. Nothing was changed.`)
      return out(now ? `${key} is back to "${now.text}" (${now.from ? `from ${origin(now)}` : 'the default wording'}).` : `${key} was taken out of your words.json.`)
    }

    if (verb === 'check') {
      const found = wordProblems(paths)
      const all = wordsOf(paths)
      if (asJson) return json({ ok: !found.length, problems: found, sentences: all.length, reworded: all.filter((w) => w.from).length })
      if (!found.length) return out(`The words files are in order: ${all.length} sentences, ${all.filter((w) => w.from).length} reworded.`)
      const note = found.some((line) => line.includes('is not a sentence the assistant has')) && hasExtensions(paths) ? '\nA sentence that an extension in your home adds is only known while the assistant runs, so one named here may be fine.' : ''
      fail(`${found.length === 1 ? 'One problem' : `${found.length} problems`} with the words files:\n${problemsText(found)}${note}`)
    }

    if (verb === 'export') {
      let template: Record<string, string>
      try {
        template = wordsTemplate(paths, { missing, from })
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e))
      }
      // Always JSON: this is a file to save, translate and import.
      return json(template)
    }

    if (verb === 'import') {
      const [file] = rest
      if (!file) misuse(`Usage: ${prog()} words import <file>`)
      let value: unknown
      try {
        value = JSON.parse(readFileSync(file, 'utf8'))
      } catch (e) {
        fail(`${file} could not be read as JSON: ${e instanceof Error ? e.message : String(e)}`)
      }
      let result: ReturnType<typeof importWords>
      try {
        result = importWords(paths, value)
      } catch (e) {
        fail(`Nothing was taken in. ${e instanceof Error ? e.message : String(e)}`)
      }
      if (asJson) json(result)
      if (result.problems.length) fail(asJson ? '' : `Nothing was taken in, because ${result.problems.length === 1 ? 'one line' : `${result.problems.length} lines`} cannot be used:\n${problemsText(result.problems)}`)
      if (asJson) return
      out(`${result.set.length} ${result.set.length === 1 ? 'sentence' : 'sentences'} reworded in ${homeWordsFile(paths)}.${result.same.length ? ` ${result.same.length} still had the default wording and were left out.` : ''}`)
      for (const line of result.warnings) out(paint.yellow(`Check this: ${line}.`))
      return
    }

    misuse(`"words ${verb}" is not something words does. Try: list, set, reset, check, export, import.`)
  },
})
