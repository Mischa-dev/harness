#!/usr/bin/env node
// The command line. Every command is registered by a part (src/cli.ts has the core ones),
// so this file only finds the command and runs it.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Node says "SQLite is an experimental feature" on every start. It is the database this runs on, so say it never.
const warn = process.emitWarning.bind(process)
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const type = typeof rest[0] === 'string' ? rest[0] : (rest[0] as { type?: string } | undefined)?.type
  if (type === 'ExperimentalWarning' && /SQLite/.test(String(warning))) return
  ;(warn as (...a: unknown[]) => void)(warning, ...rest)
}) as typeof process.emitWarning

const { loadParts } = await import('./src/builtin.ts')
const { ConfigError, loadConfig } = await import('./src/config.ts')
const { resolvePaths } = await import('./src/home.ts')
const { cliCommand, cliList } = await import('./src/registry.ts')

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args.splice(at, 2)[1] : undefined
}
const has = (name: string): boolean => {
  const at = args.indexOf(`--${name}`)
  if (at >= 0) args.splice(at, 1)
  return at >= 0
}
const paths = resolvePaths(flag('home'))
// Commands print through src/cli/io.ts, which leaves colour out when NO_COLOR is set.
if (has('no-color')) process.env.NO_COLOR = '1'
// Keys for models and channels live in <home>/private/env (NAME=value lines), so a command typed
// in a terminal sees what the background service sees. What the terminal already set wins.
const envFile = join(paths.private, 'env')
if (existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile)
  } catch {
    // A file that cannot be read is no reason to refuse every command.
  }
}
let name = args.shift() ?? 'help'
// "--help" or "-h" before or after a command asks for its help. Words after a lone "--" belong to the command.
const own = args.includes('--') ? args.slice(0, args.indexOf('--')) : args
if (name === '--help' || name === '-h') name = 'help'
else if (name === '--version' || name === '-V') name = 'version'
else if (name !== 'help' && (own.includes('--help') || own.includes('-h'))) {
  args.splice(0, args.length, name)
  name = 'help'
}
const needHome = () => {
  if (!existsSync(paths.config) && process.env.AGENTOS_CONTRACT !== '1') {
    console.error(`No assistant at ${paths.root} yet. Run: node main.ts init`)
    process.exit(1)
  }
}

async function main() {
  // The settings may name add-on parts to leave out. Without readable settings, everything loads.
  let without: string[] = []
  try {
    if (existsSync(paths.config)) without = loadConfig(paths).parts.without
  } catch {
    // The command itself reports what is wrong with the settings.
  }
  await loadParts(without)
  const command = cliCommand(name)
  if (!command) {
    // The help command explains a name it does not know. Without it (its part left out), list what there is.
    const help = cliCommand('help')
    if (help) return help.run({ paths, args: name === 'help' ? [] : [name], flag, has, needHome })
    const width = Math.max(...cliList().map((c) => c.usage.length))
    console.log(`Usage: node main.ts <command> [--home <folder>]\n\n${cliList().map((c) => `  ${c.usage.padEnd(width)}   ${c.summary}`).join('\n')}\n`)
    process.exitCode = name === 'help' || name === '--help' || name === '-h' ? 0 : 1
    return
  }
  await command.run({ paths, args, flag, has, needHome })
}

main().catch((e) => {
  console.error(e instanceof ConfigError ? e.message : e instanceof Error ? e.message : e)
  process.exit(1)
})
