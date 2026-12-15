// "service": keep the assistant running in the background, started by the system's own
// service manager (systemd on Linux, launchd on macOS). And "keys": the file of NAME=value
// lines the service reads its API keys and tokens from.
//
//   service print        show the unit file that would be written, and change nothing
//   service install      write it, and say how to start, stop and read logs (--now also starts it)
//   service uninstall    remove it (--now also stops it)
//   service status       is it installed, is it up to date, does the assistant answer
//   keys                 which variables are stored and which the settings ask for (names only)
//   keys set <NAME>      store one, typed without showing it
//
// The unit text is made in src/cli/service.ts. systemctl and launchctl are only ever run
// with --now, through the runner in src/cli/io.ts, with argument arrays.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { flag, noStrayOptions, option } from '../cli/args.ts'
import { isRunning } from '../cli/client.ts'
import { checkName, ensureEnvFile, envFile, envNames, namedInSettings, setEnv, unsetEnv } from '../cli/envfile.ts'
import { command, fail, io, json, misuse, needHome, next, out, paint, prog, table } from '../cli/io.ts'
import { servicePath, servicePlan, shown, type ServiceInput, type ServicePlan } from '../cli/service.ts'
import { loadConfig } from '../config.ts'
import { resolvePaths, type Paths } from '../home.ts'

/** What this machine and this checkout put into the unit. Tests call servicePlan with their own. */
function inputFor(paths: Paths, args: string[]): ServiceInput {
  const platform = option(args, 'platform') ?? process.platform
  if (platform !== 'linux' && platform !== 'darwin') fail(`There is no service file for "${platform}" yet. Linux (systemd) and macOS (launchd) are covered. Run "${next(paths, 'start')}" under the service manager you use.`)
  const suffix = option(args, 'name') ?? ''
  if (suffix && !/^[A-Za-z0-9_-]+$/.test(suffix)) misuse('--name is letters, digits, - and _. It tells two assistants on one machine apart.')
  const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '')
  let name = 'Assistant'
  try {
    name = loadConfig(paths).name
  } catch {
    // The unit can be shown before the settings are right.
  }
  const user = userInfo()
  return {
    platform,
    suffix,
    name,
    node: process.execPath,
    main: join(checkout, 'main.ts'),
    checkout,
    home: paths.root,
    envFile: envFile(paths),
    logFile: join(paths.private, 'service.log'),
    path: servicePath(process.execPath, process.env.PATH),
    userHome: homedir(),
    configHome: process.env.XDG_CONFIG_HOME,
    uid: user.uid,
    user: user.username,
  }
}

const lines = (commands: string[][]) => commands.map((c) => `  ${shown(c)}`).join('\n')

function howTo(plan: ServicePlan): string {
  const { commands } = plan
  return [
    `Start it now, and at every ${plan.kind === 'systemd' ? 'boot' : 'login'}:\n${lines(commands.start)}`,
    `Stop it:\n${lines(commands.stop)}`,
    `Restart it, for example after an update:\n${lines(commands.restart)}`,
    `See whether it runs:\n${lines(commands.status)}`,
    `Read its log as it is written:\n${lines(commands.logs)}`,
    ...plan.notes,
  ].join('\n\n')
}

/** Run the service manager's commands one after another, stopping at the first that fails. */
async function runAll(commands: string[][]): Promise<void> {
  for (const [file, ...args] of commands) {
    const ran = await io().run(file!, args)
    if (ran.code === 127) fail(`"${file}" was not found on this machine, so nothing was started. The file is written; run the commands above where ${file} exists.`)
    if (ran.code !== 0) fail(`${shown([file!, ...args])} failed:\n${(ran.stderr || ran.stdout).trim()}`)
  }
}

