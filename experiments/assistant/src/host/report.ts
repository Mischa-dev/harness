// The machine report: what the machine the assistant runs on looks like right now, in one
// plain object. The dashboard shows it, "/host" says it, and when the assistant is connected
// to Agent Workspace it is sent there as the agent's Machine view (docs/host.md has the shape,
// "machine-report/1"). Nothing in it is a secret: commands and logs are scrubbed first, and
// environment values are never included.

import { readdirSync, readFileSync, readlinkSync, statfsSync } from 'node:fs'
import { arch, cpus, freemem, hostname, loadavg, platform, release, totalmem, uptime } from 'node:os'
import type { Host } from './host.ts'
import { describeStep } from './journal.ts'

export type Port = { port: number; address: string; pid?: number; program?: string }

export type MachineReport = {
  format: 'machine-report/1'
  at: string
  machine: { name: string; os: string; arch: string; cpus: number; uptimeSeconds: number; load: number[]; memory: { totalMb: number; freeMb: number }; disks: { path: string; totalGb: number; freeGb: number }[] }
  processes: { name: string; role: string; about: string; command: string; state: string; pid?: number; since?: string; restarts: number; why?: string }[]
  services: { name: string; manager: string; state: string; command: string; about: string }[]
  deploys: { name: string; live?: string; releases: number; lastFailed?: string; health?: string }[]
  tunnels: { name: string; port: number; via: string; url?: string; state: string }[]
  jobs: { repo: string; job: string; branch: string; path: string; since: string }[]
  ports: Port[]
  changes: { id: number; at: string; kind: string; what: string; undo: string[]; undone: boolean }[]
  recent: { at: string; text: string }[]
  problems: string[]
}

const iso = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : undefined)
const gb = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10

function disks(paths: string[]) {
  const seen = new Set<string>()
  const out: MachineReport['machine']['disks'] = []
  for (const path of paths) {
    try {
      const s = statfsSync(path)
      const key = `${s.blocks}:${s.bsize}:${s.type}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ path, totalGb: gb(s.blocks * s.bsize), freeGb: gb(s.bavail * s.bsize) })
    } catch {
      // A folder that is not there yet has no disk to report.
    }
  }
  return out
}

/** Listening TCP ports on Linux, from /proc, with the program when it is one of this user's. */
export function listeningPorts(): Port[] {
  const inodes = new Map<string, Port>()
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n').slice(1)) {
      const f = line.trim().split(/\s+/)
      if (f.length < 10 || f[3] !== '0A') continue
      const [addr, port] = f[1]!.split(':')
      const address = addr!.length === 8 ? addr!.match(/../g)!.reverse().map((h) => parseInt(h, 16)).join('.') : addr === '00000000000000000000000000000000' ? '::' : addr === '00000000000000000000000001000000' ? '::1' : 'ipv6'
      inodes.set(f[9]!, { port: parseInt(port!, 16), address })
    }
  }
  if (!inodes.size) return []
  // Which process holds each socket: only this user's processes can be looked into, and that is enough.
  try {
    for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
      let fds: string[] = []
      try {
        fds = readdirSync(`/proc/${pid}/fd`)
      } catch {
        continue
      }
      for (const fd of fds) {
        try {
          const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`))
          const port = m && inodes.get(m[1]!)
          if (port && !port.pid) {
            port.pid = Number(pid)
            port.program = readFileSync(`/proc/${pid}/comm`, 'utf8').trim()
          }
        } catch {
          // Gone in between.
        }
      }
    }
  } catch {
    // No /proc to look into.
  }
  const unique = new Map<string, Port>()
  for (const p of inodes.values()) unique.set(`${p.address}:${p.port}`, p)
  return [...unique.values()].sort((a, b) => a.port - b.port)
}

export type ReportInput = {
  host: Host
  /** The assistant's own recent tool calls with an effect, newest first: [at, text]. */
  recent: { at: number; text: string }[]
  /** Recent errors from the activity log. */
  errors: { at: number; text: string }[]
  scrub(text: string): string
  name?: string
  /** For tests: skip asking the service manager. */
  quick?: boolean
}

