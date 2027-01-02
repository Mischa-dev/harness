// Backing the home folder up, putting it back, and exporting what it holds as something a
// person can read.
//
// A backup is a tar.gz of the home. The database is never copied as a raw file, because the
// assistant may be writing to it: SQLite makes a consistent copy with VACUUM INTO. The rest
// of private/ (the dashboard key, the file with keys) is left out unless asked for.
//
// A restore trusts nothing in the archive: it reads the list of entries first and refuses
// any that would land outside the home, unpacks into a new folder beside the home, and only
// then moves that into place.
//
// The system's tar does the packing, always with an argument array.

import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { localDay, localStamp, zoned } from '../clock.ts'
import type { Config } from '../config.ts'
import { writeAtomic, type Paths } from '../home.ts'
import { fail, type Runner } from './io.ts'

/** Files in private/ that a backup never copies as they are: the live database and logs. */
const NEVER_RAW = /^(state\.db(-wal|-shm)?|.*\.log)$/

export type BackupOptions = { withSecrets?: boolean; withoutWorkspace?: boolean; run: Runner; now: number; name: string }
export type BackupResult = { file: string; bytes: number; left: string[] }

const stampOf = (ts: number) => new Date(ts).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
export const defaultBackupName = (name: string, now: number) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant'}-backup-${stampOf(now)}.tar.gz`

const insideOf = (path: string, dir: string) => path === dir || path.startsWith(dir + sep)

async function tar(run: Runner, args: string[], what: string): Promise<string> {
  const ran = await run('tar', args)
  if (ran.code === 127) fail('This needs the "tar" program, which was not found.')
  if (ran.code !== 0) fail(`Could not ${what}: ${ran.stderr.trim().split('\n').slice(-2).join(' ') || `tar ended with ${ran.code}`}`)
  return ran.stdout
}

