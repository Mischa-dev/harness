// Shared test setup: a throwaway home, a clock that tests move, and a scripted model.

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Assistant, type Live } from '../src/assistant.ts'
import { fakeClock, type FakeClock } from '../src/clock.ts'
import { ScriptedEngine, type Script } from '../src/engine.ts'
import { defaultConfig, defaultPolicy, initHome, resolvePaths, type Config, type Paths, type Policy } from '../src/home.ts'
import { fromZoned } from '../src/clock.ts'

export const TZ = 'America/Denver'
/** A Monday at 10:00 in Denver: outside quiet hours. */
export const MORNING = fromZoned({ y: 2026, mo: 12, d: 14, h: 10, mi: 0 }, TZ)

export function makeHome(config: Partial<Config> = {}, policy: Partial<Policy> = {}): Paths {
  const paths = resolvePaths(mkdtempSync(join(tmpdir(), 'assistant-test-')))
  const base = defaultConfig()
  initHome(paths, { name: 'Nyx', owner: 'Sam', timezone: TZ, ...config, limits: { ...base.limits, approvalWaitSeconds: 0, ...config.limits } })
  writeFileSync(paths.policy, JSON.stringify({ ...defaultPolicy(), ...policy }))
  return paths
}

export type World = { assistant: Assistant; engine: ScriptedEngine; clock: FakeClock; paths: Paths; live: Live[]; prompts: () => string[] }

export function world(script: Script, options: { config?: Partial<Config>; policy?: Partial<Policy>; paths?: Paths; at?: number } = {}): World {
  const paths = options.paths ?? makeHome(options.config, options.policy)
  const clock = fakeClock(options.at ?? MORNING)
  const engine = new ScriptedEngine(script)
  const assistant = new Assistant({ paths, clock, engines: { chat: engine, background: engine } })
  const live: Live[] = []
  assistant.subscribe((e) => live.push(e))
  return { assistant, engine, clock, paths, live, prompts: () => engine.requests.map((r) => r.prompt) }
}

export const policyOf = (paths: Paths) => JSON.parse(readFileSync(paths.policy, 'utf8')) as Policy

/** Wait until something is true, letting the event loop run. */
export async function until(check: () => unknown, what = 'condition', ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