export async function machineReport(input: ReportInput): Promise<MachineReport> {
  const { host } = input
  const problems: string[] = []
  const processes = host.processes().map((p) => {
    if (p.state === 'failed') problems.push(`The process ${p.name} gave up: ${p.why ?? 'it kept failing'}.`)
    else if (p.state === 'exited' && p.exitCode) problems.push(`The process ${p.name} ended with code ${p.exitCode}.`)
    return { name: p.name, role: p.role, about: p.about, command: input.scrub(p.command), state: p.state, pid: p.pid, since: iso(p.state === 'running' ? p.started : p.ended), restarts: p.restarts, why: p.why }
  })
  const services: MachineReport['services'] = []
  for (const s of Object.values(host.services())) {
    const state = input.quick ? 'unknown' : await host.serviceState(s)
    if (state === 'failed') problems.push(`The service ${s.name} has failed.`)
    services.push({ name: s.name, manager: s.manager, state, command: input.scrub(s.spec.argv.join(' ')), about: s.spec.about })
  }
  const deploys = Object.values(host.deploys()).map((d) => {
    const last = d.releases.at(-1)
    if (last?.state === 'failed') problems.push(`The last deploy of ${d.name} failed: ${last.note.split('\n')[0]}`)
    return { name: d.name, live: d.current, releases: d.releases.filter((r) => r.state !== 'pruned').length, lastFailed: last?.state === 'failed' ? last.id : undefined }
  })
  const allProcs = new Map(host.processes().map((p) => [p.name, p]))
  const tunnels = Object.values(host.tunnels()).map((t) => ({ name: t.name, port: t.port, via: t.via, url: host.tunnelUrl(t), state: allProcs.get(t.process)?.state ?? 'missing' }))
  const record = host.repos()
  const jobs = Object.values(record.jobs)
    .filter((j) => j.state === 'open')
    .map((j) => ({ repo: j.repo, job: j.name, branch: j.branch, path: j.path, since: iso(j.created)! }))
  for (const e of input.errors.slice(0, 5)) problems.push(input.scrub(e.text).slice(0, 300))
  const root = host.dirs.work
  return {
    format: 'machine-report/1',
    at: new Date(host.now()).toISOString(),
    machine: {
      name: input.name || hostname(),
      os: `${platform()} ${release()}`,
      arch: arch(),
      cpus: cpus().length,
      uptimeSeconds: Math.round(uptime()),
      load: loadavg().map((l) => Math.round(l * 100) / 100),
      memory: { totalMb: Math.round(totalmem() / 1024 ** 2), freeMb: Math.round(freemem() / 1024 ** 2) },
      disks: disks(['/', process.env.HOME ?? '/', root]),
    },
    processes,
    services,
    deploys,
    tunnels,
    jobs,
    ports: listeningPorts().slice(0, 60),
    changes: host
      .changes()
      .slice(-20)
      .reverse()
      .map((c) => ({ id: c.id, at: iso(c.at)!, kind: c.kind, what: input.scrub(c.what), undo: c.undo.map((s) => input.scrub(describeStep(s))), undone: !!c.undone?.ok })),
    recent: input.recent.slice(0, 20).map((r) => ({ at: iso(r.at)!, text: input.scrub(r.text).slice(0, 300) })),
    problems,
  }
}

/** The report as a few lines of text, for chat and the command line. */
export function reportText(r: MachineReport): string {
  const m = r.machine
  const lines = [
    `${m.name} (${m.os}, ${m.cpus} cpus), up ${Math.round(m.uptimeSeconds / 3600)}h, load ${m.load.join(' ')}, memory ${m.memory.freeMb}/${m.memory.totalMb} MB free`,
    ...m.disks.map((d) => `disk ${d.path}: ${d.freeGb}/${d.totalGb} GB free`),
  ]
  if (r.problems.length) lines.push('', 'Problems:', ...r.problems.map((p) => `- ${p}`))
  if (r.processes.length) lines.push('', 'Processes:', ...r.processes.map((p) => `- ${p.name} [${p.state}${p.pid ? ` pid ${p.pid}` : ''}] ${p.command}${p.restarts ? ` (${p.restarts} restarts)` : ''}`))
  if (r.services.length) lines.push('', 'Services:', ...r.services.map((s) => `- ${s.name} [${s.state}, ${s.manager}] ${s.command}`))
  if (r.deploys.length) lines.push('', 'Deploys:', ...r.deploys.map((d) => `- ${d.name}: live ${d.live ?? 'none'}, ${d.releases} releases${d.lastFailed ? `, last failed (${d.lastFailed})` : ''}`))
  if (r.tunnels.length) lines.push('', 'Tunnels:', ...r.tunnels.map((t) => `- ${t.name}: port ${t.port} via ${t.via} at ${t.url ?? '(no address yet)'} [${t.state}]`))
  if (r.jobs.length) lines.push('', 'Open jobs:', ...r.jobs.map((j) => `- ${j.repo}/${j.job} on ${j.branch} at ${j.path}`))
  if (r.ports.length) lines.push('', `Listening: ${r.ports.map((p) => `${p.port}${p.program ? ` (${p.program})` : ''}`).join(', ')}`)
  if (r.changes.length) lines.push('', 'Last host changes:', ...r.changes.slice(0, 8).map((c) => `- #${c.id} ${c.what}${c.undone ? ' (undone)' : ''}`))
  return lines.join('\n')
}
