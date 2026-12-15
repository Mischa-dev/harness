// Where each connection stands, read from the settings and the keys, with no network call:
//
//   connected    set up, and every key it uses is stored
//   set-up       set up; it signs in through a browser, which cannot be checked from here
//   needs-key    set up, and a key it uses is not stored yet
//   needs-step   set up, and something else is missing (a program, an area)
//   off          its entry is there and switched off
//   not-set-up   nothing in the settings for it
//
// The keys a connection needs are read from what its settings actually name (a ${NAME} in a tool
// server's headers, a secret a calendar names), so a hand-written entry is judged as fairly as
// one the onboarding wrote. Test (check.ts) is what really talks to the service.

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { areaRoots } from '../areas.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { settingsOf } from '../registry.ts'
import { activeCalendars, calendarSettings } from '../calendar/store.ts'
import { CATALOGUE, type Connection } from './catalogue.ts'

export type Status = 'connected' | 'set-up' | 'needs-key' | 'needs-step' | 'off' | 'not-set-up'
export const STATUS_WORDS: Record<Status, string> = {
  connected: 'Connected',
  'set-up': 'Set up, not tested',
  'needs-key': 'Needs a key',
  'needs-step': 'Needs a step',
  off: 'Switched off',
  'not-set-up': 'Not set up',
}

export type StatusContext = {
  config: Config
  paths: Paths
  env: Record<string, string | undefined>
  /** Names stored in the home's private/env ("keys set"). */
  stored: string[]
  /** Whether a program is on this machine. */
  has(program: string): boolean
}
export type KeyState = { name: string; set: boolean; about: string }
export type StatusView = { id: string; status: Status; words: string; keys: KeyState[]; missing: string[]; detail: string }

type SecretSetting = { env?: string; file?: string; for?: string[] }

/** A program on the PATH, found by looking in its folders (nothing is run). */
export function onPath(program: string, env: Record<string, string | undefined> = process.env): boolean {
  if (!/^[\w.-]+$/.test(program)) return false
  for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
    try {
      const file = join(dir, program)
      if (existsSync(file) && statSync(file).isFile()) return true
    } catch {
      // A folder that cannot be read has nothing for us.
    }
  }
  return false
}

const names = (values: Record<string, string> | undefined) => [...new Set(Object.values(values ?? {}).flatMap((v) => [...v.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]!)))]
const placeholders = (text: string) => [...text.matchAll(/\{\{secret:(\w+)\}\}/g)].map((m) => m[1]!)

/** Whether a key is stored: as an environment variable, in private/env, or as a secret file. */
function keyState(name: string, ctx: StatusContext, secrets: Record<string, SecretSetting>, about = ''): KeyState {
  const secret = secrets[name]
  if (secret?.file) return { name, set: existsSync(resolve(ctx.paths.private, secret.file)), about }
  const variable = secret?.env ?? name
  return { name: variable, set: !!ctx.env[variable] || ctx.stored.includes(variable), about }
}

