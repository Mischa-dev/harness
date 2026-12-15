// What every terminal command uses to talk to the person at the keyboard: printing, asking a
// question, running another program, and ending with an exit code.
//
// Commands never touch process.stdout or process.exit themselves. They call out(), ask(),
// fail() and so on, which go to the terminal in real use and to a recorder in tests
// (recordIo + withIo), so a command can be run in-process and its output read back.
//
// To add a command: call command({ name, usage, summary, group, examples, run }) from a file
// in src/parts/. Throw fail('what went wrong') to stop with a message and exit code 1.

import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface, type Interface } from 'node:readline/promises'
import { ConfigError } from '../config.ts'
import { resolvePaths, type Paths } from '../home.ts'
import { registerCli, type CliCommand, type CliContext } from '../registry.ts'

/** What the exit code of a command means. Scripts can rely on these. */
export const EXIT = { ok: 0, failed: 1, usage: 2, notRunning: 3 } as const

/** Stops the command with a message for the person and an exit code. */
export class CliError extends Error {
  code: number
  constructor(message: string, code: number = EXIT.failed) {
    super(message)
    this.code = code
  }
}
export function fail(message: string, code: number = EXIT.failed): never {
  throw new CliError(message, code)
}
/** The command was typed wrong. */
export function misuse(message: string): never {
  throw new CliError(message, EXIT.usage)
}

export type RunResult = { code: number; stdout: string; stderr: string }
/**
 * Runs a program with an argument array, never through a shell. `inherit` hands it the
 * terminal (an editor, a browser opener); otherwise its output is collected.
 */
export type Runner = (file: string, args: string[], options?: { cwd?: string; inherit?: boolean }) => Promise<RunResult>

export type Io = {
  out(text?: string): void
  err(text: string): void
  /** Print without a line end, for text that arrives in pieces. */
  write(text: string): void
  /** The next line the person types. undefined when the input has ended (Ctrl+D, Ctrl+C, the end of a pipe). */
  ask(prompt: string): Promise<string | undefined>
  /** Like ask, but what is typed is not shown. */
  secret(prompt: string): Promise<string | undefined>
  /** A person is at the keyboard: both input and output are a terminal. */
  interactive: boolean
  color: boolean
  run: Runner
  exit(code: number): void
  /** Let go of the keyboard so the process can end. */
  close(): void
}

export const realRun: Runner = (file, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(file, args, { cwd: options.cwd, stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()))
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()))
    // A program that is not installed is an answer too, not a crash.
    child.on('error', (e) => resolve({ code: 127, stdout, stderr: stderr + e.message }))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })

function terminalIo(): Io {
  const { stdin, stdout, stderr } = process
  // Output piped into a program that stops reading early ("| head") is not an error.
  stdout.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code === 'EPIPE') process.exit(0)
    throw e
  })
  let reader: Interface | undefined
  const queue: string[] = []
  let waiting: ((line: string | undefined) => void) | undefined
  let ended = false
  // Lines are queued as they arrive, so input piped in faster than it is asked for is not lost.
  const open = () => {
    if (reader || ended) return
    reader = createInterface({ input: stdin, output: stdout, terminal: !!stdin.isTTY && !!stdout.isTTY })
    reader.on('line', (line) => {
      if (waiting) {
        const give = waiting
        waiting = undefined
        give(line)
      } else queue.push(line)
    })
    reader.on('close', () => {
      ended = true
      reader = undefined
      waiting?.(undefined)
      waiting = undefined
    })
    // Without this, Ctrl+C at a question only pauses the input and the command hangs.
    reader.on('SIGINT', () => reader?.close())
  }
  const ask = (prompt: string): Promise<string | undefined> => {
    open()
    if (queue.length) {
      if (prompt) stdout.write(`${prompt}\n`)
      return Promise.resolve(queue.shift())
    }
    if (ended || !reader) return Promise.resolve(undefined)
    if (stdin.isTTY && stdout.isTTY) {
      reader.setPrompt(prompt)
      reader.prompt()
    } else if (prompt) stdout.write(`${prompt}\n`)
    return new Promise((resolve) => (waiting = resolve))
  }
  return {
    out: (text = '') => void stdout.write(`${text}\n`),
    err: (text) => void stderr.write(`${text}\n`),
    write: (text) => void stdout.write(text),
    ask,
    async secret(prompt) {
      if (!stdin.isTTY || !stdout.isTTY) return ask('')
      reader?.close()
      ended = false
      stdout.write(prompt)
      stdin.setRawMode(true)
      stdin.resume()
      try {
        return await new Promise<string | undefined>((resolve) => {
          let typed = ''
          const onData = (data: Buffer) => {
            for (const c of data.toString('utf8')) {
              if (c === '\r' || c === '\n') return done(typed)
              if (c === '\u0003' || c === '\u0004') return done(undefined)
              if (c === '\u007f' || c === '\b') typed = typed.slice(0, -1)
              else typed += c
            }
          }
          const done = (value: string | undefined) => {
            stdin.off('data', onData)
            resolve(value)
          }
          stdin.on('data', onData)
        })
      } finally {
        stdin.setRawMode(false)
        stdin.pause()
        stdout.write('\n')
      }
    },
    interactive: !!stdin.isTTY && !!stdout.isTTY,
    color: !!stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb',
    run: realRun,
    exit: (code) => void (process.exitCode = code),
    close() {
      reader?.close()
      ended = true
    },
  }
}

