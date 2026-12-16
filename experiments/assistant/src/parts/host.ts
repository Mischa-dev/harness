// Real work on the machine the assistant runs on: the "host" part. It gives the model six tools
// that do what a person with a terminal does over days, not one turn:
//
//   process  start, watch, restart and stop long-running programs that outlive the turn and
//            the assistant's own restarts (dev servers, workers, watchers)
//   repo     clone repositories once, and open a job (a worktree on a branch of its own) for
//            each piece of work; build, test, commit and push there with the shell
//   service  install programs as services under systemd, launchd or its own supervisor
//   deploy   release a repository or folder: build, switch, health check, roll back on failure
//   expose   give a local port a public address through a tunnel
//   host     the machine report, the journal of host changes, undo, and notes of its own
//
// Every change to the machine goes in the journal with how to reverse it, so full power with
// no asks stays safe enough. The machinery is in src/host/; docs/host.md is the owner's guide.
// The report is GET /api/host, "/host" in chat, "node main.ts host" on the command line, and,
// when the assistant is connected to Agent Workspace, the agent's Machine view there.

import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { loadConfig, type Config } from '../config.ts'
import { HOST_DEFAULTS, Host, type HostSettings } from '../host/host.ts'
import { describeStep, type UndoStep } from '../host/journal.ts'
import { machineReport, reportText, type MachineReport } from '../host/report.ts'
import type { Paths } from '../home.ts'
import { registerCli, registerCommand, registerHook, registerRoute, registerSection, registerSettings, registerTool, settingsOf, use, type ToolContext } from '../registry.ts'
import type { SecretsApi } from './secrets.ts'
import type { Runner } from '../agents/process.ts'

// --- settings -------------------------------------------------------------------------------------

const Tunnel = Type.Object({ command: Type.String(), args: Type.Array(Type.String()), url: Type.String({ description: 'A regular expression that finds the public address in what the tunnel prints.' }), about: Type.Optional(Type.String()) }, { additionalProperties: false })

