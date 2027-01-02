// The owner's own edits of config.json and policy.json, recorded in the change log as "by you".
//
// Tuning's change log would be half a story if it only held what came from proposals: the
// owner also edits the files by hand, taps "Always allow", switches the rules mode. So on
// every tick the two files are compared with how they were last seen, and each value that
// changed becomes one entry, with its before and after, that /changes shows and undo can
// put back. Tuning's own writes call markSeen straight after, so they are not counted twice.
// Prompt files are not watched (see docs/tuning.md, "Limits").
//
// A settings file may hold what must never be kept (a key someone pasted into a header, an
// address with a password in it). So how a file was last seen is kept in memory only, never
// in the database, and a value in a place that looks like a key, a secret or an address, or
// in a section a proposal may never touch (tool servers, models, channels, sources), is not
// recorded at all. Nor is a value whose text looks like a secret wherever it sits, such as a
// token pasted into a rule (src/tuning/secrets.ts). Edits made while the assistant was not
// running are not recorded either.

import { existsSync, readFileSync } from 'node:fs'
import type { Assistant } from '../assistant.ts'
import { registerWords, say } from '../words.ts'
import type { Store } from '../store.ts'
import { getIn, leaves, looksSecret, offLimits, same, type Change } from './changes.ts'
import { tuningSettings } from './settings.ts'
import { holdsSecret } from './secrets.ts'
import { recordChange } from './store.ts'

registerWords('tuning', {
  'edit-title': { text: 'Changed {{what}}', note: 'A change the owner made by hand, in the change log. {{what}} is the setting, such as limits.notifyPerDay.' },
})

/** At most this many entries from one look, so a file replaced wholesale does not flood the log. */
const MOST = 50

const watched = (a: Assistant) => [
  { name: 'config.json', path: a.paths.config, kind: 'setting' as const },
  { name: 'policy.json', path: a.paths.policy, kind: 'rule' as const },
]
const text = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '')

/** How each file was last seen, per assistant (by its store), in memory only. */
const lastSeen = new WeakMap<Store, Map<string, string>>()
const seenOf = (a: Assistant) => {
  let seen = lastSeen.get(a.store)
  if (!seen) lastSeen.set(a.store, (seen = new Map()))
  return seen
}

/** Take the files as they are now as seen: called after tuning writes one itself. */
export function markSeen(a: Assistant) {
  for (const f of watched(a)) seenOf(a).set(f.name, text(f.path))
}

/** Whether a value in config.json may be kept in the change log: never one that may hold a secret. Every rule in policy.json may. */
const recordable = (file: string, key: string[]) => file === 'policy.json' || (!looksSecret(key) && (!offLimits(key) || key[0] === 'presets' || key[0] === 'routines'))

function parse(source: string): Record<string, unknown> | undefined {
  if (!source.trim()) return {}
  try {
    const value = JSON.parse(source) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** Every leaf of a settings file by its key, with $schema left out. */
function flat(file: Record<string, unknown>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const [k, v] of Object.entries(file)) if (k !== '$schema') for (const [key] of leaves([k], v)) out.set(JSON.stringify(key), key)
  return out
}

/** Look at both files and record what the owner changed since the last look. */
export function watchOwnEdits(a: Assistant) {
  let recorded = 0
  for (const f of watched(a)) {
    const now = text(f.path)
    const seen = seenOf(a).get(f.name)
    if (seen === now) continue
    seenOf(a).set(f.name, now)
    // The first look only learns how the file is. A file that cannot be read is the settings check's to report.
    if (seen === undefined || !tuningSettings(a.config).recordOwnEdits) continue
    const before = parse(seen)
    const after = parse(now)
    if (!before || !after) continue
    const keys = new Map([...flat(before), ...flat(after)])
    for (const key of keys.values()) {
      const was = getIn(before, key)
      const is = getIn(after, key)
      if ((was.had === is.had && same(was.value, is.value)) || !recordable(f.name, key)) continue
      if (holdsSecret(key.join('.'), a.config) || holdsSecret(was.value, a.config) || holdsSecret(is.value, a.config)) continue
      if (recorded++ >= MOST) break
      const change: Change = { kind: f.kind, file: f.name, path: key.join('.'), before: was.value, after: is.value, edits: [{ key, had: was.had, fileBefore: was.value, hadAfter: is.had, fileAfter: is.value }] }
      recordChange(a.store, a.clock.now(), say(a.paths, 'tuning.edit-title', { what: key.join('.') }), 'you', change)
    }
  }
  if (recorded) a.changed('tuning')
}
