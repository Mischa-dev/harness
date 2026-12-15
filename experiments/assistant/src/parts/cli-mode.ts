// "mode": switch a way of behaving on for a while, from the terminal.
//
// A mode is a named set of settings and presets that lies over your own while it is on
// ("focus", "holiday", "night"): see src/layers.ts and the "modes" setting. This command
// talks to the running assistant, which is the one that knows what is on right now.
//
//   mode                 the modes there are, which are on, and until when
//   mode focus           switch one on until you switch it off (or its schedule ends it)
//   mode focus 2h        on for two hours (90m, 2h, 1d)
//   mode focus off       off now
//   mode off             every mode that is on, off now
//
// It uses GET /api/modes and POST /api/modes/<name> through src/cli/client.ts. When the
// assistant is not running, the list still works: it comes from the settings, and says that
// nothing can be on. Not to be confused with the rules mode (careful or trusted), which is
// "rules mode".
//
// To show one more thing about a mode: add it to the row in list() below.

import { flag, near, noStrayOptions } from '../cli/args.ts'
import { connect, HttpError, type Client } from '../cli/client.ts'
import { CliError, command, EXIT, fail, json, misuse, out, paint, table } from '../cli/io.ts'
import { brief } from '../cli/settings.ts'
import { localStamp } from '../clock.ts'
import { loadConfig, type Config } from '../config.ts'

/** One mode as GET /api/modes gives it. Fields may be added there; these are the ones read here. */
type ModeRow = {
  name: string
  description?: string
  on: boolean
  until: number | null
  why: 'you' | 'schedule' | null
  when: Record<string, unknown> | null
  /** When its schedule next switches it on, for a mode that has one and is off. */
  next?: number | null
  presets?: string[]
  settings?: { path: string; value: unknown }[]
}

/** "90m", "2h", "1d" as minutes. undefined when it is none of these. */
export function minutesOf(text: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hours?|d|days?)$/i.exec(text.trim())
  if (!match) return undefined
  const unit = match[2]!.toLowerCase()[0]
  const minutes = Math.round(Number(match[1]) * (unit === 'm' ? 1 : unit === 'h' ? 60 : 1440))
  return minutes > 0 ? minutes : undefined
}

/** What a mode changes, in a few words. */
function changes(mode: { presets?: string[]; settings?: { path: string }[] }): string {
  const pieces = [
    ...(mode.settings?.length ? [`sets ${mode.settings.map((s) => s.path).slice(0, 4).join(', ')}${mode.settings.length > 4 ? ` and ${mode.settings.length - 4} more` : ''}`] : []),
    ...(mode.presets?.length ? [`lays ${mode.presets.join(', ')} over your own`] : []),
  ]
  return pieces.join('; ')
}

/** The modes as the running assistant has them. A 404 means this assistant does not serve modes, which is said in plain words. */
async function modesOf(client: Client): Promise<ModeRow[]> {
  try {
    return (await client.get<{ modes?: ModeRow[] }>('api/modes')).modes ?? []
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) fail(`${client.name} is running, but it does not answer /api/modes: the running assistant has no modes to switch. It was started from an older version, or the part that serves them is left out. Restart it and try again.`)
    throw e
  }
}

/** The leaves of a mode's own settings, as paths, for the list that is read from the settings file. */
function leafPaths(value: unknown, parts: string[] = []): { path: string }[] {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) return parts.length ? [{ path: parts.join('.') }] : []
  return Object.entries(value).flatMap(([key, child]) => leafPaths(child, [...parts, key]))
}

function list(rows: ModeRow[], config: Config, client: Client, running: boolean) {
  if (!rows.length) return out(`There are no modes. A mode is an entry under "modes" in the settings: ${client.next(`config set modes.focus '{"description":"Nothing unasked for a while","config":{"initiative":1}}'`)}`)
  const state = (m: ModeRow) => (!running ? '' : m.on ? `on${m.until ? ` until ${localStamp(m.until, config.timezone)}` : ''}${m.why === 'schedule' ? ', by its schedule' : ''}` : 'off')
  out(table([['Mode', running ? 'Now' : '', 'What it is'], ...rows.map((m) => [m.name, m.on ? paint.green(state(m)) : state(m), [m.description, changes(m), m.when ? `on by itself: ${brief(m.when, 50)}` : '', !m.on && m.next ? `next on ${localStamp(m.next, config.timezone)}` : ''].filter(Boolean).join(' · ')])]))
  out(paint.dim(`\n${running ? '' : `${config.name} is not running, so no mode is on. `}Switch one on: ${client.next(`mode ${rows[0]!.name} 2h`)}   and off: ${client.next(`mode ${rows[0]!.name} off`)}`))
}