registerSettings('host', {
  description: 'Real work on this machine: long-running processes, repository workspaces, services, deploys, tunnels, and the journal of host changes (docs/host.md).',
  defaults: HOST_DEFAULTS as unknown as Record<string, unknown>,
  schema: Type.Object(
    {
      folder: Type.String({ description: 'Where clones, job worktrees and releases go. Empty: workspace/host in the home.' }),
      manager: Type.Union([Type.Literal('auto'), Type.Literal('systemd'), Type.Literal('launchd'), Type.Literal('supervisor')], { description: 'What keeps services running. auto: systemd or launchd when they answer, its own supervisor otherwise.' }),
      launcher: Type.Union([Type.Literal('auto'), Type.Literal('detached'), Type.Literal('systemd-run')], { description: 'How long-running processes are started so they outlive the assistant. auto: systemd-run when the assistant runs as a systemd service.' }),
      restartDelaySeconds: Type.Integer({ minimum: 0, maximum: 600 }),
      maxRestarts: Type.Integer({ minimum: 0, maximum: 100, description: 'A process that ends this many times in ten minutes is given up on.' }),
      keepLogKb: Type.Integer({ minimum: 16, maximum: 1024 * 1024 }),
      keepReleases: Type.Integer({ minimum: 1, maximum: 100 }),
      buildMinutes: Type.Integer({ minimum: 1, maximum: 24 * 60 }),
      keepChanges: Type.Integer({ minimum: 10, maximum: 100000 }),
      tunnel: Type.String({ description: 'The tunnel kind expose uses when none is named.' }),
      tunnels: Type.Record(Type.String(), Tunnel, { description: 'Kinds of tunnel, by name. {{port}} in args is the local port.' }),
      report: Type.Object(
        {
          everyMinutes: Type.Integer({ minimum: 0, maximum: 24 * 60, description: 'How often the machine report goes to Agent Workspace. 0: never on a timer.' }),
          toWorkspace: Type.Boolean({ description: 'Send the machine report to Agent Workspace, when the assistant is connected to it.' }),
          name: Type.String({ description: 'The machine\'s name in the report. Empty: its host name.' }),
        },
        { additionalProperties: false },
      ),
      onFailure: Type.Optional(Type.Union([Type.Literal('fix'), Type.Literal('tell'), Type.Literal('nothing')], { description: 'When a kept process or service gives up: fix (a worker looks at it and fixes it or tells you), tell (only a message), nothing.' })),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
})

type Settings = HostSettings & { onFailure?: 'fix' | 'tell' | 'nothing' }
const settings = (config: Config) => {
  const s = settingsOf<Settings>(config, 'host')
  // Tunnel kinds and report settings given in part keep the rest of the defaults.
  return { ...s, tunnels: { ...HOST_DEFAULTS.tunnels, ...s.tunnels }, report: { ...HOST_DEFAULTS.report, ...s.report } } as Settings
}

// --- one host per home --------------------------------------------------------------------------

const hosts = new Map<string, { key: string; host: Host }>()

/** The host for a home with these settings. Tests may swap the runner through `hostDeps`. */
export const hostDeps: { runner?: Runner; env?: Record<string, string | undefined>; platform?: NodeJS.Platform } = {}

export function hostFor(paths: Paths, config: Config, now: () => number = Date.now, log: (text: string) => void = () => {}): Host {
  const s = settings(config)
  const key = JSON.stringify([s, hostDeps.runner ? 'r' : '', hostDeps.platform ?? ''])
  const had = hosts.get(paths.root)
  if (had && had.key === key) return had.host
  const secrets = use<SecretsApi>('secrets')
  const host = new Host({
    root: paths.root,
    privateDir: paths.private,
    workspace: paths.workspace,
    stateDir: paths.state,
    settings: s,
    now,
    log,
    fill: (value) => {
      if (!secrets) return value
      const filled = secrets.fill(value, { config, paths, tool: 'host', what: 'a program\'s environment', unknown: 'refuse' })
      if (!filled.ok) throw Error(filled.why)
      return filled.text
    },
    scrub: (text) => (secrets ? secrets.scrub(text, config, paths) : text),
    runner: hostDeps.runner,
    env: hostDeps.env,
    platform: hostDeps.platform,
  })
  hosts.set(paths.root, { key, host })
  return host
}

const hostOf = (a: Assistant) => hostFor(a.paths, a.config, () => a.clock.now(), (text) => a.store.log('host', text))

export async function reportOf(a: Assistant, quick = false): Promise<MachineReport> {
  const host = hostOf(a)
  const recent = a.store.all<{ at: number; text: string }>("SELECT at, text FROM activity WHERE kind='tool' ORDER BY id DESC LIMIT 20")
  const errors = a.store.all<{ at: number; text: string }>("SELECT at, text FROM activity WHERE kind='error' AND at>=? ORDER BY id DESC LIMIT 5", a.clock.now() - 24 * 3600_000)
  const secrets = use<SecretsApi>('secrets')
  return machineReport({ host, recent, errors, scrub: (t) => (secrets ? secrets.scrub(t, a.config, a.paths) : t), name: settings(a.config).report.name, quick })
}

// --- tools ----------------------------------------------------------------------------------------

const obj = (properties: Record<string, unknown>, required: string[]) => Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>
const opt = <T>(schema: T) => Type.Optional(schema as never) as unknown as T
const argv = (description: string) => Type.Array(Type.String(), { minItems: 1, description })
const Ready = Type.Object(
  { port: opt(Type.Integer()), url: opt(Type.String()), text: opt(Type.String({ description: 'Words its output prints once it is ready.' })), timeout_seconds: opt(Type.Integer({ minimum: 1, maximum: 600 })) },
  { additionalProperties: false, description: 'How to tell it is up: a port that takes connections, an address that answers, or words in its output.' },
)
type ReadyIn = { port?: number; url?: string; text?: string; timeout_seconds?: number }
const ready = (r?: ReadyIn) => (r ? { port: r.port, url: r.url, text: r.text, timeoutSeconds: r.timeout_seconds } : undefined)
const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined || value === null || value === '') throw Error(`This action needs ${what}.`)
  return value
}
const home = (path: string) => path.replace(/^~(?=\/|$)/, process.env.HOME ?? '~')
const json = (value: unknown) => JSON.stringify(value, null, 2)

