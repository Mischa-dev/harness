// The onboarding step "Connect your things": one switch per connection in the catalogue, with
// where it stands now under it, and the addresses or folders it needs shown while it is on.
// The dashboard's Welcome draws it as a `fields` step; `setup` leaves it as it is (connect from
// the dashboard, or by hand with docs/connections.md).
//
// What it writes is settings only: a tool server under "mcp", a source, a part's settings, and
// the *names* of keys under settings.secrets. Never a key: the review says the exact command
// that stores each one ("keys set <NAME>"). A connection switched off takes out only the entries
// this step writes; settings written by hand stay, and the review says so.
//
// The step itself is listed in src/onboarding/steps.ts; to add a connection, add it to the
// catalogue (catalogue.ts) with `wire` and an entry in READ below.

import type { Draft, View } from '../onboarding/actions.ts'
import type { Ground } from '../onboarding/ground.ts'
import type { Field } from '../onboarding/steps.ts'
import { getAt, unsetAt } from '../cli/settings.ts'
import { next } from '../cli/io.ts'
import { envNames } from '../cli/envfile.ts'
import { settingsOf } from '../registry.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { CATALOGUE, type Connection } from './catalogue.ts'
import { onPath, statusOf, STATUS_WORDS, type StatusContext } from './status.ts'

export type ConnectAnswer = Record<string, boolean | string>

/** The connections this step offers: the ones whose answer belongs here. */
export const OFFERED = CATALOGUE.filter((c) => c.onboarding === 'connect' && c.wire)

/** Where each input's current value is read from, so going through the step again starts from what is set. */
const READ: Record<string, (config: Config) => string> = {
  calendarUrl: (config) => {
    const url = String(getAt(config, ['settings', 'calendar', 'calendars', 'main', 'url']) ?? '')
    return /^\{\{secret:(\w+)\}\}$/.exec(url)?.[1] ?? url
  },
  calendarUser: (config) => String(getAt(config, ['settings', 'calendar', 'calendars', 'main', 'user']) ?? ''),
  notesPath: (config) => String(config.sources.notes?.path ?? ''),
  homeAssistantUrl: (config) => settingsOf<{ url: string }>(config, 'homeAssistant').url ?? '',
  workspaceUrl: (config) => (config.mcp['agent-workspace']?.url ?? '').replace(/\/api\/v1\/mcp$/, ''),
}

/** The entries this step writes for a connection, which switching it off takes out again. */
const OWNED: Record<string, string[][]> = {
  calendar: [['settings', 'calendar', 'calendars', 'main']],
  notes: [['sources', 'notes']],
  'home-assistant': [['settings', 'homeAssistant', 'url']],
}
const ownedPaths = (c: Connection): string[][] => OWNED[c.id] ?? (c.wiring.kind === 'mcp' ? [['mcp', c.wiring.server]] : [])

function statusContext(config: Config, paths: Paths): StatusContext {
  let stored: string[] = []
  try {
    stored = envNames(paths)
  } catch {
    stored = []
  }
  return { config, paths, env: process.env, stored, has: (p) => onPath(p) }
}

/** One plain line on where it stands, for under its switch. */
function standing(c: Connection, g: Ground): string {
  const s = statusOf(c, statusContext(g.config, g.paths))
  if (s.status === 'not-set-up') {
    const needs = [...c.needs.keys.filter((k) => !k.optional).map((k) => `the key ${k.name}`), ...(c.needs.signIn ? ['a sign-in'] : [])]
    return `Now: not set up.${needs.length ? ` Needs ${needs.join(' and ')}.` : ''}`
  }
  return `Now: ${STATUS_WORDS[s.status].toLowerCase()}.${s.status === 'needs-key' || s.status === 'needs-step' ? ` ${s.missing[0] ?? ''}` : ''}`
}

/** The fields: a switch per connection, then its inputs while it is on. With a ground, each switch says where it stands. */
export function connectFields(g?: Ground): Field[] {
  return OFFERED.flatMap((c) => [
    { id: c.id, label: c.name, kind: 'toggle' as const, hint: g ? `${c.gives} ${standing(c, g)}` : c.gives },
    ...c.needs.inputs.map((i) => ({ id: i.id, label: i.label, kind: 'text' as const, hint: i.hint, ...(i.placeholder ? { placeholder: i.placeholder } : {}), when: c.id })),
  ])
}

