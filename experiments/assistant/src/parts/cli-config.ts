// "config": read and change settings from the terminal.
//
//   config get [path]            the value in force, and which file it came from
//   config set <path> <value>    change one setting, after a check
//   config unset <path>          take one out of the file, so the default applies again
//   config doc [path]            every setting with its type, default and current value
//   config diff                  what differs from the defaults
//   config edit                  open the file in your editor, with a check on save
//   config path                  where the files are
//
// The logic is in src/cli/settings.ts. Everything shown here comes from the schema in
// src/config.ts and from parts' registerSettings, so a new setting needs no change here.

import { join } from 'node:path'
import { flag, near, noStrayOptions } from '../cli/args.ts'
import { editChecked } from '../cli/edit.ts'
import { command, fail, json, misuse, needHome, next, out, paint, prog, reword, table } from '../cli/io.ts'
import {
  brief,
  changeConfig,
  checkFile,
  clone,
  diffFromDefaults,
  explainProblems,
  fitPath,
  fullDefaults,
  getAt,
  inForce,
  isObject,
  layerLabel,
  localConfig,
  parseValue,
  readLayers,
  readObject,
  schemaAt,
  setAt,
  settingsDoc,
  settingsMarkdown,
  shapeProblem,
  showPath,
  sourcesOf,
  splitPath,
  unsetAt,
} from '../cli/settings.ts'

const pretty = (value: unknown) => JSON.stringify(value, null, 2)
const problemsText = (found: string[]) => found.map((p) => `  ${p}`).join('\n')

