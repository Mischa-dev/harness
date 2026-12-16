// Repository workspaces on disk: the assistant clones a repository once, and every piece of
// work on it gets a job: a git worktree of its own on a branch of its own, so several jobs (its
// own, a coding agent's, a deploy's) never share files. Builds, tests, commits and pushes then
// happen in the job's folder with the ordinary shell, as the owner would do them, with the
// owner's git settings and credentials.
//
//   <work>/repos/<repo>          the clone
//   <work>/jobs/<repo>/<job>     one worktree per job
//
// The record is <state>/host/repos.json. Every git call is an argument list.

import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readRecord, safeName, writeRecord, type HostDirs } from './files.ts'

export type Git = (args: string[], cwd: string) => Promise<{ ok: boolean; out: string; err: string }>

export type Repo = { name: string; path: string; url?: string; added: number; adopted: boolean; base: string }
export type Job = { repo: string; name: string; path: string; branch: string; base: string; from: string; created: number; about: string; state: 'open' | 'closed'; closed?: number }
type Record_ = { repos: Record<string, Repo>; jobs: Record<string, Job> }

const fileOf = (dirs: HostDirs) => join(dirs.state, 'repos.json')
export const repoRecord = (dirs: HostDirs): Record_ => readRecord<Record_>(fileOf(dirs), { repos: {}, jobs: {} })
const save = (dirs: HostDirs, r: Record_) => writeRecord(fileOf(dirs), r)
const jobKey = (repo: string, job: string) => `${repo}/${job}`

/** The repository's name from its address: "git@github.com:me/blog.git" is "blog". */
export const nameFromUrl = (url: string) =>
  url
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .pop()!
    .replace(/[^a-z0-9._-]+/gi, '-') || 'repo'

async function defaultBranch(git: Git, path: string): Promise<string> {
  const head = await git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], path)
  if (head.ok && head.out) return head.out.replace(/^origin\//, '')
  const current = await git(['rev-parse', '--abbrev-ref', 'HEAD'], path)
  return current.ok && current.out && current.out !== 'HEAD' ? current.out : 'main'
}

/**
 * Add a repository: clone it from an address, or take in a clone that is already on the
 * machine (a folder). A taken-in clone stays where it is and is never removed by undo.
 */