const OUTSIDE_HOST = 'This turn read outside content, and this changes what runs on this machine or what it shows to the internet.'

registerTool((ctx: ToolContext) => {
  const host = () => hostOf(ctx.assistant)
  const event = ctx.event
  const changed = () => ctx.changed('host')
  return [
    {
      name: 'process',
      description:
        'Keep a program running on this machine beyond this turn and beyond your own restarts: a dev server, a worker, a watcher, a long build. start runs it from a program and its arguments (["npm", "run", "dev"]; for a shell line say ["sh", "-c", "…"]) with its output in a log you can read back; restart says what happens when it ends (no, on-failure, always: always also starts it again when you start). ' +
        'list shows them all, logs shows the last lines, stop ends it and everything it started, restart starts it again, forget drops a stopped one. Use the shell for short commands; use this for anything that should keep running.',
      parameters: obj(
        {
          action: Type.Union([Type.Literal('start'), Type.Literal('list'), Type.Literal('logs'), Type.Literal('stop'), Type.Literal('restart'), Type.Literal('forget')]),
          name: opt(Type.String({ description: 'Its name: letters, digits, dashes.' })),
          command: opt(argv('The program and its arguments.')),
          folder: opt(Type.String({ description: 'Where it runs. Left out: the host work folder.' })),
          env: opt(Type.Record(Type.String(), Type.String(), { description: 'Variables on top of your own. A value may be {{secret:NAME}}.' })),
          restart: opt(Type.Union([Type.Literal('no'), Type.Literal('on-failure'), Type.Literal('always')])),
          ready: opt(Ready),
          about: opt(Type.String()),
          lines: opt(Type.Integer({ minimum: 1, maximum: 2000 })),
        },
        ['action'],
      ),
      run: async (a: { action: string; name?: string; command?: string[]; folder?: string; env?: Record<string, string>; restart?: 'no' | 'on-failure' | 'always'; ready?: ReadyIn; about?: string; lines?: number }) => {
        const h = host()
        if (a.action === 'list') return h.processes().length ? json(h.processes()) : 'No processes are kept.'
        const name = need(a.name, 'name')
        if (a.action === 'logs') return h.logs(name, a.lines ?? 80) || '(the log is empty)'
        if (a.action === 'stop') {
          const text = await h.stopAnything(name)
          changed()
          return text
        }
        if (a.action === 'forget') return h.forget(name)
        if (a.action === 'restart') {
          const p = await h.restartProcess(name)
          changed()
          return `Restarted "${name}" (pid ${p.pid}).`
        }
        const { p, ready: r } = await h.startProcess({ name, argv: need(a.command, 'command'), cwd: a.folder ? home(a.folder) : undefined, env: a.env, restart: a.restart, about: a.about, ready: ready(a.ready) }, event, ctx.signal)
        changed()
        const tail = h.logs(name, 15)
        return `Started "${name}" (pid ${p.pid})${r ? (r.ok ? `, ready: ${r.text}` : `, NOT ready: ${r.text}`) : ''}. Log: ${p.log}${tail ? `\nLast lines:\n${tail}` : ''}`
      },
      outsideAsks: (a: { action: string }) => (['start', 'restart'].includes(a.action) ? OUTSIDE_HOST : undefined),
    },
    {
      name: 'repo',
      description:
        'Repository workspaces on this machine. add clones a repository once (url) or takes in a clone already here (folder). job opens a piece of work: a git worktree of its own on a branch of its own (assistant/<job> unless you name one), fetched fresh from the base branch, so several jobs never share files; it gives the folder to build, test, commit and push in with the shell. ' +
        'status shows a job\'s commits, changes and whether it is pushed; close removes its worktree (the branch stays unless delete_branch). list shows repositories and open jobs.',
      parameters: obj(
        {
          action: Type.Union([Type.Literal('add'), Type.Literal('job'), Type.Literal('status'), Type.Literal('close'), Type.Literal('list')]),
          url: opt(Type.String()),
          folder: opt(Type.String()),
          name: opt(Type.String({ description: 'The repository\'s name. For add, left out: from the address.' })),
          job: opt(Type.String()),
          branch: opt(Type.String()),
          from: opt(Type.String({ description: 'The branch or commit a new job starts from. Left out: the default branch.' })),
          about: opt(Type.String()),
          force: opt(Type.Boolean()),
          delete_branch: opt(Type.Boolean()),
        },
        ['action'],
      ),
      run: async (a: { action: string; url?: string; folder?: string; name?: string; job?: string; branch?: string; from?: string; about?: string; force?: boolean; delete_branch?: boolean }) => {
        const h = host()
        if (a.action === 'list') {
          const r = h.repos()
          return json({ repos: Object.values(r.repos), jobs: Object.values(r.jobs).filter((j) => j.state === 'open') })
        }
        if (a.action === 'add') {
          const repo = await h.addRepo({ url: a.url, folder: a.folder, name: a.name }, event)
          changed()
          return `${repo.name} is at ${repo.path} (default branch ${repo.base}). Open a job on it to work: repo job.`
        }
        const repo = need(a.name, 'name (the repository)')
        const job = need(a.job, 'job')
        if (a.action === 'job') {
          const j = await h.openJob({ repo, job, branch: a.branch, from: a.from, about: a.about }, event)
          changed()
          return `Job ${repo}/${j.name} is ready at ${j.path} on branch ${j.branch}, from ${j.from} (${j.base.slice(0, 7)}). Work there with the shell; push with git push -u origin ${j.branch}.`
        }
        if (a.action === 'status') return json(await h.jobStatus(repo, job))
        const text = await h.closeJob({ repo, job, force: a.force, deleteBranch: a.delete_branch }, event)
        changed()
        return text
      },
    },
    {
      name: 'service',
      description:
        'Services on this machine: programs kept running whether or not you are, started with the machine and again when they fail, under systemd or launchd where there is one and under your own supervisor otherwise. install writes and starts one (again with the same name changes it; the old one is kept for undo); start, stop, restart, status and logs act on one; remove takes it away; list shows them.',
      parameters: obj(
        {
          action: Type.Union([Type.Literal('install'), Type.Literal('start'), Type.Literal('stop'), Type.Literal('restart'), Type.Literal('status'), Type.Literal('logs'), Type.Literal('remove'), Type.Literal('list')]),
          name: opt(Type.String()),
          command: opt(argv('The program and its arguments.')),
          folder: opt(Type.String()),
          env: opt(Type.Record(Type.String(), Type.String(), { description: 'Its variables. A value may be {{secret:NAME}}: it is written to a file only you can read, never shown.' })),
          restart: opt(Type.Union([Type.Literal('on-failure'), Type.Literal('always')])),
          about: opt(Type.String()),
        },
        ['action'],
      ),
      run: async (a: { action: string; name?: string; command?: string[]; folder?: string; env?: Record<string, string>; restart?: 'on-failure' | 'always'; about?: string }) => {
        const h = host()
        if (a.action === 'list') {
          const all = Object.values(h.services())
          if (!all.length) return 'No services are installed by me.'
          return (await Promise.all(all.map(async (s) => `- ${s.name} [${await h.serviceState(s)}, ${s.manager}]: ${s.spec.argv.join(' ')} in ${s.spec.cwd}`))).join('\n')
        }
        const name = need(a.name, 'name')
        if (a.action === 'install') {
          const out = await h.installService({ name, argv: need(a.command, 'command'), cwd: home(need(a.folder, 'folder')), env: a.env, restart: a.restart, about: a.about }, event)
          changed()
          return out.text
        }
        if (a.action === 'remove') {
          const text = await h.removeService(name, event)
          changed()
          return text
        }
        const out = await h.controlService(name, a.action as 'start' | 'stop' | 'restart' | 'status' | 'logs')
        if (a.action !== 'status' && a.action !== 'logs') changed()
        return out.text
      },
      outsideAsks: (a: { action: string }) => (['install', 'start', 'restart'].includes(a.action) ? OUTSIDE_HOST : undefined),
    },
    {
      name: 'deploy',
      description:
        'Deploy something to this machine and keep it running: from a repository added with repo (at a branch, tag or commit) or a folder. Each deploy makes a new release folder, runs the build steps in it, points "current" at it, starts or restarts its service (cwd is the current release), and checks it is healthy; when the build or the check fails it goes back to the release before by itself. ' +
        'Later deploys of the same name reuse the build, start, env and ready given before. rollback goes back to the previous release (or the one named); list shows deploys and their releases. Give it a public address afterwards with expose.',
      parameters: obj(
        {
          action: Type.Union([Type.Literal('deploy'), Type.Literal('rollback'), Type.Literal('list')]),
          name: opt(Type.String()),
          repo: opt(Type.String()),
          folder: opt(Type.String()),
          ref: opt(Type.String({ description: 'Branch, tag or commit. Left out: the repository\'s default branch.' })),
          build: opt(Type.Array(argv('One step.'), { description: 'Build steps, each a program and its arguments, run in order in the release folder: [["npm", "ci"], ["npm", "run", "build"]].' })),
          start: opt(argv('The program that runs the release, from inside it: ["node", "server.js"].')),
          env: opt(Type.Record(Type.String(), Type.String())),
          ready: opt(Ready),
          to: opt(Type.String({ description: 'For rollback: the release to go back to. Left out: the one before.' })),
        },
        ['action'],
      ),
      run: async (a: { action: string; name?: string; repo?: string; folder?: string; ref?: string; build?: string[][]; start?: string[]; env?: Record<string, string>; ready?: ReadyIn; to?: string }) => {
        const h = host()
        if (a.action === 'list') {
          const all = Object.values(h.deploys())
          return all.length ? json(all.map((d) => ({ name: d.name, from: d.from, live: d.current, releases: d.releases.filter((r) => r.state !== 'pruned').map((r) => ({ id: r.id, state: r.state, note: r.note.split('\n')[0] })) }))) : 'Nothing is deployed.'
        }
        const name = need(a.name, 'name')
        if (a.action === 'rollback') {
          const text = await h.rollback(name, a.to, event)
          changed()
          return text
        }
        const out = await h.deploy({ name, repo: a.repo, folder: a.folder ? home(a.folder) : undefined, ref: a.ref, build: a.build, start: a.start, env: a.env, ready: ready(a.ready) }, event, ctx.signal)
        changed()
        return out.text
      },
      outsideAsks: (a: { action: string }) => (a.action !== 'list' ? OUTSIDE_HOST : undefined),
    },
    {
      name: 'expose',
      description:
        `Give a port on this machine a public address on the internet through a tunnel, or close one. The tunnel is kept running like a process, across restarts. Kinds: ${Object.entries(settings(ctx.config).tunnels)
          .map(([k, v]) => `${k}${v.about ? ` (${v.about})` : ''}`)
          .join('; ')}; the default is ${settings(ctx.config).tunnel}. Anything on that port becomes reachable by anyone with the address: put a password on anything private first.`,
      parameters: obj({ action: Type.Union([Type.Literal('open'), Type.Literal('close'), Type.Literal('list')]), port: opt(Type.Integer({ minimum: 1, maximum: 65535 })), via: opt(Type.String()), name: opt(Type.String()) }, ['action']),
      run: async (a: { action: string; port?: number; via?: string; name?: string }) => {
        const h = host()
        if (a.action === 'list') {
          const all = Object.values(h.tunnels())
          return all.length ? all.map((t) => `- ${t.name}: port ${t.port} via ${t.via} at ${h.tunnelUrl(t) ?? '(no address yet)'}`).join('\n') : 'No tunnels are open.'
        }
        if (a.action === 'close') {
          const text = await h.unexpose(need(a.name, 'name'), event)
          changed()
          return text
        }
        const out = await h.expose({ port: need(a.port, 'port'), via: a.via, name: a.name }, event, ctx.signal)
        changed()
        return out.text
      },
      outsideAsks: (a: { action: string }) => (a.action === 'open' ? OUTSIDE_HOST : undefined),
    },
    {
      name: 'host',
      description:
        'This machine and what you have changed on it. report: the machine report (resources, what runs, ports, failures, your last changes). changes: the journal of host changes, each with how to reverse it. undo: reverse one change by its number. ' +
        'note: after changing the machine with the shell (installing a package, editing a system file, adding a cron line, opening a firewall port), record it with how to undo it: undo_commands as program-and-argument lists, or undo_by_hand in words. backup: before editing a file by hand, copy it aside; then note it with restore: [path] and the file is put back on undo.',
      parameters: obj(
        {
          action: Type.Union([Type.Literal('report'), Type.Literal('changes'), Type.Literal('undo'), Type.Literal('note'), Type.Literal('backup')]),
          id: opt(Type.Integer()),
          what: opt(Type.String({ description: 'For note: what you changed, one line.' })),
          kind: opt(Type.String({ description: 'For note: package, file, cron, firewall, user, other…' })),
          undo_commands: opt(Type.Array(argv('One step.'))),
          undo_by_hand: opt(Type.String()),
          restore: opt(Type.Array(Type.String(), { description: 'For note: files you backed up first, to put back on undo.' })),
          path: opt(Type.String({ description: 'For backup: the file to copy aside.' })),
          limit: opt(Type.Integer({ minimum: 1, maximum: 200 })),
        },
        ['action'],
      ),
      run: async (a: { action: string; id?: number; what?: string; kind?: string; undo_commands?: string[][]; undo_by_hand?: string; restore?: string[]; path?: string; limit?: number }) => {
        const h = host()
        if (a.action === 'report') return reportText(await reportOf(ctx.assistant))
        if (a.action === 'changes') {
          const list = h.changes().slice(-(a.limit ?? 20)).reverse()
          return list.length ? list.map((c) => `#${c.id} ${new Date(c.at).toISOString().slice(0, 16)} ${c.what}${c.undone ? (c.undone.ok ? ' (undone)' : ' (undo tried)') : ''}\n  undo: ${c.undo.length ? c.undo.map(describeStep).join('; ') : 'nothing to undo'}`).join('\n') : 'No host changes yet.'
        }
        if (a.action === 'undo') {
          const out = await h.undo(need(a.id, 'id'))
          changed()
          return out.text
        }
        if (a.action === 'backup') {
          const path = home(need(a.path, 'path'))
          const copy = (await import('../host/journal.ts')).backup(h.dirs, path, h.now())
          if (copy) ctx.store.setKv(`host:backup:${path}`, copy)
          return copy ? `Copied ${path} aside. After changing it, note the change with restore: ["${path}"].` : `${path} does not exist yet; note it with restore: ["${path}"] and undo removes it.`
        }
        const steps: UndoStep[] = [
          ...(a.restore ?? []).map((p) => ({ kind: 'restore' as const, path: home(p), backup: ctx.store.kv(`host:backup:${home(p)}`) ?? null })),
          ...(a.undo_commands ?? []).map((argv) => ({ kind: 'run' as const, argv })),
          ...(a.undo_by_hand ? [{ kind: 'hand' as const, text: a.undo_by_hand }] : []),
        ]
        const c = h.note(a.kind ?? 'other', need(a.what, 'what'), steps, event)
        changed()
        return `Noted as host change #${c.id}.${steps.length ? '' : ' It has no undo: say how to reverse it next time, if it can be.'}`
      },
      outsideAsks: (a: { action: string }) => (a.action === 'undo' ? OUTSIDE_HOST : undefined),
    },
  ]
})

