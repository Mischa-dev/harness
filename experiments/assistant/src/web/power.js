// How much it does by itself, kept apart from the drawing: the four levels a person picks from,
// which one is in force, and exactly what picking one writes (the list of presets and the rules
// file). Pure functions with no browser API, so test/dashboard.test.ts checks them under Node.
// The tab that draws them is yours-power.js; the small mark in the top bar is in app.js.
// The ids are the same as the command line's (src/cli/power.ts).
//
// The levels are built on what already exists, never on a switch of their own:
//   full         the rules in "trusted" mode, the outside-text guard off (what a new home has)
//   guarded      the same, with the outside-text guard on (and outside content asks before it reaches memory)
//   careful      the built-in "careful" preset in the list of presets
//   locked-down  the built-in "locked-down" preset (which brings careful with it)
// The guard is a setting of the rules file. Its name is the core's to choose, so it is found in
// the rules schema (guardSetting) rather than written here; a version without it always had the
// guard on, so it offers no "full".

import { change, choices, equal, get, kindOf } from './schema.js'

/** The presets that make it careful. Picking a level takes these out of the list and puts back the one it needs. */
export const CAREFUL_PRESETS = ['careful', 'locked-down']

export const LEVELS = [
  {
    id: 'full',
    label: 'Full power',
    short: 'Full power',
    brief: 'Does what you would do, with no cards at all, also after reading text someone else wrote.',
    says: 'It does what you would do yourself, with no approval cards at all: runs commands, changes files, installs, pushes, sends mail and messages, and changes its own setup. That includes right after it reads text someone else wrote (a mail, a web page, a webhook), so anyone who can put text in front of it could steer what it does. All of it shows under What it did on Now, with Undo where a change can be undone: that is how you see and reverse it.',
  },
  {
    id: 'guarded',
    label: 'Full power, with the outside-text guard',
    short: 'Guard on',
    brief: 'Does what you would do, without asking, except right after reading text someone else wrote.',
    says: 'The same, with one guard: after it reads text someone else wrote (a mail, a web page, a webhook), anything with an effect beyond its own folders, and any write to its memory, asks you first for the rest of that turn. A stranger\'s text cannot steer it, and you answer a card now and then.',
  },
  {
    id: 'careful',
    label: 'Careful',
    short: 'Careful',
    brief: 'Commands and changes outside its own folders wait for your yes.',
    says: 'Commands and changes outside its own folders wait for your yes on a card, until a rule allows them. It is slower, and you answer more cards. This is the careful preset.',
  },
  {
    id: 'locked-down',
    label: 'Locked down',
    short: 'Locked down',
    brief: 'Mostly answers and proposes. No network, and a yes is good for a short while only.',
    says: 'Careful to the extreme: it mostly answers and proposes, has no network, nothing it reads from outside can reach its memory, and a yes is only good for a short while. This is the locked-down preset.',
  },
]
export const levelOf = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[0]

/**
 * The setting of the rules file that switches the outside-text guard, found in the rules schema:
 * a setting whose name says "outside" (at the top, or inside an "outside" group) that takes
 * "ask" and "allow", or a yes/no. Returns { path, on, off } or null when this version has none.
 * The list "outside" (which tools count as outside) and the memory rule are not it.
 */
export function guardSetting(schema) {
  const props = schema?.properties ?? {}
  const nested = props.outside?.properties ?? {}
  const candidates = [...Object.entries(props).filter(([key]) => key !== 'outside' && /outside/i.test(key)).map(([key, s]) => [[key], s]), ...Object.entries(nested).map(([key, s]) => [['outside', key], s])]
  for (const [path, s] of candidates) {
    if (/memory/i.test(path.at(-1)) || !s || typeof s !== 'object') continue
    const kind = kindOf(s)
    if (kind === 'choice') {
      const values = choices(s)
      if (values.includes('ask') && values.includes('allow')) return { path, on: 'ask', off: 'allow' }
    }
    if (kind === 'boolean') {
      // "outsideGuard: true" keeps it on; "allowAfterOutside: true" switches it off.
      const reversed = /allow|skip|ignore|off|without/i.test(path.at(-1))
      return { path, on: !reversed, off: reversed }
    }
  }
  return null
}

export const guardOff = (policy, guard) => !!guard && equal(get(policy ?? {}, guard.path), guard.off)

/** Which level is in force, from the rules in force and the presets in use (with what they extend). */
export function powerLevel({ policy, inUse = [], guard = null }) {
  if (inUse.includes('locked-down')) return 'locked-down'
  if (policy?.mode === 'careful') return 'careful'
  if (guardOff(policy, guard)) return 'full'
  return 'guarded'
}

/** The presets in a list that bring careful with them through what they extend (family extends careful, say). */
export function bringsCareful(names, extendsOf = {}) {
  const reaches = (name, seen = new Set()) => {
    if (seen.has(name)) return false
    seen.add(name)
    return (extendsOf[name] ?? []).some((parent) => CAREFUL_PRESETS.includes(parent) || reaches(parent, seen))
  }
  return names.filter((name) => !CAREFUL_PRESETS.includes(name) && reaches(name))
}

/**
 * What picking a level writes. `file` is the home's rules file as it is (policy.json), `defaults`
 * the rules a fresh home has, `presets` the home's list, `installed` the preset names there are.
 * Returns { presets, file, kept }: the new list, the new rules file, and the presets in the list
 * that still bring careful with them (the page says so; they are the owner's to remove).
 *
 * The rules mode is left to the preset for careful and locked down (a preset's single values
 * lie under the home's own file, so the file must not say "trusted"), and is "trusted" for full
 * power. Without a careful preset in this version, careful writes the mode itself. The guard is
 * on only for "guarded", which also asks before outside content reaches memory (taintedMemory
 * "ask"), as src/cli/power.ts writes it; a memory rule of "deny" is the owner's and stays.
 */
export function planPower(level, { file = {}, defaults = {}, presets = [], installed = [], guard = null, extendsOf = {} }) {
  const next = JSON.parse(JSON.stringify(file ?? {}))
  let list = presets.filter((name) => !CAREFUL_PRESETS.includes(name))
  const careful = level === 'careful' || level === 'locked-down'
  if (level === 'locked-down') list = [...list, 'locked-down']
  if (level === 'careful' && installed.includes('careful')) list = [...list, 'careful']
  if (level === 'careful' && !installed.includes('careful')) next.mode = 'careful'
  else if (careful) delete next.mode
  else change(next, defaults, ['mode'], 'trusted')
  if (guard) {
    change(next, defaults, guard.path, level === 'guarded' ? guard.on : guard.off)
    if (level === 'guarded' && next.taintedMemory !== 'deny') change(next, defaults, ['taintedMemory'], 'ask')
    else if (next.taintedMemory === 'ask' || (careful && next.taintedMemory === 'allow')) delete next.taintedMemory
  }
  return { presets: list, file: next, kept: careful ? [] : bringsCareful(list, extendsOf) }
}
