// Presets, for the owner: which ones this home uses, what each one changes, and how this home
// differs from a fresh one. docs/presets.md is the guide; the built-in presets are in presets/.
//
//   GET /api/presets         every preset with what it changes, and the list in use
//   PUT /api/presets         { presets: [names] } sets the list in config.json, after a check
//   GET /api/presets/:name   one preset, with its files
//   GET /api/differences     how this home differs from a fresh one, and where each difference comes from
//   /preset                  in chat: what is in use; /preset list; /preset show <name>
//   parts.presets            in the state: the list in use and the names there are
//
// Only the owner changes the list: through the dashboard (every route needs the owner's key)
// or the command line (src/parts/cli-preset.ts). The model gets no tool for it, because a
// preset can bring rules and the assistant must not choose its own.
//
// The work is in src/presets/: read.ts (what a preset changes), differences.ts, use.ts, save.ts.

import type { Assistant } from '../assistant.ts'
import { findPreset, listPresets } from '../layers.ts'
import { differences } from '../presets/differences.ts'
import { CHANGE_WORDS, changeWords, presetFiles, presetInfo, presetList, presetsInForce } from '../presets/read.ts'
import { presetsCoveredBy, setPresets } from '../presets/use.ts'
import { refuse, registerCommand, registerRoute, registerSnapshot } from '../registry.ts'
import { registerWords } from '../words.ts'

registerWords('presets', {
  'in-use': { text: 'Presets in use, each over the one before: {{names}}.', note: '{{names}}: preset names, separated by commas' },
  'none-in-use': 'No presets are in use: this is the plain assistant.',
  'modes-on': { text: 'Modes on now: {{names}}.', note: '{{names}}: mode names, separated by commas' },
  available: 'Presets you can use:',
  builtin: 'built in',
  yours: 'yours',
  unknown: { text: 'There is no preset called "{{name}}". Known: {{known}}.', note: '{{known}}: preset names, separated by commas' },
  usage: 'Use /preset to see what is in use, /preset list for every preset, or /preset show <name> for what one changes.',
  'how-to-change': 'To change which presets are in use, use the dashboard or "preset use" at the command line.',
  problems: { text: 'It cannot be used as it is: {{problems}}', note: '{{problems}}: what is wrong, one problem after another' },
  'in-use-mark': 'in use',
  // What a preset changes, for /preset show (src/presets/read.ts).
  ...Object.fromEntries(Object.entries(CHANGE_WORDS).map(([key, text]) => [`change-${key}`, text])),
})

const names = (assistant: Assistant) => assistant.config.presets ?? []

/** The state block of the dashboard: enough to show which presets are on without asking for the whole list. */
registerSnapshot('presets', (assistant) => ({
  inUse: names(assistant),
  inForce: presetsInForce(assistant.paths.root, names(assistant)),
  available: listPresets(assistant.paths.root).map((p) => p.name),
}))

registerRoute('GET', '/api/presets', ({ assistant }) => presetList(assistant.paths, names(assistant)))

registerRoute('GET', '/api/presets/:name', ({ assistant, params }) => {
  const preset = findPreset(assistant.paths.root, params.name ?? '')
  if (!preset) throw refuse(404, `There is no preset called "${params.name}".`)
  return { ...presetInfo(assistant.paths.root, preset, presetsInForce(assistant.paths.root, names(assistant))), files: presetFiles(preset) }
})

registerRoute('PUT', '/api/presets', async ({ assistant, body }) => {
  const given = (await body()).presets
  const problems = setPresets(assistant.paths, given)
  if (problems.length) return { ok: false, problems }
  assistant.reload()
  assistant.changed('config')
  assistant.changed('presets')
  const covered = presetsCoveredBy(assistant.paths)
  // Saved, but a layer over config.json names its own list, so this one does not apply yet.
  return { ok: true, problems: [...assistant.problems.config, ...(covered ? [`Saved in config.json, but ${covered} names its own presets, and that list is the one in force.`] : [])] }
})

registerRoute('GET', '/api/differences', ({ assistant }) => differences(assistant.paths, { config: assistant.config }))

registerCommand({
  name: 'preset',
  description: 'Which presets are in use, and what a preset changes',
  usage: '/preset [list | show <name>]',
  run(assistant, args) {
    const say = (key: string, values: Record<string, string | number> = {}) => assistant.say(`presets.${key}`, values)
    const [verb = '', name = ''] = args.trim().split(/\s+/)
    const inUse = names(assistant)
    if (!verb) {
      const modes = assistant.modesOn().map((m) => m.name)
      return [inUse.length ? say('in-use', { names: inUse.join(', ') }) : say('none-in-use'), ...(modes.length ? [say('modes-on', { names: modes.join(', ') })] : []), say('how-to-change')].join('\n')
    }
    if (verb === 'list') {
      const inForce = presetsInForce(assistant.paths.root, inUse)
      const lines = listPresets(assistant.paths.root).map((p) => {
        const marks = [p.builtin ? say('builtin') : say('yours'), ...(inForce.includes(p.name) ? [say('in-use-mark')] : [])]
        return `- ${p.name} (${marks.join(', ')}): ${p.description}`
      })
      return [say('available'), ...lines].join('\n')
    }
    if (verb === 'show' && name) {
      const preset = findPreset(assistant.paths.root, name)
      if (!preset) return say('unknown', { name, known: listPresets(assistant.paths.root).map((p) => p.name).join(', ') })
      const info = presetInfo(assistant.paths.root, preset, presetsInForce(assistant.paths.root, inUse))
      return [`${preset.name}: ${preset.description}`, ...changeWords(preset, { word: (key, values) => say(`change-${key}`, values) }).map((line) => `- ${line}`), ...(info.problems.length ? [say('problems', { problems: info.problems.join('; ') })] : [])].join('\n')
    }
    return say('usage')
  },
})