// --- what the model is told every turn ------------------------------------------------------------

registerSection({
  name: 'host',
  where: 'state',
  order: 640,
  render: ({ assistant }) => {
    const h = hostOf(assistant)
    const running = h.processes().filter((p) => p.state === 'running')
    const bad = h.processes().filter((p) => p.state === 'failed' || (p.state === 'exited' && p.exitCode))
    const deploys = Object.values(h.deploys())
    if (!running.length && !bad.length && !deploys.length) return undefined
    const lines = ['On this machine:']
    if (running.length) lines.push(`- running: ${running.map((p) => `${p.name}${p.role !== 'process' ? ` (${p.role})` : ''}`).join(', ')}`)
    if (bad.length) lines.push(`- needs a look: ${bad.map((p) => `${p.name} (${p.why ?? `ended with code ${p.exitCode}`})`).join(', ')}`)
    if (deploys.length) lines.push(`- deployed: ${deploys.map((d) => `${d.name} at ${d.current ?? 'nothing live'}`).join(', ')}`)
    return lines.join('\n')
  },
})

// --- keeping things running -----------------------------------------------------------------------

const lastTick = new WeakMap<Assistant, number>()
const ticking = new WeakSet<Assistant>()

registerHook('start', async (assistant) => {
  const started = await hostOf(assistant).boot()
  if (started.length) assistant.store.log('host', `Started again at start: ${started.join(', ')}`)
})

