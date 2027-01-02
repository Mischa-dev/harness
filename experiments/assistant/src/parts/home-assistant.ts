// Home Assistant: the assistant reads the states of the owner's home (lights, sensors,
// thermostats, locks, media players) and calls its services (turn on, set the temperature,
// lock), through Home Assistant's REST API. docs/connections.md has the setup.
//
// Settings are settings.homeAssistant: the address of the Home Assistant server and the name
// of the secret (settings.secrets) that holds a long-lived access token. The token is filled in
// at the moment of the request, for the tool name "home_assistant" (so the secret's "for" must
// list it), and never stored or shown. Requests go through `homeAssistantNet.fetch`, which tests
// replace.
//
// The tools are the assistant's own. home_assistant_call asks first after outside content when
// the outside-text guard is on, and never calls a service listed in settings.homeAssistant.never.
// To ask before every call, put "home_assistant_call" under alwaysAsk in the rules.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import type { ToolSpec } from '../engine.ts'
import type { Paths } from '../home.ts'
import { registerConfigCheck, registerSettings, registerTool, settingsOf, use, type ToolContext } from '../registry.ts'

export type HomeAssistantSettings = { url: string; secret: string; never: string[]; maxStates: number; timeoutSeconds: number }

registerSettings('homeAssistant', {
  description: 'Home Assistant: read the states of your home and call its services. docs/connections.md.',
  schema: Type.Object(
    {
      url: Type.String({ description: 'The address of your Home Assistant, such as "http://homeassistant.local:8123". Empty: the tools are not offered.' }),
      secret: Type.String({ description: 'The name of the secret (settings.secrets) that holds a long-lived access token, made in Home Assistant under your profile, Security. Its "for" must list "home_assistant".' }),
      never: Type.Array(Type.String(), { description: 'Services it never calls, as "domain.service", such as "lock.unlock" or "alarm_control_panel.alarm_disarm". A whole domain as "lock.*".' }),
      maxStates: Type.Integer({ minimum: 1, maximum: 5000, description: 'Most entities listed in one answer.' }),
      timeoutSeconds: Type.Integer({ minimum: 1, maximum: 120, description: 'A request is given up after this long.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { url: '', secret: 'HOME_ASSISTANT_TOKEN', never: [], maxStates: 200, timeoutSeconds: 15 },
})

export const haSettings = (config: Config) => settingsOf<HomeAssistantSettings>(config, 'homeAssistant')

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>
/** What the part reaches Home Assistant with. Tests put a stand-in here. */
export const homeAssistantNet: { fetch: Fetch } = { fetch: (url, init) => fetch(url, init) }

type SecretsApi = { fill(text: string, ctx: { config: Config; paths: Paths; tool: string; unknown?: 'leave' | 'refuse' }): { ok: true; text: string } | { ok: false; why: string } }

/** One request to the REST API, with the token filled in. Errors never repeat the token or the headers. */
export async function haRequest(config: Config, paths: Paths, method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  const s = haSettings(config)
  if (!/^https?:\/\//i.test(s.url)) throw Error('Home Assistant is not set up: settings.homeAssistant.url is empty.')
  const secrets = use<SecretsApi>('secrets')
  if (!secrets) throw Error('The secrets part is not loaded, so the Home Assistant token cannot be used.')
  const filled = secrets.fill(`Bearer {{secret:${s.secret}}}`, { config, paths, tool: 'home_assistant', unknown: 'refuse' })
  if (!filled.ok) throw Error(filled.why)
  const res = await homeAssistantNet.fetch(s.url.replace(/\/+$/, '') + path, {
    method,
    headers: { Authorization: filled.text, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: signal ?? AbortSignal.timeout(s.timeoutSeconds * 1000),
  })
  const text = await res.text()
  if (res.status === 401 || res.status === 403) throw Error(`Home Assistant refused the token (HTTP ${res.status}). Make a new long-lived access token and store it again.`)
  if (res.status === 404) throw Error(`Home Assistant has nothing at ${path} (HTTP 404). Check the entity or the service name.`)
  if (res.status < 200 || res.status >= 300) throw Error(`Home Assistant answered HTTP ${res.status}: ${text.slice(0, 300)}`)
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return text
  }
}

type State = { entity_id: string; state: string; attributes?: Record<string, unknown>; last_changed?: string }

/** One entity as a line: id, state with its unit, its friendly name, and the attributes that say most. */
export function stateLine(st: State): string {
  const a = st.attributes ?? {}
  const unit = typeof a.unit_of_measurement === 'string' ? ` ${a.unit_of_measurement}` : ''
  const name = typeof a.friendly_name === 'string' ? ` (${a.friendly_name})` : ''
  const keys = ['brightness', 'temperature', 'current_temperature', 'hvac_action', 'media_title', 'volume_level', 'battery_level']
  const extra = keys.filter((k) => a[k] !== undefined && a[k] !== null).map((k) => `${k}=${String(a[k])}`)
  return `${st.entity_id}: ${st.state}${unit}${name}${extra.length ? ` ${extra.join(' ')}` : ''}`
}

/** True when settings.homeAssistant.never covers this service. */
export const forbidden = (never: string[], domain: string, service: string) => never.some((rule) => rule === `${domain}.${service}` || rule === `${domain}.*`)

const OUTSIDE = 'This turn read outside content, and this changes something in your home.'

function tools(ctx: ToolContext): ToolSpec[] | undefined {
  const s = haSettings(ctx.config)
  if (!s.url) return undefined
  return [
    {
      name: 'home_assistant_states',
      description: 'Read the states of things in the home from Home Assistant: lights, switches, sensors, thermostats, locks, media players. Filter by domain (such as "light"), by an entity id, or by words in the name.',
      parameters: Type.Object({
        entity: Type.Optional(Type.String({ description: 'One entity id, such as "climate.living_room", for all its attributes.' })),
        domain: Type.Optional(Type.String({ description: 'Only this domain, such as "light" or "sensor".' })),
        search: Type.Optional(Type.String({ description: 'Only entities whose id or name contains this.' })),
      }) as unknown as Record<string, unknown>,
      async run(args: { entity?: string; domain?: string; search?: string }) {
        if (args.entity) {
          const st = (await haRequest(ctx.config, ctx.paths, 'GET', `/api/states/${encodeURIComponent(args.entity)}`, undefined, ctx.signal)) as State
          return `${stateLine(st)}\nattributes: ${JSON.stringify(st.attributes ?? {}).slice(0, 3000)}${st.last_changed ? `\nlast changed: ${st.last_changed}` : ''}`
        }
        const all = (await haRequest(ctx.config, ctx.paths, 'GET', '/api/states', undefined, ctx.signal)) as State[]
        if (!Array.isArray(all)) throw Error('Home Assistant did not answer with a list of states.')
        const q = args.search?.toLowerCase()
        const picked = all
          .filter((st) => !args.domain || st.entity_id.startsWith(`${args.domain}.`))
          .filter((st) => !q || `${st.entity_id} ${String(st.attributes?.friendly_name ?? '')}`.toLowerCase().includes(q))
          .sort((x, y) => x.entity_id.localeCompare(y.entity_id))
        const shown = picked.slice(0, s.maxStates)
        return [`${picked.length} entit${picked.length === 1 ? 'y' : 'ies'}${picked.length > shown.length ? `, the first ${shown.length} shown; narrow with domain or search` : ''}:`, ...shown.map(stateLine)].join('\n')
      },
    },
    {
      name: 'home_assistant_call',
      description: 'Call a Home Assistant service: turn things on or off, set a temperature, lock, play. For example domain "light", service "turn_on", entity "light.kitchen", data {"brightness_pct": 40}. Gives back the states that changed.',
      parameters: Type.Object({
        domain: Type.String({ description: 'Such as "light", "switch", "climate", "lock", "media_player", "scene", "script".' }),
        service: Type.String({ description: 'Such as "turn_on", "turn_off", "toggle", "set_temperature", "lock".' }),
        entity: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())], { description: 'The entity id, or a list of them.' })),
        data: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: 'More service data, such as {"temperature": 20}.' })),
      }) as unknown as Record<string, unknown>,
      outsideAsks: () => OUTSIDE,
      async run(args: { domain: string; service: string; entity?: string | string[]; data?: Record<string, unknown> }) {
        const domain = String(args.domain ?? '').trim()
        const service = String(args.service ?? '').trim()
        if (!/^\w+$/.test(domain) || !/^\w+$/.test(service)) throw Error('Give a domain and a service as single words, such as "light" and "turn_on".')
        if (forbidden(s.never, domain, service)) throw Error(`${domain}.${service} is on the list of services it never calls (settings.homeAssistant.never). ${ctx.config.owner} can do it in Home Assistant.`)
        const body = { ...(args.data ?? {}), ...(args.entity ? { entity_id: args.entity } : {}) }
        const changed = (await haRequest(ctx.config, ctx.paths, 'POST', `/api/services/${domain}/${service}`, body, ctx.signal)) as State[]
        const list = Array.isArray(changed) ? changed : []
        return `Called ${domain}.${service}${args.entity ? ` on ${[args.entity].flat().join(', ')}` : ''}.${list.length ? `\nNow:\n${list.slice(0, 50).map(stateLine).join('\n')}` : ' Nothing reported a change of state.'}`
      },
    },
  ]
}

registerTool(tools)

registerConfigCheck((config) => {
  const s = haSettings(config)
  if (!s.url) return []
  const out: string[] = []
  if (!/^https?:\/\/[^\s/]+/i.test(s.url)) out.push('settings.homeAssistant.url: give an http or https address, such as "http://homeassistant.local:8123"')
  const secrets = settingsOf<Record<string, { for?: string[] }>>(config, 'secrets')
  const secret = secrets[s.secret]
  if (!secret) out.push(`settings.homeAssistant.secret: there is no secret called ${s.secret} under settings.secrets`)
  else if (!(secret.for ?? []).some((rule) => rule === '*' || /^home_assistant/.test(rule))) out.push(`settings.homeAssistant.secret: the secret ${s.secret} must list "home_assistant" in its "for"`)
  for (const rule of s.never) if (!/^\w+\.(\w+|\*)$/.test(rule)) out.push(`settings.homeAssistant.never: "${rule}" is not "domain.service" or "domain.*"`)
  return out
})
