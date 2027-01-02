// Areas: the parts of the owner's life or work the assistant looks after, one file each in
// the home's areas/ folder. The owner writes them; the assistant can read them and cannot
// change them. An area says where the work lives and what "good" means there:
//
//   ---
//   paths: ~/code/my-app, ~/notes/my-app      folders that belong to this area
//   write: true                               it may change files there without asking
//   initiative: 3                             how much it does unasked here (default: the global setting)
//   ---
//   What this is, where it is going, what matters now, what to leave alone, and how
//   finished work should reach you (a note, a branch, a pull request, just do it).
//
// Everything below the front matter is direction, in the owner's own words.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Paths } from './home.ts'
import type { Store } from './store.ts'

export type Area = {
  name: string
  file: string
  /** Folders that belong to the area, as absolute paths. */
  paths: string[]
  /** Whether it may write in those folders without asking. */
  write: boolean
  initiative?: number
  /** Any other front matter keys, as written. */
  extra: Record<string, string>
  direction: string
}

/** "key: value" lines between --- marks. A list is "a, b" or "[a, b]". Enough for a settings header; not YAML. */
export function frontMatter(text: string): { values: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { values: {}, body: text }
  const values: Record<string, string> = {}
  for (const line of m[1]!.split('\n')) {
    const pair = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(line)
    if (pair && !line.trim().startsWith('#')) values[pair[1]!] = pair[2]!.replace(/^["']|["']$/g, '')
  }
  return { values, body: text.slice(m[0].length) }
}

const listOf = (value = '') =>
  value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((v) => v.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)

const expand = (path: string) => resolve(path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)

export function loadAreas(paths: Paths): Area[] {
  if (!existsSync(paths.areas)) return []
  const out: Area[] = []
  for (const file of readdirSync(paths.areas).sort()) {
    if (!file.endsWith('.md') || file.startsWith('_') || file.startsWith('.')) continue
    const { values, body } = frontMatter(readFileSync(join(paths.areas, file), 'utf8'))
    const { paths: where, write, initiative, ...extra } = values
    const level = initiative ? +initiative : undefined
    out.push({
      name: file.slice(0, -3),
      file: join(paths.areas, file),
      paths: listOf(where).map(expand),
      write: write === 'true' || write === 'yes',
      initiative: level && level >= 1 && level <= 4 ? level : undefined,
      extra,
      direction: body.trim(),
    })
  }
  return out
}

/** Folders the owner opened for writing through an area. The policy treats them like the workspace. */
export const areaRoots = (paths: Paths): string[] => loadAreas(paths).flatMap((a) => (a.write ? a.paths : []))

export function describeArea(area: Area): string {
  const facts = [
    area.paths.length ? `Lives in: ${area.paths.join(', ')}${area.write ? ' (you may change files there)' : ' (changes there need a yes)'}` : '',
    area.initiative ? `Initiative here: ${area.initiative}` : '',
    ...Object.entries(area.extra).map(([k, v]) => `${k}: ${v}`),
  ].filter(Boolean)
  return `## ${area.name}\n${facts.join('\n')}${facts.length ? '\n\n' : ''}${area.direction || '(no direction written yet)'}`
}

/** Each sweep looks hardest at one area, taking turns, so none is forgotten. */
export function nextArea(paths: Paths, store: Store): Area | undefined {
  const areas = loadAreas(paths)
  if (!areas.length) return undefined
  const last = store.kv('areas:last')
  const at = (areas.findIndex((a) => a.name === last) + 1) % areas.length
  store.setKv('areas:last', areas[at]!.name)
  return areas[at]
}
