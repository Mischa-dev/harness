// One run of a coding agent, from start to the text the assistant gets back: wait for a free
// slot, make a worktree when the agent works in one, start the program from its argument list,
// show what it prints as progress, run the tests, and collect the diff and the agent's answer.
//
// Everything that touches the machine comes in through `RunDeps`, so a test can hand in a
// runner that records what it was asked to start. Every text that comes back passes through
// `scrub` first, so a secret that was filled in never reaches the model or the activity log.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { agentsSettings, expandArgs, pickAgent, taskInArgs } from './settings.ts'
import { changesSince, gitWith, headOf, makeWorktree, removeWorktree, repoTop, type Worktree } from './git.ts'
import { cleanEnv, type Runner } from './process.ts'

export type Job = { title: string; agent?: string; folder: string; task: string; branch?: string; test?: string[] }

/** What a part outside this folder gives a run: the secrets part's two functions, when it is loaded. */
export type Secrets = {
  fill(text: string, ctx: { config: Config; paths: Paths; tool: string; what?: string; unknown?: 'leave' | 'refuse' }): { ok: true; text: string; used: string[] } | { ok: false; why: string }
  scrub(text: string, config: Config, paths: Paths): string
}

export type RunDeps = {
  runner: Runner
  env: Record<string, string | undefined>
  secrets?: Secrets
  /** For the time it took. The assistant's clock, so tests can move it. */
  now(): number
}

export type RunContext = {
  config: Config
  paths: Paths
  signal: AbortSignal
  /** A line in the activity log. */
  log(text: string): void
  /** The latest progress, replacing the one before. */
  progress(text: string): void
  /** Used for the worktree's name: the task's number, say. */
  id: string
}

export type RunOutcome = { ok: boolean; text: string; agent: string; worktree?: Worktree }

/** "~/code/app" and relative paths, taken from the owner's home folder. */
export function folderOf(text: string): string {
  const raw = text.trim()
  const expanded = raw === '~' ? homedir() : raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw
  return isAbsolute(expanded) ? resolve(expanded) : resolve(homedir(), expanded)
}

/** Checks a run can be started at all, before it waits in the queue: the agent exists and the folder is there. */
export function checkJob(config: Config, job: Pick<Job, 'agent' | 'folder' | 'task'>): { name: string; folder: string } {
  const { name } = pickAgent(config, job.agent)
  if (!job.task.trim()) throw Error('Give the coding agent a task.')
  const folder = folderOf(job.folder)
  const stat = statSync(folder, { throwIfNoEntry: false })
  if (!stat?.isDirectory()) throw Error(`There is no folder ${folder}.`)
  return { name, folder }
}

// --- how many at once --------------------------------------------------------------------------------
// Counted per home in this process. Someone waiting is let in, in order, when a run ends.

const slots = new Map<string, { busy: number; waiting: (() => void)[] }>()

async function takeSlot(key: string, most: number, signal: AbortSignal, onWait: () => void): Promise<() => void> {
  let entry = slots.get(key)
  if (!entry) slots.set(key, (entry = { busy: 0, waiting: [] }))
  const slot = entry
  while (slot.busy >= most) {
    onWait()
    await new Promise<void>((go, stop) => {
      const wake = () => {
        signal.removeEventListener('abort', abort)
        go()
      }
      const abort = () => {
        slot.waiting = slot.waiting.filter((w) => w !== wake)
        stop(Error('Stopped.'))
      }
      if (signal.aborted) return abort()
      slot.waiting.push(wake)
      signal.addEventListener('abort', abort, { once: true })
    })
  }
  slot.busy++
  let given = false
  return () => {
    if (given) return
    given = true
    slot.busy--
    slot.waiting.shift()?.()
  }
}

/** How many runs are going right now in this home. */
export const runningIn = (root: string) => slots.get(root)?.busy ?? 0

// --- one run -----------------------------------------------------------------------------------------------

