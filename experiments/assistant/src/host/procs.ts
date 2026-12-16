// Long-running processes the assistant keeps: dev servers, workers, watchers, tunnels, and the
// services it deploys when the machine has no service manager of its own. A process outlives
// the turn that started it and the assistant itself: it is started in a session of its own,
// its output goes to a log file, and its record (pid, how to tell it is still the same process,
// what to do when it ends) is a file, so after a restart the assistant finds it again.
//
// Two ways to start one (settings.host.launcher):
//   detached     a child in a process group of its own, left running when the assistant ends
//   systemd-run  a transient systemd user unit, for when the assistant itself runs under
//                systemd: a plain child would be inside the assistant's own unit and be ended
//                with it on a restart
// "auto" picks systemd-run when the assistant runs as a systemd service and the program is
// there, and detached otherwise.
//
// What happens when one ends is its `restart`: "no", "on-failure" (ended with an error) or
// "always". Restarts back off, and a process that keeps failing is given up on ("failed")
// after settings.host.maxRestarts in ten minutes, so a broken server does not spin forever.
// tick() does all of this; the part calls it every few seconds.
//
// Programs start from a name and an argument list, never a shell line. To run a shell line,
// say so: ["sh", "-c", "…"].

import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { readRecord, safeName, tailFile, writeRecord, type HostDirs } from './files.ts'

export type Restart = 'no' | 'on-failure' | 'always'
export type Ready = { port?: number; url?: string; text?: string; timeoutSeconds?: number }

export type Proc = {
  name: string
  argv: string[]
  cwd: string
  /** Variables on top of the assistant's own environment. Values may name secrets: {{secret:NAME}}. */
  env: Record<string, string>
  restart: Restart
  /** Start it again when the assistant starts, if it is not running. */
  boot: boolean
  /** What it is for, in a few words. */
  about: string
  /** Who keeps it: the model directly, a service, a tunnel. A tunnel or service is stopped through its own tool. */
  role: 'process' | 'service' | 'tunnel'
  ready?: Ready
  log: string
  state: 'starting' | 'running' | 'exited' | 'failed' | 'stopped'
  pid?: number
  /** On Linux, the process's start time in clock ticks, so a reused pid is not taken for it. */
  token?: string
  /** The systemd unit, when started with systemd-run. */
  unit?: string
  started?: number
  ended?: number
  exitCode?: number | null
  /** When each restart happened, the last ten minutes' worth. */
  restarts: number[]
  /** When it is to be started again, after a back-off. */
  againAt?: number
  why?: string
}

export type ProcDeps = {
  dirs: HostDirs
  now(): number
  log(text: string): void
  /** Fill {{secret:NAME}} in an environment value. Throws with a reason when it may not. */
  fill(value: string): string
  /** Hide secret values in text shown to the model. */
  scrub(text: string): string
  launcher: 'auto' | 'detached' | 'systemd-run'
  restartDelaySeconds: number
  maxRestarts: number
  keepLogBytes: number
  /** Runs a program and waits for it; used for systemctl and systemd-run. */
  run(argv: string[]): Promise<{ ok: boolean; out: string; err: string }>
  env: Record<string, string | undefined>
}

const TEN_MINUTES = 10 * 60_000
const fileOf = (dirs: HostDirs) => join(dirs.state, 'processes.json')

export function procs(dirs: HostDirs): Record<string, Proc> {
  return readRecord<Record<string, Proc>>(fileOf(dirs), {})
}
function save(dirs: HostDirs, all: Record<string, Proc>) {
  writeRecord(fileOf(dirs), all)
}
function update(dirs: HostDirs, name: string, change: (p: Proc) => void): Proc | undefined {
  const all = procs(dirs)
  const p = all[name]
  if (!p) return undefined
  change(p)
  save(dirs, all)
  return p
}

/** The start time of a process on Linux, from /proc. Undefined elsewhere or when it is gone. */
export function startToken(pid: number): string | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The command name is in brackets and may hold spaces; the fields after it are plain.
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  } catch {
    return undefined
  }
}