const inputsOf = (c: Connection, answer: ConnectAnswer) => Object.fromEntries(c.needs.inputs.map((i) => [i.id, String(answer[i.id] ?? '').trim()]))

/** What this home answers now: each connection on when its settings are there, and the inputs as set. */
export function readConnect(g: Ground): ConnectAnswer {
  const ctx = statusContext(g.config, g.paths)
  const out: ConnectAnswer = {}
  for (const c of OFFERED) {
    const s = statusOf(c, ctx).status
    out[c.id] = s !== 'not-set-up' && s !== 'off'
    for (const i of c.needs.inputs) out[i.id] = READ[i.id]?.(g.config) ?? ''
  }
  return out
}

/** A connection that is switched on, and either was not before or has other inputs now. */
function changed(c: Connection, answer: ConnectAnswer, was: ConnectAnswer): boolean {
  if (answer[c.id] !== true) return false
  return was[c.id] !== true || c.needs.inputs.some((i) => String(answer[i.id] ?? '').trim() !== String(was[i.id] ?? '').trim())
}

export function checkConnect(answer: ConnectAnswer, g: Ground): string[] {
  const was = readConnect(g)
  return OFFERED.filter((c) => changed(c, answer, was)).flatMap((c) => c.wire!(inputsOf(c, answer)).problems)
}

export function writeConnect(answer: ConnectAnswer, draft: Draft, g: Ground): void {
  const was = readConnect(g)
  const stored = (() => {
    try {
      return envNames(g.paths)
    } catch {
      return []
    }
  })()
  for (const c of OFFERED) {
    if (answer[c.id] !== true && was[c.id] === true) {
      for (const path of ownedPaths(c)) unsetAt(draft.config, path)
      // Still there: a preset brings it, or it was written by hand somewhere this step does not own.
      const view = draft.view()
      if (c.wiring.kind === 'mcp' && view.config.mcp[c.wiring.server]) draft.put(['mcp', c.wiring.server, 'enabled'], false)
      else if (statusOf(c, statusContext(view.config, g.paths)).status !== 'not-set-up' && statusOf(c, statusContext(view.config, g.paths)).status !== 'off')
        draft.notes.push(`${c.name} stays connected through settings this step did not write. Change them under Settings.`)
      continue
    }
    if (!changed(c, answer, was)) continue
    const wired = c.wire!(inputsOf(c, answer))
    // The secrets first: the settings check refuses a calendar that names a secret not there yet.
    const secrets = settingsOf<Record<string, { env?: string; file?: string; for?: string[]; about?: string }>>(draft.view().config, 'secrets')
    for (const s of wired.secrets) {
      const have = secrets[s.name]
      // A secret the owner already set up keeps its own source; it only gains the places this connection uses it.
      if (have) {
        const missing = s.for.filter((rule) => !(have.for ?? []).includes(rule))
        if (missing.length) draft.put(['settings', 'secrets', s.name, 'for'], [...(have.for ?? []), ...missing])
      } else draft.put(['settings', 'secrets', s.name], { env: s.name, for: s.for, about: s.about })
      const env = have?.env ?? (have?.file ? undefined : s.name)
      if (env && !process.env[env] && !stored.includes(env)) draft.notes.push(`${c.name} needs the key ${env}. Store it with: ${next(g.paths, `keys set ${env}`)}`)
    }
    for (const { path, value } of wired.settings) draft.put(path, value)
    // Keys a tool server reads as ${NAME} with no secret entry of their own.
    for (const k of c.needs.keys.filter((k) => !k.optional && !wired.secrets.some((s) => s.name === k.name)))
      if (!process.env[k.name] && !stored.includes(k.name)) draft.notes.push(`${c.name} needs the key ${k.name}. Store it with: ${next(g.paths, `keys set ${k.name}`)}`)
    draft.notes.push(...wired.notes)
  }
}

export function describeConnect(answer: ConnectAnswer, _view?: View): string[] {
  const on = OFFERED.filter((c) => answer[c.id] === true).map((c) => c.name)
  return [on.length ? `Connects ${on.join(', ')}.` : 'Nothing connected yet.']
}

/** For the step's notes: what is offered elsewhere. */
export const CONNECT_NOTES = [
  'News feeds are on the step before. GitHub through the gh command needs nothing here: once gh is signed in, it uses it.',
  'Keys are never typed here. Each one is stored at the command line with "keys set <NAME>"; the review says which.',
]
