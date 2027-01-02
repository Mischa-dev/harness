// An operating-system sandbox for shell commands. The rules in policy.ts decide whether a
// command may run; this part limits what a command can reach once it does run, so a mistake
// or a trick the rules did not see still cannot read the owner's keys or write outside the
// assistant's folders. docs/sandbox.md is the owner's guide.
//
// The three modes (config.sandbox.mode):
//   "off"      the default, because the assistant works with full power: a command runs as the
//              owner's own account and reaches what that account reaches. Nothing is wrong
//              when it is off, and the status says so plainly.
//   "auto"     inside a sandbox when this machine has one that works, directly when it has not
//   "require"  only inside a sandbox; without one, every shell command is refused
//
// What a sandboxed command gets:
//   - the whole system, read-only
//   - write access to the assistant's own folders (and config.sandbox.writable)
//   - an empty folder where each credential folder was (and config.sandbox.hide)
//   - the network only when config.sandbox.network is true
//
// How it works: registerShellWrapper hands this part every command before it starts. Secrets
// named by placeholder are filled in first (src/parts/secrets.ts), so the filled command is
// the one that goes inside. It returns a new command line that runs the original inside bubblewrap (Linux) or
// sandbox-exec (macOS). The original is passed as one quoted argument to a shell and is
// never pasted into the new command line as code.
//
// To change it:
//   - what is hidden by default: CREDENTIAL_HOMES in policy.ts and systemHidden() below
//   - how the sandbox is started: bwrapArgs() and seatbeltProfile(), both pure functions
//   - another sandbox program: add a kind to detect() and a case to wrapCommand()
//   - what "/sandbox" and the dashboard say: the sentences under "sandbox." below, in a words.json
// Everything that touches the machine (running a program, looking at a path) comes in
// through `SandboxDeps`, so tests pass fakes.