export async function addRepo(git: Git, dirs: HostDirs, input: { url?: string; folder?: string; name?: string }, now: number): Promise<{ repo: Repo; made: boolean }> {
  if (!input.url === !input.folder) throw Error('Give either url (to clone) or folder (a clone already on this machine).')
  const r = repoRecord(dirs)
  if (input.folder) {
    const path = resolve(input.folder.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'))
    const top = await git(['rev-parse', '--show-toplevel'], path)
    if (!top.ok) throw Error(`${path} is not inside a git repository.`)
    const name = safeName(input.name ?? top.out.split('/').pop()!, 'repository name')
    if (r.repos[name] && r.repos[name]!.path !== top.out) throw Error(`There is already a repository called "${name}" at ${r.repos[name]!.path}. Give another name.`)
    const repo: Repo = { name, path: top.out, added: now, adopted: true, base: await defaultBranch(git, top.out), url: (await git(['remote', 'get-url', 'origin'], top.out)).out || undefined }
    r.repos[name] = repo
    save(dirs, r)
    return { repo, made: false }
  }
  const url = input.url!.trim()
  // An address git would read as an option is refused before git sees it.
  if (url.startsWith('-')) throw Error(`"${url}" is not a repository address.`)
  const name = safeName(input.name ?? nameFromUrl(url), 'repository name')
  if (r.repos[name]) return { repo: r.repos[name]!, made: false }
  mkdirSync(dirs.repos, { recursive: true })
  const path = join(dirs.repos, name)
  if (existsSync(path)) throw Error(`${path} is already there but not in the record. Take it in with folder instead, or remove it.`)
  const cloned = await git(['clone', '--', url, path], dirs.repos)
  if (!cloned.ok) throw Error(`git could not clone ${url}: ${cloned.err.slice(0, 600)}`)
  const repo: Repo = { name, path, url, added: now, adopted: false, base: await defaultBranch(git, path) }
  r.repos[name] = repo
  save(dirs, r)
  return { repo, made: true }
}

/**
 * Open a job: fetch, then a new worktree on a new branch from the newest base (origin's copy
 * when there is a remote). `branch` may name an existing branch to keep working on it.
 */
export async function openJob(git: Git, dirs: HostDirs, input: { repo: string; job: string; branch?: string; from?: string; about?: string }, now: number): Promise<Job> {
  const r = repoRecord(dirs)
  const repo = r.repos[input.repo]
  if (!repo) throw Error(`There is no repository called "${input.repo}". Add it first with repo_add.`)
  const name = safeName(input.job, 'job name')
  const key = jobKey(repo.name, name)
  if (r.jobs[key]?.state === 'open') return r.jobs[key]!
  const hasRemote = (await git(['remote'], repo.path)).out.split('\n').includes('origin')
  if (hasRemote) await git(['fetch', '--prune', 'origin'], repo.path)
  const from = input.from?.trim() || repo.base
  if (from.startsWith('-')) throw Error(`"${from}" cannot be a starting point.`)
  const startAt = hasRemote && (await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${from}`], repo.path)).ok ? `origin/${from}` : from
  const base = (await git(['rev-parse', '--verify', '--quiet', `${startAt}^{commit}`], repo.path)).out
  if (!base) throw Error(`"${from}" is not a branch or commit in ${repo.name}.`)
  const branch = input.branch?.trim() || `assistant/${name}`
  if (branch.startsWith('-') || !(await git(['check-ref-format', '--branch', branch], repo.path)).ok) throw Error(`"${branch}" cannot be a branch name.`)
  const path = join(dirs.jobs, repo.name, name)
  if (existsSync(path)) throw Error(`${path} is already there. Close the old job first, or pick another job name.`)
  mkdirSync(join(dirs.jobs, repo.name), { recursive: true })
  const exists = (await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], repo.path)).ok
  const remoteBranch = !exists && hasRemote && (await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], repo.path)).ok
  const args = exists ? ['worktree', 'add', '--', path, branch] : remoteBranch ? ['worktree', 'add', '-b', branch, '--track', '--', path, `origin/${branch}`] : ['worktree', 'add', '-b', branch, '--', path, base]
  const made = await git(args, repo.path)
  if (!made.ok) throw Error(`git could not make the job's worktree: ${made.err.slice(0, 600)}`)
  const job: Job = { repo: repo.name, name, path, branch, base, from: startAt, created: now, about: input.about ?? '', state: 'open' }
  const after = repoRecord(dirs)
  after.jobs[key] = job
  save(dirs, after)
  return job
}

/** What a job has done so far: commits on its branch, files changed, whether it is pushed. */
export async function jobStatus(git: Git, job: Job): Promise<{ commits: string; changed: string; pushed: string }> {
  const commits = (await git(['log', '--oneline', `${job.base}..HEAD`], job.path)).out
  const changed = (await git(['status', '--short'], job.path)).out
  const upstream = await git(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], job.path)
  const pushed = upstream.ok ? (([behind, ahead]) => `${ahead} not pushed, ${behind} behind`)(upstream.out.split(/\s+/)) : 'no upstream yet'
  return { commits, changed, pushed }
}

/**
 * Close a job: remove its worktree. Its branch stays (pushed work is safe; unpushed commits
 * stay on the branch) unless `deleteBranch`. A worktree with changes not committed is kept
 * unless `force`.
 */
export async function closeJob(git: Git, dirs: HostDirs, input: { repo: string; job: string; force?: boolean; deleteBranch?: boolean }, now: number): Promise<string> {
  const r = repoRecord(dirs)
  const key = jobKey(input.repo, input.job)
  const job = r.jobs[key]
  if (!job || job.state !== 'open') throw Error(`There is no open job "${input.job}" in ${input.repo}.`)
  const repo = r.repos[job.repo]!
  if (!input.force && existsSync(job.path) && (await git(['status', '--porcelain'], job.path)).out) throw Error(`The job ${key} has changes that are not committed. Commit them, or close it with force to throw them away.`)
  if (existsSync(job.path)) {
    const gone = await git(['worktree', 'remove', ...(input.force ? ['--force'] : []), '--', job.path], repo.path)
    if (!gone.ok) throw Error(`git could not remove the worktree: ${gone.err.slice(0, 400)}`)
  } else await git(['worktree', 'prune'], repo.path)
  let branch = `Its branch ${job.branch} stays.`
  if (input.deleteBranch) branch = (await git(['branch', input.force ? '-D' : '-d', '--', job.branch], repo.path)).ok ? `Its branch ${job.branch} is deleted.` : `Its branch ${job.branch} stays: it has commits that are not merged (close with force to delete it anyway).`
  const after = repoRecord(dirs)
  after.jobs[key] = { ...job, state: 'closed', closed: now }
  save(dirs, after)
  return `Closed ${key}. ${branch}`
}
