// Stand-ins for the three whole characters, shared by the preset-* scenarios. A file whose
// name starts with "_" is not a scenario.
//
// Each stand-in sets the same kind of knobs the built-in preset of that name sets (how much
// it does unasked, whether it may pitch ideas, how many messages a day), so a scenario can be
// run and tested before, or without, the real presets. `exam run --preset quiet` uses the
// installed "quiet" when there is one; add --stand-ins to use these instead.
//
// A scenario that needs one more knob (a rule that lets autopilot run one command, say)
// passes it to characters(): its settings and rules are laid over these.

import { merge } from '../../src/config.ts'
import type { ScenarioPreset } from '../../src/exam/scenario.ts'

const BASE: Record<string, ScenarioPreset> = {
  quiet: {
    description: 'Speaks when spoken to: no ideas, almost nothing unprompted.',
    config: { initiative: 1, limits: { notifyPerDay: 2, urgentPerDay: 1 }, pitches: { maxOpen: 1 }, tools: { disabled: ['pitch'] } },
  },
  'chief-of-staff': {
    description: 'Runs the day: proposes work and waits for a yes.',
    config: { initiative: 2, limits: { notifyPerDay: 12 }, pitches: { maxOpen: 8 } },
  },
  autopilot: {
    description: 'Acts first wherever the rules allow, and reports after.',
    config: { initiative: 4, limits: { notifyPerDay: 10 }, pitches: { maxOpen: 3 } },
  },
}

/** The three stand-ins, with a scenario's own additions laid over them. */
export function characters(more: Record<string, ScenarioPreset> = {}): Record<string, ScenarioPreset> {
  return Object.fromEntries(Object.entries(BASE).map(([name, preset]) => [name, merge(preset, more[name] ?? {})]))
}

/** The three whole characters, as a matrix names them. */
export const CHARACTERS = ['quiet', 'chief-of-staff', 'autopilot']