import { spawnSync } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { loadConfig, type Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { CREDENTIAL_HOMES } from '../policy.ts'
import { registerCli, registerCommand, registerHook, registerRoute, registerShellWrapper, use, type ShellSpawn } from '../registry.ts'
import type { Store } from '../store.ts'
import { registerWords, say, wordList } from '../words.ts'

export type SandboxKind = 'bwrap' | 'sandbox-exec' | 'none'
/** What the machine offers. `shell` is the shell commands are handed to inside the sandbox. */
export type Detection = { kind: SandboxKind; available: boolean; detail: string; shell: string }
/** Runs a program with an argument list and says whether it worked. */
export type Run = (file: string, args: string[]) => { ok: boolean; output: string }
export type Look = (path: string) => 'dir' | 'file' | 'none'
export type SandboxDeps = {
  run: Run
  look: Look
  /** A path with symbolic links followed, or the path itself when it does not exist. */
  real: (path: string) => string
  platform: string
  home: string
  /** Folders outside the home folder to hide: agent sockets and the like. */
  system: string[]
}
export type Hidden = { path: string; kind: 'dir' | 'file' | 'none' }
/** Everything the sandbox is built from, with paths already resolved. */
export type SandboxPlan = { cwd: string; writable: string[]; hidden: Hidden[]; network: boolean; shell: string }
type WrapContext = { config: Config; paths: Paths; roots: string[]; protected: string[] }

/** Sockets and folders outside the home folder that let a command act as the owner without reading a key. */
function systemHidden(): string[] {
  const out = ['/run/docker.sock', '/var/run/docker.sock']
  // Agent sockets (ssh-agent, gpg-agent, the keyring) live in the user's runtime folder.
  if (process.env.XDG_RUNTIME_DIR) out.push(process.env.XDG_RUNTIME_DIR)
  else if (process.platform === 'linux') out.push(`/run/user/${userInfo().uid}`)
  return out
}

const live: SandboxDeps = {
  run: (file, args) => {
    const done = spawnSync(file, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: !done.error && done.status === 0, output: `${done.stdout ?? ''}${done.stderr ?? ''}`.trim() }
  },
  look: (path) => {
    const stat = statSync(path, { throwIfNoEntry: false })
    return !stat ? 'none' : stat.isDirectory() ? 'dir' : 'file'
  },
  real: (path) => {
    try {
      return realpathSync.native(path)
    } catch {
      return resolve(path)
    }
  },
  platform: process.platform,
  home: homedir(),
  system: systemHidden(),
}

// --- quoting -------------------------------------------------------------------------------------

/** One argument for a shell command line. Single quotes make every character literal; a quote inside is closed, escaped and reopened. */
export const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`
/** Quoted only when needed, so the command line stays readable in a log. */
const word = (text: string) => (/^[\w@%+=:,./-]+$/.test(text) ? text : shellQuote(text))

// --- building the sandbox: pure functions ---------------------------------------------------------

const depth = (path: string) => path.split(sep).filter(Boolean).length

type Mount = { path: string; hide: Hidden | undefined }
/**
 * Writable folders and hidden places in the order they must be applied: a deeper path after a
 * shallower one, so the more exact setting wins. A hidden folder inside a writable one stays
 * hidden; a writable folder inside a hidden one is writable. At the same path, hidden wins.
 */
export function mountOrder(plan: Pick<SandboxPlan, 'writable' | 'hidden'>): Mount[] {
  const mounts: Mount[] = [...plan.writable.map((path) => ({ path, hide: undefined })), ...plan.hidden.map((hide) => ({ path: hide.path, hide }))]
  // The last tie-break is plain text order, so the same plan gives the same command on every machine.
  return mounts.sort((a, b) => depth(a.path) - depth(b.path) || Number(!!a.hide) - Number(!!b.hide) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** The options every bubblewrap sandbox starts with. Detection tries exactly these, so "available" means these work here. */
export function bwrapBase(network: boolean): string[] {
  return [
    '--die-with-parent', // the command dies with the assistant
    '--new-session', // no access to the terminal the assistant was started from
    '--unshare-pid', // sees only its own processes, so not the assistant's environment either
    '--unshare-ipc',
    '--unshare-uts',
    ...(network ? [] : ['--unshare-net']),
    '--ro-bind', '/', '/', // the whole system, read-only
    '--dev', '/dev',
    '--proc', '/proc',
    '--tmpfs', '/tmp', // an empty /tmp of its own: other programs keep sockets and keys there
    '--setenv', 'TMPDIR', '/tmp',
  ]
}

/** The arguments for bwrap that run `command` under this plan. Nothing here is read by a shell. */
export function bwrapArgs(plan: SandboxPlan, command: string): string[] {
  const args = bwrapBase(plan.network)
  for (const { path, hide } of mountOrder(plan)) {
    if (!hide) args.push('--bind', path, path)
    else if (hide.kind === 'dir') args.push('--tmpfs', path)
    else if (hide.kind === 'file') args.push('--ro-bind', '/dev/null', path)
    // A hidden place that does not exist needs nothing: there is nothing to see.
  }
  args.push('--chdir', plan.cwd, '--', plan.shell, '-c', command)
  return args
}

const sbpl = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** The sandbox-exec profile (macOS) for this plan. In these profiles the last matching line wins. */
export function seatbeltProfile(plan: SandboxPlan): string {
  const lines = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    '(allow file-write* (subpath "/private/tmp") (subpath "/private/var/tmp") (subpath "/private/var/folders") (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/stdout") (literal "/dev/stderr") (regex #"^/dev/fd/") (regex #"^/dev/ttys[0-9]+$"))',
  ]
  for (const { path, hide } of mountOrder(plan)) {
    if (!hide) lines.push(`(allow file-write* (subpath ${sbpl(path)}))`)
    else lines.push(`(deny file-read* file-write* (${hide.kind === 'file' ? 'literal' : 'subpath'} ${sbpl(path)}))`)
  }
  if (!plan.network) lines.push('(deny network*)')
  return lines.join('\n')
}

/** The command line that runs `command` inside the sandbox. The original is one quoted argument, never code. */
export function wrapCommand(kind: Exclude<SandboxKind, 'none'>, plan: SandboxPlan, command: string): string {
  if (kind === 'bwrap') return `exec bwrap ${bwrapArgs(plan, command).map(word).join(' ')}`
  return `exec sandbox-exec -p ${shellQuote(seatbeltProfile(plan))} ${word(plan.shell)} -c ${shellQuote(command)}`
}

/** A command that only says why nothing ran. Its text is fixed: none of the original command is in it. */
export function refusal(reason: string): string {
  return `printf '%s\\n' ${shellQuote(`Not run: ${reason}`)} >&2; exit 126`
}

// --- what this machine offers ----------------------------------------------------------------------

/** Look for a sandbox program and try it once with the options it will be used with. */
export function detect(run: Run, platform: string, network: boolean, look: Look = live.look): Detection {
  const shell = look('/bin/bash') === 'file' ? '/bin/bash' : '/bin/sh'
  const none = (detail: string): Detection => ({ kind: 'none', available: false, detail, shell })
  if (platform === 'linux') {
    if (!run('bwrap', ['--version']).ok) return none('bubblewrap (the "bwrap" program) is not installed.')
    const trial = run('bwrap', [...bwrapBase(network), '--', shell, '-c', 'exit 0'])
    if (!trial.ok) return { kind: 'bwrap', available: false, detail: 'bubblewrap is installed but cannot start a sandbox on this machine, most likely because unprivileged user namespaces are switched off.', shell }
    return { kind: 'bwrap', available: true, detail: 'bubblewrap is installed and works.', shell }
  }
  if (platform === 'darwin') {
    const trial = run('sandbox-exec', ['-p', '(version 1)(allow default)', shell, '-c', 'exit 0'])
    if (!trial.ok) return none('sandbox-exec did not run on this Mac.')
    return { kind: 'sandbox-exec', available: true, detail: 'sandbox-exec is there and works.', shell }
  }
  return none(`There is no sandbox for this kind of machine (${platform}).`)
}

/**
 * What was found, kept for as long as the same settings object is in force. A reload makes a
 * new settings object, so every reload looks at the machine again, and a sandbox installed
 * while the assistant runs is picked up without a restart.
 */
let cached: { config: Config; deps: SandboxDeps; found: Detection } | undefined
export function detected(config: Config, deps: SandboxDeps = live): Detection {
  if (cached?.config === config && cached.deps === deps) return cached.found
  const found = detect(deps.run, deps.platform, config.sandbox.network, deps.look)
  cached = { config, deps, found }
  return found
}
/** Forget what was found, so the next command or status request looks again. */
export const recheck = () => void (cached = undefined)

export type SandboxStatus = { mode: Config['sandbox']['mode']; available: boolean; kind: SandboxKind; detail: string }

// What the owner is told about the sandbox, in "/sandbox" and on the dashboard. A words.json changes any of it.
// What the machine check finds ("bubblewrap is not installed") names programs and stays as written.
registerWords('sandbox', {
  off: 'The sandbox is off, which is the default: shell commands run directly, as your own account, and reach what it can reach.',
  'off-can': { text: '{{found}} Set sandbox.mode to "auto" to run them inside it.', note: '{{found}} is what the check of this machine found.' },
  'off-cannot': { text: 'To use one: {{found}}', note: '{{found}} is what the check of this machine found.' },
  inside: { text: 'Shell commands run inside {{program}}: they can write only to my own folders, cannot see credential folders, and {{network}} use the network.', note: '{{network}} is one of the two sentences below.' },
  'network-yes': 'can',
  'network-no': 'cannot',
  refused: '{{found}} Shell commands are refused until a sandbox works here or sandbox.mode is changed.',
  without: '{{found}} Shell commands run without a sandbox.',
  'status-off': 'Sandbox: off.',
  status: { text: 'Sandbox: mode "{{mode}}", {{program}}, {{state}}.', note: '{{program}} is the program or the sentence "no program" below, {{state}} one of the two after it.' },
  'no-program': 'no sandbox program',
  working: 'working',
  'not-available': 'not available',
})

/** A sentence of this part. Without a home (a test, a check of the machine alone) it is the default wording. */
function sentence(where: Paths | string | undefined, short: string, values: Record<string, string | number> = {}): string {
  if (where !== undefined) return say(where, `sandbox.${short}`, values)
  const text = wordList().find((w) => w.key === `sandbox.${short}`)!.text
  return text.replace(/\{\{(\w+)\}\}/g, (all, name: string) => (name in values ? String(values[name]) : all))
}

export function sandboxStatus(config: Config, deps: SandboxDeps = live, where?: Paths | string): SandboxStatus {
  const { mode, network } = config.sandbox
  const found = detected(config, deps)
  const status = { mode, available: found.available, kind: found.kind }
  if (mode === 'off') return { ...status, detail: `${sentence(where, 'off')} ${sentence(where, found.available ? 'off-can' : 'off-cannot', { found: found.detail })}` }
  if (found.available) return { ...status, detail: sentence(where, 'inside', { program: found.kind === 'bwrap' ? 'bubblewrap' : 'sandbox-exec', network: sentence(where, network ? 'network-yes' : 'network-no') }) }
  if (mode === 'require') return { ...status, detail: sentence(where, 'refused', { found: found.detail }) }
  return { ...status, detail: sentence(where, 'without', { found: found.detail }) }
}

// --- the wrapper ------------------------------------------------------------------------------------

const expand = (path: string, home: string) => resolve(path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path)

/** What to mount for this command: the assistant's folders writable, credentials and its own rules hidden. */
export function planFor(spawn: Pick<ShellSpawn, 'cwd'>, ctx: Pick<WrapContext, 'config' | 'roots' | 'protected'>, shell: string, deps: SandboxDeps = live): SandboxPlan {
  const { sandbox } = ctx.config
  const unique = (paths: string[]) => [...new Set(paths.map((p) => deps.real(p)))]
  const opened = sandbox.writable.map((p) => expand(p, deps.home))
  // A credential folder the owner lists as writable is one they chose to open, so it is not hidden by default.
  const homes = CREDENTIAL_HOMES.map((name) => join(deps.home, name)).filter((path) => !opened.includes(path))
  const hidden = unique([...homes, ...deps.system, ...ctx.protected, ...sandbox.hide.map((p) => expand(p, deps.home))]).map((path) => ({ path, kind: deps.look(path) }))
  const writable = unique([...ctx.roots, ...opened]).filter((path) => deps.look(path) !== 'none')
  return { cwd: deps.real(spawn.cwd), writable, hidden, network: sandbox.network, shell }
}

/** Activity logs of running assistants, by home folder, so the wrapper can say something once. */
const logs = new Map<string, Pick<Store, 'log'>>()
const said = new Set<string>()
/** Where to write activity for the assistant living in this home folder. undefined: stop. */
export function logTo(root: string, store: Pick<Store, 'log'> | undefined) {
  if (store) logs.set(root, store)
  else logs.delete(root)
}
/** The same sentence is logged once per home folder, not once per command. */
function sayOnce(root: string, text: string) {
  const key = `${root}\n${text}`
  if (said.has(key)) return
  const store = logs.get(root)
  if (!store) return
  said.add(key)
  store.log('sandbox', text)
}

/** The shell wrapper: run the command inside the sandbox, run it as it is, or refuse, by config.sandbox.mode. */
export function sandboxed(spawn: ShellSpawn, ctx: WrapContext, deps: SandboxDeps = live): ShellSpawn {
  const { mode } = ctx.config.sandbox
  if (mode === 'off') return spawn
  const found = detected(ctx.config, deps)
  if (!found.available || found.kind === 'none') {
    if (mode === 'require') {
      sayOnce(ctx.paths.root, `Shell commands are refused: the sandbox is required and not available. ${found.detail}`)
      return { ...spawn, command: refusal(`the settings require a sandbox for shell commands and none works here. ${found.detail}`) }
    }
    sayOnce(ctx.paths.root, `Shell commands run without a sandbox. ${found.detail}`)
    return spawn
  }
  // A NUL cannot be passed as an argument, so such a command could not be handed over whole.
  if (spawn.command.includes('\0')) return { ...spawn, command: refusal('the command has a character in it that cannot be passed to the sandbox.') }
  return { ...spawn, command: wrapCommand(found.kind, planFor(spawn, ctx, found.shell, deps), spawn.command) }
}

/** The secrets part's filling, when that part is loaded: it must come before the command is wrapped, or the placeholders would be inside a quoted argument. */
type Fill = (spawn: ShellSpawn, ctx: { config: Config; paths: Paths }) => ShellSpawn
registerShellWrapper((spawn, ctx) => sandboxed(use<Fill>('secrets.shell')?.(spawn, ctx) ?? spawn, ctx))

// The wrapper is not handed the assistant, so remember where each running one keeps its activity log.
registerHook('start', (assistant) => logTo(assistant.paths.root, assistant.store))
registerHook('stop', (assistant) => logTo(assistant.paths.root, undefined))

// --- showing it ---------------------------------------------------------------------------------------

// Off is a choice, not a fault: its first line says only that, and the detail says what turning it on would take.
const statusText = (s: SandboxStatus, where: Paths | string) =>
  s.mode === 'off' ? `${sentence(where, 'status-off')}\n${s.detail}` :
  `${sentence(where, 'status', { mode: s.mode, program: s.kind === 'none' ? sentence(where, 'no-program') : s.kind, state: sentence(where, s.available ? 'working' : 'not-available') })}\n${s.detail}`

registerRoute('GET', '/api/sandbox', ({ assistant }) => sandboxStatus(assistant.config, live, assistant.paths))

registerCommand({
  name: 'sandbox',
  usage: 'sandbox [check]',
  description: 'Show whether shell commands run inside a sandbox. "check" looks at the machine again.',
  run: (assistant, args) => {
    if (args.trim() === 'check') recheck()
    return statusText(sandboxStatus(assistant.config, live, assistant.paths), assistant.paths)
  },
})

registerCli({
  name: 'sandbox',
  usage: 'sandbox',
  summary: 'Check whether shell commands can run inside a sandbox here',
  run({ paths, needHome }) {
    needHome()
    const status = sandboxStatus(loadConfig(paths), live, paths)
    console.log(statusText(status, paths))
    if (status.mode === 'require' && !status.available) process.exitCode = 1
  },
})
