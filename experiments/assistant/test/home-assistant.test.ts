// Home Assistant with no network: the token comes from a secret by placeholder and goes only
// into the request's header, states are listed and filtered, a service call sends what it should,
// a service on the "never" list is refused before any request, and the settings check says what
// is missing.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { checkConfig } from '../src/config.ts'
import type { Script } from '../src/engine.ts'
import { forbidden, homeAssistantNet, stateLine } from '../src/parts/home-assistant.ts'
import { world } from './support.ts'

const TOKEN = 'fake-long-lived-token-for-tests-0001'
const real = homeAssistantNet.fetch
after(() => {
  homeAssistantNet.fetch = real
  delete process.env.HA_TEST_TOKEN
})

type Seen = { url: string; method: string; headers: Record<string, string>; body?: string }
const STATES = [
  { entity_id: 'light.kitchen', state: 'on', attributes: { friendly_name: 'Kitchen', brightness: 180 } },
  { entity_id: 'light.porch', state: 'off', attributes: { friendly_name: 'Porch' } },
  { entity_id: 'sensor.outside', state: '3.5', attributes: { friendly_name: 'Outside', unit_of_measurement: '°C' } },
]

function home(answer: (seen: Seen) => { status: number; body: unknown } = () => ({ status: 200, body: STATES }), extra: Record<string, unknown> = {}) {
  process.env.HA_TEST_TOKEN = TOKEN
  const seen: Seen[] = []
  homeAssistantNet.fetch = async (url, init) => {
    const one = { url, method: init.method, headers: init.headers, ...(init.body !== undefined ? { body: init.body } : {}) }
    seen.push(one)
    const got = answer(one)
    return { status: got.status, text: async () => JSON.stringify(got.body) }
  }
  let move: Script = () => 'ok'
  const w = world((api) => move(api), {
    config: { settings: { secrets: { HOME_ASSISTANT_TOKEN: { env: 'HA_TEST_TOKEN', for: ['home_assistant'] } }, homeAssistant: { url: 'http://ha.local:8123/', ...extra } } } as never,
  })
  const tool = async (name: string, input: Record<string, unknown>) => {
    let got = { ok: false, text: '' }
    move = async ({ use }) => {
      got = await use(name, input)
      return 'done'
    }
    w.assistant.receive('go')
    await w.assistant.settle()
    return got
  }
  return { ...w, seen, tool }
}

test('home assistant: states come with the token from the secret, filtered by domain, and the token is nowhere else', async () => {
  const h = home()
  const got = await h.tool('home_assistant_states', { domain: 'light' })
  assert.ok(got.ok, got.text)
  assert.equal(h.seen[0]!.url, 'http://ha.local:8123/api/states')
  assert.equal(h.seen[0]!.headers.Authorization, `Bearer ${TOKEN}`)
  assert.equal(got.text, '2 entities:\nlight.kitchen: on (Kitchen) brightness=180\nlight.porch: off (Porch)')
  assert.equal(stateLine(STATES[2]!), 'sensor.outside: 3.5 °C (Outside)')
  const kept = JSON.stringify([h.assistant.store.activity(500), h.assistant.store.all('SELECT * FROM steps'), h.engine.requests.map((r) => r.prompt)])
  assert.equal(kept.includes(TOKEN), false)
})

test('home assistant: a service call sends the entity and the data, and gives back what changed', async () => {
  const h = home((seen) => (seen.method === 'POST' ? { status: 200, body: [{ entity_id: 'climate.living', state: 'heat', attributes: { temperature: 20 } }] } : { status: 200, body: [] }))
  const got = await h.tool('home_assistant_call', { domain: 'climate', service: 'set_temperature', entity: 'climate.living', data: { temperature: 20 } })
  assert.ok(got.ok, got.text)
  assert.equal(h.seen[0]!.url, 'http://ha.local:8123/api/services/climate/set_temperature')
  assert.deepEqual(JSON.parse(h.seen[0]!.body!), { temperature: 20, entity_id: 'climate.living' })
  assert.match(got.text, /^Called climate\.set_temperature on climate\.living\.\nNow:\nclimate\.living: heat temperature=20$/)
})

test('home assistant: a service on the never list is refused before any request, and a bad service name too', async () => {
  const h = home(undefined, { never: ['lock.*', 'alarm_control_panel.alarm_disarm'] })
  const refused = await h.tool('home_assistant_call', { domain: 'lock', service: 'unlock', entity: 'lock.front_door' })
  assert.equal(refused.ok, false)
  assert.match(refused.text, /never calls/)
  const odd = await h.tool('home_assistant_call', { domain: 'light/../../x', service: 'turn_on' })
  assert.equal(odd.ok, false)
  assert.equal(h.seen.length, 0)
  assert.equal(forbidden(['light.turn_off'], 'light', 'turn_on'), false)
})

test('home assistant: a refused token and a missing one are said plainly, with no token in the words', async () => {
  const h = home(() => ({ status: 401, body: { message: 'Unauthorized' } }))
  const got = await h.tool('home_assistant_states', {})
  assert.match(got.text, /refused the token \(HTTP 401\)/)
  delete process.env.HA_TEST_TOKEN
  const none = await h.tool('home_assistant_states', {})
  assert.match(none.text, /The secret HOME_ASSISTANT_TOKEN has no value right now/)
  assert.equal(none.text.includes(TOKEN), false)
})

test('home assistant: the tools are offered only with an address, and the settings check names what is missing', () => {
  const w = world(() => 'ok')
  assert.equal(w.assistant.config.settings.homeAssistant, undefined)
  const problems = checkConfig({ settings: { homeAssistant: { url: 'http://ha.local:8123', never: ['unlock'] } } } as never)
  assert.ok(problems.includes('settings.homeAssistant.secret: there is no secret called HOME_ASSISTANT_TOKEN under settings.secrets'), problems.join('\n'))
  assert.ok(problems.includes('settings.homeAssistant.never: "unlock" is not "domain.service" or "domain.*"'))
  const wrongPlace = checkConfig({ settings: { secrets: { HOME_ASSISTANT_TOKEN: { env: 'X_TOKEN', for: ['Bash(curl*)'] } }, homeAssistant: { url: 'http://ha.local:8123' } } } as never)
  assert.ok(wrongPlace.some((p) => /must list "home_assistant"/.test(p)))
})
