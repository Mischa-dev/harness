// How much the assistant may do by itself, as one choice a person makes: full power (the
// default), full power without the outside-text guard, careful, or locked down.
//
// The choice is not a setting of its own. It is read from, and written to, the places that
// decide it: the presets "careful" and "locked-down" (a preset that extends one of them, such
// as "family", counts too), the rules mode in policy.json, and the guard's single rule value
// `afterOutside` in policy.json. `setup` writes it, `doctor` reports it, and both say the same
// thing about it because both use this file.
//
// To add a level: add it to LEVELS with its line, say in levelOf how to recognise it, and in
// presetsFor and policyFor how to write it.

import { loadPolicy, type Policy } from '../config.ts'
import type { Paths } from '../home.ts'
import { resolvePresets } from '../layers.ts'
import type { Obj } from './settings.ts'

export type Power = 'full' | 'no-guard' | 'careful' | 'locked-down'

/** The levels in the order setup offers them, each with the one honest line it shows. */
export const LEVELS: { id: Power; label: string; line: string }[] = [
  {
    id: 'full',
    label: 'Full power (the default)',
    line: 'It runs commands, changes files, uses the network and your accounts, and sends messages without asking. After it reads text someone else wrote (an email, a web page, a webhook), anything with an effect beyond its own folders asks you first, for the rest of that turn.',
  },
  {
    id: 'no-guard',
    label: 'Full power, without the outside-text guard',
    line: 'The same, and it also acts without asking after reading other people\'s text. Anyone who can put text in front of it (an email to you, a page it reads) could then steer your machine. Only for a machine and accounts with nothing to lose.',
  },
  {
    id: 'careful',
    label: 'Careful',
    line: 'It asks before every command with an effect, every write outside its own folders, every message it sends, every push and every delete, until you allow that kind of thing. Safer, and you will answer many cards.',
  },
  {
    id: 'locked-down',
    label: 'Locked down',
    line: 'Careful, and no network at all, outside text never reaches its memory, and an approval expires within the hour. For a shared machine or a first look.',
  },
]

/** The presets that carry a level, strictest first. */
const LEVEL_PRESETS = ['locked-down', 'careful'] as const

/** "careful", "3", "locked", "no guard": what a person typed, as a level. undefined when it is none. */
export function parsePower(text: string): Power | undefined {
  const word = text.trim().toLowerCase().replace(/[\s_]+/g, '-')
  if (/^\d$/.test(word)) return LEVELS[+word - 1]?.id
  if (['full', 'full-power', 'default', 'trusted'].includes(word)) return 'full'
  if (['no-guard', 'unguarded', 'full-no-guard', 'full-power-no-guard', 'without-guard'].includes(word)) return 'no-guard'
  if (word === 'careful') return 'careful'
  if (['locked-down', 'locked', 'lockdown'].includes(word)) return 'locked-down'
  return undefined
}

export type PowerState = {
  level: Power
  /** Where the level comes from, in words: "the default", "the preset \"family\"", "policy.json". */
  from: string
  /** The outside-text guard is on: after outside text, effects ask. */
  guard: boolean
}

/**
 * The level in force for these presets and these rules. A careful mode wins over the guard
 * being off, because careful already asks before every effect.
 */
export function levelOf(root: string, presets: string[], policy: Policy): PowerState {
  const stack = resolvePresets(root, presets).stack
  const guard = policy.afterOutside !== 'allow'
  // The preset named in the list that brought the level in, so "family" is named rather than the "careful" it builds on.
  const bringer = (level: string) => {
    const named = presets.find((name) => resolvePresets(root, [name]).stack.some((p) => p.name === level))
    return named ? `the preset "${named}"` : `the preset "${level}"`
  }
  if (stack.some((p) => p.name === 'locked-down')) return { level: 'locked-down', from: bringer('locked-down'), guard }
  if (policy.mode === 'careful') {
    const preset = [...stack].reverse().find((p) => p.policy.mode === 'careful')
    return { level: 'careful', from: preset ? bringer(preset.name) : 'policy.json', guard }
  }
  if (!guard) return { level: 'no-guard', from: 'policy.json (afterOutside "allow")', guard }
  return { level: 'full', from: 'the default', guard }
}

/** The level in force in a home. Throws a ConfigError when the rules do not load, as loadPolicy does. */
export const powerOf = (paths: Paths, presets: string[]): PowerState => levelOf(paths.root, presets, loadPolicy(paths))

/** The label of a level, for a line of output. */
export const labelOf = (level: Power) => LEVELS.find((l) => l.id === level)!.label.replace(' (the default)', '')

/**
 * The presets list for a level: the presets that carry a level are taken out of the list, and
 * the one the level needs is put first, so the character named after it lies over it. A preset
 * that builds on "careful" (such as "family") stays, and keeps asking whatever the level.
 */
export function presetsFor(root: string, level: Power, presets: string[]): string[] {
  const rest = presets.filter((name) => !(LEVEL_PRESETS as readonly string[]).includes(name))
  if (level !== 'careful' && level !== 'locked-down') return rest
  // A character that already builds on the level's preset needs it no second time.
  return resolvePresets(root, rest).stack.some((p) => p.name === level) ? rest : [level, ...rest]
}

/** The change to policy.json for a level: the level decides the mode and the guard, so policy.json says nothing about either unless the guard is off. */
export function policyFor(level: Power, file: Obj): void {
  delete file.mode
  if (level === 'no-guard') file.afterOutside = 'allow'
  else delete file.afterOutside
}
