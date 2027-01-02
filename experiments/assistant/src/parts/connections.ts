// Connections: the owner's real tools, each connected in one step. The catalogue, the status
// of each and the test live in src/connections/; this file opens the doors to them:
//
//   GET  /api/connections            every connection, what it gives and needs, where it stands
//   POST /api/connections/:id/test   run its test now (the only place this part reaches the network)
//   "/connections" in chat           where each one stands, in a few lines
//   use('connections.doctor')        one line per connection that is set up, for "doctor"
//
// Connecting happens in the onboarding step "Connect your things" (src/connections/onboarding.ts),
// which writes settings and the names of keys, never a key. docs/connections.md is the guide.

import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { envNames } from '../cli/envfile.ts'
import { next } from '../cli/io.ts'
import { CATALOGUE, connectionById } from '../connections/catalogue.ts'
import { checkConnection } from '../connections/check.ts'
import { isSetUp, onPath, statusAll, statusOf, type StatusContext } from '../connections/status.ts'
import { provide, refuse, registerCommand, registerRoute } from '../registry.ts'
import { registerWords, say } from '../words.ts'

export function statusContext(config: Config, paths: Paths, env: Record<string, string | undefined> = process.env): StatusContext {
  let stored: string[] = []
  try {
    stored = envNames(paths)
  } catch {
    stored = []
  }
  return { config, paths, env, stored, has: (program) => onPath(program, env) }
}

/** What the Connections view draws: the catalogue with where each stands. Names of keys only. */
export function connectionsView(config: Config, paths: Paths, env: Record<string, string | undefined> = process.env) {
  const ctx = statusContext(config, paths, env)
  return {
    connections: CATALOGUE.map((c) => ({
      ...statusOf(c, ctx),
      name: c.name,
      gives: c.gives,
      group: c.group,
      onboarding: c.onboarding,
      wiring: c.wiring,
      needs: { keys: c.needs.keys.map((k) => ({ name: k.name, about: k.about, where: k.where, optional: !!k.optional })), inputs: c.needs.inputs.map((i) => ({ id: i.id, label: i.label, hint: i.hint })), programs: c.needs.programs, signIn: c.needs.signIn ?? null },
      steps: c.steps,
      limits: c.limits ?? [],
      checked: c.checked,
    })),
  }
}

// keysSet is the command that stores a key on this machine, with NAME where the key's name goes.
registerRoute('GET', '/api/connections', ({ assistant }) => ({ ...connectionsView(assistant.config, assistant.paths), keysSet: next(assistant.paths, 'keys set NAME') }))

registerRoute('POST', '/api/connections/:id/test', async ({ assistant, params }) => {
  const c = connectionById(params.id ?? '')
  if (!c) throw refuse(404, `There is no connection called "${params.id}".`)
  const result = await checkConnection(assistant, c)
  assistant.store.log('connection', `Tested ${c.name}: ${result.ok ? 'it works' : 'it does not work yet'}.`)
  return { id: c.id, ...result, status: statusOf(c, statusContext(assistant.config, assistant.paths)) }
})

registerWords('connections', {
  heading: 'Your connections:',
  line: { text: '- {{name}}: {{status}}{{more}}', note: '{{more}} is what is still missing, after a colon, or nothing.' },
  none: 'Nothing is connected yet. Make it yours › Connections, or "setup", connects your things.',
})

registerCommand({
  name: 'connections',
  description: 'Which of your tools are connected, and what each still needs. Names of keys only.',
  run: (assistant: Assistant) => {
    const all = statusAll(statusContext(assistant.config, assistant.paths)).filter(isSetUp)
    if (!all.length) return say(assistant.paths, 'connections.none')
    return [say(assistant.paths, 'connections.heading'), ...all.map((s) => say(assistant.paths, 'connections.line', { name: connectionById(s.id)!.name, status: s.words, more: s.missing.length && s.status !== 'set-up' ? `: ${s.missing[0]}` : '' }))].join('\n')
  },
})

/** For "doctor": one finding per connection that is set up. */
export type DoctorLine = { level: 'ok' | 'warning'; text: string; fix?: string }
export function doctorLines(config: Config, paths: Paths, env: Record<string, string | undefined> = process.env, command: (line: string) => string = (line) => line): DoctorLine[] {
  // A step that is a command ("keys set NAME") is given as the whole command line to type.
  const typed = (step: string) => step.replace(/^Store the key (\w+): keys set \1$/, (_all, name: string) => command(`keys set ${name}`))
  return statusAll(statusContext(config, paths, env))
    .filter(isSetUp)
    .map((s) => {
      const name = connectionById(s.id)!.name
      if (s.status === 'connected') return { level: 'ok' as const, text: `Connection ${name}: connected${s.detail ? ` (${s.detail})` : ''}` }
      if (s.status === 'set-up') return { level: 'ok' as const, text: `Connection ${name}: set up; it signs in through a browser, which "doctor" cannot check` }
      if (s.status === 'off') return { level: 'ok' as const, text: `Connection ${name}: switched off` }
      return { level: 'warning' as const, text: `Connection ${name}: ${s.words.toLowerCase()}. ${s.missing.join(' ')}`, ...(s.missing[0] ? { fix: typed(s.missing[0]) } : {}) }
    })
}
provide('connections.doctor', doctorLines)
