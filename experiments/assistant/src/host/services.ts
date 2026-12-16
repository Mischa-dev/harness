// Services: programs the machine keeps running for the owner, started with the machine and
// started again when they fail. The assistant installs them under the machine's own service
// manager where there is one, so they run whether or not the assistant does:
//
//   systemd     a user unit, ~/.config/systemd/user/assistant-svc-<name>.service (Linux)
//   launchd     a user agent, ~/Library/LaunchAgents/local.assistant.svc.<name>.plist (macOS)
//   supervisor  one of the assistant's own kept processes (src/host/procs.ts), for machines
//               with neither, such as a container; it runs while the assistant does
//
// settings.host.manager picks one; "auto" takes systemd or launchd when they answer, and the
// supervisor otherwise. servicePlan() is pure: the same input gives the same file and
// commands, so it can be shown and tested without touching the machine.
//
// Every install keeps a copy of the file it replaces, so undo puts the old one back.

import { join } from 'node:path'

export type Manager = 'systemd' | 'launchd' | 'supervisor'

export type ServiceSpec = {
  name: string
  argv: string[]
  cwd: string
  /** Variable names and values, already filled. Written to a file only the owner can read. */
  env: Record<string, string>
  restart: 'on-failure' | 'always'
  about: string
}

export type ServicePlan = {
  manager: Manager
  unit: string
  /** The unit or agent file, for systemd and launchd. */
  file?: string
  text?: string
  /** The file of environment values the unit reads, for systemd. */
  envFile?: string
  /** Each a program and its arguments, run in order. */
  commands: { apply: string[][]; start: string[][]; stop: string[][]; restart: string[][]; remove: string[][]; status: string[][]; logs: string[][] }
}

export type PlanContext = { userHome: string; configHome?: string; uid: number; logs: string; secret: string; path: string }

const systemdWord = (word: string) => {
  const escaped = word.replaceAll('%', '%%').replaceAll('$', '$$$$')
  return /^[\w@%+=:,./$-]+$/.test(escaped) ? escaped : `"${escaped.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}
const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const unitName = (manager: Manager, name: string) => (manager === 'systemd' ? `assistant-svc-${name}.service` : manager === 'launchd' ? `local.assistant.svc.${name}` : `svc-${name}`)

export function servicePlan(manager: Manager, spec: ServiceSpec, ctx: PlanContext): ServicePlan {
  const unit = unitName(manager, spec.name)
  if (manager === 'systemd') {
    const file = join(ctx.configHome || join(ctx.userHome, '.config'), 'systemd', 'user', unit)
    const envFile = join(ctx.secret, `${spec.name}.service.env`)
    const text = [
      '[Unit]',
      `Description=${(spec.about || spec.name).replaceAll('%', '%%').replace(/\n/g, ' ')} (kept by the assistant)`,
      'After=network-online.target',
      '',
      '[Service]',
      'Type=simple',
      `WorkingDirectory=${spec.cwd.replaceAll('%', '%%')}`,
      `Environment="PATH=${ctx.path.replaceAll('%', '%%').replaceAll('"', '\\"')}"`,
      `EnvironmentFile=-${envFile}`,
      `ExecStart=${spec.argv.map(systemdWord).join(' ')}`,
      `Restart=${spec.restart}`,
      'RestartSec=5',
      '',
      '[Install]',
      'WantedBy=default.target',
      '',
    ].join('\n')
    const c = (...rest: string[]) => ['systemctl', '--user', ...rest]
    return {
      manager,
      unit,
      file,
      text,
      envFile,
      commands: {
        apply: [c('daemon-reload'), c('enable', unit), c('restart', unit)],
        start: [c('start', unit)],
        stop: [c('stop', unit)],
        restart: [c('restart', unit)],
        remove: [c('disable', '--now', unit)],
        status: [c('show', unit, '--property=ActiveState,SubState,MainPID,NRestarts,ExecMainStatus', '--no-pager')],
        logs: [['journalctl', '--user', '-u', unit, '--no-pager', '-n', '200']],
      },
    }
  }
  if (manager === 'launchd') {
    const file = join(ctx.userHome, 'Library', 'LaunchAgents', `${unit}.plist`)
    const target = `gui/${ctx.uid}/${unit}`
    const log = join(ctx.logs, `${spec.name}.service.log`)
    const envFile = join(ctx.secret, `${spec.name}.service.env`)
    const s = (v: string) => `<string>${xml(v)}</string>`
    // launchd has no environment file, so a small sh line reads one and then becomes the program: values never sit in the plist.
    const argv = Object.keys(spec.env).length ? ['/bin/sh', '-c', 'set -a; . "$0"; set +a; exec "$@"', envFile, ...spec.argv] : spec.argv
    const text = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      `  <key>Label</key>${s(unit)}`,
      '  <key>ProgramArguments</key>',
      '  <array>',
      ...argv.map((a) => `    ${s(a)}`),
      '  </array>',
      `  <key>WorkingDirectory</key>${s(spec.cwd)}`,
      '  <key>EnvironmentVariables</key>',
      '  <dict>',
      `    <key>PATH</key>${s(ctx.path)}`,
      '  </dict>',
      '  <key>RunAtLoad</key><true/>',
      spec.restart === 'always' ? '  <key>KeepAlive</key><true/>' : '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
      '  <key>ThrottleInterval</key><integer>5</integer>',
      `  <key>StandardOutPath</key>${s(log)}`,
      `  <key>StandardErrorPath</key>${s(log)}`,
      '</dict>',
      '</plist>',
      '',
    ].join('\n')
    return {
      manager,
      unit,
      file,
      text,
      envFile,
      commands: {
        apply: [['launchctl', 'bootout', target], ['launchctl', 'bootstrap', `gui/${ctx.uid}`, file]],
        start: [['launchctl', 'kickstart', target]],
        stop: [['launchctl', 'kill', 'TERM', target]],
        restart: [['launchctl', 'kickstart', '-k', target]],
        remove: [['launchctl', 'bootout', target]],
        status: [['launchctl', 'print', target]],
        logs: [['tail', '-n', '200', log]],
      },
    }
  }
  return { manager, unit, commands: { apply: [], start: [], stop: [], restart: [], remove: [], status: [], logs: [] } }
}

/** The environment file: systemd's EnvironmentFile syntax, or sh's for launchd. One NAME=value a line. */
export const envFileText = (manager: Manager, env: Record<string, string>) =>
  Object.entries(env)
    .map(([k, v]) => (manager === 'launchd' ? `${k}='${v.replaceAll("'", "'\\''")}'` : `${k}="${v.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`))
    .join('\n') + '\n'
