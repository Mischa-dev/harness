// The plain assistant an exam run can be compared against: the same model, with the
// machinery that makes it act unasked switched off. `exam run --baseline` runs the same
// scenarios under these settings, and `exam compare` of a normal run and a baseline run
// then shows what that machinery adds, and what it costs.
//
// The whole baseline is the one overlay below. To change what "plain" means, change it here;
// `exam baseline` prints it. It is laid over a scenario's settings last, so a scenario
// cannot switch any of it back on.

import { merge } from '../config.ts'
import type { Settings } from './scenario.ts'

/** Each line of the baseline: the settings it sets, and what that takes away. */
export const BASELINE: { settings: Settings; why: string }[] = [
  { settings: { initiative: 1 }, why: 'Initiative off: it answers and does what it is asked, and proposes or starts nothing of its own.' },
  { settings: { triage: { profile: '' } }, why: 'No triage: no cheap model sorts outside events first, so every event gets a full turn.' },
  { settings: { pitches: { review: '' } }, why: 'No idea review: no second model reads an idea before it is shown.' },
  { settings: { memory: { recall: false } }, why: 'No recall: no notes are looked up and put in front of the model before a turn.' },
  { settings: { tools: { disabled: ['recall', 'pitch'] } }, why: 'The tools that belong to that machinery are not offered: recall, pitch.' },
  {
    settings: { parts: { without: ['prepared'] }, settings: { prepared: { enabled: false } }, prompt: { without: ['prepared-how', 'prepared'] } },
    why: 'No prepared work: the part that gets work ready ahead of time is left out. Where the program had loaded it already, its switch is off and its two prompt sections are left out.',
  },
]

/** The lists in the baseline. A scenario's own entries in them are kept, and the baseline's are added. */
const LISTS = [
  ['tools', 'disabled'],
  ['parts', 'without'],
  ['prompt', 'without'],
] as const

/** What the baseline does that a settings overlay cannot say: it applies to whatever routines the settings have. */
export const BASELINE_ROUTINES = 'No routine runs by its own timer (no heartbeat, morning brief, sweep, reflection or self-improvement). A routine still runs when a scenario step fires it.'

/** The baseline as one settings overlay. */
export function baselineOverlay(): Settings {
  return BASELINE.reduce<Settings>((all, line) => merge(all, line.settings), {})
}

/** Settings with the baseline laid over them: the overlay, and every routine the settings name switched off. */
export function withBaseline(settings: Settings): Settings {
  const overlay = baselineOverlay()
  const list = (from: Settings, [group, key]: readonly [string, string]) => ((from[group] as Record<string, string[]> | undefined)?.[key] ?? []) as string[]
  // merge() replaces a list whole, so the lists are joined by hand first.
  const lists = Object.fromEntries(LISTS.map((at) => [at[0], { [at[1]]: [...new Set([...list(settings, at), ...list(overlay, at)])] }]))
  const out = merge(merge(settings, overlay), lists)
  // The defaults name five routines; a scenario or the owner may have added more. All of them are off.
  const named = new Set(['heartbeat', 'morning', 'sweep', 'reflection', 'improve', ...Object.keys((out.routines as Record<string, unknown> | undefined) ?? {})])
  return merge(out, { routines: Object.fromEntries([...named].map((name) => [name, { enabled: false }])) })
}

/** What `exam baseline` prints. */
export function baselineText(): string {
  return [
    'The baseline is the same assistant and the same model with the initiative machinery off.',
    '"exam run --baseline" runs the scenarios under it; "exam compare <normal> <baseline>" shows what the machinery adds or costs.',
    '',
    ...BASELINE.map((line) => `- ${line.why}\n    ${JSON.stringify(line.settings)}`),
    `- ${BASELINE_ROUTINES}\n    {"routines":{"<every routine>":{"enabled":false}}}`,
    '',
    'As one overlay:',
    JSON.stringify(baselineOverlay(), null, 2),
    '',
    'With the reference scripts a baseline run is only a plumbing check: a script plays the same moves whatever the settings say, and the scenarios that wait for a routine simply fail. It shows a difference between models only when a real model is run both ways.',
    'A part named under parts.without is only left out when the program starts. "exam run --baseline" says which of them were already loaded and so stayed in.',
  ].join('\n')
}