let terminal: Io | undefined
// Which terminal a command talks to travels with the call, so two commands running at once each keep their own.
const inPlace = new AsyncLocalStorage<Io>()
/** The terminal, or the recorder a test put in its place. */
export const io = (): Io => inPlace.getStore() ?? (terminal ??= terminalIo())

export const out = (text = '') => io().out(text)
export const err = (text: string) => io().err(text)
export const write = (text: string) => io().write(text)
export const ask = (prompt: string) => io().ask(prompt)

/** A stand-in terminal for tests: scripted answers in, everything printed kept as text. */
export type Recorded = Io & { stdout: string; stderr: string; code: number; ran: { file: string; args: string[] }[] }
export function recordIo(options: { input?: string[]; interactive?: boolean; run?: Runner } = {}): Recorded {
  const input = [...(options.input ?? [])]
  const recorded: Recorded = {
    stdout: '',
    stderr: '',
    code: 0,
    ran: [],
    out: (text = '') => void (recorded.stdout += `${text}\n`),
    err: (text) => void (recorded.stderr += `${text}\n`),
    write: (text) => void (recorded.stdout += text),
    ask: async (prompt) => {
      if (prompt) recorded.stdout += `${prompt}\n`
      return input.shift()
    },
    secret: async () => input.shift(),
    interactive: options.interactive ?? false,
    color: false,
    run: async (file, args, opts) => {
      recorded.ran.push({ file, args })
      return options.run ? options.run(file, args, opts) : { code: 0, stdout: '', stderr: '' }
    },
    exit: (code) => void (recorded.code = code),
    close() {},
  }
  return recorded
}

/** Run something with another terminal in place of the real one. */
export async function withIo<T>(other: Io, run: () => T | Promise<T>): Promise<T> {
  return inPlace.run(other, run)
}

// --- commands -------------------------------------------------------------------------------------

/**
 * Register a terminal command. On top of registerCli this turns fail() and a settings problem
 * into a message and an exit code, and lets go of the keyboard when the command is done.
 */
export function command(spec: CliCommand) {
  registerCli({
    ...spec,
    async run(ctx) {
      try {
        await spec.run(ctx)
      } catch (e) {
        if (e instanceof CliError) {
          if (e.message) err(e.message)
          io().exit(e.code)
        } else if (e instanceof ConfigError) {
          err(e.message)
          io().exit(EXIT.failed)
        } else throw e
      } finally {
        io().close()
      }
    },
  })
}

/** How the person starts a command: "assistant" through the launcher in bin/, "node main.ts" otherwise. */
export const prog = () => process.env.ASSISTANT_PROG || 'node main.ts'

/** A word as it would be typed in a shell, with quotes only where it needs them. */
const shellWord = (word: string) => (/^[\w@%+=:,./~-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)

/** " --home <folder>" when a bare command would find another home than this one, and nothing otherwise. */
export function homeFlag(paths: Paths): string {
  return paths.root === resolvePaths().root ? '' : ` --home ${shellWord(paths.root)}`
}

/**
 * A command for the person to type next, exactly as it will work for them: started the way
 * they started this one (prog), and with --home when this is not the home a bare command finds.
 * Every hint goes through here, so two commands never disagree about what to type.
 */
export const next = (paths: Paths, command: string) => `${prog()} ${command}${homeFlag(paths)}`

/** Text written elsewhere (a setting's description, an engine's message) names commands as "node main.ts ...": say it the way this person starts them. */
export const reword = (text: string, program = prog()) => text.replaceAll('node main.ts', program)

/** Stop with a hint when there is no home folder yet. Under a deployment the folders are handed over instead. */
export function needHome(paths: Paths) {
  if (!existsSync(paths.config) && process.env.AGENTOS_CONTRACT !== '1') fail(`There is no assistant at ${paths.root} yet. Set one up with: ${next(paths, 'setup')}`)
}

// --- how things look ------------------------------------------------------------------------------

const wrap = (code: number) => (text: string) => (io().color ? `\u001b[${code}m${text}\u001b[0m` : text)
/** Colour only when the output is a terminal that wants it (not with --no-color, NO_COLOR or a pipe). */
export const paint = { bold: wrap(1), dim: wrap(2), red: wrap(31), green: wrap(32), yellow: wrap(33), cyan: wrap(36) }

/** Rows as aligned columns. The last column is not padded, so long text does not leave trailing spaces. */
export function table(rows: string[][], gap = '  '): string {
  const widths: number[] = []
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)))
  return rows.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]!))).join(gap).trimEnd()).join('\n')
}

export const json = (value: unknown) => out(JSON.stringify(value, null, 2))

/** One line, cut to a length that fits a terminal row. */
export const oneLine = (text: string, max = 100) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export type { CliContext }
