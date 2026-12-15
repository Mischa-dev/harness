// History: every change to the files that shape the assistant can be seen and undone.
//
// When config.memory.history is on, the state folder, the area pages, the home's prompts,
// SOUL.md, config.json and policy.json are kept in a private git history. A snapshot is taken
// after each turn that changed one of them (saying which lane, which event and what was asked),
// and on a timer for changes nobody's turn made ("edited by hand"). Nothing is ever rewritten:
// restoring a file or undoing a snapshot adds a new snapshot.
//
// Files the model's own tools can never write (the settings, the rules, the area pages: the
// protected places of Assistant.policyContext) are never counted as a turn's work. A turn's
// snapshot first records any change to them on its own, as the owner's, so "/undo" can never
// take back a rule or a setting the owner changed while a turn was running. "/undo" also leaves
// them alone in snapshots made before this rule existed. Changes the assistant makes to its
// settings and rules go through tuning's change log, which has its own undo (/changes).
//
// How it stays out of the way and safe:
//   - The git directory is <home>/private/history.git, used with --git-dir and --work-tree, so
//     the home never becomes a repository and a repository the owner keeps there is untouched.
//     It is in private/ because the rules already keep the model from writing there: nobody
//     can plant a git setting that would run a program.
//   - What goes in is decided by this code, not by ignore files: the files are listed here
//     (keptFiles) and handed to git one by one. A .gitignore someone writes cannot widen it.
//     Never kept: private/, workspace/, config.local.json, databases, keys, hidden files.
//   - git runs with an environment built from nothing and its settings pinned on the command
//     line, so the owner's hooks, signing, aliases and global ignore files do not apply.
//   - Ids and paths from outside are checked (a hex id, a path inside the kept set) before git
//     sees them, and paths always come after "--".
//
// To change what is kept: tracked() and kept(). To change when snapshots happen: the hooks at
// the bottom. To change the words of a snapshot's message: turnWhy(). The numbers are settings
// (config.settings.history, described in docs/memory.md). What "/history" and "/undo" say is
// registered under "history." below, for a words.json. To switch the whole part off, set
// memory.history to false, or name "versions" in config.parts.without.

import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, type Dirent } from 'node:fs'
import { devNull } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { localStamp } from '../clock.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { refuse, registerCommand, registerHook, registerRoute, registerSettings, settingsOf } from '../registry.ts'
import type { EventRow } from '../store.ts'
import { registerWords, say as sayWord } from '../words.ts'

// --- settings -----------------------------------------------------------------------------------

export type HistorySettings = { everySeconds: number; maxFileKb: number; git: string; listed: number }

const DEFAULTS: HistorySettings = { everySeconds: 60, maxFileKb: 2048, git: 'git', listed: 10 }

