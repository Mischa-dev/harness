// "preset": choose, inspect, check, make and share presets from the terminal.
//
//   preset list                     every preset there is, and which are in use
//   preset show <name>              what one changes, in words (--files: its files whole)
//   preset use <name>...            make these the presets in use, in this order ("none" for none)
//   preset add <name>               put one on top of the list
//   preset remove <name>            take one out of the list
//   preset check [name]             what is wrong with one, or with all of them
//   preset diff                     how this home differs from a fresh one, and where each difference comes from
//   preset new <name>               an empty preset in the home's presets/ folder, ready to fill in
//   preset save <name>              this home's own setup as a preset, to hand to someone else
//
// A preset is a folder (src/layers.ts, docs/presets.md). The work is in src/presets/; this
// file reads the words typed and says what happened. Changing the list writes config.json,
// after the same check the dashboard runs, and a running assistant picks it up by itself.

import { join } from 'node:path'
import { flag, near, noStrayOptions, option } from '../cli/args.ts'
import { command, fail, json, misuse, needHome, next, out, paint, table } from '../cli/io.ts'
import { loadConfig } from '../config.ts'
import { findPreset, listPresets, type Preset } from '../layers.ts'
import { differences } from '../presets/differences.ts'
import { changeWords, presetFiles, presetInfo, presetProblems, presetsInForce, namedInFile } from '../presets/read.ts'
import { savePreset, scaffoldPreset } from '../presets/save.ts'
import { presetsCoveredBy, setPresets } from '../presets/use.ts'
import type { Paths } from '../home.ts'

/** What a person types for "no preset at all". */
const NONE = /^(none|plain)$/i

/** Names as typed, with commas or spaces between them. */
const typedNames = (words: string[]) => words.flatMap((w) => w.split(',')).map((w) => w.trim()).filter(Boolean)

/** The preset by name, or a stop that names the closest ones there are. */
function presetOrStop(paths: Paths, name: string | undefined, verb: string): Preset {
  if (!name) misuse(`Name the preset: ${next(paths, `preset ${verb} <name>`)}. "${next(paths, 'preset list')}" shows them.`)
  const found = findPreset(paths.root, name)
  if (found) return found
  const all = listPresets(paths.root).map((p) => p.name)
  const close = near(name, all)
  fail(`There is no preset called "${name}".${close.length ? ` Did you mean ${close.map((n) => `"${n}"`).join(' or ')}?` : ''} There are: ${all.join(', ') || 'none'}.`)
}

/** Write a new list, or stop with why it cannot be used. Then say what is in use now. */
function changeList(paths: Paths, list: string[], what: string) {
  const problems = setPresets(paths, list)
  if (problems.length) fail(`Not saved. config.json was left as it was, because the settings would not pass their check with ${list.length ? `the presets ${list.join(', ')}` : 'no presets'}:\n${problems.map((p) => `  ${p}`).join('\n')}`)
  out(what)
  out(list.length ? `In use now, each over the one before: ${list.join(', ')}. Your own settings, prompts and SOUL.md still win over all of them.` : 'No presets are in use now: this is the plain assistant.')
  const covered = presetsCoveredBy(paths)
  if (covered) out(paint.yellow(`But ${covered} names its own presets, and that list is the one in force until you take it out of there.`))
  out(paint.dim(`A running assistant picks this up within seconds. "${next(paths, 'preset diff')}" shows what is different now.`))
}

const show = (value: unknown) => (value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value))
const cut = (text: string, most = 48) => (text.length > most ? `${text.slice(0, most - 1)}…` : text)