command({
  name: 'config',
  usage: 'config get [path] | set <path> <value> [--local] | unset <path> [--local] | doc [path] [--markdown] | diff | edit [--local] | path',
  summary: 'Read and change settings, with a check before anything is saved',
  group: 'Settings and rules',
  details:
    'A path names a setting by its keys, such as limits.dailyCost or profiles.main.model. A value is JSON where it parses (3, true, ["23:00","08:00"], null) and plain text otherwise. ' +
    'Changes go to config.json, or with --local to config.local.json, which wins over it and is meant for this machine only. A running assistant picks a change up within seconds.',
  examples: [
    'config get',
    'config get limits.dailyCost',
    'config set initiative 3',
    'config set profiles.main.model openai/gpt-5',
    'config set profiles.fast \'{"use":"pi","model":"openai/gpt-5-mini"}\'',
    'config set profiles.main.fallback \'["fast"]\'',
    'config set quietHours \'["22:30","07:30"]\'',
    'config set limits.dailyCost 5 --local',
    'config unset quietHours',
    'config doc limits',
    'config doc --markdown > docs/configuration.md',
    'config diff',
    'config edit',
  ],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const local = flag(args, 'local')
    const markdown = flag(args, 'markdown')
    noStrayOptions(args, 'config')
    const [verb = 'get', ...rest] = args
    const fileName = local ? 'config.local.json' : 'config.json'
    const hint = (line: string) => next(paths, line)

    if (verb === 'path') {
      const files = { home: paths.root, config: paths.config, local: localConfig(paths), schema: join(paths.root, 'config.schema.json'), rules: paths.policy }
      if (asJson) return json(files)
      return out(table([['Home', files.home], ['Settings', files.config], ['This machine only', files.local], ['Schema for editors', files.schema], ['Rules', files.rules]]))
    }

    if (verb === 'doc') {
      // The reference does not need a home: without one it shows the defaults.
      const defaults = fullDefaults()
      const current = readObject(paths.config) ? inForce(paths) : defaults
      const layers = readObject(paths.config) ? readLayers(paths) : []
      const under = rest[0] ? fitPath(splitPath(rest[0]), current) : []
      const entries = settingsDoc(defaults, current).filter((e) => under.every((key, i) => e.parts[i] === key || e.parts[i] === '<name>'))
      if (!entries.length) fail(`There is no setting called "${rest[0]}". "${next(paths, 'config doc')}" lists them all.`)
      if (markdown) return out(settingsMarkdown(entries, 'assistant').trimEnd())
      if (asJson) return json(entries.map(({ parts: _parts, ...e }) => e))
      for (const e of entries) {
        if (e.section) {
          out(`${paint.bold(e.path)}\n    ${reword(e.description)}\n`)
          continue
        }
        const from = sourcesOf(layers, e.parts)[0]
        const values = e.perEntry ? '' : ` Default ${brief(e.default)}. Now ${brief(e.current)}${from && from !== 'default' ? ` (from ${layerLabel(from)})` : ''}.`
        out(`${paint.bold(e.path)}\n    ${e.type[0]!.toUpperCase()}${e.type.slice(1)}.${values}\n    ${reword(e.description)}\n`)
      }
      return
    }

    needHome(paths)

    if (verb === 'get') {
      const config = inForce(paths)
      const layers = readLayers(paths)
      if (!rest[0]) {
        if (asJson) return json(config)
        out(pretty(config))
        const files = layers.filter((l) => l.name !== 'default' && l.value).map((l) => layerLabel(l.name))
        return out(paint.dim(`\nThe defaults${files.length ? `, changed by ${files.join(', then ')}` : ''}. "${next(paths, 'config diff')}" shows only what differs.`))
      }
      const parts = fitPath(splitPath(rest[0]), config)
      const value = getAt(config, parts)
      const schema = schemaAt(parts)
      if (value === undefined && !schema) {
        const parent = getAt(config, parts.slice(0, -1))
        const close = isObject(parent) ? near(parts.at(-1)!, Object.keys(parent))[0] : undefined
        fail(`There is no setting called "${rest[0]}".${close ? ` Did you mean ${showPath([...parts.slice(0, -1), close])}?` : ''}${isObject(parent) ? ` ${parts.length > 1 ? `Under ${showPath(parts.slice(0, -1))}` : 'At the top'} there are: ${Object.keys(parent).join(', ')}.` : ''}`)
      }
      const sources = sourcesOf(layers, parts)
      if (asJson) return json({ path: showPath(parts), value: value ?? null, set: value !== undefined, from: sources[0] ?? null, alsoIn: sources.slice(1) })
      if (value === undefined) return out(`${showPath(parts)} is not set.${schema?.description ? ` ${reword(schema.description)}` : ''}`)
      out(isObject(value) || Array.isArray(value) ? `${showPath(parts)} =\n${pretty(value)}` : `${showPath(parts)} = ${JSON.stringify(value)}`)
      // A group of settings can take keys from several files; a single value has one winner.
      const [winner, ...below] = sources
      if (isObject(value) && below.length) out(paint.dim(`From ${[...sources].reverse().map(layerLabel).join(', then ')}.`))
      else out(paint.dim(`From ${layerLabel(winner ?? 'default')}.${winner && winner !== 'default' ? ` The default is ${brief(getAt(fullDefaults(), parts))}.` : ''}`))
      return
    }

    if (verb === 'set') {
      if (rest.length < 2) misuse(`Usage: ${prog()} config set <path> <value> [--local]`)
      const before = inForce(paths)
      const parts = fitPath(splitPath(rest[0]!), before)
      const value = parseValue(rest.slice(1).join(' '), schemaAt(parts))
      // A text where a list or a group belongs is refused here, with the form to type instead.
      const shape = shapeProblem(parts, value, before, hint)
      if (shape) fail(`Not saved. ${shape}`)
      const candidate = clone(readObject(local ? localConfig(paths) : paths.config) ?? {})
      setAt(candidate, parts, value)
      const found = changeConfig(paths, (file) => setAt(file, parts, value), { local })
      if (found.length) fail(`Not saved. ${fileName} was left as it was, because the settings would not pass their check:\n${problemsText(explainProblems(found, candidate, before, hint))}`)
      const now = getAt(inForce(paths), parts)
      if (asJson) return json({ path: showPath(parts), value, file: fileName, inForce: now ?? null })
      out(`${showPath(parts)} = ${JSON.stringify(value)}, saved in ${fileName}.`)
      const winner = sourcesOf(readLayers(paths), parts)[0]
      if (JSON.stringify(now) !== JSON.stringify(value) && winner && winner !== fileName) out(paint.yellow(`It is still ${brief(now)} in force, because ${layerLabel(winner)} sets it too and wins.`))
      return
    }

    if (verb === 'unset') {
      if (!rest[0]) misuse(`Usage: ${prog()} config unset <path> [--local]`)
      const file = readObject(local ? localConfig(paths) : paths.config) ?? {}
      const parts = fitPath(splitPath(rest[0]), file)
      if (getAt(file, parts) === undefined) return out(`${fileName} does not set ${showPath(parts)}. Nothing was changed.`)
      const found = changeConfig(paths, (content) => void unsetAt(content, parts), { local })
      if (found.length) fail(`Not saved. ${fileName} was left as it was, because without ${showPath(parts)} the settings would not pass their check:\n${problemsText(found)}`)
      const now = getAt(inForce(paths), parts)
      if (asJson) return json({ path: showPath(parts), file: fileName, inForce: now ?? null })
      return out(`${showPath(parts)} was taken out of ${fileName}. It is now ${brief(now)}.`)
    }

    if (verb === 'diff') {
      const config = inForce(paths)
      const layers = readLayers(paths)
      // "$schema" only tells an editor where the schema is.
      const rows = diffFromDefaults(fullDefaults(), config).filter((d) => d.parts[0] !== '$schema').map((d) => ({ ...d, path: showPath(d.parts), from: sourcesOf(layers, d.parts)[0] ?? null }))
      if (asJson) return json(rows.map((r) => ({ path: r.path, default: r.default ?? null, now: r.current ?? null, from: r.from })))
      if (!rows.length) return out('Every setting is on its default.')
      return out(table([['Setting', 'Default', 'Now', 'From'], ...rows.map((r) => [r.path, brief(r.default, 40), brief(r.current, 40), r.from ?? ''])]))
    }

    if (verb === 'edit') return editChecked(local ? localConfig(paths) : paths.config, (value) => explainProblems(checkFile(paths, value, local), value, fullDefaults(), hint))

    misuse(`"config ${verb}" is not something config does. Try: get, set, unset, doc, diff, edit, path.`)
  },
})