registerSettings('history', {
  description: 'How the history of the memory files is kept. Whether it is kept at all is memory.history.',
  defaults: DEFAULTS,
  schema: Type.Object(
    {
      everySeconds: Type.Integer({ minimum: 5, maximum: 86_400, description: 'How often to look for changes nobody\'s turn made, such as your own edits.' }),
      maxFileKb: Type.Integer({ minimum: 1, maximum: 1_000_000, description: 'A file larger than this is left out of the history.' }),
      git: Type.String({ minLength: 1, description: 'The git program to run: a name found on the PATH, or a full path.' }),
      listed: Type.Integer({ minimum: 1, maximum: 50, description: 'How many changes "/history" shows when it is not given a number.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
})

const settings = (config: Config) => settingsOf<HistorySettings>(config, 'history')

// What "/history", "/undo" and the history routes say to the owner. A words.json changes any of it.
registerWords('history', {
  off: 'History is switched off (memory.history is false).',
  'no-git': 'The git program ("{{program}}") could not be run. Install git and restart the assistant.',
  empty: 'No changes recorded yet.',
  'nothing-to-undo': 'There is no snapshot made by the assistant to undo.',
  'first-snapshot': 'That is the very first snapshot. There is nothing before it to go back to.',
  'put-back': 'Put back: {{files}}.',
  removed: 'Removed (new in that snapshot): {{files}}.',
  'left-alone-one': 'Left alone, because it has changed again since: {{files}}.',
  'left-alone-many': 'Left alone, because they have changed again since: {{files}}.',
  undid: { text: 'Undid {{id}} ({{message}}). {{what}}', note: '{{what}} is one or more of the sentences above, about the files.' },
  'all-changed': 'Nothing was changed. Every file of {{id}} ({{message}}) has changed again since. Restore single files instead.',
  'left-owners': 'Left alone, because only you change them (changes the assistant made to its settings and rules are undone with /changes): {{files}}.',
  more: { text: 'and {{count}} more', note: 'After the first six files of one change in "/history".' },
})
const word = (assistant: Assistant, short: string, values?: Record<string, string | number>) => sayWord(assistant.paths, `history.${short}`, values)

// --- what is kept -------------------------------------------------------------------------------

export const gitDir = (paths: Paths) => join(paths.private, 'history.git')

/** The folders and files that are kept, as paths under the home. One that lies outside the home (a deployment may put state elsewhere) cannot be kept. */
function tracked(paths: Paths): { dirs: string[]; files: string[]; outside: string[] } {
  const outside: string[] = []
  const under = (target: string) => {
    const rel = relative(paths.root, target)
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel.split(sep).join('/')
    outside.push(target)
    return undefined
  }
  const inside = (targets: string[]) => targets.map(under).filter((p): p is string => !!p)
  return { dirs: inside([paths.state, paths.areas, paths.prompts]), files: inside([paths.soul, paths.config, paths.policy]), outside }
}

// Names that are never kept, wherever they are: local settings (they may hold secrets), databases, keys, half-written files.
const NEVER = /^(config\.local\.json|node_modules|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(db|db-wal|db-shm|db-journal|sqlite|sqlite3|pem|key|p12|pfx|tmp))$/i

/** Whether a file or folder name may be in the history. Hidden names are out: .env, .git, the temporary files of an atomic write. */
const kept = (name: string) => !name.startsWith('.') && !NEVER.test(name)

type Kept = { path: string; size: number; mtime: number }

/** Every file that belongs in the history right now. Links are not followed. */
function keptFiles(assistant: Assistant): Kept[] {
  const { paths, config } = assistant
  const limit = settings(config).maxFileKb * 1024
  // Even if a setting put one of these inside a kept folder, it stays out.
  const never = new Set([paths.private, paths.workspace, paths.activity, paths.extensions])
  const set = tracked(paths)
  const out: Kept[] = []
  const add = (file: string, path: string) => {
    try {
      const stat = statSync(file)
      if (stat.isFile() && stat.size <= limit) out.push({ path, size: stat.size, mtime: stat.mtimeMs })
    } catch {
      // Gone between listing and looking.
    }
  }
  const visit = (dir: string, rel: string, depth: number) => {
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (!kept(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < 12 && !never.has(full)) visit(full, `${rel}/${entry.name}`, depth + 1)
      } else if (entry.isFile()) add(full, `${rel}/${entry.name}`)
    }
  }
  for (const dir of set.dirs) visit(join(paths.root, dir), dir, 0)
  for (const file of set.files) if (existsSync(join(paths.root, file))) add(join(paths.root, file), file)
  return out
}

/** Changes whenever a kept file is added, removed or written. Comparing two of these costs no git call. */
const fingerprint = (files: Kept[]) => createHash('sha1').update(files.map((f) => `${f.path}\0${f.size}\0${f.mtime}`).join('\n')).digest('hex')

/**
 * For someone who uses the history with git by hand. The assistant itself does not rely on
 * these rules: it hands git the exact list of files (see keptFiles).
 */
function excludeRules(paths: Paths): string {
  const set = tracked(paths)
  return [
    '# Written by the assistant (src/parts/versions.ts). Edits here are overwritten.',
    '# Everything in the home is ignored, except the files that shape the assistant.',
    '/*',
    ...set.dirs.map((dir) => `!/${dir}/`),
    ...set.files.map((file) => `!/${file}`),
    '# Never kept, wherever they are: local settings, databases, keys, hidden and half-written files.',
    'config.local.json',
    '.*',
    '*.db',
    '*.db-wal',
    '*.db-shm',
    '*.db-journal',
    '*.sqlite',
    '*.sqlite3',
    '*.pem',
    '*.key',
    '*.p12',
    '*.pfx',
    '*.tmp',
    'id_rsa*',
    'id_dsa*',
    'id_ecdsa*',
    'id_ed25519*',
    'node_modules/',
    '',
  ].join('\n')
}

// --- checking what comes from outside before git sees it ----------------------------------------

/** A snapshot id as git prints it: hex digits and nothing else, so it can never be read as an option. */
export function checkId(value: unknown): string {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^[0-9a-f]{7,64}$/.test(id)) throw refuse(400, 'id is a snapshot id: 7 to 64 hex digits.')
  return id
}

/**
 * A path under the home, inside the kept set, in its plain form: no "..", no leading "-" or "/",
 * nothing hidden, nothing that is never kept. A folder is only accepted where the caller says so.
 */
export function checkPath(paths: Paths, value: unknown, folderOk = false): string {
  const no = () => refuse(400, 'path is a file in the history, written from the home folder: under state/, areas/ or prompts/, or SOUL.md, config.json, policy.json.')
  if (typeof value !== 'string' || !value || value.length > 1024) throw no()
  // No control characters (a line break could forge a second argument in a log line) and no backslash.
  if (/[\u0000-\u001f\u007f\\]/.test(value) || value.startsWith('-') || value.startsWith('/') || value.startsWith(':')) throw no()
  const path = folderOk ? value.replace(/\/+$/, '') : value
  const parts = path.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..' || !kept(part))) throw no()
  const set = tracked(paths)
  const inDir = set.dirs.some((dir) => path.startsWith(dir + '/') || (folderOk && path === dir))
  if (!inDir && !set.files.includes(path)) throw no()
  return path
}

// --- running git --------------------------------------------------------------------------------

type Ran = { code: number; out: Buffer; err: string }

/** The environment git gets: built from nothing, so no GIT_ variable, no global or system settings and no prompt can reach it. */
function gitEnv(paths: Paths, date?: number): Record<string, string> {
  const dir = gitDir(paths)
  const stamp = date === undefined ? undefined : `${Math.floor(date / 1000)} +0000`
  return {
    PATH: process.env.PATH ?? '',
    // An older git that does not know GIT_CONFIG_GLOBAL looks in HOME: point it at a folder with no settings.
    HOME: dir,
    XDG_CONFIG_HOME: join(dir, 'no-settings'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: devNull,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    TZ: 'UTC',
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    ...(stamp ? { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp } : {}),
  }
}

/** The start of every git command: where the history is, who commits, and every setting that could run a program switched off. */
function gitBase(assistant: Assistant): string[] {
  const { paths, config } = assistant
  const name = config.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'assistant'
  const pinned = {
    'user.name': name,
    'user.email': 'assistant@localhost',
    'core.hooksPath': devNull,
    'core.fsmonitor': 'false',
    'core.excludesFile': devNull,
    'core.attributesFile': devNull,
    'core.quotePath': 'false',
    'core.autocrlf': 'false',
    'core.pager': 'cat',
    'commit.gpgSign': 'false',
    'tag.gpgSign': 'false',
    'init.defaultBranch': 'main',
    'credential.helper': '',
    'protocol.allow': 'never',
  }
  return ['--git-dir', gitDir(paths), '--work-tree', paths.root, '--no-pager', '--literal-pathspecs', ...Object.entries(pinned).flatMap(([key, value]) => ['-c', `${key}=${value}`])]
}

/** Run git with an argument array. `ok` lists the exit codes that are answers, not failures. */
function git(assistant: Assistant, args: string[], options: { ok?: number[]; input?: string; date?: number } = {}): Promise<Ran> {
  const { paths, config } = assistant
  return new Promise((resolve, reject) => {
    const child = execFile(
      settings(config).git,
      [...gitBase(assistant), ...args],
      { cwd: paths.root, env: gitEnv(paths, options.date), encoding: 'buffer', timeout: 30_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
        const ran = { code, out: stdout, err: stderr.toString('utf8') }
        if ((options.ok ?? [0]).includes(code)) resolve(ran)
        else reject(Error(`git ${args[0]} failed: ${ran.err.trim().slice(0, 400) || (error instanceof Error ? error.message.slice(0, 200) : `exit ${code}`)}`))
      },
    )
    // A git that could not be started has no input to write to: that failure is reported above, not here.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input ?? '')
  })
}

const works = new Map<string, Promise<boolean>>()
/** Whether the git program can be run at all. Asked once per program and process. */
function gitWorks(program: string): Promise<boolean> {
  let answer = works.get(program)
  if (!answer) {
    answer = new Promise((resolve) => execFile(program, ['--version'], { timeout: 10_000, env: { PATH: process.env.PATH ?? '' }, windowsHide: true }, (error) => resolve(!error)))
    works.set(program, answer)
  }
  return answer
}

// --- one keeper per running assistant -----------------------------------------------------------

type Keeper = {
  /** Git commands run one after another, never two at once on the same history. */
  queue: Promise<unknown>
  /** The fingerprint of the kept files when they were last looked at. Undefined: never looked. */
  print?: string
  lastTick: number
  /** Things already said in the log, so a tick does not repeat them. */
  said: Set<string>
}
const keepers = new WeakMap<Assistant, Keeper>()

function keeperOf(assistant: Assistant): Keeper {
  let keeper = keepers.get(assistant)
  if (!keeper) {
    keeper = { queue: Promise.resolve(), lastTick: 0, said: new Set() }
    keepers.set(assistant, keeper)
    // The dashboard's file editor announces "files" when the owner saves or deletes one.
    assistant.subscribe((live) => {
      if (live.type === 'changed' && live.what === 'files' && !assistant.working().length) later(assistant, () => look(assistant, byHand))
    })
  }
  return keeper
}

function inOrder<T>(assistant: Assistant, work: () => Promise<T>): Promise<T> {
  const keeper = keeperOf(assistant)
  const next = keeper.queue.then(work, work)
  keeper.queue = next.catch(() => {})
  return next
}

function say(assistant: Assistant, kind: string, text: string) {
  const keeper = keeperOf(assistant)
  if (keeper.said.has(text)) return
  keeper.said.add(text)
  try {
    assistant.store.log(kind, text)
  } catch {
    // The store is closed (shutdown).
  }
}

/** Start something from a place that cannot wait for it (a tick, a live event). A failure is logged once, not thrown. */
function later(assistant: Assistant, work: () => Promise<unknown>) {
  void work().catch((e) => say(assistant, 'error', `History: ${e instanceof Error ? e.message : String(e)}`))
}

/** Why there is no history right now, or undefined when there is. */
export async function unavailable(assistant: Assistant): Promise<string | undefined> {
  const { config } = assistant
  if (!config.memory.history) return word(assistant, 'off')
  const program = settings(config).git
  if (!(await gitWorks(program))) {
    say(assistant, 'history', `History is off: the git program ("${program}") could not be run. Install git and restart, or set memory.history to false.`)
    return word(assistant, 'no-git', { program })
  }
  return undefined
}

/** Make the history if it is not there yet. */
async function open(assistant: Assistant) {
  const { paths } = assistant
  const dir = gitDir(paths)
  if (!existsSync(join(dir, 'HEAD'))) {
    mkdirSync(dirname(dir), { recursive: true })
    await git(assistant, ['init', '--quiet'])
    const set = tracked(paths)
    if (set.outside.length) say(assistant, 'history', `History does not cover ${set.outside.join(', ')}: it is outside the home folder ${paths.root}.`)
  }
  const rules = excludeRules(paths)
  const file = join(dir, 'info', 'exclude')
  if (!existsSync(file) || readFileSync(file, 'utf8') !== rules) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, rules)
  }
}

const hasCommits = async (assistant: Assistant) => existsSync(join(gitDir(assistant.paths), 'HEAD')) && (await git(assistant, ['rev-parse', '--verify', '--quiet', 'HEAD'], { ok: [0, 1, 128] })).code === 0

// --- snapshots ----------------------------------------------------------------------------------

/** Who made a snapshot. Only "assistant" ones are what /undo undoes. */
export type By = 'assistant' | 'owner' | 'start' | 'restore' | 'undo'
export type Why = { subject: string; by: By; more?: Record<string, string> }

const byHand = (): Why => ({ subject: 'edited by hand', by: 'owner' })

const oneLine = (text: string, max = 100) => {
  const line = (text.split('\n').map((l) => l.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).find(Boolean) ?? '').replace(/\s+/g, ' ')
  return line.length > max ? line.slice(0, max - 1) + '…' : line
}

/** The message of a snapshot a turn caused: the kind and number of the event, its lane, and the first line of what was asked. */
function turnWhy(event: EventRow): Why {
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(event.body) as Record<string, unknown>
  } catch {
    // An event without a readable body still gets a snapshot.
  }
  // A title or a name says what the work is. Only a chat message has nothing but its text.
  const asked = oneLine(String(body.title ?? body.name ?? body.text ?? ''))
  return { subject: `${event.kind} #${event.id} (${event.lane} lane)${asked ? `: ${asked}` : ''}`, by: 'assistant', more: { Lane: event.lane, Event: `${event.kind} #${event.id}` } }
}

