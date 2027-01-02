// The file that holds keys: <home>/private/env, one NAME=value per line, readable by the
// owner only. main.ts loads it before every command and the service unit points Node at it,
// so the settings can name a variable (tokenEnv, keyEnv) and the secret itself stays here.
//
// Nothing in this file returns or prints a value: only names.

import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeAtomic, type Paths } from '../home.ts'
import { fail } from './io.ts'

export const envFile = (paths: Paths) => join(paths.private, 'env')

const HEADER = '# Keys for the assistant, one NAME=value per line. Keep this file to yourself.\n'
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const nameOf = (line: string) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]

export function checkName(name: string) {
  if (!NAME.test(name)) fail(`"${name}" is not a variable name. Use letters, digits and _, such as OPENAI_API_KEY.`)
}

/** Make the file when it is missing, and make sure only the owner can read it. */
export function ensureEnvFile(paths: Paths): string {
  const file = envFile(paths)
  if (!existsSync(file)) writeAtomic(file, HEADER)
  // The folder holds the dashboard key and the database too: nobody else needs to look in.
  chmodSync(dirname(file), 0o700)
  chmodSync(file, 0o600)
  return file
}

/** The names set in the file, in the order written. */
export function envNames(paths: Paths): string[] {
  const file = envFile(paths)
  if (!existsSync(file)) return []
  return [...new Set(readFileSync(file, 'utf8').split('\n').map(nameOf).filter((n): n is string => !!n))]
}

const quoted = (value: string) => {
  if (/[\r\n]/.test(value)) fail('A value cannot contain a line break.')
  if (/^[\w@%+=:,./-]*$/.test(value)) return value
  const quote = ["'", '"', '`'].find((q) => !value.includes(q))
  if (!quote) fail('This value contains every kind of quote, which the file cannot hold. Write it into the file by hand.')
  return `${quote}${value}${quote}`
}

/** Set or replace one variable. */
export function setEnv(paths: Paths, name: string, value: string) {
  checkName(name)
  const file = ensureEnvFile(paths)
  const kept = readFileSync(file, 'utf8').split('\n').filter((line) => nameOf(line) !== name)
  while (kept.length && kept.at(-1) === '') kept.pop()
  writeAtomic(file, [...kept, `${name}=${quoted(value)}`].join('\n') + '\n')
}

/** Remove one variable. Says whether it was there. */
export function unsetEnv(paths: Paths, name: string): boolean {
  const file = envFile(paths)
  if (!existsSync(file)) return false
  const lines = readFileSync(file, 'utf8').split('\n')
  const kept = lines.filter((line) => nameOf(line) !== name)
  if (kept.length === lines.length) return false
  writeAtomic(file, kept.join('\n'))
  return true
}

/**
 * The variables the settings refer to, with where each is named: a key ending in "Env"
 * (tokenEnv, keyEnv) or a ${NAME} inside a connected tool server's headers or environment.
 */
export function namedInSettings(config: unknown): { name: string; where: string }[] {
  const found: { name: string; where: string }[] = []
  const walk = (value: unknown, where: string) => {
    if (typeof value === 'string') {
      for (const m of value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) found.push({ name: m[1]!, where })
    } else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${where}.${i}`))
    else if (value && typeof value === 'object')
      for (const [key, child] of Object.entries(value)) {
        const at = where ? `${where}.${key}` : key
        if (/Env$/.test(key) && typeof child === 'string' && NAME.test(child)) found.push({ name: child, where: at })
        else walk(child, at)
      }
  }
  walk(config, '')
  return found
}
