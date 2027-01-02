// A household: several people on one machine, each with their own assistant in their own home
// folder. This file is the small list of who they are (the household file) and the checks
// that the homes really are apart. Nothing in the assistant itself knows about households:
// privacy between people comes from each having their own home, database, key and port.
//
// The household file (default ~/.assistant-household.json) holds names, home folders, ports
// and addresses, and nothing else. It never holds a key or a secret, and neither does
// anything this file returns: checks compare secrets by their hashes and report names only.
//
// To add a check: add a block to checkHousehold() that pushes a sentence saying what is wrong
// and what to do about it. The command line that prints all this is src/parts/cli-household.ts.

import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { parseEnv } from 'node:util'
import { loadConfig, type Config } from '../config.ts'
import { resolvePaths, writeAtomic, type Paths } from '../home.ts'
import { handoffSettings, meOf } from './core.ts'
import { doorProblems } from './door.ts'
import { NAME, sameName, slug } from './names.ts'
import { MIN_SECRET } from './sign.ts'

export { NAME, secretName, slug } from './names.ts'

export type Person = {
  name: string
  /** The person's home folder, as an absolute path. */
  home: string
  port: number
  /** The address other assistants on this machine reach this one at. Left out: http://127.0.0.1:<port>. */
  url?: string
}
export type Household = { people: Person[] }

export const householdFile = (given?: string) => resolve(given ?? process.env.ASSISTANT_HOUSEHOLD ?? join(homedir(), '.assistant-household.json'))

/** The list of people. A missing file is an empty household; a broken one is an error that says what is wrong. */
export function readHousehold(file: string): Household {
  if (!existsSync(file)) return { people: [] }
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw Error(`${file} is not valid JSON: ${e instanceof Error ? e.message : e}`)
  }
  const list = (value as { people?: unknown } | null)?.people
  if (!Array.isArray(list)) throw Error(`${file} must hold { "people": [ ... ] }.`)
  const people: Person[] = []
  for (const entry of list as Record<string, unknown>[]) {
    if (!entry || typeof entry.name !== 'string' || !NAME.test(entry.name) || typeof entry.home !== 'string' || !entry.home) throw Error(`${file}: every person needs a name and a home folder.`)
    // Only these fields are ever read, so a key pasted into the file by hand goes nowhere.
    people.push({ name: entry.name, home: resolve(entry.home), port: Number.isInteger(entry.port) ? (entry.port as number) : 0, ...(typeof entry.url === 'string' && entry.url ? { url: entry.url } : {}) })
  }
  return { people }
}

export function writeHousehold(file: string, household: Household) {
  const people = household.people.map(({ name, home, port, url }) => ({ name, home, port, ...(url ? { url } : {}) }))
  writeAtomic(file, JSON.stringify({ people }, null, 2) + '\n')
}

export const findPerson = (household: Household, name: string) => household.people.find((p) => sameName(p.name, name))

/** Where other assistants on this machine reach a person's assistant. */
export function addressOf(person: Person, config?: Config): string {
  if (person.url) return person.url
  const host = config?.host && !['0.0.0.0', '::'].includes(config.host) ? config.host : '127.0.0.1'
  return `http://${host.includes(':') ? `[${host}]` : host}:${config?.port ?? person.port}`
}

/** True when nothing listens on the port on this machine right now. */
export function portIsFree(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer()
    probe.once('error', () => done(false))
    probe.listen(port, host, () => probe.close(() => done(true)))
  })
}

/** The lowest port from `start` up that no person in the household has and nothing listens on. */
export async function freePort(taken: Iterable<number>, start = 7450, free: (port: number) => Promise<boolean> = portIsFree): Promise<number> {
  const used = new Set(taken)
  for (let port = start; port < start + 500; port++) if (!used.has(port) && (await free(port))) return port
  throw Error(`No free port was found from ${start} up. Give one with --port.`)
}

// --- file modes: who else on this machine can read a home -------------------------------------------------

const POSIX = process.platform !== 'win32'
const modeOf = (file: string) => (existsSync(file) ? statSync(file).mode & 0o777 : undefined)
const octal = (mode: number) => mode.toString(8).padStart(3, '0')

/** The files of a home that hold what only its owner may read, with the mode each should have. */
function guarded(paths: Paths): { file: string; want: number; what: string }[] {
  return [
    { file: paths.root, want: 0o700, what: 'The home folder' },
    { file: paths.private, want: 0o700, what: 'The private folder (database, dashboard key, keys)' },
    { file: paths.key, want: 0o600, what: 'The dashboard key file' },
    { file: join(paths.private, 'env'), want: 0o600, what: 'The file of keys (private/env)' },
    ...['', '-wal', '-shm'].map((tail) => ({ file: `${paths.db}${tail}`, want: 0o600, what: 'The database' })),
  ]
}