/** Whether a kept file lies in a place the model's tools can never write: the settings, the rules, the area pages. Only the owner (or tuning's recorded changes) change those. */
export function ownerOnly(assistant: Assistant, path: string): boolean {
  const file = join(assistant.paths.root, ...path.split('/'))
  return assistant.policyContext().protected.some((place) => file === place || file.startsWith(place.endsWith(sep) ? place : place + sep))
}

/** What a snapshot of only the owner's files says, when they changed while a turn ran. */
const setupWhy = (event: EventRow): Why => ({ subject: `settings or rules changed while ${event.kind} #${event.id} ran (not by its tools)`, by: 'owner', more: { Lane: event.lane } })

/**
 * Record the kept files as they are now. Returns the new snapshot's id, or undefined when
 * nothing had changed. With `only`, just the files it accepts are recorded, and the rest wait
 * for the next snapshot.
 */
async function commit(assistant: Assistant, why: Why, retried = false, only?: (path: string) => boolean): Promise<string | undefined> {
  const keeper = keeperOf(assistant)
  try {
    await open(assistant)
    const files = keptFiles(assistant).filter((f) => !only || only(f.path))
    const now = new Set(files.map((f) => f.path))
    const before = (await git(assistant, ['ls-files', '-z'])).out
      .toString('utf8')
      .split('\0')
      .filter((path) => path && (!only || only(path)))
    // Out: what was deleted, and what is no longer kept (it grew too large, say).
    const dropped = before.filter((path) => !now.has(path))
    if (dropped.length) await git(assistant, ['update-index', '--force-remove', '-z', '--stdin'], { input: dropped.join('\0') + '\0' })
    // In: exactly the files listed above. --replace lets a file take the place of a folder of the same name, and the other way round.
    if (files.length) await git(assistant, ['update-index', '--add', '--replace', '-z', '--stdin'], { input: files.map((f) => f.path).join('\0') + '\0' })
    // A part of the files says nothing about the whole: the next look still sees the rest as changed.
    if (!only) keeper.print = fingerprint(files)
    // No empty snapshots: exit code 1 means something is staged.
    if ((await git(assistant, ['diff', '--cached', '--quiet'], { ok: [0, 1] })).code === 0) return undefined
    const trailers = Object.entries({ By: why.by, ...why.more }).map(([key, value]) => `${key}: ${oneLine(value, 200)}`)
    await git(assistant, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '--cleanup=verbatim', '-m', `${oneLine(why.subject, 160) || 'snapshot'}\n\n${trailers.join('\n')}\n`], { date: assistant.clock.now() })
    return (await git(assistant, ['rev-parse', 'HEAD'])).out.toString('utf8').trim()
  } catch (e) {
    // A git that was killed mid-write leaves its lock behind. Nothing else uses this history, so the lock is stale: clear it and try once more.
    const lock = join(gitDir(assistant.paths), 'index.lock')
    if (!retried && /index\.lock/.test(e instanceof Error ? e.message : '') && existsSync(lock)) {
      rmSync(lock, { force: true })
      return commit(assistant, why, true, only)
    }
    throw e
  }
}