/** True when the pid is alive and, where it can be told, still the process that was started. */
export function alive(p: Pick<Proc, 'pid' | 'token'>): boolean {
  if (!p.pid) return false
  try {
    process.kill(p.pid, 0)
  } catch (e) {
    // EPERM: it exists but is someone else's, so it is not ours any more.
    return false
  }
  if (p.token) {
    const now = startToken(p.pid)
    if (now !== undefined && now !== p.token) return false
  }
  // A zombie still answers kill 0; on Linux its state says so.
  try {
    const stat = readFileSync(`/proc/${p.pid}/stat`, 'utf8')
    if (stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')) return false
  } catch {
    // Not Linux, or gone in between.
  }
  return true
}

/** Exit codes seen while the assistant was alive to see them. After a restart they are unknown. */
const seenExits = new Map<string, number | null>()

function rotate(log: string, keep: number) {
  try {
    if (existsSync(log) && statSync(log).size > keep) renameSync(log, `${log}.1`)
  } catch {
    // A log that cannot be rotated just grows.
  }
}

const useSystemdRun = async (deps: ProcDeps) => {
  if (deps.launcher === 'detached') return false
  if (deps.launcher === 'systemd-run') return true
  // auto: only when this assistant itself is a systemd service (INVOCATION_ID is set by systemd for its units).
  if (!deps.env.INVOCATION_ID || process.platform !== 'linux') return false
  return (await deps.run(['systemd-run', '--version'])).ok
}

async function launch(deps: ProcDeps, p: Proc): Promise<Pick<Proc, 'pid' | 'token' | 'unit'>> {
  mkdirSync(deps.dirs.logs, { recursive: true })
  rotate(p.log, deps.keepLogBytes)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(p.env)) env[k] = deps.fill(v)
  writeFileSync(p.log, `\n--- started ${new Date(deps.now()).toISOString()}: ${p.argv.join(' ')}\n`, { flag: 'a' })
  if (await useSystemdRun(deps)) {
    const unit = `assistant-${p.name}-${Math.random().toString(36).slice(2, 7)}`
    // The environment goes through a file only the owner can read, never on a command line.
    mkdirSync(deps.dirs.secret, { recursive: true, mode: 0o700 })
    const envFile = join(deps.dirs.secret, `${p.name}.env`)
    writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n', { mode: 0o600 })
    const argv = ['systemd-run', '--user', '--collect', '--quiet', `--unit=${unit}`, `--working-directory=${p.cwd}`, '-p', `EnvironmentFile=${envFile}`, '-p', `StandardOutput=append:${p.log}`, '-p', `StandardError=append:${p.log}`, '--', ...p.argv]
    const done = await deps.run(argv)
    if (!done.ok) throw Error(`systemd-run could not start it: ${done.err.slice(0, 400)}`)
    const pid = Number((await deps.run(['systemctl', '--user', 'show', '--property=MainPID', '--value', unit])).out.trim())
    return { pid: pid || undefined, token: pid ? startToken(pid) : undefined, unit }
  }
  const fd = openSync(p.log, 'a')
  try {
    const child = await new Promise<ReturnType<typeof spawn>>((resolve, reject) => {
      const c = spawn(p.argv[0]!, p.argv.slice(1), { cwd: p.cwd, env: { ...deps.env, ...env } as NodeJS.ProcessEnv, detached: true, stdio: ['ignore', fd, fd], shell: false, windowsHide: true })
      c.once('spawn', () => resolve(c))
      c.once('error', reject)
    })
    const name = p.name
    const pid = child.pid!
    child.once('exit', (code, signal) => seenExits.set(`${name}:${pid}`, code ?? (signal ? 128 : null)))
    child.unref()
    return { pid, token: startToken(pid) }
  } finally {
    closeSync(fd)
  }
}

export type StartInput = {
  name: string
  argv: string[]
  cwd: string
  env?: Record<string, string>
  restart?: Restart
  boot?: boolean
  about?: string
  role?: Proc['role']
  ready?: Ready
}

