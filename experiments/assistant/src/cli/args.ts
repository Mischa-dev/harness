// Reading the words after a command: options ("--name value" or "--name=value"), switches
// ("--name") and what is left. They work on the command's own argument list and take out what
// they read, so what remains are the plain words.

import type { Paths } from '../home.ts'
import type { CliContext } from '../registry.ts'
import { misuse, prog } from './io.ts'

/** Take "--name value" or "--name=value" out of the arguments. */
export function option(args: string[], name: string): string | undefined {
  const long = `--${name}`
  const at = args.findIndex((a) => a === long || a.startsWith(`${long}=`))
  if (at < 0) return undefined
  const word = args[at]!
  if (word !== long) {
    args.splice(at, 1)
    return word.slice(long.length + 1)
  }
  const value = args[at + 1]
  if (value === undefined) misuse(`${long} needs a value.`)
  args.splice(at, 2)
  return value
}

/** Take "--name" out of the arguments. */
export function flag(args: string[], name: string): boolean {
  const at = args.indexOf(`--${name}`)
  if (at >= 0) args.splice(at, 1)
  return at >= 0
}

/** A number given as an option, or undefined when it was not given. */
export function numberOption(args: string[], name: string): number | undefined {
  const text = option(args, name)
  if (text === undefined) return undefined
  const value = Number(text)
  if (text.trim() === '' || !Number.isFinite(value)) misuse(`--${name} needs a number, not "${text}".`)
  return value
}

/**
 * Everything after a lone "--", taken out. A shell command under test can then carry its own
 * dashes: rules test bash -- rm --force x
 */
export function afterDashes(args: string[]): string[] {
  const at = args.indexOf('--')
  return at < 0 ? [] : args.splice(at).slice(1)
}

/** Refuse an option nobody read, so a typo is not silently ignored. */
export function noStrayOptions(args: string[], command: string) {
  const stray = args.find((a) => /^--\w/.test(a))
  if (stray) misuse(`"${command}" has no option ${stray.split('=')[0]}. See: ${prog()} help ${command}`)
}

/** The context main.ts hands a command, for running one in-process (tests do this). */
export function context(paths: Paths, args: string[]): CliContext {
  const list = [...args]
  return {
    paths,
    args: list,
    flag: (name) => option(list, name),
    has: (name) => flag(list, name),
    needHome() {},
  }
}
