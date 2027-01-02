// Which models an engine can use, and which of them the settings name. "models", "doctor"
// and "setup" all ask here, so they agree on whether a model can be used.
//
// An engine answers two questions (src/engine.ts): listModels() gives the models it can use
// with the logins and keys present, knownModels() every model it has heard of. A model that
// is known but not usable needs a login or a key; one that is not known is a typing mistake,
// or a model the engine was never told about.

import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { createEngine } from '../registry.ts'

export type EngineModels = {
  /** As provider/id: usable with the logins and keys present. */
  usable: string[]
  /** Every model the engine knows of. undefined when the engine cannot say. */
  known?: string[]
  /** Why the engine could not be asked. */
  error?: string
}

export type ModelState = 'usable' | 'no-login' | 'unknown' | 'unchecked'

/** Asks an engine for its models. Injected in tests, so no test needs a real engine. */
export type AskEngine = (engine: string, paths: Paths, config: Config) => Promise<EngineModels>

export const askEngine: AskEngine = async (use, paths, config) => {
  try {
    const engine = await createEngine(use, { paths, config })
    if (!engine.listModels) return { usable: [], error: `the "${use}" engine cannot list its models` }
    return { usable: await engine.listModels(), known: await engine.knownModels?.() }
  } catch (e) {
    return { usable: [], error: e instanceof Error ? e.message : String(e) }
  }
}

export function modelState(model: string, models: EngineModels): ModelState {
  if (models.error) return 'unchecked'
  if (models.usable.includes(model)) return 'usable'
  // Without the full list there is no telling a missing login from a name that does not exist.
  if (!models.known) return models.usable.length ? 'unknown' : 'no-login'
  return models.known.includes(model) ? 'no-login' : 'unknown'
}

export const providerOf = (model: string) => model.slice(0, Math.max(model.indexOf('/'), 0)) || model

/** Where the settings use each profile: lanes, routines, sources, the reviews, and as another profile's fallback. */
export function profileUses(config: Config): Map<string, string[]> {
  const uses = new Map<string, string[]>()
  const add = (profile: string | undefined, where: string) => {
    if (profile) uses.set(profile, [...(uses.get(profile) ?? []), where])
  }
  for (const [lane, settings] of Object.entries(config.lanes)) add(settings.profile, `the ${lane} lane`)
  for (const [name, routine] of Object.entries(config.routines)) if (routine.enabled) add(routine.profile, `the ${name} routine`)
  for (const [name, source] of Object.entries(config.sources)) if (source.enabled !== false) add(source.profile, `the ${name} source`)
  add(config.pitches.review, 'the review of ideas')
  add(config.triage.profile, 'triage')
  add(config.secondOpinion.profile, 'second opinions')
  // A fallback matters as soon as the profile it stands in for is used. Fallbacks of fallbacks are not followed.
  for (const [name, profile] of Object.entries(config.profiles)) if (uses.has(name)) for (const other of profile.fallback ?? []) add(other, `the fallback of "${name}"`)
  return uses
}

/** The models the settings name, each with the profiles that name it and where those are used. */
export function modelsInUse(config: Config): Map<string, { profiles: string[]; where: string[] }> {
  const uses = profileUses(config)
  const out = new Map<string, { profiles: string[]; where: string[] }>()
  for (const [name, profile] of Object.entries(config.profiles)) {
    if (!profile.model) continue
    const entry = out.get(profile.model) ?? { profiles: [], where: [] }
    entry.profiles.push(name)
    entry.where.push(...(uses.get(name) ?? []))
    out.set(profile.model, entry)
  }
  return out
}
