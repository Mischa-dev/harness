// The onboarding's model check: can the engine answer yet, and if not, exactly what to run.
// It asks the engine which models its logins and keys allow, the same question `setup` and
// `doctor` ask (src/cli/models.ts). That reads the engine's own list and login files; it never
// calls a model. The question is injected, so tests and the dashboard's tests use a stand-in.

import { fileURLToPath } from 'node:url'
import type { Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { envFile } from '../cli/envfile.ts'
import { next } from '../cli/io.ts'
import { askEngine, modelState, providerOf, type AskEngine, type EngineModels } from '../cli/models.ts'

export type ModelCheck = {
  engine: string
  /** Models it can use with the logins and keys present, as provider/id. */
  usable: string[]
  /** The model chosen in the settings, if any. */
  model: string
  /** True when it can answer: a usable model is chosen, or none is chosen and one can be used. */
  ready: boolean
  /** One line: where things stand. */
  status: string
  /** When it is not ready: what to run, one line each. */
  fix: string[]
}

let ask: AskEngine = askEngine
/** For tests: what to ask the engine instead. Returns the one it replaced. */
export function setModelQuestion(next_: AskEngine): AskEngine {
  const was = ask
  ask = next_
  return was
}

/** The two ways to sign in, as lines to run. Both can wait until after the onboarding. */
export function signInLines(paths: Paths): string[] {
  const checkout = fileURLToPath(new URL('../../', import.meta.url))
  return [
    `Your ChatGPT/Codex login: run "npx pi" in ${checkout}, type /login and pick it.`,
    `Or an API key in an environment variable, such as OPENAI_API_KEY, kept in ${envFile(paths)}: ${next(paths, 'keys set OPENAI_API_KEY')}`,
    `Afterwards "${next(paths, 'models')}" lists what it can use.`,
  ]
}

export async function checkModel(paths: Paths, config: Config, models: AskEngine = ask): Promise<ModelCheck> {
  const engine = config.profiles.main?.use ?? 'pi'
  const model = config.profiles.main?.model ?? ''
  const got: EngineModels = await models(engine, paths, config).catch((e: unknown) => ({ usable: [], error: e instanceof Error ? e.message : String(e) }))
  const base = { engine, usable: got.usable, model }
  if (got.error) return { ...base, ready: false, status: `Could not ask ${engine} which models it can use: ${got.error}`, fix: signInLines(paths) }
  if (model) {
    const state = modelState(model, got)
    if (state === 'usable') return { ...base, ready: true, status: `Signed in. It thinks with ${model}.`, fix: [] }
    if (state === 'unknown') return { ...base, ready: false, status: `${engine} does not know the model "${model}". Pick one it can use.`, fix: [`"${next(paths, 'models')}" lists what it can use.`] }
    return { ...base, ready: false, status: `"${model}" cannot be used yet: there is no login or API key for ${providerOf(model)}.`, fix: signInLines(paths) }
  }
  if (got.usable.length) return { ...base, ready: true, status: `Signed in. ${engine} can use ${got.usable.length} model${got.usable.length === 1 ? '' : 's'}; until you pick one it uses its own default.`, fix: [] }
  return { ...base, ready: false, status: `${engine} has no login or API key yet, so it cannot answer. Sign in, then come back or carry on: the rest does not need it.`, fix: signInLines(paths) }
}