/** Take a snapshot now, whatever the fingerprint says. For code and tests that want one at a known moment. */
export async function snapshot(assistant: Assistant, why: Why = byHand()): Promise<string | undefined> {
  if (await unavailable(assistant)) return undefined
  return inOrder(assistant, () => commit(assistant, why))
}

/**
 * Take a snapshot if a kept file changed since the last look. The look itself is a directory
 * listing, so this is cheap enough for every turn and every tick: git only runs when
 * something changed.
 */
async function look(assistant: Assistant, why: () => Why, turn?: EventRow): Promise<string | undefined> {
  if (!assistant.config.memory.history) return undefined
  const keeper = keeperOf(assistant)
  const print = fingerprint(keptFiles(assistant))
  if (keeper.print === undefined) {
    // First look in an assistant that was never started (start takes a snapshot itself): there is nothing to compare with yet.
    keeper.print = print
    return undefined
  }
  if (print === keeper.print) return undefined
  if (!turn) return snapshot(assistant, why())
  if (await unavailable(assistant)) return undefined
  // The owner's files go first, on their own and as the owner's, so the turn's snapshot (which /undo undoes) holds only what its tools could write.
  return inOrder(assistant, async () => {
    await commit(assistant, setupWhy(turn), false, (path) => ownerOnly(assistant, path))
    return commit(assistant, why())
  })
}