const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n…(${text.length - most} more characters)` : text)
const clipEnd = (text: string, most: number) => (text.length > most ? `…(${text.length - most} characters before this)\n${text.slice(text.length - most)}` : text)
const minutes = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : `${Math.round(ms / 60_000)} minutes`)

export async function runAgent(job: Job, ctx: RunContext, deps: RunDeps): Promise<RunOutcome> {
  const { config, paths, signal } = ctx
  const settings = agentsSettings(config)
  const { name, agent } = pickAgent(config, job.agent)
  const { folder } = checkJob(config, job)
  const scrub = (text: string) => (deps.secrets ? deps.secrets.scrub(text, config, paths) : text)
  const git = gitWith(deps.runner, cleanEnv(deps.env))

  // Secrets the task or the agent's environment name are filled in now, only where their settings let them reach this agent.
  const fill = (text: string) => {
    if (!deps.secrets) return text
    const filled = deps.secrets.fill(text, { config, paths, tool: 'code_agent', what: name })
    if (!filled.ok) throw Error(filled.why)
    return filled.text
  }
  const task = fill(job.task)
  const extraEnv = Object.fromEntries(Object.entries(agent.env ?? {}).map(([key, value]) => [key, fill(value)]))

  const release = await takeSlot(paths.root, settings.parallel, signal, () => ctx.progress(`Waiting for a free slot: ${settings.parallel} coding agents already run.`))
  let tree: Worktree | undefined
  let scratch: string | undefined
  try {
    let workIn = folder
    let base: string | undefined
    if (agent.worktree) {
      const under = settings.worktrees ? resolve(paths.root, settings.worktrees) : join(paths.workspace, 'worktrees')
      tree = await makeWorktree(git, { folder, under, name: `${ctx.id}-${name}`, branch: job.branch })
      workIn = tree.folder
      base = tree.base
      ctx.log(`${name} works in ${tree.path}, on the new branch ${tree.branch}.`)
    } else if (await repoTop(git, folder)) base = await headOf(git, folder)

    scratch = mkdtempSync(join(tmpdir(), 'assistant-agent-'))
    const output = join(scratch, 'answer.txt')
    const args = expandArgs(agent.args, { task, folder: workIn, output, branch: tree?.branch ?? '' })
    const started = deps.now()
    ctx.log(`${name} started on "${job.title}" in ${workIn}.`)
    ctx.progress(`${name} is working in ${workIn}.`)

    // What it printed last, shown as progress every few seconds. Kept short: it is for a glance.
    let recent = ''
    let shown = ''
    const tick = setInterval(() => {
      const lines = scrub(recent).split('\n').filter((l) => l.trim()).slice(-8).join('\n')
      if (lines && lines !== shown) ctx.progress(`${name} is working (${minutes(deps.now() - started)} so far). Last output:\n${(shown = lines)}`)
    }, settings.progressSeconds * 1000)
    tick.unref()
    let done
    try {
      done = await deps.runner(agent.command, args, {
        cwd: workIn,
        env: { ...cleanEnv(deps.env), ...extraEnv },
        stdin: taskInArgs(agent.args) ? undefined : task,
        signal,
        timeoutMs: agent.timeoutMinutes * 60_000,
        keepChars: Math.max(settings.resultChars * 4, 200_000),
        onOutput: (text) => {
          recent = (recent + text).slice(-4000)
        },
      })
    } finally {
      clearInterval(tick)
    }
    if (done.aborted || signal.aborted) throw Error('Stopped.')
    const took = deps.now() - started

    let answer = ''
    if (agent.resultFrom === 'file') {
      try {
        answer = readFileSync(output, 'utf8')
      } catch {
        answer = ''
      }
    }
    if (!answer.trim()) answer = done.stdout
    const ended = done.error
      ? `could not be started: ${done.error}`
      : done.timedOut
        ? `ran out of time after ${agent.timeoutMinutes} minutes and was stopped`
        : done.code === 0
          ? `finished in ${minutes(took)}`
          : `ended with exit code ${done.code ?? done.signal} after ${minutes(took)}`

    // The tests: the call's own, the agent's, or the part's. Started like the agent: a program and its arguments.
    const test = job.test?.length ? job.test : agent.test?.length ? agent.test : settings.test
    let tests = ''
    if (test.length && !done.error) {
      ctx.progress(`Running the tests: ${test.join(' ')}`)
      const ran = await deps.runner(test[0]!, test.slice(1), { cwd: workIn, env: cleanEnv(deps.env), signal, timeoutMs: settings.testMinutes * 60_000, keepChars: settings.resultChars * 2 })
      if (ran.aborted || signal.aborted) throw Error('Stopped.')
      const verdict = ran.error ? `could not be started: ${ran.error}` : ran.timedOut ? `ran out of time after ${settings.testMinutes} minutes` : ran.code === 0 ? 'passed' : `failed (exit code ${ran.code ?? ran.signal})`
      tests = `Tests (${test.join(' ')}): ${verdict}\n${clipEnd(`${ran.stdout}${ran.stderr ? `\n${ran.stderr}` : ''}`.trim(), settings.resultChars)}`
    }

    let changes = ''
    let changed = true
    if (base) {
      const c = await changesSince(git, workIn, base)
      changed = c.any
      changes = c.any
        ? [c.commits && `Commits:\n${c.commits}`, c.stat && `Changed files:\n${c.stat}`, c.untracked.length ? `New files not yet added to git:\n${c.untracked.join('\n')}` : '', c.diff && `Diff against ${base.slice(0, 12)}:\n${clip(c.diff, settings.resultChars)}`].filter(Boolean).join('\n\n')
        : 'Nothing changed in the folder.'
    } else changes = 'The folder is not in a git repository, so there is no diff to show.'

    let where = `Folder: ${workIn}`
    if (tree) {
      if (!changed && settings.removeEmptyWorktrees && (await removeWorktree(git, tree))) where = `Nothing changed, so its worktree and branch ${tree.branch} were taken away again.`
      else where = `Worktree: ${tree.path}, branch ${tree.branch} (from ${tree.base.slice(0, 12)} in ${tree.top}). Merge it from there, or remove it with: git -C ${tree.top} worktree remove ${tree.path}`
    }

    const ok = !done.error && !done.timedOut && done.code === 0
    const stderr = !ok && done.stderr.trim() ? `\n\nWhat it printed on stderr, last part:\n${clipEnd(done.stderr.trim(), Math.min(4000, settings.resultChars))}` : ''
    const text = scrub(
      [`The coding agent ${name} ${ended}.`, where, `Its answer:\n${clipEnd(answer.trim(), settings.resultChars) || '(nothing)'}${stderr}`, tests, changes].filter(Boolean).join('\n\n'),
    )
    ctx.log(scrub(`${name} ${ended} on "${job.title}"${tree ? ` (branch ${tree.branch})` : ''}.`))
    return { ok, text, agent: name, worktree: tree }
  } finally {
    release()
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  }
}
