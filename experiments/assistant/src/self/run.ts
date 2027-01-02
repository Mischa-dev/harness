// Running git and the checks for a change to the assistant's own code. Always a program and
// an argument array, never a shell line: the goal, the branch name and the model's words never
// reach a shell.
//
// git runs with its settings pinned on the command line, so the owner's hooks, signing,
// credential helpers and any network transport do not apply: nothing here can push, fetch or
// run a hook. The checks run with a small environment (the path, the home, a temporary folder,
// the language) and none of the owner's keys, so a test that tried to reach a real model or a
// service could not.

import { execFile } from 'node:child_process'
import { devNull, tmpdir } from 'node:os'

export type Ran = { code: number; out: string; err: string; timedOut: boolean }

/** Run a program and wait for it. Never throws for a failing program: the exit code says. */
export function run(program: string, args: string[], options: { cwd: string; env: Record<string, string>; timeoutMs?: number }): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(program, args, { cwd: options.cwd, env: options.env, encoding: 'utf8', timeout: options.timeoutMs ?? 120_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, out, err) => {
      const e = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null
      const code = e ? (typeof e.code === 'number' ? e.code : -1) : 0
      resolve({ code, out: String(out ?? ''), err: String(err ?? '') + (e && typeof e.code === 'string' ? `\n${e.message}` : ''), timedOut: !!e?.killed })
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end()
  })
}

/** The environment git gets: no GIT_ variable from outside, no global or system settings, no prompt. */
const gitEnv = (): Record<string, string> => ({
  PATH: process.env.PATH ?? '',
  HOME: process.env.HOME ?? tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: devNull,
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
})

/** Run git in a folder, as the assistant, with every setting that could run a program or reach a network switched off. */
export function git(cwd: string, args: string[], name = 'assistant', timeoutMs = 120_000): Promise<Ran> {
  const pinned = {
    'user.name': name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'assistant',
    'user.email': 'assistant@localhost',
    'core.hooksPath': devNull,
    'core.fsmonitor': 'false',
    'core.pager': 'cat',
    'commit.gpgSign': 'false',
    'tag.gpgSign': 'false',
    'credential.helper': '',
    'protocol.allow': 'never',
    'merge.autoStash': 'false',
  }
  return run('git', [...Object.entries(pinned).flatMap(([k, v]) => ['-c', `${k}=${v}`]), ...args], { cwd, env: gitEnv(), timeoutMs })
}

/** The environment a check runs with: enough to run node and npm, none of the owner's keys. */
export const checkEnv = (): Record<string, string> => {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'SystemRoot']
  const env: Record<string, string> = { CI: '1' }
  for (const name of keep) if (process.env[name]) env[name] = process.env[name]!
  return env
}

/** The last lines of a check's output, for a card. */
export const tail = (text: string, lines = 30) => text.trimEnd().split('\n').slice(-lines).join('\n')