registerHook('tick', (assistant, now) => {
  if (ticking.has(assistant) || now - (lastTick.get(assistant) ?? 0) < 5000) return
  lastTick.set(assistant, now)
  ticking.add(assistant)
  void (async () => {
    try {
      const out = await hostOf(assistant).tick()
      if (out.ended.length || out.restarted.length) assistant.changed('host')
      const s = settings(assistant.config)
      for (const name of out.failed) {
        const text = `The kept process "${name}" keeps failing and was given up on.`
        if (s.onFailure === 'nothing') continue
        if (s.onFailure === 'tell') assistant.deliver(text, 'normal', null, 'background')
        else
          assistant.enqueue('task', 'worker', {
            title: `Fix ${name}`,
            prompt: `${text} Read its log (process logs ${name}), find out why, and fix it: change what it runs, its folder or its settings, then start it again, or roll back a deploy. If you cannot fix it, tell the owner what is wrong and what you tried.`,
            // Its log may carry anyone's text (a web server's requests), so the turn counts as having read outside content.
            tainted: true,
            asked: false,
          })
      }
      await sendReport(assistant, now)
    } catch (e) {
      assistant.store.log('error', `Host check failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      ticking.delete(assistant)
    }
  })()
})

// --- the report in Agent Workspace ------------------------------------------------------------------

type WorkspaceClient = { callTool(name: string, args: Record<string, unknown>): Promise<unknown> }
type ClientFactory = (config: Config) => WorkspaceClient | undefined

async function workspaceClient(config: Config): Promise<WorkspaceClient | undefined> {
  // The Workspace part offers its client by name; before it does, its module is tried by path.
  const offered = use<ClientFactory>('workspace.client')
  if (offered) return offered(config)
  try {
    const mod = (await import(new URL('../workspace/client.ts', import.meta.url).href)) as { workspaceClient?: ClientFactory }
    return mod.workspaceClient?.(config)
  } catch {
    return undefined
  }
}

/** The operation Agent Workspace's machines module offers agents for this. */
export const REPORT_TOOL = 'machine_report'

export async function sendReport(assistant: Assistant, now: number, force = false): Promise<string> {
  const s = settings(assistant.config).report
  if (!s.toWorkspace) return 'Sending the report to Agent Workspace is off (settings.host.report.toWorkspace).'
  const last = Number(assistant.store.kv('host:report:sent') ?? 0)
  if (!force && (!s.everyMinutes || now - last < s.everyMinutes * 60_000)) return 'Not due.'
  const ws = (assistant.config.settings as Record<string, { url?: string } | undefined>).workspace
  if (!ws?.url) return 'Not connected to Agent Workspace (settings.workspace.url is empty).'
  assistant.store.setKv('host:report:sent', String(now))
  let client: WorkspaceClient | undefined
  try {
    client = await workspaceClient(assistant.config)
  } catch (e) {
    return `Could not reach Agent Workspace: ${e instanceof Error ? e.message : String(e)}`
  }
  if (!client) return 'The Agent Workspace connection is not set up here.'
  const report = await reportOf(assistant)
  try {
    await client.callTool(REPORT_TOOL, { machine: report.machine.name, report })
    return `Sent the machine report for ${report.machine.name} to Agent Workspace.`
  } catch (e) {
    const text = `Sending the machine report to Agent Workspace failed: ${e instanceof Error ? e.message : String(e)}`
    assistant.store.log('host', text)
    return text
  }
}

// --- the dashboard, chat and the command line -----------------------------------------------------

registerRoute('GET', '/api/host', ({ assistant }) => reportOf(assistant))
registerRoute('GET', '/api/host/logs/:name', ({ assistant, params, url }) => ({ text: hostOf(assistant).logs(params.name!, Number(url.searchParams.get('lines') ?? 200)) }))
registerRoute('POST', '/api/host/undo/:id', async ({ assistant, params }) => {
  const out = await hostOf(assistant).undo(Number(params.id))
  assistant.changed('host')
  return out
})
registerRoute('POST', '/api/host/report/send', async ({ assistant }) => ({ text: await sendReport(assistant, assistant.clock.now(), true) }))

registerCommand({
  name: 'host',
  usage: 'host [changes|undo <n>|send]',
  description: 'What runs on this machine and what I changed on it. "changes" lists the changes with their undo; "undo 12" reverses one; "send" sends the report to Agent Workspace now.',
  run: async (assistant, args) => {
    const [what, n] = args.trim().split(/\s+/)
    const h = hostOf(assistant)
    if (what === 'changes') return h.changes().slice(-20).reverse().map((c) => `#${c.id} ${c.what}${c.undone?.ok ? ' (undone)' : ''}`).join('\n') || 'No host changes yet.'
    if (what === 'undo') return (await h.undo(Number(n))).text
    if (what === 'send') return sendReport(assistant, assistant.clock.now(), true)
    return reportText(await reportOf(assistant))
  },
})

registerCli({
  name: 'host',
  usage: 'host [report|changes|undo <n>|ps|logs <name>|stop <name>|json]',
  summary: 'What runs on this machine, what the assistant changed on it, and undo',
  group: 'Running it',
  examples: ['host', 'host changes', 'host undo 12', 'host logs blog', 'host json'],
  details: 'Works whether or not the assistant is running: it reads the same records. docs/host.md is the guide.',
  async run({ paths, args, needHome }) {
    needHome()
    const config = loadConfig(paths)
    const h = hostFor(paths, config)
    const [what, arg] = args
    if (what === 'changes') return console.log(h.changes().slice(-30).reverse().map((c) => `#${c.id} ${new Date(c.at).toISOString().slice(0, 16)} ${c.what}${c.undone?.ok ? ' (undone)' : ''}\n    undo: ${c.undo.map(describeStep).join('; ') || 'nothing'}`).join('\n') || 'No host changes yet.')
    if (what === 'undo') {
      const out = await h.undo(Number(arg))
      console.log(out.text)
      if (!out.ok) process.exitCode = 1
      return
    }
    if (what === 'ps') return console.log(h.processes().map((p) => `${p.name.padEnd(20)} ${p.state.padEnd(8)} ${String(p.pid ?? '').padEnd(7)} ${p.command}`).join('\n') || 'No processes are kept.')
    if (what === 'logs') return console.log(h.logs(arg ?? ''))
    if (what === 'stop') return console.log(await h.stopAnything(arg ?? ''))
    const { Assistant } = await import('../assistant.ts')
    const assistant = new Assistant({ paths })
    try {
      const report = await reportOf(assistant)
      console.log(what === 'json' ? JSON.stringify(report, null, 2) : reportText(report))
    } finally {
      assistant.store.close()
    }
  },
})