const expand = (path: string) => (path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
const inside = (path: string, roots: string[]) => roots.some((root) => path === root || path.startsWith(root.endsWith('/') ? root : root + '/'))

/** Where one connection stands. */
export function statusOf(c: Connection, ctx: StatusContext): StatusView {
  const { config } = ctx
  const secrets = settingsOf<Record<string, SecretSetting>>(config, 'secrets')
  const aboutOf = (name: string) => c.needs.keys.find((k) => k.name === name)?.about ?? ''
  const view = (status: Status, keys: KeyState[] = [], missing: string[] = [], detail = ''): StatusView => ({ id: c.id, status, words: STATUS_WORDS[status], keys, missing, detail })
  const judged = (keys: KeyState[], steps: string[], detail: string, signIn = false): StatusView => {
    const unset = keys.filter((k) => !k.set)
    if (unset.length) return view('needs-key', keys, [...unset.map((k) => `Store the key ${k.name}: keys set ${k.name}`), ...steps], detail)
    if (steps.length) return view('needs-step', keys, steps, detail)
    return view(signIn ? 'set-up' : 'connected', keys, signIn && c.needs.signIn ? [c.needs.signIn] : [], detail)
  }

  const w = c.wiring
  if (w.kind === 'mcp') {
    const server = config.mcp[w.server]
    if (!server) return view('not-set-up')
    if (server.enabled === false) return view('off', [], [], server.url ?? server.command ?? '')
    const used = [...names(server.headers), ...names(server.env)]
    const keys = used.map((n) => keyState(n, ctx, secrets, aboutOf(n)))
    // A server reached by address with no key of ours signs in through the browser, which cannot be seen from here.
    const signIn = !!server.url && !used.length && !server.headers?.Authorization
    return judged(keys, [], server.url ?? server.command ?? '', signIn)
  }
  if (w.kind === 'source') {
    const entries = Object.entries(config.sources).filter(([name, s]) => (w.source.endsWith('*') ? name.startsWith(w.source.slice(0, -1)) || s.kind === w.sourceKind : name === w.source) && s.kind === w.sourceKind)
    if (!entries.length) return view('not-set-up')
    const on = entries.filter(([, s]) => s.enabled !== false)
    if (!on.length) return view('off')
    const keys = on.flatMap(([, s]) => [...names(s.headers as Record<string, string> | undefined), ...names(s.env as Record<string, string> | undefined)]).map((n) => keyState(n, ctx, secrets, aboutOf(n)))
    const steps: string[] = []
    if (w.sourceKind === 'file') {
      const roots = [ctx.paths.workspace, ctx.paths.state, ...areaRoots(ctx.paths)].map((r) => resolve(r))
      for (const [, s] of on) {
        const path = expand(String(s.path ?? ''))
        const place = isAbsolute(path) ? resolve(path) : resolve(ctx.paths.workspace, path)
        if (!existsSync(place)) steps.push(`The folder ${s.path} does not exist on this machine.`)
        else if (!inside(place, roots)) steps.push(`Make ${s.path} an area it may work in: a file areas/notes.md with "paths: ${s.path}" and "write: true".`)
      }
    }
    return judged(keys, steps, on.length === 1 ? String(on[0]![1].path ?? on[0]![1].url ?? '') : `${on.length} sources`)
  }
  if (w.kind === 'native' && w.part === 'calendar') {
    const all = Object.entries(calendarSettings(config).calendars)
    if (!all.length) return view('not-set-up')
    const on = activeCalendars(config)
    if (!on.length) return view('off')
    const used = [...new Set(on.flatMap(([, cal]) => [...(cal.secret ? [cal.secret] : []), ...placeholders(`${cal.url} ${cal.user ?? ''}`)]))]
    const keys = used.map((n) => keyState(n, ctx, secrets, aboutOf(n)))
    const steps = used.filter((n) => !secrets[n]).map((n) => `Name the secret ${n} under settings.secrets, with "for": ["calendar"].`)
    return judged(keys, steps, `${on.length} calendar${on.length === 1 ? '' : 's'}: ${on.map(([n]) => n).join(', ')}`)
  }
  if (w.kind === 'native' && w.part === 'homeAssistant') {
    const s = settingsOf<{ url: string; secret: string }>(config, 'homeAssistant')
    if (!s.url) return view('not-set-up')
    const steps = secrets[s.secret] ? [] : [`Name the secret ${s.secret} under settings.secrets, with "for": ["home_assistant"].`]
    return judged([keyState(s.secret, ctx, secrets, 'a long-lived access token')], steps, s.url)
  }
  if (w.kind === 'program') {
    if (!ctx.has(w.program)) return view('not-set-up', [], [`Install ${w.program}.`])
    return view('set-up', [], c.needs.signIn ? [c.needs.signIn] : [], `${w.program} is on this machine; press Test to check its sign-in.`)
  }
  return view('not-set-up')
}

/** Every connection in the catalogue, with where it stands. */
export function statusAll(ctx: StatusContext): StatusView[] {
  return CATALOGUE.map((c) => statusOf(c, ctx))
}

/** True when the settings have an entry for it (on or off). */
export const isSetUp = (s: StatusView) => s.status !== 'not-set-up'
