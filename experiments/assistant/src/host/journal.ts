// The host journal: one line for every change the assistant makes to the machine it runs on,
// each with a note of how to reverse it. Full power with no asks is only safe enough when a
// change can be looked back at and taken back, so every host tool writes here before it
// returns, and the model writes here itself (host_note) after changing the machine with a plain
// shell command ("installed ripgrep with apt; undo: apt remove ripgrep").
//
// An undo note is a list of steps. Most can be run by the assistant ("host_undo"):
//   run      a program and its arguments, never a shell line
//   restore  put a file back as it was (from a copy taken before), or remove it if it was new
//   remove   take away a folder or file the change made
//   stop     stop a process the host part keeps running
//   restart  start one of them again (after a rollback put its old files back)
//   link     point a symbolic link back where it pointed (a release's "current")
// and one cannot:
//   hand     words for a person or the model, for what no program can reverse (a message sent)
//
// The journal is <state>/host/changes.json. It keeps the newest `keep` entries (settings).

import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { readRecord, writeRecord, type HostDirs } from './files.ts'

export type UndoStep =
  | { kind: 'run'; argv: string[]; cwd?: string }
  | { kind: 'restore'; path: string; backup: string | null }
  | { kind: 'remove'; path: string }
  | { kind: 'stop'; process: string }
  | { kind: 'restart'; process: string }
  | { kind: 'link'; path: string; to: string }
  | { kind: 'hand'; text: string }

export type Change = {
  id: number
  at: number
  /** What kind of change: process, repo, job, service, deploy, tunnel, file, package, note… */
  kind: string
  /** One line, in words: "Installed the service blog (systemd)". */
  what: string
  /** The steps that reverse it, in order. Empty: nothing to reverse (it changed nothing lasting). */
  undo: UndoStep[]
  /** Which turn made it, when one did. */
  event?: number | null
  undone?: { at: number; ok: boolean; text: string }
}

type Journal = { next: number; changes: Change[] }

const fileOf = (dirs: HostDirs) => join(dirs.state, 'changes.json')

export function changes(dirs: HostDirs): Change[] {
  return readRecord<Journal>(fileOf(dirs), { next: 1, changes: [] }).changes
}

export function record(dirs: HostDirs, change: Omit<Change, 'id'>, keep = 500): Change {
  const journal = readRecord<Journal>(fileOf(dirs), { next: 1, changes: [] })
  const entry: Change = { id: journal.next, ...change }
  journal.next += 1
  journal.changes.push(entry)
  if (journal.changes.length > keep) journal.changes = journal.changes.slice(-keep)
  writeRecord(fileOf(dirs), journal)
  return entry
}

function mark(dirs: HostDirs, id: number, undone: Change['undone']) {
  const journal = readRecord<Journal>(fileOf(dirs), { next: 1, changes: [] })
  const entry = journal.changes.find((c) => c.id === id)
  if (entry) entry.undone = undone
  writeRecord(fileOf(dirs), journal)
}

/** Copy a file aside before changing it. Returns the copy, or null when the file did not exist yet. */
export function backup(dirs: HostDirs, path: string, now: number): string | null {
  if (!existsSync(path)) return null
  mkdirSync(dirs.backups, { recursive: true })
  const copy = join(dirs.backups, `${now}-${Math.random().toString(36).slice(2, 8)}-${path.split('/').pop()}`)
  copyFileSync(path, copy)
  return copy
}

/** A step as a person reads it. */
export function describeStep(step: UndoStep): string {
  switch (step.kind) {
    case 'run':
      return `run: ${step.argv.join(' ')}${step.cwd ? ` (in ${step.cwd})` : ''}`
    case 'restore':
      return step.backup ? `put ${step.path} back as it was` : `remove ${step.path}, which the change made`
    case 'remove':
      return `remove ${step.path}`
    case 'stop':
      return `stop the process "${step.process}"`
    case 'restart':
      return `restart the process "${step.process}"`
    case 'link':
      return `point ${step.path} back at ${step.to}`
    case 'hand':
      return `by hand: ${step.text}`
  }
}

export type UndoDeps = {
  run(argv: string[], cwd?: string): Promise<{ ok: boolean; text: string }>
  stop(process: string): Promise<string>
  restart(process: string): Promise<string>
  now(): number
}

/**
 * Carry out a change's undo note, step by step, stopping at the first step that fails. A step
 * "hand" is not done: it is reported, and the change is marked undone only in part.
 */
export async function undo(dirs: HostDirs, id: number, deps: UndoDeps): Promise<{ ok: boolean; text: string }> {
  const entry = changes(dirs).find((c) => c.id === id)
  if (!entry) return { ok: false, text: `There is no host change #${id}.` }
  if (entry.undone?.ok) return { ok: false, text: `Change #${id} was already undone.` }
  if (!entry.undo.length) return { ok: false, text: `Change #${id} (${entry.what}) left nothing to undo.` }
  const lines: string[] = []
  let ok = true
  // Steps are written in the order they undo, so they run in order.
  for (const step of entry.undo) {
    try {
      if (step.kind === 'run') {
        const done = await deps.run(step.argv, step.cwd)
        lines.push(`${done.ok ? 'done' : 'FAILED'}: ${describeStep(step)}${done.text ? `\n${done.text.slice(-800)}` : ''}`)
        if (!done.ok) ok = false
      } else if (step.kind === 'restore') {
        if (step.backup) copyFileSync(step.backup, step.path)
        else rmSync(step.path, { force: true })
        lines.push(`done: ${describeStep(step)}`)
      } else if (step.kind === 'remove') {
        rmSync(step.path, { recursive: true, force: true })
        lines.push(`done: ${describeStep(step)}`)
      } else if (step.kind === 'stop') {
        lines.push(`done: ${await deps.stop(step.process)}`)
      } else if (step.kind === 'restart') {
        lines.push(`done: ${await deps.restart(step.process)}`)
      } else if (step.kind === 'link') {
        pointLink(step.path, step.to)
        lines.push(`done: ${describeStep(step)}`)
      } else {
        lines.push(`left for you: ${step.text}`)
        ok = false
      }
    } catch (e) {
      lines.push(`FAILED: ${describeStep(step)}: ${e instanceof Error ? e.message : String(e)}`)
      ok = false
    }
    if (!ok && step.kind !== 'hand') break
  }
  const text = `${ok ? 'Undid' : 'Tried to undo'} #${id} (${entry.what}):\n${lines.join('\n')}`
  mark(dirs, id, { at: deps.now(), ok, text })
  return { ok, text }
}

/** Point a symbolic link at a new target in one step: a new link beside it, renamed over it. */
export function pointLink(path: string, to: string) {
  const temp = `${path}.next-${process.pid}`
  rmSync(temp, { force: true })
  symlinkSync(to, temp)
  renameSync(temp, path)
}