/** Start a process, or start again one that has ended. Refuses a name that is running. */
export async function startProc(deps: ProcDeps, input: StartInput): Promise<Proc> {
  const name = safeName(input.name, 'process name')
  if (!input.argv.length || !input.argv[0]) throw Error('Give the program to run and its arguments, as a list: ["npm", "run", "dev"].')
  if (!existsSync(input.cwd)) throw Error(`The folder ${input.cwd} does not exist.`)
  const before = procs(deps.dirs)[name]
  if (before && (before.state === 'running' || before.state === 'starting') && alive(before)) throw Error(`A process called "${name}" is already running (pid ${before.pid}). Stop it first, restart it, or pick another name.`)
  const p: Proc = {
    name,
    argv: input.argv,
    cwd: input.cwd,
    env: input.env ?? {},
    restart: input.restart ?? 'no',
    boot: input.boot ?? input.restart === 'always',
    about: input.about ?? '',
    role: input.role ?? 'process',
    ready: input.ready,
    log: join(deps.dirs.logs, `${name}.log`),
    state: 'starting',
    restarts: before?.restarts ?? [],
  }
  const got = await launch(deps, p)
  Object.assign(p, got, { state: 'running', started: deps.now() })
  const all = procs(deps.dirs)
  all[name] = p
  save(deps.dirs, all)
  deps.log(`Started process "${name}" (pid ${p.pid}): ${p.argv.join(' ')}`)
  return p
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function portOpen(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(1000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

async function urlAnswers(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' })
    return res.status < 500
  } catch {
    return false
  }
}

/** Wait until a check passes: a port that takes connections, an address that answers, or words in the log. */
export async function waitReady(p: Pick<Proc, 'pid' | 'token' | 'log'> | undefined, ready: Ready, signal?: AbortSignal): Promise<{ ok: boolean; text: string }> {
  const until = Date.now() + (ready.timeoutSeconds ?? 30) * 1000
  while (Date.now() < until && !signal?.aborted) {
    if (p && !alive(p)) return { ok: false, text: 'it ended before it was ready' }
    if (ready.port !== undefined && (await portOpen(ready.port))) return { ok: true, text: `port ${ready.port} takes connections` }
    if (ready.url && (await urlAnswers(ready.url))) return { ok: true, text: `${ready.url} answers` }
    if (ready.text && p && tailFile(p.log, 200).includes(ready.text)) return { ok: true, text: `the log says "${ready.text}"` }
    if (ready.port === undefined && !ready.url && !ready.text) return { ok: true, text: 'it is running' }
    await sleep(300)
  }
  return { ok: false, text: `not ready after ${ready.timeoutSeconds ?? 30} seconds` }
}

/** Stop a process and everything it started. It stays stopped: no restart. */
export async function stopProc(deps: ProcDeps, name: string, graceMs = 5000): Promise<string> {
  const p = procs(deps.dirs)[name]
  if (!p) throw Error(`There is no process called "${name}".`)
  if (p.unit) await deps.run(['systemctl', '--user', 'stop', p.unit])
  else if (alive(p)) {
    const signal = (sig: NodeJS.Signals) => {
      try {
        process.kill(-p.pid!, sig)
      } catch {
        try {
          process.kill(p.pid!, sig)
        } catch {
          // Gone already.
        }
      }
    }
    signal('SIGTERM')
    const end = Date.now() + graceMs
    while (Date.now() < end && alive(p)) await sleep(100)
    if (alive(p)) signal('SIGKILL')
  }
  update(deps.dirs, name, (q) => {
    q.state = 'stopped'
    q.ended = deps.now()
    q.againAt = undefined
  })
  deps.log(`Stopped process "${name}".`)
  return `Stopped "${name}".`
}

export async function restartProc(deps: ProcDeps, name: string): Promise<Proc> {
  const p = procs(deps.dirs)[name]
  if (!p) throw Error(`There is no process called "${name}".`)
  if (alive(p)) await stopProc(deps, name)
  return startProc(deps, { ...p, env: p.env })
}

/** Forget a stopped process: its record and its log. */
export function forgetProc(deps: ProcDeps, name: string): string {
  const all = procs(deps.dirs)
  const p = all[name]
  if (!p) throw Error(`There is no process called "${name}".`)
  if (alive(p)) throw Error(`"${name}" is still running. Stop it first.`)
  delete all[name]
  save(deps.dirs, all)
  rmSync(p.log, { force: true })
  rmSync(`${p.log}.1`, { force: true })
  return `Forgot "${name}".`
}

export function logsOf(deps: Pick<ProcDeps, 'dirs' | 'scrub'>, name: string, lines = 80): string {
  const p = procs(deps.dirs)[name]
  if (!p) throw Error(`There is no process called "${name}".`)
  return deps.scrub(tailFile(p.log, Math.max(1, Math.min(lines, 2000))))
}

/**
 * Look at every process: mark the ones that ended, and start again the ones whose `restart`
 * says so, with a back-off and a limit. Returns what changed, one line each, for the log and
 * for the owner when something gave up.
 */
export async function tick(deps: ProcDeps): Promise<{ ended: string[]; restarted: string[]; failed: string[] }> {
  const out = { ended: [] as string[], restarted: [] as string[], failed: [] as string[] }
  const now = deps.now()
  for (const p of Object.values(procs(deps.dirs))) {
    if (p.state === 'running' && !alive(p)) {
      const code = seenExits.has(`${p.name}:${p.pid}`) ? seenExits.get(`${p.name}:${p.pid}`)! : null
      seenExits.delete(`${p.name}:${p.pid}`)
      const again = p.restart === 'always' || (p.restart === 'on-failure' && code !== 0)
      const recent = p.restarts.filter((t) => now - t < TEN_MINUTES)
      update(deps.dirs, p.name, (q) => {
        q.state = 'exited'
        q.ended = now
        q.exitCode = code
        q.restarts = recent
        if (again && recent.length >= deps.maxRestarts) {
          q.state = 'failed'
          q.why = `ended ${recent.length + 1} times in ten minutes${code !== null ? `, last with code ${code}` : ''}; given up`
        } else if (again) q.againAt = now + deps.restartDelaySeconds * 1000 * 2 ** Math.min(recent.length, 5)
      })
      out.ended.push(`${p.name} ended${code !== null ? ` with code ${code}` : ''}`)
      if (again && recent.length >= deps.maxRestarts) out.failed.push(p.name)
      deps.log(`Process "${p.name}" ended${code !== null ? ` with code ${code}` : ' (code unknown)'}.`)
      continue
    }
    if (p.state === 'exited' && p.againAt !== undefined && now >= p.againAt) {
      try {
        await startProc(deps, { ...p })
        update(deps.dirs, p.name, (q) => {
          q.restarts = [...q.restarts.filter((t) => now - t < TEN_MINUTES), now]
          q.againAt = undefined
        })
        out.restarted.push(p.name)
      } catch (e) {
        update(deps.dirs, p.name, (q) => {
          q.state = 'failed'
          q.why = `could not start again: ${e instanceof Error ? e.message : String(e)}`
        })
        out.failed.push(p.name)
      }
    }
  }
  return out
}

/** When the assistant starts: bring back what should be running and is not. */
export async function boot(deps: ProcDeps): Promise<string[]> {
  const started: string[] = []
  for (const p of Object.values(procs(deps.dirs))) {
    if (!p.boot || p.state === 'stopped' || p.state === 'failed') continue
    if (alive(p)) continue
    try {
      await startProc(deps, { ...p })
      started.push(p.name)
    } catch (e) {
      deps.log(`Could not start "${p.name}" again at start: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return started
}

/** A process as the model and the report see it. */
export function procView(p: Proc) {
  const up = p.state === 'running' && alive(p)
  return {
    name: p.name,
    role: p.role,
    about: p.about,
    command: p.argv.join(' '),
    cwd: p.cwd,
    state: p.state === 'running' && !up ? 'exited' : p.state,
    pid: up ? p.pid : undefined,
    started: p.started,
    ended: p.ended,
    exitCode: p.exitCode,
    restart: p.restart,
    restarts: p.restarts.length,
    why: p.why,
    log: p.log,
  }
}