// --- reading the history ------------------------------------------------------------------------

export type Entry = {
  id: string
  /** When the snapshot was taken. */
  at: number
  message: string
  by: string
  /** For an undo: the snapshot it undid. */
  undoes?: string
  files: { path: string; added: number; removed: number }[]
}

/** The latest snapshots, newest first. With a path, only the ones that changed that file or folder. */
export const entries = (assistant: Assistant, options: { path?: string; limit?: number } = {}): Promise<Entry[]> => inOrder(assistant, () => readEntries(assistant, options))

async function readEntries(assistant: Assistant, options: { path?: string; limit?: number }): Promise<Entry[]> {
  if (!(await hasCommits(assistant))) return []
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 30) || 30, 1), 500)
  // One record per snapshot: \x1e starts it, \x1f ends each field, and the changed files follow with \0 between them.
  const args = ['log', `--max-count=${limit}`, '-z', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '--format=%x1e%H%x1f%ct%x1f%B%x1f']
  if (options.path) args.push('--', options.path)
  const out = (await git(assistant, args)).out.toString('utf8')
  return out
    .split('\x1e')
    .slice(1)
    .map((record) => {
      const [id = '', seconds = '0', body = '', rest = ''] = record.split('\x1f')
      const [subject = '', ...lines] = body.split('\n')
      const trailer = (key: string) => lines.find((line) => line.startsWith(`${key}: `))?.slice(key.length + 2)
      const files = rest
        .split('\0')
        .map((line) => line.replace(/^\n+/, ''))
        .filter(Boolean)
        .map((line) => {
          const [added = '0', removed = '0', ...path] = line.split('\t')
          // git prints "-" for a file that is not text.
          return { path: path.join('\t'), added: +added || 0, removed: +removed || 0 }
        })
      return { id, at: +seconds * 1000, message: subject, by: trailer('By') ?? 'owner', undoes: trailer('Undoes'), files }
    })
}

