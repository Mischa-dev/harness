// What the coding-agents part asks of git: where a repository starts, a worktree of its own
// for each run, and what changed. Every git call is an argument list handed to the runner.
//
// Worktrees: each run gets a folder named after its task number and a random word, on a new
// branch, so two agents in the same repository never share files or a branch. Making
// worktrees of one repository is done one at a time (git locks its own files while it does).

import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Runner } from './process.ts'

export type Git = (args: string[], cwd: string) => Promise<{ ok: boolean; out: string; err: string }>

export const gitWith =
  (runner: Runner, env: Record<string, string | undefined>): Git =>
  async (args, cwd) => {
    // No pager, no prompt for a password, no editor: git must never wait for a person here.
    const done = await runner('git', ['--no-pager', ...args], { cwd, env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_PAGER: 'cat' }, timeoutMs: 120_000 })
    return { ok: done.code === 0 && !done.error, out: done.stdout.trim(), err: (done.error ?? done.stderr).trim() }
  }

/** The top of the repository a folder is in, or undefined when it is in none. */
export async function repoTop(git: Git, folder: string): Promise<string | undefined> {
  const top = await git(['rev-parse', '--show-toplevel'], folder)
  return top.ok && top.out ? top.out : undefined
}

export const headOf = async (git: Git, folder: string): Promise<string | undefined> => {
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD'], folder)
  return head.ok && head.out ? head.out : undefined
}

/** One at a time per repository. */
const queues = new Map<string, Promise<unknown>>()
function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(work, work)
  const settled = next.catch(() => {})
  queues.set(key, settled)
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  return next
}

export type Worktree = { top: string; path: string; folder: string; branch: string; base: string }

/** A short, safe piece of a branch or folder name. */
export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'agent'

/**
 * A new worktree for one run, on a new branch from the repository's current commit. `folder`
 * is where the agent works: the same place inside the worktree as the folder it was given.
 * Refuses a branch that already exists, rather than work on top of someone's branch.
 */
export async function makeWorktree(git: Git, options: { folder: string; under: string; name: string; branch?: string }): Promise<Worktree> {
  const top = await repoTop(git, options.folder)
  if (!top) throw Error(`${options.folder} is not in a git repository, and this agent works in a worktree of its own. Give a folder inside a repository, or set worktree to false for it.`)
  const base = await headOf(git, top)
  if (!base) throw Error(`The repository at ${top} has no commit yet, so there is nothing to make a worktree from.`)
  const id = `${slug(options.name)}-${randomBytes(3).toString('hex')}`
  const branch = options.branch?.trim() || `assistant/${id}`
  // A name git would read as an option, or not as a branch at all, is refused before git sees it.
  if (branch.startsWith('-') || !(await git(['check-ref-format', '--branch', branch], top)).ok) throw Error(`"${branch}" cannot be a branch name.`)
  return oneAtATime(top, async () => {
    if ((await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], top)).ok) throw Error(`The branch "${branch}" already exists in ${top}. Give another one, or leave it out to get a new one.`)
    mkdirSync(options.under, { recursive: true })
    const path = join(options.under, id)
    const made = await git(['worktree', 'add', '-b', branch, '--', path, base], top)
    if (!made.ok) throw Error(`git could not make a worktree at ${path}: ${made.err.slice(0, 500)}`)
    return { top, path, folder: join(path, relative(top, options.folder)), branch, base }
  })
}

/** Take a worktree and its branch away again. Only for one this part made and nothing changed in. */
export async function removeWorktree(git: Git, tree: Worktree): Promise<boolean> {
  return oneAtATime(tree.top, async () => {
    const gone = await git(['worktree', 'remove', '--force', '--', tree.path], tree.top)
    if (gone.ok) await git(['branch', '-D', '--', tree.branch], tree.top)
    return gone.ok
  })
}

export type Changes = { stat: string; diff: string; untracked: string[]; commits: string; any: boolean }

/** What changed in a folder since a commit: committed or not, and the new files git does not track yet. */
export async function changesSince(git: Git, folder: string, base: string): Promise<Changes> {
  const stat = (await git(['diff', '--stat', base, '--', '.'], folder)).out
  const diff = (await git(['diff', base, '--', '.'], folder)).out
  const untracked = (await git(['ls-files', '--others', '--exclude-standard', '--', '.'], folder)).out.split('\n').filter(Boolean)
  const commits = (await git(['log', '--oneline', `${base}..HEAD`], folder)).out
  return { stat, diff, untracked, commits, any: !!(diff || untracked.length || commits) }
}