command({
  name: 'service',
  usage: 'service print | install [--now] | uninstall [--now] | status [--now]',
  summary: 'Keep it running in the background with systemd (Linux) or launchd (macOS)',
  group: 'Run it',
  details:
    'The service starts the assistant from this checkout, with the Node that runs this command and this home folder, and starts it again when it fails. ' +
    'It reads keys from private/env in the home, a file of NAME=value lines only you can read ("keys set" writes it). ' +
    'Without --now nothing is started or stopped: the file is written and the commands are printed for you to run. --name <word> tells a second assistant on the same machine apart. --platform linux or darwin shows the file for the other system.',
  examples: ['service print', 'service install', 'service install --now', 'service status', 'service uninstall --now', 'service install --name work --home ~/work-assistant'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const now = flag(args, 'now')
    const input = inputFor(paths, args)
    noStrayOptions(args, 'service')
    const [verb = 'status'] = args
    const plan = servicePlan(input)
    /** A service command for this same service: with its --name, and --home when needed. */
    const again = (line: string) => next(paths, `${line}${input.suffix ? ` --name ${input.suffix}` : ''}`)
    // A home other than the usual one is likely a second assistant, and two cannot share one service name.
    const second = !input.suffix && paths.root !== resolvePaths(join(homedir(), '.assistant')).root && process.env.AGENTOS_CONTRACT !== '1'
    const nameNote = second ? `This is not the usual home (~/.assistant), and the service is called "${plan.unit}", the same name the usual one gets. If another assistant on this machine already has that service, give this one its own name:\n  ${next(paths, `service ${verb === 'print' ? 'print' : 'install'} --name ${basename(paths.root).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'second'}`)}` : ''

    if (verb === 'print') {
      if (asJson) return json(plan)
      out(`# ${plan.file}\n${plan.text}`)
      if (nameNote) out(`${paint.yellow(nameNote)}\n`)
      return out(paint.dim(`Nothing was written. "${again('service install')}" writes this file.`))
    }

    if (verb === 'install') {
      needHome(paths)
      const same = existsSync(plan.file) && readFileSync(plan.file, 'utf8') === plan.text
      mkdirSync(dirname(plan.file), { recursive: true })
      writeFileSync(plan.file, plan.text, { mode: 0o644 })
      const keys = ensureEnvFile(paths)
      out(`${same ? 'Already up to date' : 'Wrote'}: ${plan.file}`)
      out(`Keys go in ${keys}, one NAME=value per line (or: ${next(paths, 'keys set <NAME>')}). Only you can read it.\n`)
      if (nameNote) out(`${paint.yellow(nameNote)}\n`)
      if (now) {
        // An agent that is already loaded has to be unloaded before launchd takes the new file.
        if (plan.kind === 'launchd') await io().run(plan.commands.stop[0]![0]!, plan.commands.stop[0]!.slice(1))
        await runAll(plan.commands.start)
        out(`Started. It also starts at every ${plan.kind === 'systemd' ? 'boot' : 'login'}.\n`)
        out([`Stop it:\n${lines(plan.commands.stop)}`, `Read its log as it is written:\n${lines(plan.commands.logs)}`, ...plan.notes].join('\n\n'))
      } else out(howTo(plan))
      return
    }

    if (verb === 'uninstall') {
      if (!existsSync(plan.file)) return out(`There is no service file at ${plan.file}. Nothing was changed.`)
      if (now) await runAll(plan.commands.remove)
      rmSync(plan.file)
      if (now && plan.kind === 'systemd') await io().run('systemctl', ['--user', 'daemon-reload'])
      out(`Removed ${plan.file}.`)
      if (!now) out(`If it is still running, stop it with:\n${lines(plan.commands.remove)}`)
      return out(paint.dim(`The home folder ${paths.root} and the keys in it were left alone.`))
    }

    if (verb === 'status') {
      const installed = existsSync(plan.file)
      const current = installed && readFileSync(plan.file, 'utf8') === plan.text
      const answers = existsSync(paths.config) ? await isRunning(paths) : false
      if (asJson) return json({ installed, upToDate: current, file: plan.file, unit: plan.unit, answers })
      out(installed ? `Installed: ${plan.file}${current ? '' : `\nIt differs from what this checkout would write now. Refresh it with: ${again('service install')}`}` : `Not installed. Install it with: ${again('service install')}`)
      out(answers ? 'The assistant answers on its port: it is running.' : 'Nothing answers on its port: it is not running.')
      if (!installed && nameNote) out(paint.dim(nameNote))
      if (now && installed) {
        const [file, ...rest] = plan.commands.status[0]!
        const ran = await io().run(file!, rest)
        out(`\n${shown([file!, ...rest])}\n${(ran.stdout || ran.stderr).trim()}`)
      } else if (installed) out(paint.dim(`What the service manager says: ${shown(plan.commands.status[0]!)}`))
      return
    }

    misuse(`"service ${verb}" is not something service does. Try: print, install, uninstall, status.`)
  },
})

command({
  name: 'keys',
  usage: 'keys | keys set <NAME> | keys unset <NAME> | keys path',
  summary: 'Store API keys and tokens where the assistant reads them, without showing them',
  group: 'Set up',
  details:
    'Settings never hold a secret. They name an environment variable (tokenEnv, keyEnv), and the value lives in private/env in the home, a file only you can read. ' +
    'Every command and the background service load that file. "keys" lists names only, never values. "keys set" asks for the value without showing it, or reads it from a pipe.',
  examples: ['keys', 'keys set OPENAI_API_KEY', 'keys set TELEGRAM_BOT_TOKEN < token.txt', 'keys unset OPENAI_API_KEY', 'keys path'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    noStrayOptions(args, 'keys')
    const [verb = 'list', name] = args
    if (verb === 'path') return out(envFile(paths))
    needHome(paths)

    if (verb === 'list') {
      const stored = envNames(paths)
      const wanted = namedInSettings(loadConfig(paths))
      const state = (n: string) => (stored.includes(n) ? 'stored' : process.env[n] ? 'set in this terminal only' : 'missing')
      if (asJson) return json({ file: envFile(paths), stored, wanted: wanted.map((w) => ({ ...w, state: state(w.name) })) })
      out(stored.length ? `Stored in ${envFile(paths)}:\n${stored.map((n) => `  ${n}`).join('\n')}` : `Nothing is stored in ${envFile(paths)} yet.`)
      if (wanted.length) out(`\nThe settings ask for:\n${table(wanted.map((w) => [`  ${w.name}`, state(w.name), `(${w.where})`]))}`)
      const missing = wanted.filter((w) => state(w.name) !== 'stored')
      if (missing.length) out(paint.yellow(`\nStore what is missing with: ${next(paths, `keys set ${missing[0]!.name}`)}`))
      return out(paint.dim('\nModel logins made with "npx pi" and /login are kept by Pi, not here.'))
    }

    if (verb === 'set') {
      if (!name) misuse(`Usage: ${prog()} keys set <NAME>`)
      checkName(name)
      const value = (await io().secret(`Value for ${name} (not shown as you type): `))?.trim()
      if (!value) fail('No value was given. Nothing was changed.')
      setEnv(paths, name, value)
      return out(`Stored ${name}. A running assistant reads it at its next start.`)
    }

    if (verb === 'unset') {
      if (!name) misuse(`Usage: ${prog()} keys unset <NAME>`)
      return out(unsetEnv(paths, name) ? `Removed ${name}.` : `${name} was not stored. Nothing was changed.`)
    }

    misuse(`"keys ${verb}" is not something keys does. Try: keys, keys set <NAME>, keys unset <NAME>, keys path.`)
  },
})