/** The full id of a snapshot, from an id that has passed checkId. */
async function resolveId(assistant: Assistant, id: string): Promise<string> {
  const found = existsSync(join(gitDir(assistant.paths), 'HEAD')) ? await git(assistant, ['rev-parse', '--verify', '--quiet', `${id}^{commit}`], { ok: [0, 1, 128] }) : undefined
  if (!found || found.code !== 0) throw refuse(404, 'There is no snapshot with that id.')
  return found.out.toString('utf8').trim()
}

const MAX_TEXT = 2_000_000

/** What a snapshot changed, as a unified diff. With a path, only that file or folder. */
export async function diffOf(assistant: Assistant, id: string, path?: string): Promise<string> {
  return inOrder(assistant, async () => {
    const full = await resolveId(assistant, id)
    const out = (await git(assistant, ['show', '--format=', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', full, '--', ...(path ? [path] : [])])).out.toString('utf8')
    return out.length > MAX_TEXT ? out.slice(0, MAX_TEXT) + '\n…(cut: this diff is too long to show whole)\n' : out
  })
}

/** What kind of thing a path was in a snapshot: a file, a folder, or not there. */
async function kindAt(assistant: Assistant, full: string, path: string): Promise<'file' | 'folder' | undefined> {
  const found = await git(assistant, ['cat-file', '-t', `${full}:${path}`], { ok: [0, 128] })
  const type = found.code === 0 ? found.out.toString('utf8').trim() : ''
  return type === 'blob' ? 'file' : type === 'tree' ? 'folder' : undefined
}

/** A file as it was in a snapshot. */
export async function fileAt(assistant: Assistant, id: string, path: string): Promise<string> {
  return inOrder(assistant, async () => {
    const full = await resolveId(assistant, id)
    if ((await kindAt(assistant, full, path)) !== 'file') throw refuse(404, 'That file is not in that snapshot.')
    const out = (await git(assistant, ['cat-file', 'blob', `${full}:${path}`])).out
    if (out.length > MAX_TEXT) throw refuse(413, 'Too large to show.')
    return out.toString('utf8')
  })
}

// --- changing files back ------------------------------------------------------------------------

/** Write a file the way the assistant writes its own (whole, by rename, readable by the owner only), refusing to go through a link. */
function putBack(paths: Paths, path: string, data: Buffer) {
  const parts = path.split('/')
  let dir = paths.root
  parts.slice(0, -1).forEach((part, i) => {
    dir = join(dir, part)
    const stat = lstatSync(dir, { throwIfNoEntry: false })
    if (!stat) mkdirSync(dir)
    // The top folder may be a link the owner set up (state kept on another disk). Below it, a link could lead anywhere.
    else if (i > 0 ? !stat.isDirectory() : !statSync(dir).isDirectory()) throw refuse(409, `${path} cannot be written: ${parts.slice(0, i + 1).join('/')} is not a folder.`)
  })
  const file = join(dir, parts.at(-1)!)
  if (lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) throw refuse(409, `${path} is a folder now.`)
  const tmp = join(dir, `.${randomBytes(6).toString('hex')}.tmp`)
  writeFileSync(tmp, data, { mode: 0o600 })
  renameSync(tmp, file)
}

/** Remove a kept file. A folder, or anything reached through a link, is left alone. */
function takeAway(paths: Paths, path: string): boolean {
  const file = join(paths.root, ...path.split('/'))
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false
  rmSync(file)
  return true
}

/** After files were changed back: the settings may be among them, and the owner's screens should show the change. */
function changedBack(assistant: Assistant, changed: string[]) {
  if (changed.some((path) => path === 'config.json')) assistant.reload()
  assistant.changed('files')
}

export type Restored = { path: string; from: string; id: string | null; removed: boolean }

/**
 * Put one file back as it was in a snapshot. What is there now is recorded first, and the
 * restore is a new snapshot, so it can itself be looked at and reversed. A file that did not
 * exist in that snapshot is removed.
 */
export async function restore(assistant: Assistant, id: string, path: string): Promise<Restored> {
  const result = await inOrder(assistant, async () => {
    const full = await resolveId(assistant, id)
    const kind = await kindAt(assistant, full, path)
    if (kind === 'folder') throw refuse(400, 'Give one file, not a folder.')
    await commit(assistant, byHand())
    let removed = false
    if (kind === 'file') putBack(assistant.paths, path, (await git(assistant, ['cat-file', 'blob', `${full}:${path}`])).out)
    else if (takeAway(assistant.paths, path)) removed = true
    else throw refuse(404, 'That file is not in that snapshot, and is not there now.')
    const made = await commit(assistant, { subject: `restored ${path} to how it was in ${full.slice(0, 7)}`, by: 'restore', more: { From: full } })
    return { path, from: full, id: made ?? null, removed }
  })
  changedBack(assistant, [path])
  return result
}

export type Undone = {
  /** The snapshot that was undone, or null when there was none to undo. */
  undone: { id: string; at: number; message: string } | null
  /** The new snapshot that records the undo, or null when nothing was changed. */
  id: string | null
  restored: string[]
  removed: string[]
  /** Files left as they are: they changed again after the snapshot, or only the owner changes them (ownerOnly). */
  skipped: string[]
  text: string
}

/**
 * Undo the most recent snapshot the assistant made that has not been undone yet: every file it
 * changed goes back to how it was just before. A file that has changed again since is left
 * alone and named, so later work is never lost. The undo is a new snapshot.
 */
export async function undo(assistant: Assistant): Promise<Undone> {
  const nothing = (text: string): Undone => ({ undone: null, id: null, restored: [], removed: [], skipped: [], text })
  const result = await inOrder(assistant, async () => {
    await commit(assistant, byHand())
    const log = await readEntries(assistant, { limit: 300 })
    const already = new Set(log.map((e) => e.undoes).filter(Boolean))
    // Snapshots made before the owner's files were kept apart may hold them: those are never the assistant's to take back.
    const target = log.find((e) => e.by === 'assistant' && !already.has(e.id) && e.files.some((f) => !ownerOnly(assistant, f.path)))
    if (!target) return nothing(word(assistant, 'nothing-to-undo'))
    const parent = await git(assistant, ['rev-parse', '--verify', '--quiet', `${target.id}^`], { ok: [0, 1, 128] })
    if (parent.code !== 0) return nothing(word(assistant, 'first-snapshot'))
    const before = parent.out.toString('utf8').trim()
    const blob = async (rev: string, path: string) => {
      const found = await git(assistant, ['rev-parse', '--verify', '--quiet', `${rev}:${path}`], { ok: [0, 1, 128] })
      return found.code === 0 ? found.out.toString('utf8').trim() : undefined
    }
    const restored: string[] = []
    const removed: string[] = []
    const skipped: string[] = []
    const owners: string[] = []
    for (const { path } of target.files) {
      if (ownerOnly(assistant, path)) {
        owners.push(path)
        continue
      }
      const then = await blob(target.id, path)
      if ((await blob('HEAD', path)) !== then) {
        skipped.push(path)
        continue
      }
      const was = await blob(before, path)
      if (was === undefined) {
        if (takeAway(assistant.paths, path)) removed.push(path)
      } else {
        putBack(assistant.paths, path, (await git(assistant, ['cat-file', 'blob', was])).out)
        restored.push(path)
      }
    }
    const made = restored.length || removed.length ? await commit(assistant, { subject: `undid ${target.id.slice(0, 7)}: ${target.message}`, by: 'undo', more: { Undoes: target.id } }) : undefined
    const parts = [
      restored.length ? word(assistant, 'put-back', { files: restored.join(', ') }) : '',
      removed.length ? word(assistant, 'removed', { files: removed.join(', ') }) : '',
      skipped.length ? word(assistant, skipped.length === 1 ? 'left-alone-one' : 'left-alone-many', { files: skipped.join(', ') }) : '',
      owners.length ? word(assistant, 'left-owners', { files: owners.join(', ') }) : '',
    ].filter(Boolean)
    const named = { id: target.id.slice(0, 7), message: target.message }
    const text = made ? word(assistant, 'undid', { ...named, what: parts.join(' ') }) : word(assistant, 'all-changed', named)
    return { undone: { id: target.id, at: target.at, message: target.message }, id: made ?? null, restored, removed, skipped: [...skipped, ...owners], text }
  })
  if (result.id) changedBack(assistant, [...result.restored, ...result.removed])
  return result
}

// --- when snapshots are taken -------------------------------------------------------------------

/** What happens when the assistant starts: whatever changed while it was not running is recorded before any turn can change more. */
export async function begin(assistant: Assistant): Promise<string | undefined> {
  if (await unavailable(assistant)) return undefined
  const first = !(await inOrder(assistant, () => hasCommits(assistant)))
  return snapshot(assistant, first ? { subject: 'first snapshot', by: 'start' } : { subject: 'changed while the assistant was not running', by: 'owner' })
}

registerHook('start', async (assistant) => {
  await begin(assistant)
})

registerHook('stop', async (assistant) => {
  // Let a snapshot that is being written finish.
  await keepers.get(assistant)?.queue
})

registerHook('turn:before', async (assistant, { event }) => {
  // What changed before this turn was not its doing. With another turn running nobody can say whose it is, so it waits.
  if (assistant.working().some((w) => w.event !== event.id)) return
  await look(assistant, byHand)
})

registerHook('turn:after', async (assistant, { event }) => {
  await look(assistant, () => turnWhy(event), event)
})

registerHook('tick', (assistant, now) => {
  const { config } = assistant
  if (!config.memory.history) return
  const keeper = keeperOf(assistant)
  if (now - keeper.lastTick < settings(config).everySeconds * 1000) return
  keeper.lastTick = now
  // While a turn runs, its own snapshot will catch the change and name the turn.
  if (assistant.working().length) return
  later(assistant, () => look(assistant, byHand))
})

// --- for the owner: routes and commands ---------------------------------------------------------

async function mustBeOn(assistant: Assistant) {
  const reason = await unavailable(assistant)
  if (reason) throw refuse(409, reason)
}

registerRoute('GET', '/api/history', async ({ assistant, url }) => {
  const asked = url.searchParams.get('path')
  const path = asked ? checkPath(assistant.paths, asked, true) : undefined
  const reason = await unavailable(assistant)
  if (reason) return { available: false, reason, entries: [] }
  const list = await entries(assistant, { path, limit: +(url.searchParams.get('limit') ?? 0) || 30 })
  return { available: true, entries: list.map(({ id, at, message, by, files }) => ({ id, at, message, by, files })) }
})

registerRoute('GET', '/api/history/diff', async ({ assistant, url }) => {
  const id = checkId(url.searchParams.get('id'))
  const asked = url.searchParams.get('path')
  const path = asked ? checkPath(assistant.paths, asked, true) : undefined
  await mustBeOn(assistant)
  return { diff: await diffOf(assistant, id, path) }
})

registerRoute('GET', '/api/history/file', async ({ assistant, url }) => {
  const id = checkId(url.searchParams.get('id'))
  const path = checkPath(assistant.paths, url.searchParams.get('path'))
  await mustBeOn(assistant)
  return { text: await fileAt(assistant, id, path) }
})

registerRoute('POST', '/api/history/restore', async ({ assistant, body }) => {
  const input = await body()
  const id = checkId(input.id)
  const path = checkPath(assistant.paths, input.path)
  await mustBeOn(assistant)
  return { restored: true, ...(await restore(assistant, id, path)) }
})

registerRoute('POST', '/api/history/undo', async ({ assistant }) => {
  await mustBeOn(assistant)
  const result = await undo(assistant)
  // Nothing was undone: say why as a refusal, so a screen does not report an undo that did not happen.
  if (!result.id) throw refuse(409, result.text)
  return result
})

registerCommand({
  name: 'history',
  usage: 'history [how many]',
  description: 'Show the latest changes to the memory files, the prompts and the settings: when, why, and which files.',
  run: async (assistant, args) => {
    const reason = await unavailable(assistant)
    if (reason) return reason
    const list = await entries(assistant, { limit: Math.min(+args || settings(assistant.config).listed, 50) })
    if (!list.length) return word(assistant, 'empty')
    const tz = assistant.config.timezone
    return list
      .map((e) => {
        const files = e.files.slice(0, 6).map((f) => `${f.path} +${f.added} -${f.removed}`)
        if (e.files.length > 6) files.push(word(assistant, 'more', { count: e.files.length - 6 }))
        return `${e.id.slice(0, 7)}  ${localStamp(e.at, tz)}  ${e.message}\n   ${files.join(', ')}`
      })
      .join('\n')
  },
})

registerCommand({
  name: 'undo',
  description: 'Undo the latest change the assistant made to its memory files. Files that changed again since are left alone.',
  run: async (assistant) => {
    const reason = await unavailable(assistant)
    return reason ?? (await undo(assistant)).text
  },
})