export async function makeBackup(paths: Paths, target: string, options: BackupOptions): Promise<BackupResult> {
  const file = resolve(target)
  if (!existsSync(paths.config)) fail(`There is no assistant at ${paths.root} to back up.`)
  if (insideOf(file, paths.root)) fail(`Save the backup outside the home folder (${paths.root}), or it would end up inside itself.`)
  if (!existsSync(dirname(file))) fail(`The folder ${dirname(file)} does not exist.`)

  // What tar cannot take straight from the home is put together here first.
  const staging = mkdtempSync(join(tmpdir(), 'assistant-backup-'))
  try {
    mkdirSync(join(staging, 'private'), { mode: 0o700 })
    if (existsSync(paths.db)) {
      const db = new DatabaseSync(paths.db, { readOnly: true })
      try {
        db.prepare('VACUUM INTO ?').run(join(staging, 'private', 'state.db'))
      } finally {
        db.close()
      }
    }
    if (options.withSecrets && existsSync(paths.private))
      for (const entry of readdirSync(paths.private)) if (!NEVER_RAW.test(entry)) cpSync(join(paths.private, entry), join(staging, 'private', entry), { recursive: true })
    const left = [...(options.withSecrets ? [] : ['the dashboard key and the keys in private/env']), ...(options.withoutWorkspace ? ['the workspace folder'] : [])]
    writeAtomic(join(staging, 'backup.json'), JSON.stringify({ assistantBackup: 1, name: options.name, created: new Date(options.now).toISOString(), withSecrets: !!options.withSecrets, withoutWorkspace: !!options.withoutWorkspace }, null, 2) + '\n')

    // Top-level names are listed one by one, so nothing depends on how a tar spells "exclude".
    const skip = (name: string) => name === basename(paths.private) || name === 'backup.json' || /^\..*\.(tmp|edit\.json)$/.test(name) || (options.withoutWorkspace && name === basename(paths.workspace))
    const mine = readdirSync(paths.root).filter((name) => !skip(name)).map((name) => `./${name}`)
    await tar(options.run, ['-czf', file, '-C', paths.root, ...mine, '-C', staging, './private', './backup.json'], 'write the backup')
    chmodSync(file, 0o600)
    return { file, bytes: statSync(file).size, left }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

/**
 * The entries of an archive that must not be unpacked: an absolute path, a path that climbs
 * out with "..", anything placed underneath a link, and a hard link that points outside.
 * `long` is tar's long listing of the same archive, line for line, which shows what is a link.
 */
export function unsafeEntries(names: string[], long: string[] = []): string[] {
  const bad = new Set<string>()
  const clean = (name: string) => name.replace(/^(\.\/)+/, '').replace(/\/+$/, '')
  const climbs = (path: string) => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.split(/[\\/]/).includes('..')
  for (const name of names) if (climbs(name)) bad.add(name)
  if (long.length) {
    // If the two listings do not line up, a name holds something odd, and nothing can be said for sure.
    if (long.length !== names.length) return names.length ? [...new Set([...bad, '(the list of entries could not be read reliably)'])] : []
    const links = names.filter((_, i) => long[i]!.startsWith('l') || long[i]!.startsWith('h')).map(clean)
    for (const name of names) if (links.some((link) => clean(name).startsWith(link + '/'))) bad.add(name)
    names.forEach((name, i) => {
      const target = long[i]!.startsWith('h') ? long[i]!.split(' link to ').at(-1)! : ''
      if (target && climbs(target)) bad.add(name)
    })
  }
  return [...bad]
}

export type RestoreResult = { movedAside?: string; withSecrets: boolean }

export async function restoreBackup(paths: Paths, source: string, options: { force?: boolean; run: Runner; now: number }): Promise<RestoreResult> {
  const file = resolve(source)
  if (!existsSync(file)) fail(`There is no file ${file}.`)
  const root = paths.root
  const occupied = existsSync(root) && readdirSync(root).length > 0
  if (occupied && !options.force) fail(`${root} already holds something. Restore into an empty folder with --home, or add --force to replace it (what is there now is moved aside, not deleted).`)

  const lines = (text: string) => text.split('\n').filter((l) => l !== '')
  const names = lines(await tar(options.run, ['-tzf', file], 'read the archive'))
  const long = lines(await tar(options.run, ['-tvzf', file], 'read the archive'))
  const bad = unsafeEntries(names, long)
  if (bad.length) fail(`Refused: this archive would write outside the home folder. Nothing was unpacked.\n${bad.slice(0, 5).map((b) => `  ${b}`).join('\n')}${bad.length > 5 ? `\n  and ${bad.length - 5} more` : ''}`)
  const has = (name: string) => names.some((n) => n.replace(/^\.\//, '') === name)
  if (!has('backup.json') || !has('config.json')) fail(`${file} is not a backup made by this assistant. Nothing was unpacked.`)

  // Unpack beside the home, on the same disk, so putting it in place is one rename.
  mkdirSync(dirname(root), { recursive: true })
  const staging = mkdtempSync(`${root}.restoring-`)
  try {
    await tar(options.run, ['-xzf', file, '-C', staging, '--no-same-owner'], 'unpack the archive')
    const note = JSON.parse(readFileSync(join(staging, 'backup.json'), 'utf8')) as { withSecrets?: boolean }
    rmSync(join(staging, 'backup.json'), { force: true })
    const priv = join(staging, basename(paths.private))
    if (existsSync(priv)) {
      chmodSync(priv, 0o700)
      for (const entry of readdirSync(priv, { withFileTypes: true })) if (entry.isFile()) chmodSync(join(priv, entry.name), 0o600)
    }
    let movedAside: string | undefined
    if (occupied) {
      movedAside = `${root}.before-restore-${stampOf(options.now)}`
      renameSync(root, movedAside)
    } else if (existsSync(root)) rmSync(root, { recursive: true })
    renameSync(staging, root)
    return { movedAside, withSecrets: !!note.withSecrets }
  } catch (e) {
    rmSync(staging, { recursive: true, force: true })
    throw e
  }
}

// --- export: the conversation and the memory files, to read ---------------------------------------

export type Exported = {
  name: string
  owner: string
  timezone: string
  exported: string
  messages: { id: number; role: string; text: string; at: string; channel: string | null }[]
  memory: { path: string; text: string }[]
}

function memoryFiles(dir: string, base = dir, depth = 0): { path: string; text: string }[] {
  if (!existsSync(dir) || depth > 6) return []
  const found: { path: string; text: string }[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...memoryFiles(full, base, depth + 1))
    else if (entry.isFile() && entry.name.endsWith('.md') && statSync(full).size < 2_000_000) found.push({ path: relative(base, full), text: readFileSync(full, 'utf8') })
  }
  return found
}

export function collectExport(paths: Paths, config: Config, options: { since?: number; messages?: boolean; memory?: boolean; now: number }): Exported {
  let messages: Exported['messages'] = []
  if (options.messages !== false && existsSync(paths.db)) {
    // Read-only, so exporting never gets in the way of a running assistant.
    const db = new DatabaseSync(paths.db, { readOnly: true })
    try {
      const rows = db.prepare('SELECT id, role, text, created, channel FROM messages WHERE created >= ? ORDER BY id').all(options.since ?? 0) as { id: number; role: string; text: string; created: number; channel: string | null }[]
      messages = rows.map((r) => ({ id: r.id, role: r.role, text: r.text, at: new Date(r.created).toISOString(), channel: r.channel }))
    } finally {
      db.close()
    }
  }
  const memory = options.memory === false ? [] : [...(existsSync(paths.soul) ? [{ path: 'SOUL.md', text: readFileSync(paths.soul, 'utf8') }] : []), ...memoryFiles(paths.state).map((f) => ({ ...f, path: join('state', f.path) }))]
  return { name: config.name, owner: config.owner, timezone: config.timezone, exported: new Date(options.now).toISOString(), messages, memory }
}

export function exportMarkdown(data: Exported): string {
  const tz = data.timezone
  const lines = [`# ${data.name}: conversation and memory`, '', `Exported ${localStamp(Date.parse(data.exported), tz)} (${tz}). ${data.messages.length} messages, ${data.memory.length} memory files.`]
  if (data.messages.length) {
    lines.push('', '## Conversation')
    let day = ''
    for (const m of data.messages) {
      const at = Date.parse(m.at)
      if (localDay(at, tz) !== day) lines.push('', `### ${(day = localDay(at, tz))}`)
      const z = zoned(at, tz)
      const who = m.role === 'user' ? data.owner : m.role === 'assistant' ? data.name : 'Note'
      lines.push('', `**${who}**, ${String(z.h).padStart(2, '0')}:${String(z.mi).padStart(2, '0')}`, '', m.text.trim())
    }
  }
  if (data.memory.length) {
    lines.push('', '## Memory')
    for (const f of data.memory) lines.push('', `### ${f.path}`, '', f.text.trim())
  }
  return lines.join('\n') + '\n'
}
