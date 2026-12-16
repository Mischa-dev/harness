// Where the host part keeps its own records, and how it reads and writes them.
//
// Everything is a small JSON file under <state>/host/, written whole and atomically, so a
// record survives the assistant stopping at any moment and two writes never mix. The folders
// the work itself happens in (clones, job worktrees, releases) are under the home's workspace
// folder, or wherever settings.host.folder says.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Paths } from '../home.ts'
import { writeAtomic } from '../home.ts'

export type HostDirs = {
  /** <state>/host: the records. */
  state: string
  /** Logs of the processes it keeps running. */
  logs: string
  /** Copies of files taken before a change, for undo. */
  backups: string
  /** Files that hold filled-in secrets (a service's environment): in private/, which the model never reads. */
  secret: string
  /** Where clones, job worktrees and releases live. */
  work: string
  repos: string
  jobs: string
  deploys: string
}

export function hostDirs(paths: Paths, folder?: string): HostDirs {
  const state = join(paths.state, 'host')
  const work = folder?.trim() ? folder.replace(/^~(?=\/|$)/, process.env.HOME ?? '~') : join(paths.workspace, 'host')
  return { state, logs: join(state, 'logs'), backups: join(state, 'backups'), secret: join(paths.private, 'host'), work, repos: join(work, 'repos'), jobs: join(work, 'jobs'), deploys: join(work, 'deploys') }
}

export function readRecord<T>(file: string, empty: T): T {
  if (!existsSync(file)) return empty
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    // A broken record is kept aside rather than lost, and work goes on from empty.
    return empty
  }
}

export function writeRecord(file: string, value: unknown) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeAtomic(file, JSON.stringify(value, null, 2) + '\n')
}

/** A name the part uses for a folder, a unit or a log: letters, digits and dashes. */
export function safeName(text: string, what = 'name'): string {
  const name = text.trim()
  if (!/^[a-z0-9][a-z0-9._-]{0,62}$/i.test(name) || name.includes('..')) throw Error(`"${text}" cannot be a ${what}: use letters, digits, dots, dashes and underscores, starting with a letter or digit.`)
  return name
}

/** The last `lines` lines of a text file, at most `maxBytes` read from its end. */
export function tailFile(file: string, lines = 80, maxBytes = 256 * 1024): string {
  if (!existsSync(file)) return ''
  const text = readFileSync(file)
  const slice = text.length > maxBytes ? text.subarray(text.length - maxBytes) : text
  const all = slice.toString('utf8').split('\n')
  if (all.at(-1) === '') all.pop()
  return all.slice(-lines).join('\n')
}