command({
  name: 'mode',
  usage: 'mode | mode <name> [2h | 90m | 1d | on | off] | mode off',
  summary: 'Switch a way of behaving on for a while: focus, holiday, night, or one of your own',
  group: 'Talk to it',
  details:
    'A mode is a named set of settings and presets that lies over your own while it is on, and goes away when it ends: fewer messages while you focus, nothing unasked on holiday, a different manner at night. ' +
    'Without a name it lists the modes with what each changes, which are on, and until when. With a name it switches that mode on: for a length (90m, 2h, 1d), or until you switch it off. "off" ends it now, and "mode off" ends every mode that is on. ' +
    'Modes are entries under "modes" in the settings (config doc modes), and a preset can bring some. Switching needs the running assistant; the list also works without it. ' +
    'This is not the rules mode (careful or trusted): that is "rules mode".',
  examples: ['mode', 'mode focus 2h', 'mode holiday 1d', 'mode night', 'mode focus off', 'mode off', 'mode --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const client = connect(paths, args)
    noStrayOptions(args, 'mode')
    const config = loadConfig(paths)
    const [name, how = 'on', ...more] = args
    if (more.length) misuse(`Usage: ${client.next('mode <name> [2h | off]')}`)

    if (!name) {
      // The settings say what modes there are. Only a running assistant knows which are on.
      let rows: ModeRow[]
      let running = true
      try {
        rows = await modesOf(client)
      } catch (e) {
        if (!(e instanceof CliError && e.code === EXIT.notRunning)) throw e
        running = false
        rows = Object.entries(config.modes).map(([mode, m]) => ({ name: mode, description: m.description, on: false, until: null, why: null, when: null, presets: m.presets ?? [], settings: leafPaths(m.config).map((p) => ({ ...p, value: undefined })) }))
      }
      if (asJson) return json({ running, modes: rows })
      return list(rows, config, client, running)
    }

    // "off" is never a mode's name (the settings refuse it), so "mode off" ends every mode that is on.
    if (name === 'off' && !args[1]) {
      const on = (await modesOf(client)).filter((m) => m.on)
      for (const m of on) await client.post(`api/modes/${encodeURIComponent(m.name)}`, { on: false })
      if (asJson) return json({ off: on.map((m) => m.name) })
      return out(on.length ? `Switched off: ${on.map((m) => m.name).join(', ')}. Your own settings apply again.` : 'No mode was on.')
    }
    const minutes = minutesOf(how)
    if (how !== 'on' && how !== 'off' && minutes === undefined) misuse(`"${how}" is not a length. Write it as 90m, 2h or 1d, or "off" to end the mode: ${client.next(`mode ${name} 2h`)}`)
    const rows = await modesOf(client)
    const known = rows.find((m) => m.name === name)
    if (!known) {
      const close = near(name, rows.map((m) => m.name))[0]
      fail(`There is no mode called "${name}".${close ? ` Did you mean ${close}?` : ''} ${rows.length ? `The modes are: ${rows.map((m) => m.name).join(', ')}.` : `There are none yet: a mode is an entry under "modes" in the settings (${client.next('config doc modes')}).`}`, EXIT.usage)
    }
    // The assistant may refuse (a mode whose presets cannot be used): its own sentence says why.
    const answer = await client.post<{ ok?: boolean; text?: string }>(`api/modes/${encodeURIComponent(name)}`, how === 'off' ? { on: false } : { on: true, ...(minutes === undefined ? {} : { minutes }) })
    if (answer?.ok === false) fail(answer.text ?? `${client.name} did not switch ${name} ${how === 'off' ? 'off' : 'on'}.`)
    // Asked again, so what is printed is what the assistant now says, not what was asked for.
    const now = (await modesOf(client)).find((m) => m.name === name) ?? known
    if (asJson) return json(now)
    if (!now.on) return out(how === 'off' ? `${name} is off. Your own settings apply again.` : `${name} was not switched on. See why: ${client.next('status')}`)
    const what = changes(now)
    out(`${name} is on${now.until ? ` until ${localStamp(now.until, config.timezone)}` : ' until you switch it off'}.${what ? ` It ${what}.` : ''}`)
    out(paint.dim(`End it sooner: ${client.next(`mode ${name} off`)}`))
  },
})