command({
  name: 'preset',
  usage: 'preset list | show <name> [--files] | use <name>... | add <name> | remove <name> | check [name] | diff | new <name> | save <name> [--to <folder>] [--description <text>]',
  summary: 'Choose, inspect, check, make and share presets: whole characters and small changes that stack',
  group: 'Settings and rules',
  details:
    'A preset is a folder of settings, rules, prompts, a character (SOUL.md) and wording that reshapes the assistant. A home uses a list of them, each over the one before, and its own files win over all of them. ' +
    'Built-in presets ship in the presets/ folder of the checkout; your own go in presets/ in the home, and one of yours wins over a built-in one of the same name. docs/presets.md has the whole story.',
  examples: ['preset list', 'preset show chief-of-staff', 'preset use chief-of-staff short-answers', 'preset add everyday-modes', 'preset remove short-answers', 'preset use none', 'preset check', 'preset diff', 'preset new my-coach', 'preset save my-setup --to ~/shared'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const files = flag(args, 'files')
    const to = option(args, 'to')
    const description = option(args, 'description')
    noStrayOptions(args, 'preset')
    const [verb = 'list', ...rest] = args
    const inFile = () => namedInFile(paths)

    if (verb === 'list') {
      const inUse = inFile()
      const inForce = presetsInForce(paths.root, inUse)
      const all = listPresets(paths.root)
      if (asJson) return json({ inUse, presets: all.map((p) => presetInfo(paths.root, p, inForce)) })
      if (!all.length) return out('No presets are installed.')
      out(table(all.map((p) => [inForce.includes(p.name) ? paint.green('*') : ' ', p.name, p.builtin ? 'built in' : 'yours', p.problems.length ? paint.red('broken') : '', cut(p.description, 90)])))
      out(paint.dim(`\n${inUse.length ? `* in use: ${inUse.join(', ')}` : 'None in use.'} "${next(paths, 'preset show <name>')}" says what one changes.`))
      return
    }

    if (verb === 'show') {
      const preset = presetOrStop(paths, rest[0], 'show')
      const info = presetInfo(paths.root, preset, presetsInForce(paths.root, inFile()))
      if (asJson) return json({ ...info, ...(files ? { files: presetFiles(preset) } : {}) })
      out(`${paint.bold(preset.name)} (${preset.builtin ? 'built in' : `yours, in ${preset.dir}`})${info.inUse ? paint.green(', in use') : ''}`)
      out(preset.description || 'No description.')
      out()
      for (const line of changeWords(preset, { full: true })) out(`  ${line}`)
      if (info.problems.length) out(paint.red(`\nIt cannot be used as it is:\n${info.problems.map((p) => `  ${p}`).join('\n')}`))
      if (files) for (const f of presetFiles(preset)) out(`\n${paint.bold(f.path)}\n${f.text.trimEnd()}`)
      if (!info.inUse) out(paint.dim(`\nTo use it: ${next(paths, `preset add ${preset.name}`)}`))
      return
    }

    if (verb === 'check') {
      const which = rest[0] ? [presetOrStop(paths, rest[0], 'check')] : listPresets(paths.root)
      const found = which.map((p) => ({ name: p.name, problems: presetProblems(paths.root, p) }))
      if (asJson) return json(found)
      for (const { name, problems } of found) out(problems.length ? paint.red(`${name}: ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}\n${problems.map((p) => `  ${p}`).join('\n')}`) : `${name}: fine`)
      if (found.some((f) => f.problems.length)) fail('')
      return
    }

    needHome(paths)

    if (verb === 'use') {
      const typed = typedNames(rest)
      if (!typed.length) misuse(`Name the presets to use, in order: ${next(paths, 'preset use <name> [<name>...]')}, or "none" for none.`)
      const list = typed.every((n) => NONE.test(n)) ? [] : typed
      return changeList(paths, list, list.length ? 'Saved.' : 'Saved: no presets.')
    }

    if (verb === 'add') {
      const preset = presetOrStop(paths, rest[0], 'add')
      const list = inFile()
      if (list.includes(preset.name)) return out(`"${preset.name}" is already in use. Nothing was changed.`)
      return changeList(paths, [...list, preset.name], `Added "${preset.name}" on top.`)
    }

    if (verb === 'remove') {
      if (!rest[0]) misuse(`Name the preset: ${next(paths, 'preset remove <name>')}`)
      const list = inFile()
      if (!list.includes(rest[0])) return out(`"${rest[0]}" is not in the list in config.json${list.length ? ` (${list.join(', ')})` : ''}. Nothing was changed.`)
      return changeList(paths, list.filter((n) => n !== rest[0]), `Took "${rest[0]}" out.`)
    }

    if (verb === 'diff') {
      const found = differences(paths, { config: loadConfig(paths), modes: [] })
      if (asJson) return json(found)
      out(found.presets.length ? `Presets in force: ${found.presets.join(', ')}.` : 'No presets in force.')
      if (found.settings.length) out(`\n${table([['Setting', 'Default', 'Now', 'From'], ...found.settings.map((s) => [s.path, cut(show(s.default), 30), cut(show(s.value), 30), s.from])])}`)
      const rules = [...found.policy.map((p) => [p.path, show(p.value), p.from]), ...found.rules.map((r) => [r.list, `${r.removed ? 'without ' : ''}${r.rule}`, r.from])]
      if (rules.length) out(`\n${table([['Rules', 'Rule', 'From'], ...rules])}`)
      if (found.prompts.length) out(`\n${table([['Prompt', 'From'], ...found.prompts.map((p) => [p.name, p.from])])}`)
      if (found.words.length) out(`\n${found.words.length} reworded ${found.words.length === 1 ? 'sentence' : 'sentences'}, from ${[...new Set(found.words.map((w) => w.from))].join(', ')}.`)
      out(`\nCharacter (SOUL.md): ${found.soul.from}.`)
      out(paint.dim('Modes are shown as off here: a running assistant knows which are on, and the dashboard shows them.'))
      return
    }

    if (verb === 'new') {
      if (!rest[0]) misuse(`Name the new preset: ${next(paths, 'preset new <name>')}`)
      const made = scaffoldPreset(paths, rest[0])
      if (made.problem) fail(made.problem)
      out(`Made ${made.dir}`)
      out(`Fill in ${join(made.dir, 'preset.json')} (the lines under "//" say what goes where), and put prompt files in ${join(made.dir, 'prompts')}.`)
      out(`Then: ${next(paths, `preset check ${rest[0]}`)}, and ${next(paths, `preset add ${rest[0]}`)}`)
      return
    }

    if (verb === 'save') {
      if (!rest[0]) misuse(`Name the new preset: ${next(paths, 'preset save <name>')}`)
      const saved = savePreset(paths, rest[0], { to, description })
      if (saved.problem) fail(saved.problem)
      if (asJson) return json(saved)
      out(`Saved this home's own setup as the preset "${rest[0]}" in ${saved.dir}`)
      out(`  ${saved.wrote.join(', ')}`)
      out(`\nLeft out:\n${saved.left.map((l) => `  ${l}`).join('\n')}`)
      if (saved.problems.length) out(paint.red(`\nIt does not pass its check yet:\n${saved.problems.map((p) => `  ${p}`).join('\n')}`))
      out(paint.dim(`\nTo hand it over: copy the folder into the other home's presets/ folder. There, "preset add ${rest[0]}" puts it to use.`))
      return
    }

    misuse(`"preset ${verb}" is not something preset does. Try: list, show, use, add, remove, check, diff, new, save.`)
  },
})
