// Starting a program and waiting for it: the coding agent, git, a test command. A program is
// always started from its name and an argument list, never from a command line, so nothing in
// a task or a setting is ever read by a shell.
//
// Tests replace `Runner` with one that records what it was asked to start (see agents.ts,
// `agentDeps`). To change how programs are stopped, see stop() below.

import { spawn } from 'node:child_process'

export type RunOptions = {
  cwd: string
  env: Record<string, string | undefined>
  /** Given on standard input, then closed. Left out: standard input is empty. */
  stdin?: string
  /** Stopping it: the owner stopped the task, or the assistant is closing. */
  signal?: AbortSignal
  /** Stop it after this long. */
  timeoutMs?: number
  /** Called with each piece of output as it comes, both streams. */
  onOutput?: (text: string) => void
  /** Keep at most this many characters of each stream: the last ones. */
  keepChars?: number
}
export type RunResult = { code: number | null; signal: string | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean; error?: string }
export type Runner = (file: string, args: string[], options: RunOptions) => Promise<RunResult>

/** The last `most` characters of a growing text. */
const tail = (text: string, most: number) => (text.length > most ? text.slice(text.length - most) : text)

/** How long a program has between being asked to stop and being made to. */
const GRACE_MS = 5000

/**
 * The real runner. The program gets a process group of its own, so stopping it stops whatever
 * it started too (a coding agent runs many programs). Never a shell: `shell` is false.
 */
export const liveRunner: Runner = (file, args, options) =>
  new Promise((resolve) => {
    const keep = options.keepChars ?? 1_000_000
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let settled = false
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) {
      resolve({ code: null, signal: null, stdout: '', stderr: '', timedOut: false, aborted: false, error: e instanceof Error ? e.message : String(e) })
      return
    }
    const stop = () => {
      const pid = child.pid
      if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return
      const kill = (sig: NodeJS.Signals) => {
        try {
          if (process.platform !== 'win32') process.kill(-pid, sig)
          else child.kill(sig)
        } catch {
          // Already gone.
        }
      }
      kill('SIGTERM')
      setTimeout(() => kill('SIGKILL'), GRACE_MS).unref()
    }
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          stop()
        }, options.timeoutMs)
      : undefined
    timer?.unref()
    const onAbort = () => {
      aborted = true
      stop()
    }
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener('abort', onAbort, { once: true })
    const finish = (result: Omit<RunResult, 'stdout' | 'stderr' | 'timedOut' | 'aborted'>) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      resolve({ ...result, stdout, stderr, timedOut, aborted })
    }
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      stdout = tail(stdout + chunk, keep)
      options.onOutput?.(chunk)
    })
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = tail(stderr + chunk, keep)
      options.onOutput?.(chunk)
    })
    // A program that does not read its input must not make the write fail loudly.
    child.stdin!.on('error', () => {})
    child.stdin!.end(options.stdin ?? '')
    child.on('error', (e) => finish({ code: null, signal: null, error: e.message }))
    child.on('close', (code, signal) => finish({ code, signal }))
  })

/** Where a program would be found on PATH, or undefined. Looked up by hand, so no shell is asked. */
export async function findProgram(command: string, env: Record<string, string | undefined> = process.env): Promise<string | undefined> {
  const { access, constants } = await import('node:fs/promises')
  const { delimiter, isAbsolute, join } = await import('node:path')
  const can = async (path: string) => {
    try {
      await access(path, constants.X_OK)
      return true
    } catch {
      return false
    }
  }
  if (command.includes('/') || isAbsolute(command)) return (await can(command)) ? command : undefined
  for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) if (await can(join(dir, command))) return join(dir, command)
  return undefined
}

/** Environment variables whose names say they hold a secret. A coding agent does not get the assistant's own; the same test the engine uses for shell commands. */
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i
/** Git's GIT_CONFIG_KEY_<n> holds the name of a setting, not a secret, and git refuses to start when one is missing beside GIT_CONFIG_COUNT. */
const NOT_SECRET = /^GIT_CONFIG_KEY_\d+$/
export const cleanEnv = (env: Record<string, string | undefined> = process.env): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(env).filter(([name]) => NOT_SECRET.test(name) || !SECRET_ENV.test(name)))