/** What about a home's file modes lets someone else on the machine look in. */
export function modeProblems(person: Person, paths: Paths = resolvePaths(person.home)): string[] {
  if (!POSIX) return []
  const found: string[] = []
  for (const { file, want, what } of guarded(paths)) {
    const mode = modeOf(file)
    if (mode !== undefined && mode & 0o077) found.push(`${person.name}: ${what} can be opened by other accounts on this machine (${file} has mode ${octal(mode)}, it should be ${octal(want)}).`)
  }
  return found
}

/** Close a home to every other account: folders 700, files 600. Returns what was changed. */
export function tightenModes(paths: Paths): string[] {
  if (!POSIX) return []
  const changed: string[] = []
  for (const { file, want } of guarded(paths)) {
    const mode = modeOf(file)
    if (mode === undefined || mode === want) continue
    chmodSync(file, want)
    changed.push(file)
  }
  return changed
}

// --- what the layout cannot protect ---------------------------------------------------------------------------

const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)

/**
 * What separate homes cannot do on this machine, said as warnings: they do not fail the check,
 * because "household add" makes every home under the account that runs it, and that is a choice,
 * not a mistake. Homes owned by one operating-system account are kept apart only from the
 * assistants (each one's own rules keep it out of the other homes). Anything else that runs as
 * that account can open every one of them.
 */
export function householdWarnings(household: Household): string[] {
  if (!POSIX) return []
  const byAccount = new Map<number, string[]>()
  for (const person of household.people) {
    let uid: number
    try {
      uid = statSync(resolvePaths(person.home).root).uid
    } catch {
      continue
    }
    byAccount.set(uid, [...(byAccount.get(uid) ?? []), person.name])
  }
  return [...byAccount.values()]
    .filter((people) => people.length > 1)
    .map(
      (people) =>
        `${names(people)}: ${people.length === 2 ? 'both' : `all ${people.length}`} homes belong to one account on this machine. ` +
        "The assistants' own rules keep each out of the other homes, but nothing keeps out anything else that runs as this account: " +
        'a program you run by hand, a script, an editor, or a coding agent started outside an assistant can read every one of these homes, messages and memory included. ' +
        'For privacy that holds against that too, give each person their own account (or machine) and run their assistant under it.',
    )
}

// --- the checks ------------------------------------------------------------------------------------------------

