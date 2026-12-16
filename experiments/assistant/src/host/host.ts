// The host: everything the assistant does to the machine it runs on, in one object the tools,
// the routes, the command line and the report share. It joins the pieces:
//
//   procs.ts     long-running processes that survive restarts
//   repos.ts     clones and a worktree per job
//   services.ts  services under systemd, launchd or its own supervisor
//   deploy       releases, the switch to a new one, health checks and rollback (below)
//   expose       tunnels that give a local port a public address (below)
//   journal.ts   a note of how to reverse every change
//
// Programs always start from an argument list. Every change goes in the journal before the
// call returns.

import { cpSync, existsSync, mkdirSync, readlinkSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { liveRunner, type Runner } from '../agents/process.ts'
import { hostDirs, readRecord, safeName, tailFile, writeRecord, type HostDirs } from './files.ts'
import { backup, changes, pointLink, record, undo as undoChange, type Change, type UndoStep } from './journal.ts'
import { alive, boot, forgetProc, logsOf, procs, procView, restartProc, startProc, stopProc, tick as tickProcs, waitReady, type ProcDeps, type Ready, type Restart } from './procs.ts'
import { addRepo, closeJob, jobStatus, openJob, repoRecord, type Git } from './repos.ts'
import { envFileText, servicePlan, unitName, type Manager, type ServicePlan, type ServiceSpec } from './services.ts'

export type TunnelKind = { command: string; args: string[]; url: string; about?: string }

export type HostSettings = {
  /** Where clones, job worktrees and releases go. Empty: <home>/workspace/host. */
  folder: string
  manager: 'auto' | Manager
  launcher: 'auto' | 'detached' | 'systemd-run'
  restartDelaySeconds: number
  maxRestarts: number
  keepLogKb: number
  keepReleases: number
  buildMinutes: number
  keepChanges: number
  /** Which kind of tunnel expose uses when none is named. */
  tunnel: string
  tunnels: Record<string, TunnelKind>
  report: { everyMinutes: number; toWorkspace: boolean; name: string }
}

export const HOST_DEFAULTS: HostSettings = {
  folder: '',
  manager: 'auto',
  launcher: 'auto',
  restartDelaySeconds: 3,
  maxRestarts: 5,
  keepLogKb: 2048,
  keepReleases: 5,
  buildMinutes: 20,
  keepChanges: 500,
  tunnel: 'cloudflared',
  // Ready examples, changed or added to in settings. {{port}} is the local port.
  tunnels: {
    cloudflared: { command: 'cloudflared', args: ['tunnel', '--no-autoupdate', '--url', 'http://localhost:{{port}}'], url: 'https://[a-z0-9-]+\\.trycloudflare\\.com', about: 'a quick tunnel with a random address, no account needed' },
    tailscale: { command: 'tailscale', args: ['funnel', '{{port}}'], url: 'https://[a-z0-9.-]+\\.ts\\.net\\S*', about: 'Tailscale Funnel on this machine\'s tailnet name' },
    ngrok: { command: 'ngrok', args: ['http', '{{port}}', '--log', 'stdout'], url: 'https://[a-z0-9.-]+\\.ngrok[a-z.-]*\\.(?:app|io|dev)', about: 'needs ngrok signed in' },
    ssh: { command: 'ssh', args: ['-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-R', '80:localhost:{{port}}', 'nokey@localhost.run'], url: 'https://[a-z0-9]+\\.lhr\\.life', about: 'localhost.run over ssh, no account needed' },
  },
  report: { everyMinutes: 5, toWorkspace: true, name: '' },
}

export type Service = { name: string; manager: Manager; unit: string; spec: Omit<ServiceSpec, 'env'> & { env: Record<string, string> }; file?: string; installed: number; ready?: Ready }
export type Release = { id: string; path: string; sha?: string; ref?: string; at: number; state: 'live' | 'previous' | 'failed' | 'pruned'; note: string }
export type Deploy = { name: string; from: { repo?: string; folder?: string; ref?: string }; build: string[][]; start: string[]; env: Record<string, string>; ready?: Ready; releases: Release[]; current?: string }
export type Tunnel = { name: string; port: number; via: string; process: string; created: number }

export type HostDeps = {
  root: string
  privateDir: string
  workspace: string
  stateDir: string
  settings: HostSettings
  now(): number
  log(text: string): void
  fill(value: string): string
  scrub(text: string): string
  env?: Record<string, string | undefined>
  runner?: Runner
  platform?: NodeJS.Platform
}

const words = (argv: string[]) => argv.join(' ')

export class Host {
  readonly dirs: HostDirs
  readonly settings: HostSettings
  private readonly deps: HostDeps
  private readonly runner: Runner
  private readonly env: Record<string, string | undefined>
  private managerFound?: Manager

  constructor(deps: HostDeps) {
    this.deps = deps
    this.settings = deps.settings
    this.dirs = hostDirs({ state: deps.stateDir, private: deps.privateDir, workspace: deps.workspace } as never, deps.settings.folder)
    this.runner = deps.runner ?? liveRunner
    this.env = deps.env ?? process.env
  }

  now = () => this.deps.now()

  /** Run a program, wait, and say how it went. Never through a shell. */
  async run(argv: string[], cwd = this.dirs.work, timeoutMs = 120_000, env: Record<string, string> = {}): Promise<{ ok: boolean; out: string; err: string }> {
    if (!argv.length || !argv[0]) return { ok: false, out: '', err: 'no program given' }
    mkdirSync(cwd, { recursive: true })
    const done = await this.runner(argv[0], argv.slice(1), { cwd, env: { ...this.env, ...env }, timeoutMs, keepChars: 200_000 })
    return { ok: done.code === 0 && !done.error, out: done.stdout, err: (done.error ? `${done.error}\n` : '') + done.stderr + (done.timedOut ? '\n(stopped: it ran too long)' : '') }
  }

  git: Git = async (args, cwd) => {
    const done = await this.run(['git', '--no-pager', ...args], cwd, 600_000, { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_PAGER: 'cat' })
    return { ok: done.ok, out: done.out.trim(), err: done.err.trim() }
  }

  procDeps(): ProcDeps {
    return {
      dirs: this.dirs,
      now: this.now,
      log: this.deps.log,
      fill: this.deps.fill,
      scrub: this.deps.scrub,
      launcher: this.settings.launcher,
      restartDelaySeconds: this.settings.restartDelaySeconds,
      maxRestarts: this.settings.maxRestarts,
      keepLogBytes: this.settings.keepLogKb * 1024,
      run: (argv) => this.run(argv, this.dirs.state, 30_000),
      env: this.env,
    }
  }

  note(kind: string, what: string, undo: UndoStep[], event?: number | null): Change {
    return record(this.dirs, { at: this.now(), kind, what, undo, event }, this.settings.keepChanges)
  }
  changes = () => changes(this.dirs)
  undo(id: number) {
    return undoChange(this.dirs, id, {
      run: async (argv, cwd) => {
        const done = await this.run(argv, cwd)
        return { ok: done.ok, text: this.deps.scrub((done.out + done.err).trim()) }
      },
      stop: (name) => this.stopAnything(name),
      restart: async (name) => {
        const service = this.services()[name.replace(/^svc-/, '')]
        if (service) return (await this.controlService(service.name, 'restart')).text
        await restartProc(this.procDeps(), name)
        return `Restarted "${name}".`
      },
      now: this.now,
    })
  }

  // --- processes -------------------------------------------------------------------------------

  async startProcess(input: { name: string; argv: string[]; cwd?: string; env?: Record<string, string>; restart?: Restart; boot?: boolean; about?: string; ready?: Ready }, event?: number | null, signal?: AbortSignal) {
    if (!input.cwd) mkdirSync(this.dirs.work, { recursive: true })
    const p = await startProc(this.procDeps(), { ...input, cwd: input.cwd ?? this.dirs.work, role: 'process' })
    this.note('process', `Started the process "${p.name}": ${words(p.argv)}`, [{ kind: 'stop', process: p.name }], event)
    const ready = input.ready ? await waitReady(p, input.ready, signal) : undefined
    return { p, ready }
  }
  async stopAnything(name: string): Promise<string> {
    const p = procs(this.dirs)[name]
    if (!p) throw Error(`There is no process called "${name}".`)
    return stopProc(this.procDeps(), name)
  }
  processes = () => Object.values(procs(this.dirs)).map(procView)
  logs = (name: string, lines?: number) => logsOf(this.procDeps(), name, lines)
  restartProcess = (name: string) => restartProc(this.procDeps(), name)
  forget = (name: string) => forgetProc(this.procDeps(), name)
  tick = () => tickProcs(this.procDeps())
  boot = () => boot(this.procDeps())

  // --- repositories and jobs ---------------------------------------------------------------------

  async addRepo(input: { url?: string; folder?: string; name?: string }, event?: number | null) {
    const { repo, made } = await addRepo(this.git, this.dirs, input, this.now())
    if (made) this.note('repo', `Cloned ${repo.url} into ${repo.path}`, [{ kind: 'remove', path: repo.path }], event)
    return repo
  }
  async openJob(input: { repo: string; job: string; branch?: string; from?: string; about?: string }, event?: number | null) {
    const job = await openJob(this.git, this.dirs, input, this.now())
    const repo = repoRecord(this.dirs).repos[job.repo]!
    this.note('job', `Opened the job ${job.repo}/${job.name} at ${job.path} on branch ${job.branch}`, [{ kind: 'run', argv: ['git', 'worktree', 'remove', '--force', '--', job.path], cwd: repo.path }, { kind: 'hand', text: `the branch ${job.branch} was kept; delete it with git branch -D ${job.branch} if it is not wanted` }], event)
    return job
  }
  async closeJob(input: { repo: string; job: string; force?: boolean; deleteBranch?: boolean }, event?: number | null) {
    const job = repoRecord(this.dirs).jobs[`${input.repo}/${input.job}`]
    const text = await closeJob(this.git, this.dirs, input, this.now())
    if (job) this.note('job', `Closed the job ${job.repo}/${job.name}`, input.deleteBranch ? [{ kind: 'hand', text: `the branch ${job.branch} was deleted; git reflog in ${repoRecord(this.dirs).repos[job.repo]?.path} still has its commits for a while` }] : [], event)
    return text
  }
  repos = () => repoRecord(this.dirs)
  jobStatus = (repo: string, job: string) => {
    const j = repoRecord(this.dirs).jobs[`${repo}/${job}`]
    if (!j) throw Error(`There is no job "${job}" in ${repo}.`)
    return jobStatus(this.git, j)
  }

  // --- services ---------------------------------------------------------------------------------

  async manager(): Promise<Manager> {
    if (this.settings.manager !== 'auto') return this.settings.manager
    if (this.managerFound) return this.managerFound
    const platform = this.deps.platform ?? process.platform
    if (platform === 'linux' && (await this.run(['systemctl', '--user', 'show-environment'], this.dirs.state, 10_000)).ok) this.managerFound = 'systemd'
    else if (platform === 'darwin' && (await this.run(['launchctl', 'print', `gui/${userInfo().uid}`], this.dirs.state, 10_000)).ok) this.managerFound = 'launchd'
    else this.managerFound = 'supervisor'
    return this.managerFound
  }

  services = () => readRecord<Record<string, Service>>(join(this.dirs.state, 'services.json'), {})
  private saveServices = (all: Record<string, Service>) => writeRecord(join(this.dirs.state, 'services.json'), all)

  private plan(manager: Manager, spec: ServiceSpec): ServicePlan {
    return servicePlan(manager, spec, { userHome: homedir(), configHome: this.env.XDG_CONFIG_HOME, uid: userInfo().uid, logs: this.dirs.logs, secret: this.dirs.secret, path: this.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' })
  }

  private async runAll(commands: string[][], what: string): Promise<string[]> {
    const out: string[] = []
    for (const argv of commands) {
      const done = await this.run(argv, this.dirs.state, 60_000)
      // launchd's bootout of an agent that is not loaded fails, and that is fine before a bootstrap.
      if (!done.ok && !(argv[0] === 'launchctl' && argv[1] === 'bootout')) throw Error(`${what}: ${words(argv)} failed: ${this.deps.scrub(done.err.trim()).slice(0, 600)}`)
      out.push(done.out.trim())
    }
    return out
  }

  /**
   * Install a service, or change one: write its unit (keeping the old one for undo), its
   * environment file (values filled in, readable by the owner only), and start it.
   */
  async installService(input: { name: string; argv: string[]; cwd: string; env?: Record<string, string>; restart?: 'on-failure' | 'always'; about?: string; ready?: Ready }, event?: number | null): Promise<{ service: Service; text: string; change: Change }> {
    const name = safeName(input.name, 'service name')
    if (!input.argv.length) throw Error('Give the program to run and its arguments, as a list.')
    if (!existsSync(input.cwd)) throw Error(`The folder ${input.cwd} does not exist.`)
    const manager = await this.manager()
    const before = this.services()[name]
    const raw = { name, argv: input.argv, cwd: input.cwd, env: input.env ?? {}, restart: input.restart ?? 'always', about: input.about ?? '' }
    const filled: ServiceSpec = { ...raw, env: Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [k, this.deps.fill(v)])) }
    let undo: UndoStep[]
    if (manager === 'supervisor') {
      if (before && procs(this.dirs)[unitName('supervisor', name)] && alive(procs(this.dirs)[unitName('supervisor', name)]!)) await stopProc(this.procDeps(), unitName('supervisor', name))
      await startProc(this.procDeps(), { name: unitName('supervisor', name), argv: raw.argv, cwd: raw.cwd, env: raw.env, restart: raw.restart, boot: true, about: raw.about, role: 'service' })
      undo = before ? [{ kind: 'hand', text: `the service ran before as: ${words(before.spec.argv)} in ${before.spec.cwd}; install it again with that to go back` }] : [{ kind: 'stop', process: unitName('supervisor', name) }]
    } else {
      const plan = this.plan(manager, filled)
      const old = backup(this.dirs, plan.file!, this.now())
      const oldEnv = plan.envFile ? backup(this.dirs, plan.envFile, this.now()) : null
      mkdirSync(join(plan.file!, '..'), { recursive: true })
      if (plan.envFile) {
        mkdirSync(this.dirs.secret, { recursive: true, mode: 0o700 })
        writeFileSync(plan.envFile, envFileText(manager, filled.env), { mode: 0o600 })
      }
      writeFileSync(plan.file!, plan.text!)
      await this.runAll(plan.commands.apply, `Installing ${name}`)
      const reload = manager === 'systemd' ? [['systemctl', '--user', 'daemon-reload']] : plan.commands.apply
      undo = old
        ? [{ kind: 'restore', path: plan.file!, backup: old }, ...(plan.envFile ? [{ kind: 'restore' as const, path: plan.envFile, backup: oldEnv }] : []), ...reload.map((argv) => ({ kind: 'run' as const, argv })), ...plan.commands.restart.map((argv) => ({ kind: 'run' as const, argv }))]
        : [...plan.commands.remove.map((argv) => ({ kind: 'run' as const, argv })), { kind: 'restore', path: plan.file!, backup: null }, ...(plan.envFile ? [{ kind: 'remove' as const, path: plan.envFile }] : []), ...(manager === 'systemd' ? [{ kind: 'run' as const, argv: ['systemctl', '--user', 'daemon-reload'] }] : [])]
    }
    const service: Service = { name, manager, unit: unitName(manager, name), spec: raw, file: manager === 'supervisor' ? undefined : this.plan(manager, filled).file, installed: this.now(), ready: input.ready }
    const all = this.services()
    all[name] = service
    this.saveServices(all)
    const change = this.note('service', `${before ? 'Changed' : 'Installed'} the service ${name} (${manager}): ${words(raw.argv)} in ${raw.cwd}`, undo, event)
    return { service, change, text: `${before ? 'Changed' : 'Installed'} the service ${name} under ${manager} and started it. Undo: host_undo ${change.id}.` }
  }

  async removeService(name: string, event?: number | null): Promise<string> {
    const service = this.services()[name]
    if (!service) throw Error(`There is no service called "${name}".`)
    if (service.manager === 'supervisor') {
      const proc = unitName('supervisor', name)
      if (procs(this.dirs)[proc]) {
        await stopProc(this.procDeps(), proc)
        forgetProc(this.procDeps(), proc)
      }
    } else {
      const plan = this.plan(service.manager, { ...service.spec, env: {} })
      await this.runAll(plan.commands.remove, `Removing ${name}`).catch(() => [])
      const old = backup(this.dirs, plan.file!, this.now())
      rmSync(plan.file!, { force: true })
      if (plan.envFile) rmSync(plan.envFile, { force: true })
      if (service.manager === 'systemd') await this.run(['systemctl', '--user', 'daemon-reload'], this.dirs.state)
      this.note('service', `Removed the service ${name} (${service.manager})`, old ? [{ kind: 'restore', path: plan.file!, backup: old }, ...plan.commands.apply.map((argv) => ({ kind: 'run' as const, argv })), { kind: 'hand', text: 'its environment file was removed; install the service again to put its variables back' }] : [], event)
    }
    if (service.manager === 'supervisor') this.note('service', `Removed the service ${name} (supervisor)`, [{ kind: 'hand', text: `it ran as: ${words(service.spec.argv)} in ${service.spec.cwd}` }], event)
    const all = this.services()
    delete all[name]
    this.saveServices(all)
    return `Removed the service ${name}.`
  }

  async controlService(name: string, action: 'start' | 'stop' | 'restart' | 'status' | 'logs'): Promise<{ ok: boolean; text: string }> {
    const service = this.services()[name]
    if (!service) throw Error(`There is no service called "${name}".`)
    if (service.manager === 'supervisor') {
      const proc = unitName('supervisor', name)
      if (action === 'stop') return { ok: true, text: await stopProc(this.procDeps(), proc) }
      if (action === 'start' || action === 'restart') {
        await restartProc(this.procDeps(), proc)
        return { ok: true, text: `${action === 'start' ? 'Started' : 'Restarted'} ${name}.` }
      }
      if (action === 'logs') return { ok: true, text: this.logs(proc, 200) }
      const p = procs(this.dirs)[proc]
      return { ok: !!p && alive(p), text: p ? JSON.stringify(procView(p)) : 'not running' }
    }
    const plan = this.plan(service.manager, { ...service.spec, env: {} })
    const out: string[] = []
    let ok = true
    for (const argv of plan.commands[action]) {
      const done = await this.run(argv, this.dirs.state, 60_000)
      ok &&= done.ok
      out.push(this.deps.scrub((done.out + done.err).trim()))
    }
    return { ok, text: out.join('\n').slice(-6000) || (ok ? 'done' : 'failed') }
  }

  /** "active", "failed", "inactive" or what the manager says, for the report. */
  async serviceState(service: Service): Promise<string> {
    if (service.manager === 'supervisor') {
      const p = procs(this.dirs)[unitName('supervisor', service.name)]
      return p ? procView(p).state : 'missing'
    }
    const status = await this.controlService(service.name, 'status').catch(() => ({ ok: false, text: '' }))
    if (service.manager === 'systemd') return /ActiveState=(\S+)/.exec(status.text)?.[1] ?? 'unknown'
    return /state = (\S+)/.exec(status.text)?.[1] ?? (status.ok ? 'loaded' : 'not loaded')
  }

  // --- deploys ----------------------------------------------------------------------------------

  deploys = () => readRecord<Record<string, Deploy>>(join(this.dirs.state, 'deploys.json'), {})
  private saveDeploys = (all: Record<string, Deploy>) => writeRecord(join(this.dirs.state, 'deploys.json'), all)
  private currentLink = (name: string) => join(this.dirs.deploys, name, 'current')

  /**
   * Deploy: make a new release from a repository (at a branch, tag or commit) or a folder, build
   * it, point "current" at it, (re)start its service, and check it is healthy. When the build or
   * the check fails, "current" goes back to the release before and the service is restarted on
   * it; the failed release is kept for a look.
   */
  async deploy(input: { name: string; repo?: string; folder?: string; ref?: string; build?: string[][]; start?: string[]; env?: Record<string, string>; ready?: Ready }, event?: number | null, signal?: AbortSignal): Promise<{ ok: boolean; text: string }> {
    const name = safeName(input.name, 'deploy name')
    const all = this.deploys()
    const before = all[name]
    const from = input.repo || input.folder ? { repo: input.repo, folder: input.folder, ref: input.ref } : before?.from
    if (!from || (!from.repo && !from.folder)) throw Error('Give repo (a repository added with repo_add) or folder to deploy from.')
    const start = input.start ?? before?.start
    if (!start?.length) throw Error('Give start: the program that runs the release, as a list, such as ["node", "server.js"]. It runs in the release folder.')
    const d: Deploy = { name, from: { ...from, ref: input.ref ?? from.ref }, build: input.build ?? before?.build ?? [], start, env: input.env ?? before?.env ?? {}, ready: input.ready ?? before?.ready, releases: before?.releases ?? [], current: before?.current }
    const root = join(this.dirs.deploys, name)
    mkdirSync(join(root, 'releases'), { recursive: true })
    // Numbered too, so two deploys in the same second never share a folder.
    const stamp = `${String(d.releases.length + 1).padStart(3, '0')}-${new Date(this.now()).toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}`
    let release: Release
    // 1. The release's files.
    if (d.from.repo) {
      const repo = repoRecord(this.dirs).repos[d.from.repo]
      if (!repo) throw Error(`There is no repository called "${d.from.repo}". Add it with repo_add first.`)
      const hasRemote = (await this.git(['remote'], repo.path)).out.split('\n').includes('origin')
      if (hasRemote) await this.git(['fetch', '--prune', '--tags', 'origin'], repo.path)
      const ref = d.from.ref || repo.base
      if (ref.startsWith('-')) throw Error(`"${ref}" cannot be a branch, tag or commit.`)
      const candidates = hasRemote ? [`origin/${ref}`, ref] : [ref]
      let sha = ''
      for (const c of candidates) {
        sha = (await this.git(['rev-parse', '--verify', '--quiet', `${c}^{commit}`], repo.path)).out
        if (sha) break
      }
      if (!sha) throw Error(`"${ref}" is not a branch, tag or commit in ${repo.name}.`)
      const id = `${stamp}-${sha.slice(0, 7)}`
      const path = join(root, 'releases', id)
      const made = await this.git(['worktree', 'add', '--detach', '--', path, sha], repo.path)
      if (!made.ok) throw Error(`git could not make the release: ${made.err.slice(0, 600)}`)
      release = { id, path, sha, ref, at: this.now(), state: 'failed', note: '' }
    } else {
      const source = d.from.folder!.replace(/^~(?=\/|$)/, homedir())
      if (!existsSync(source)) throw Error(`The folder ${source} does not exist.`)
      const id = `${stamp}-copy`
      const path = join(root, 'releases', id)
      cpSync(source, path, { recursive: true, filter: (src) => !/(^|\/)\.git(\/|$)/.test(src.slice(source.length)) })
      release = { id, path, at: this.now(), state: 'failed', note: '' }
    }
    d.releases.push(release)
    const finish = (ok: boolean, text: string) => {
      release.note = text.slice(0, 2000)
      const after = this.deploys()
      after[name] = d
      this.saveDeploys(after)
      return { ok, text }
    }
    // 2. Build, in the release folder.
    const buildEnv = Object.fromEntries(Object.entries(d.env).map(([k, v]) => [k, this.deps.fill(v)]))
    for (const step of d.build) {
      if (signal?.aborted) return finish(false, 'Stopped before the build finished. Nothing was switched.')
      const done = await this.run(step, release.path, this.settings.buildMinutes * 60_000, buildEnv)
      if (!done.ok) return finish(false, `The build failed at "${words(step)}", so nothing was switched; ${d.current ? `${d.current} is still live` : 'nothing is live yet'}.\n${this.deps.scrub((done.out + '\n' + done.err).trim()).slice(-3000)}`)
    }
    // 3. Switch, and start or restart the service on the new files.
    const link = this.currentLink(name)
    const previous = d.current ? d.releases.find((r) => r.id === d.current) : undefined
    pointLink(link, release.path)
    const service = this.services()[name]
    const same = service && JSON.stringify(service.spec.argv) === JSON.stringify(d.start) && service.spec.cwd === link && JSON.stringify(service.spec.env) === JSON.stringify(d.env)
    try {
      if (same) await this.controlService(name, 'restart')
      else await this.installService({ name, argv: d.start, cwd: link, env: d.env, restart: 'always', about: `the deploy ${name}`, ready: d.ready }, event)
    } catch (e) {
      return this.rollBack(d, release, previous, `The service would not start: ${e instanceof Error ? e.message : String(e)}`, finish, event)
    }
    // 4. Health.
    const health = await this.healthy(name, d.ready, signal)
    if (!health.ok) return this.rollBack(d, release, previous, `The new release did not come up healthy (${health.text}).`, finish, event)
    if (previous) previous.state = 'previous'
    release.state = 'live'
    d.current = release.id
    this.prune(d)
    const change = this.note('deploy', `Deployed ${name} ${release.sha ? release.sha.slice(0, 7) : release.id}${previous ? `, replacing ${previous.id}` : ''}`, previous ? [{ kind: 'link', path: link, to: previous.path }, { kind: 'restart', process: unitName(this.services()[name]?.manager ?? 'supervisor', name) }] : [{ kind: 'hand', text: `this was the first release of ${name}; remove the service with service_remove ${name} to take it down` }], event)
    return finish(true, `Deployed ${name}: release ${release.id}${release.sha ? ` (${release.ref} at ${release.sha.slice(0, 7)})` : ''} is live and ${health.text}. Undo: host_undo ${change.id}, or deploy_rollback.`)
  }

  private async rollBack(d: Deploy, failed: Release, previous: Release | undefined, why: string, finish: (ok: boolean, text: string) => { ok: boolean; text: string }, event?: number | null) {
    failed.state = 'failed'
    const link = this.currentLink(d.name)
    if (previous && existsSync(previous.path)) {
      pointLink(link, previous.path)
      await this.controlService(d.name, 'restart').catch(() => undefined)
      const back = await this.healthy(d.name, d.ready)
      this.note('deploy', `Deploy of ${d.name} failed and was rolled back to ${previous.id}`, [], event)
      return finish(false, `${why} Rolled back to ${previous.id}, which ${back.ok ? `is healthy again (${back.text})` : `is NOT healthy either (${back.text})`}.\nThe service's last lines:\n${await this.serviceLogs(d.name)}`)
    }
    if (this.services()[d.name]) await this.controlService(d.name, 'stop').catch(() => undefined)
    rmSync(link, { force: true })
    this.note('deploy', `First deploy of ${d.name} failed; its service is stopped`, [], event)
    return finish(false, `${why} There was no earlier release to go back to, so the service is stopped.\nIts last lines:\n${await this.serviceLogs(d.name)}`)
  }

  private async serviceLogs(name: string) {
    const out = await this.controlService(name, 'logs').catch((e) => ({ ok: false, text: String(e) }))
    return out.text.split('\n').slice(-30).join('\n')
  }

  /** The deploy's ready check, against its service. With no check, it must stay up for a couple of seconds. */
  async healthy(name: string, ready: Ready | undefined, signal?: AbortSignal): Promise<{ ok: boolean; text: string }> {
    const service = this.services()[name]
    if (!service) return { ok: false, text: 'no service' }
    if (service.manager === 'supervisor') {
      const p = procs(this.dirs)[unitName('supervisor', name)]
      if (!p) return { ok: false, text: 'its process is missing' }
      if (ready) return waitReady(p, ready, signal)
      await new Promise((r) => setTimeout(r, 2000))
      return alive(p) ? { ok: true, text: 'it stayed up' } : { ok: false, text: 'it ended within two seconds' }
    }
    const end = Date.now() + (ready?.timeoutSeconds ?? 30) * 1000
    while (Date.now() < end && !signal?.aborted) {
      const state = await this.serviceState(service)
      if (state === 'failed') return { ok: false, text: 'the service manager says it failed' }
      if (!ready && ['active', 'running'].includes(state)) return { ok: true, text: `it is ${state}` }
      if (ready && (ready.port !== undefined || ready.url)) {
        const r = await waitReady(undefined, { port: ready.port, url: ready.url, timeoutSeconds: 2 })
        if (r.ok) return r
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    return { ok: false, text: `not healthy after ${ready?.timeoutSeconds ?? 30} seconds` }
  }

  /** Go back to an earlier release: the one before, or the one named. */
  async rollback(name: string, to?: string, event?: number | null): Promise<string> {
    const all = this.deploys()
    const d = all[name]
    if (!d) throw Error(`There is no deploy called "${name}".`)
    const usable = d.releases.filter((r) => r.state !== 'failed' && r.state !== 'pruned' && r.id !== d.current && existsSync(r.path))
    const target = to ? d.releases.find((r) => r.id === to) : usable.at(-1)
    if (!target || !existsSync(target.path)) throw Error(to ? `There is no release ${to} of ${name} on disk.` : `${name} has no earlier release to go back to.`)
    const link = this.currentLink(name)
    const was = existsSync(link) ? readlinkSync(link) : undefined
    pointLink(link, target.path)
    await this.controlService(name, 'restart')
    const health = await this.healthy(name, d.ready)
    for (const r of d.releases) if (r.id === d.current) r.state = 'previous'
    target.state = 'live'
    d.current = target.id
    this.saveDeploys({ ...this.deploys(), [name]: d })
    this.note('deploy', `Rolled ${name} back to ${target.id}`, was ? [{ kind: 'link', path: link, to: was }, { kind: 'restart', process: unitName(this.services()[name]?.manager ?? 'supervisor', name) }] : [], event)
    return `Rolled ${name} back to ${target.id}; ${health.ok ? health.text : `but it is not healthy: ${health.text}`}.`
  }

  private prune(d: Deploy) {
    const keep = this.settings.keepReleases
    const kept = d.releases.filter((r) => r.state !== 'pruned')
    const old = kept.filter((r) => r.id !== d.current).slice(0, Math.max(0, kept.length - keep))
    for (const r of old) {
      const repo = d.from.repo ? repoRecord(this.dirs).repos[d.from.repo] : undefined
      if (repo) void this.git(['worktree', 'remove', '--force', '--', r.path], repo.path)
      else rmSync(r.path, { recursive: true, force: true })
      r.state = 'pruned'
    }
  }

  // --- tunnels ------------------------------------------------------------------------------------

  tunnels = () => readRecord<Record<string, Tunnel>>(join(this.dirs.state, 'tunnels.json'), {})

  /** The public address a tunnel printed last, read from its log. */
  tunnelUrl(t: Tunnel): string | undefined {
    const kind = this.settings.tunnels[t.via]
    if (!kind) return undefined
    const log = procs(this.dirs)[t.process]?.log
    if (!log) return undefined
    const found = tailFile(log, 400).match(new RegExp(kind.url, 'g'))
    return found?.at(-1)
  }

  /** Give a local port a public address through a tunnel, kept running like any process. */
  async expose(input: { port: number; via?: string; name?: string }, event?: number | null, signal?: AbortSignal): Promise<{ ok: boolean; text: string; url?: string }> {
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw Error('port must be a whole number from 1 to 65535.')
    const via = input.via ?? this.settings.tunnel
    const kind = this.settings.tunnels[via]
    if (!kind) throw Error(`There is no tunnel kind "${via}". Known: ${Object.keys(this.settings.tunnels).join(', ')}. Add one under settings.host.tunnels.`)
    const name = safeName(input.name ?? `tunnel-${input.port}`, 'tunnel name')
    const argv = [kind.command, ...kind.args.map((a) => a.replaceAll('{{port}}', String(input.port)))]
    mkdirSync(this.dirs.state, { recursive: true })
    const p = await startProc(this.procDeps(), { name, argv, cwd: this.dirs.state, restart: 'always', boot: true, about: `public address for port ${input.port} (${via})`, role: 'tunnel' })
    const t: Tunnel = { name, port: input.port, via, process: name, created: this.now() }
    writeRecord(join(this.dirs.state, 'tunnels.json'), { ...this.tunnels(), [name]: t })
    this.note('tunnel', `Opened a ${via} tunnel to port ${input.port}`, [{ kind: 'stop', process: name }], event)
    const end = Date.now() + 45_000
    while (Date.now() < end && !signal?.aborted) {
      const url = this.tunnelUrl(t)
      if (url) return { ok: true, url, text: `Port ${input.port} is reachable at ${url} (tunnel "${name}", ${via}). It stays up across restarts; close it with unexpose ${name}.` }
      if (!alive(p)) return { ok: false, text: `The tunnel ended before it gave an address. Its log:\n${this.logs(name, 30)}` }
      await new Promise((r) => setTimeout(r, 300))
    }
    return { ok: false, text: `The tunnel is running but gave no address within 45 seconds. Its log:\n${this.logs(name, 30)}` }
  }

  async unexpose(name: string, event?: number | null): Promise<string> {
    const all = this.tunnels()
    const t = all[name]
    if (!t) throw Error(`There is no tunnel called "${name}".`)
    if (procs(this.dirs)[t.process]) {
      await stopProc(this.procDeps(), t.process)
      forgetProc(this.procDeps(), t.process)
    }
    delete all[name]
    writeRecord(join(this.dirs.state, 'tunnels.json'), all)
    this.note('tunnel', `Closed the tunnel to port ${t.port}`, [{ kind: 'hand', text: `open it again with expose port ${t.port} via ${t.via}` }], event)
    return `Closed the tunnel "${name}". Port ${t.port} is no longer public through it.`
  }

  /** Read a file the part wrote, for tests and the report. */
  read = (file: string) => readFileSync(file, 'utf8')
}
