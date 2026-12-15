// Changing which presets a home uses. Only the owner does this, from the dashboard (PUT
// /api/presets) or the command line ("preset use", "preset add", "preset remove"). The model
// has no tool for it: a preset can bring rules, and the assistant must not pick its own.
//
// The list lives in config.json ("presets"). It is checked the way it will be loaded (with
// config.local.json and ASSISTANT_CONFIG over it) before anything is written, so a list
// that would break the settings is refused with the reason and the file stays as it was.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { updateConfigFile, type Paths } from '../home.ts'
import { listPresets } from '../layers.ts'

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/

/** What is wrong with a list of names before it is even tried: not a list, a name that is not a name, one nobody has. */
export function namesProblems(root: string, names: unknown): string[] {
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) return ['presets must be a list of preset names']
  const known = listPresets(root).map((p) => p.name)
  const bad = (names as string[]).filter((n) => !NAME.test(n))
  if (bad.length) return [`${bad.map((n) => JSON.stringify(n)).join(', ')} ${bad.length === 1 ? 'is not a preset name' : 'are not preset names'}. A name is lowercase letters, digits and "-"`]
  const unknown = (names as string[]).filter((n) => !known.includes(n))
  if (unknown.length) return [`there is no preset called ${unknown.map((n) => `"${n}"`).join(', ')}. ${known.length ? `Known: ${known.join(', ')}` : 'None are installed'}`]
  return []
}

/**
 * The layer over config.json that names presets too, and so decides the list in force, or
 * undefined. A list in config.json changes nothing while one of these names its own.
 */
export function presetsCoveredBy(paths: Paths): string | undefined {
  const names = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value) && 'presets' in value
  try {
    if (process.env.ASSISTANT_CONFIG && names(JSON.parse(process.env.ASSISTANT_CONFIG))) return 'ASSISTANT_CONFIG'
  } catch {
    // Loading the settings reports a broken ASSISTANT_CONFIG.
  }
  try {
    if (names(JSON.parse(readFileSync(join(paths.root, 'config.local.json'), 'utf8')))) return 'config.local.json'
  } catch {
    // No file, or one loading reports.
  }
  return undefined
}

/**
 * Make `names` the home's list of presets, in that order (the later wins). A name given twice
 * is kept once, at its first place. Returns the problems; an empty list means config.json was written.
 */
export function setPresets(paths: Paths, names: unknown): string[] {
  const found = namesProblems(paths.root, names)
  if (found.length) return found
  const list = [...new Set(names as string[])]
  return updateConfigFile(paths, (file) => {
    if (list.length) file.presets = list
    else delete file.presets
  })
}