const real = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}
const fileId = (file: string) => {
  try {
    const s = statSync(file)
    return `${s.dev}:${s.ino}`
  } catch {
    return undefined
  }
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const pairs = <T>(list: T[]): [T, T][] => list.flatMap((a, i) => list.slice(i + 1).map((b): [T, T] => [a, b]))

type Looked = { person: Person; paths: Paths; config?: Config; keyHash?: string; secrets: Record<string, string> }

function look(person: Person): Looked {
  const paths = resolvePaths(person.home)
  let config: Config | undefined
  try {
    if (existsSync(paths.config)) config = loadConfig(paths)
  } catch {
    config = undefined
  }
  // Keys and secrets are read only to compare them. Their hashes stay in memory and are never printed.
  const keyHash = existsSync(paths.key) ? hash(readFileSync(paths.key, 'utf8').trim()) : undefined
  const secrets: Record<string, string> = {}
  const envFile = join(paths.private, 'env')
  if (existsSync(envFile)) {
    try {
      for (const [name, value] of Object.entries(parseEnv(readFileSync(envFile, 'utf8')))) if (value && value.trim().length >= MIN_SECRET) secrets[name] = hash(value.trim())
    } catch {
      // A file that cannot be read as NAME=value lines holds no secret this check can vouch for.
    }
  }
  return { person, paths, config, keyHash, secrets }
}

/**
 * Everything that would let one person's assistant, or one person, reach into another's, as
 * sentences. An empty list means the homes are apart as far as this can see. It reads
 * settings, file modes and (to compare them) keys, and never a conversation or a memory file.
 */
export function checkHousehold(household: Household): string[] {
  const found: string[] = []
  const all = household.people.map(look)

  for (const { person, paths, config } of all) {
    if (!existsSync(paths.root)) found.push(`${person.name}: the home folder ${paths.root} does not exist. Create it with "household add ${person.name} --home ${paths.root}".`)
    else if (!config) found.push(`${person.name}: the settings in ${paths.root} are missing or do not pass their check. Run "check --home ${paths.root}".`)
    else if (person.port && config.port !== person.port) found.push(`${person.name}: the household file says port ${person.port}, the home's settings say ${config.port}. Add the person again to refresh the file.`)
    found.push(...modeProblems(person, paths))
  }

  for (const [a, b] of pairs(all)) {
    const who = `${a.person.name} and ${b.person.name}`
    if (sameName(a.person.name, b.person.name)) found.push(`Two people are called ${a.person.name}. Each needs a name of their own.`)
    const [homeA, homeB] = [real(a.paths.root), real(b.paths.root)]
    if (homeA === homeB) found.push(`${who} share one home folder (${homeA}). Each person needs their own, or they read each other's messages and memory.`)
    else if (homeA.startsWith(homeB + sep) || homeB.startsWith(homeA + sep)) found.push(`${who}: one home folder is inside the other (${homeA}, ${homeB}). Keep them side by side.`)
    const [dbA, dbB] = [fileId(a.paths.db), fileId(b.paths.db)]
    if (real(a.paths.db) === real(b.paths.db) || (dbA !== undefined && dbA === dbB)) found.push(`${who} share one database (${real(a.paths.db)}). Everything either of them says would be in it.`)
    if (real(a.paths.state) === real(b.paths.state) && homeA !== homeB) found.push(`${who} share one memory folder (${real(a.paths.state)}).`)
    if (a.keyHash && a.keyHash === b.keyHash) found.push(`${who} have the same dashboard key, so each can open the other's dashboard. Delete private/key in one home and restart that assistant: it makes a new one.`)
    if (a.config && b.config && a.config.port === b.config.port) found.push(`${who} are set to the same port (${a.config.port}), so only one of the two assistants can start. Change one with "config set port <n> --home <folder>".`)
  }

  // Handoffs: every peer needs a secret, both sides of a pair need the same one, and no secret serves two pairs.
  for (const one of all) {
    if (!one.config) continue
    const s = handoffSettings(one.config)
    if (!s.enabled) continue
    const name = one.person.name
    const me = meOf(one.config)
    const used = new Map<string, string>()
    found.push(...doorProblems(one.config).map((line) => `${name}: ${line}`))
    for (const [peerName, peer] of Object.entries(s.peers)) {
      const mine = peer.secretEnv ? one.secrets[peer.secretEnv] : undefined
      if (!peer.secretEnv) found.push(`${name}: the handoff peer "${peerName}" has no secretEnv, so nothing can be sent to or accepted from them.`)
      else if (!mine) found.push(`${name}: the handoff peer "${peerName}" has no secret. ${peer.secretEnv} is not stored in ${join(one.paths.private, 'env')}, or is shorter than ${MIN_SECRET} characters. Run "household pair ${name} ${peerName}".`)
      else if (used.has(mine)) found.push(`${name}: the peers "${used.get(mine)}" and "${peerName}" use the same secret. Each pair needs its own, or one of them can sign as the other.`)
      else used.set(mine, peerName)
      if (peer.url.startsWith('http://') && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(peer.url)) found.push(`${name}: handoffs to "${peerName}" go to ${new URL(peer.url).host} over plain http. They are signed but not hidden on the way: use https or a private network between machines.`)
      const other = all.find((o) => sameName(o.person.name, peerName) || (o.config && sameName(meOf(o.config), peerName)))
      if (!other?.config) continue
      const theirs = handoffSettings(other.config)
      const back = Object.entries(theirs.peers).find(([n]) => sameName(n, me))
      if (!theirs.enabled || !back) found.push(`${name} lists "${peerName}" as a handoff peer, but ${other.person.name}'s settings do not list "${me}" back (or have handoffs off), so nothing will be accepted. Run "household pair ${name} ${other.person.name}".`)
      else if (mine && back[1].secretEnv && other.secrets[back[1].secretEnv] && other.secrets[back[1].secretEnv] !== mine) found.push(`${name} and ${other.person.name} hold different handoff secrets, so each refuses the other's messages. Run "household pair ${name} ${other.person.name} --rotate".`)
      const door = (() => {
        try {
          return new URL(peer.url).port
        } catch {
          return undefined
        }
      })()
      if (door === undefined) found.push(`${name}: the address for the handoff peer "${peerName}" is not a web address.`)
      else if (!other.person.url && door && Number(door) !== other.config.port) found.push(`${name}: handoffs to "${peerName}" go to port ${door}, but ${other.person.name}'s assistant is on port ${other.config.port}.`)
    }
  }
  return found
}
