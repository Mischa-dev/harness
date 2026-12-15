// Keeping the assistant running: the text of a systemd user unit (Linux) or a launchd agent
// (macOS) that starts it from this checkout, restarts it when it fails, and reads its keys
// from <home>/private/env.
//
// servicePlan() is a pure function: what goes in gives the file and the commands, so it can
// be tested and shown ("service print") without touching the machine. The commands are
// argument arrays; they are only run when the owner says --now (src/parts/cli-service.ts).
//
// To support another service manager: add a branch to servicePlan that returns the same shape.

import { join } from 'node:path'

export type ServiceInput = {
  platform: 'linux' | 'darwin'
  /** Tells two assistants on one machine apart. Empty for the usual single one. */
  suffix: string
  /** What the assistant is called, for the description. */
  name: string
  /** The Node binary to run it with: the one that runs this command, which passed the version check. */
  node: string
  /** main.ts of this checkout. */
  main: string
  /** The folder of this checkout. */
  checkout: string
  /** The assistant's home folder. */
  home: string
  /** The file of NAME=value lines that holds keys. It need not exist. */
  envFile: string
  /** Where launchd sends what the assistant prints. systemd keeps its own journal. */
  logFile: string
  /** The PATH the assistant's shell commands get. A service manager would give them almost none. */
  path: string
  /** The person's own home folder, where unit files go. */
  userHome: string
  /** $XDG_CONFIG_HOME, when set. */
  configHome?: string
  /** The numeric user id, which launchd addresses a person's agents by. */
  uid: number
  user: string
}

export type ServicePlan = {
  kind: 'systemd' | 'launchd'
  /** The unit's name as the service manager knows it. */
  unit: string
  file: string
  text: string
  /** Each is one or more programs with their arguments, in order. */
  commands: { start: string[][]; stop: string[][]; restart: string[][]; status: string[][]; logs: string[][]; remove: string[][] }
  notes: string[]
}

/** How the assistant is started under a service manager. The same arguments on both systems. */
const startArgs = (input: ServiceInput) => [input.node, '--disable-warning=ExperimentalWarning', `--env-file-if-exists=${input.envFile}`, input.main, 'start', '--home', input.home]

// systemd reads "%" as a placeholder everywhere and "$" as a variable in ExecStart.
const systemdWord = (word: string) => {
  const escaped = word.replaceAll('%', '%%').replaceAll('$', '$$$$')
  return /^[\w@%+=:,./$-]+$/.test(escaped) ? escaped : `"${escaped.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}
const systemdEnv = (name: string, value: string) => `Environment="${name}=${value.replaceAll('%', '%%').replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export function servicePlan(input: ServiceInput): ServicePlan {
  const args = startArgs(input)
  if (input.platform === 'linux') {
    const unit = `assistant${input.suffix ? `-${input.suffix}` : ''}.service`
    const file = join(input.configHome || join(input.userHome, '.config'), 'systemd', 'user', unit)
    const text = [
      '[Unit]',
      `Description=${input.name}, a personal assistant (${input.home})`.replaceAll('%', '%%'),
      'After=network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=simple',
      `WorkingDirectory=${input.checkout.replaceAll('%', '%%')}`,
      systemdEnv('PATH', input.path),
      `ExecStart=${args.map(systemdWord).join(' ')}`,
      'Restart=on-failure',
      'RestartSec=10',
      // Only the assistant itself is asked to stop, so it can finish the turn in hand; what is left after 30 seconds is ended.
      'KillMode=mixed',
      'TimeoutStopSec=30',
      '',
      '[Install]',
      'WantedBy=default.target',
      '',
    ].join('\n')
    const systemctl = (...rest: string[]) => ['systemctl', '--user', ...rest]
    return {
      kind: 'systemd',
      unit,
      file,
      text,
      commands: {
        start: [systemctl('daemon-reload'), systemctl('enable', '--now', unit)],
        stop: [systemctl('stop', unit)],
        restart: [systemctl('restart', unit)],
        status: [systemctl('status', '--no-pager', unit)],
        logs: [['journalctl', '--user', '-u', unit, '-f']],
        remove: [systemctl('disable', '--now', unit)],
      },
      notes: [`To keep it running while you are logged out: loginctl enable-linger ${input.user}`],
    }
  }
  const unit = `local.assistant${input.suffix ? `.${input.suffix}` : ''}`
  const file = join(input.userHome, 'Library', 'LaunchAgents', `${unit}.plist`)
  const target = `gui/${input.uid}/${unit}`
  const string = (value: string) => `<string>${xml(value)}</string>`
  const text = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key>${string(unit)}`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...args.map((a) => `    ${string(a)}`),
    '  </array>',
    `  <key>WorkingDirectory</key>${string(input.checkout)}`,
    '  <key>EnvironmentVariables</key>',
    `  <dict><key>PATH</key>${string(input.path)}</dict>`,
    '  <key>RunAtLoad</key><true/>',
    // Start it again when it ends badly, but not after a stop that was asked for.
    '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
    '  <key>ThrottleInterval</key><integer>10</integer>',
    '  <key>ExitTimeOut</key><integer>30</integer>',
    `  <key>StandardOutPath</key>${string(input.logFile)}`,
    `  <key>StandardErrorPath</key>${string(input.logFile)}`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
  return {
    kind: 'launchd',
    unit,
    file,
    text,
    commands: {
      start: [['launchctl', 'bootstrap', `gui/${input.uid}`, file]],
      stop: [['launchctl', 'bootout', target]],
      restart: [['launchctl', 'kickstart', '-k', target]],
      status: [['launchctl', 'print', target]],
      logs: [['tail', '-f', input.logFile]],
      remove: [['launchctl', 'bootout', target]],
    },
    notes: ['It starts when you log in. After "stop" it stays stopped until you start it or log in again.'],
  }
}

/** A command as the person would type it, with quotes only where a word needs them. */
export const shown = (argv: string[]) => argv.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)).join(' ')

/** The folder Node lives in first, then the PATH of the terminal that installs the service, without repeats. */
export function servicePath(node: string, path: string | undefined, sep = ':'): string {
  const nodeDir = node.slice(0, Math.max(node.lastIndexOf('/'), 0)) || '/usr/bin'
  return [...new Set([nodeDir, ...(path ?? '').split(sep), '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean))].join(sep)
}
