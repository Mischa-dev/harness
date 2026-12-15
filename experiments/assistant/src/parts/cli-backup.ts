// "backup", "restore" and "export": keep a copy of the home folder, put one back, and get
// the conversation and memory out as something a person can read.
//
//   backup [file]        a tar.gz of the home; the database is copied safely while it runs
//   restore <file>       unpack a backup into the home (an empty one, or --force)
//   export [file]        messages and memory files as markdown, or --json
//
// The work is in src/cli/backup.ts.

import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { flag, noStrayOptions, option } from '../cli/args.ts'
import { collectExport, defaultBackupName, exportMarkdown, makeBackup, restoreBackup } from '../cli/backup.ts'
import { isRunning } from '../cli/client.ts'
import { envFile } from '../cli/envfile.ts'
import { command, fail, io, json, misuse, needHome, next, out, paint, prog } from '../cli/io.ts'
import { fromZoned, systemClock } from '../clock.ts'
import { loadConfig } from '../config.ts'
import { writeAtomic } from '../home.ts'

const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`)
const notUnderAgentOs = (what: string) => {
  if (process.env.AGENTOS_CONTRACT === '1') fail(`Under Agent OS the deployment keeps the state, so ${what} is done there.`)
}

command({
  name: 'backup',
  usage: 'backup [file or folder] [--with-secrets] [--without-workspace]',
  summary: 'Save the home folder as one file, safe to run while the assistant is working',
  group: 'Keep it safe',
  details:
    'The file holds the settings, rules, prompts, memory, activity, workspace and a consistent copy of the database. ' +
    'It leaves out the dashboard key and the keys in private/env unless you add --with-secrets; keep such a file as carefully as the keys themselves. ' +
    'Without a file name, or with a folder, the file gets the assistant\'s name and the date.',
  examples: ['backup', 'backup ~/backups', 'backup ~/backups/nyx.tar.gz', 'backup --with-secrets', 'backup --without-workspace'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const withSecrets = flag(args, 'with-secrets')
    const withoutWorkspace = flag(args, 'without-workspace')
    noStrayOptions(args, 'backup')
    notUnderAgentOs('a backup')
    needHome(paths)
    const now = systemClock.now()
    const name = loadConfig(paths).name
    // A folder as the target gets a dated file inside it.
    const dated = defaultBackupName(name, now)
    const target = !args[0] ? dated : existsSync(args[0]) && statSync(args[0]).isDirectory() ? join(args[0], dated) : args[0]
    const made = await makeBackup(paths, target, { withSecrets, withoutWorkspace, run: io().run, now, name })
    if (asJson) return json({ ...made, withSecrets, withoutWorkspace })
    out(`Saved ${made.file} (${size(made.bytes)}).`)
    if (made.left.length) out(`Left out: ${made.left.join(', and ')}.${withSecrets ? '' : ' Add --with-secrets to include the keys.'}`)
    if (withSecrets) out(paint.yellow('This file holds your keys. Keep it as carefully as you keep them.'))
    out(paint.dim(`Put it back with: ${next(paths, `restore ${made.file}`)}`))
  },
})

command({
  name: 'restore',
  usage: 'restore <file> [--force]',
  summary: 'Put a backup back, into an empty home or over the current one with --force',
  group: 'Keep it safe',
  details:
    'The archive is checked before anything is unpacked: an entry that would land outside the home folder stops the restore. ' +
    'With --force, what is in the home now is moved to a folder beside it, not deleted. Stop the assistant first. ' +
    'To restore somewhere else, name the folder with --home.',
  examples: ['restore nyx-backup-20261215-080000.tar.gz', 'restore backup.tar.gz --home ~/assistant-copy', 'restore backup.tar.gz --force'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const force = flag(args, 'force')
    noStrayOptions(args, 'restore')
    notUnderAgentOs('a restore')
    if (!args[0]) misuse(`Usage: ${prog()} restore <file> [--force]`)
    // Replacing the folder under a running assistant would leave it writing into the old one.
    if (existsSync(paths.config) && (await isRunning(paths))) fail(`The assistant in ${paths.root} is running. Stop it first, then restore.`)
    const done = await restoreBackup(paths, args[0], { force, run: io().run, now: systemClock.now() })
    if (asJson) return json({ home: paths.root, ...done })
    out(`Restored ${resolve(args[0])} into ${paths.root}.`)
    if (done.movedAside) out(`What was there before is now in ${done.movedAside}. Delete it when you are sure.`)
    if (!done.withSecrets) out(`The backup held no keys. A new dashboard key is made at the next start, so old dashboard links stop working, and the keys need storing again: ${next(paths, 'keys set <NAME>')}  (${envFile(paths)})`)
    out(paint.dim(`Check it with: ${next(paths, 'doctor')}`))
  },
})

command({
  name: 'export',
  usage: 'export [file] [--json] [--since YYYY-MM-DD] [--no-memory] [--no-messages]',
  summary: 'Write the conversation and the memory files out as markdown or JSON',
  group: 'Keep it safe',
  details: 'Without a file it prints to the terminal. It reads the database without changing it, so it is safe while the assistant runs. For a copy you can restore from, use backup.',
  examples: ['export conversation.md', 'export --json > everything.json', 'export --since 2026-12-01 --no-memory'],
  run({ paths, args }) {
    const asJson = flag(args, 'json')
    const since = option(args, 'since')
    const noMemory = flag(args, 'no-memory')
    const noMessages = flag(args, 'no-messages')
    noStrayOptions(args, 'export')
    needHome(paths)
    const config = loadConfig(paths)
    const day = since === undefined ? undefined : /^(\d{4})-(\d{2})-(\d{2})$/.exec(since)
    if (since !== undefined && !day) misuse('--since is a date written YYYY-MM-DD.')
    const from = day ? fromZoned({ y: +day[1]!, mo: +day[2]!, d: +day[3]!, h: 0, mi: 0 }, config.timezone) : undefined
    const data = collectExport(paths, config, { since: from, memory: !noMemory, messages: !noMessages, now: systemClock.now() })
    const text = asJson ? JSON.stringify(data, null, 2) + '\n' : exportMarkdown(data)
    if (!args[0]) return out(text.trimEnd())
    writeAtomic(resolve(args[0]), text)
    out(`Wrote ${resolve(args[0])}: ${data.messages.length} messages and ${data.memory.length} memory files.`)
  },
})
