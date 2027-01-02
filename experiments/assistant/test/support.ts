// Shared test setup: a throwaway home, a clock that tests move, and a scripted model.

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Assistant, type Live } from '../src/assistant.ts'
import { fakeClock, type FakeClock } from '../src/clock.ts'
import { ScriptedEngine, type Script } from '../src/engine.ts'
import { loadParts } from '../src/builtin.ts'
import { defaultPolicy, merge, type Config, type Policy } from '../src/config.ts'
import { initHome, resolvePaths, type Paths } from '../src/home.ts'
import { fromZoned } from '../src/clock.ts'

// Every part that ships with the assistant, as main.ts loads them.
await loadParts()

/** Settings as a config.json would give them: only what differs from the defaults, at any depth. */
export type Settings = { [K in keyof Config]?: Config[K] extends Record<string, unknown> ? Partial<Config[K]> | Config[K] : Config[K] }

export const TZ = 'America/Denver'
/** A Monday at 10:00 in Denver: outside quiet hours. */
export const MORNING = fromZoned({ y: 2026, mo: 12, d: 14, h: 10, mi: 0 }, TZ)

export function makeHome(config: Settings = {}, policy: Partial<Policy> = {}): Paths {
  const paths = resolvePaths(mkdtempSync(join(tmpdir(), 'assistant-test-')))
  // Tests do not wait at cards unless they ask to, and nothing here should start a real sandbox or history.
  initHome(paths, merge({ name: 'Nyx', owner: 'Sam', timezone: TZ, limits: { approvalWaitSeconds: 0 } } as Record<string, unknown>, config))
  // The default lists are written out; single values (mode, afterOutside, ...) only when a test gives them, so a preset's can apply.
  const { allow, alwaysAsk, deny, learned, outside } = defaultPolicy()
  writeFileSync(paths.policy, JSON.stringify({ allow, alwaysAsk, deny, learned, outside, ...policy }))
  return paths
}

/** The rules of the built-in preset "careful", which were the defaults before full power. For tests of the wall that asks. */
export const carefulRules = (): Policy => {
  const preset = JSON.parse(readFileSync(new URL('../presets/careful/preset.json', import.meta.url), 'utf8')) as { policy: Partial<Policy> }
  const base = defaultPolicy()
  return { ...base, ...preset.policy, alwaysAsk: [...base.alwaysAsk, ...(preset.policy.alwaysAsk ?? [])] }
}

/** Careful rules with some changes, for world({ policy: careful({ allow: [...] }) }). */
export const careful = (over: Partial<Policy> = {}): Policy => ({ ...carefulRules(), ...over })

export type World = { assistant: Assistant; engine: ScriptedEngine; clock: FakeClock; paths: Paths; live: Live[]; prompts: () => string[] }

export function world(script: Script, options: { config?: Settings; policy?: Partial<Policy>; paths?: Paths; at?: number } = {}): World {
  const paths = options.paths ?? makeHome(options.config, options.policy)
  const clock = fakeClock(options.at ?? MORNING)
  const engine = new ScriptedEngine(script)
  const assistant = new Assistant({ paths, clock, engines: { '*': engine } })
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
