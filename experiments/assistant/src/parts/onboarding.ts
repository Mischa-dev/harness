// The onboarding, for the dashboard: the steps and this home's answers, a preview of what saving
// would write, and the save itself. The steps, the reading and the writing are in
// src/onboarding/ (shared with `setup` at the command line); this file only opens doors to them.
//
//   GET  /api/onboarding           the steps, this home's answers, the defaults, the model check
//   POST /api/onboarding/preview   { answers, touched } the answers to show next, and the review
//                                  (both also give levelActions: the table as the level alone sets it)
//   POST /api/onboarding           { answers } check everything, then save it all, or nothing
//   parts.onboarding               in the state: { needed }, true on a home that never went
//                                  through it and has not chatted yet, so Welcome opens itself
//
// Every route needs the owner's key, like the rest of the dashboard. Under Agent OS the
// deployment sets the assistant up, so saving is refused there.
//
// It also adds a short section to the state block of the first conversation: how the home was
// set up and what it does alone, which prompts/first-run.md asks the assistant to say in one line.

import type { Assistant } from '../assistant.ts'
import { KINDS } from '../onboarding/actions.ts'
import { groundFor, homeBase } from '../onboarding/ground.ts'
import { checkModel } from '../onboarding/model.ts'
import { aloneLine, currentAnswers, defaultAnswers, onboardingDone, planOf, saveAnswers, startingAnswers, type Plan } from '../onboarding/plan.ts'
import { STEPS, type Answers } from '../onboarding/steps.ts'
import { labelOf, powerOf } from '../cli/power.ts'
import { refuse, registerRoute, registerSection, registerSnapshot } from '../registry.ts'

const needed = (a: Assistant) => !onboardingDone(a.config) && !a.store.kv('onboarded')

registerSnapshot('onboarding', (a) => ({ needed: needed(a) }))

/** The steps as a screen draws them: words, forms and choices, without the code that reads and writes. */
function stepsFor(a: Assistant) {
  const g = groundFor(a.paths, homeBase(a.paths), { asIs: true })
  return STEPS.map((step) => ({
    id: step.id,
    label: step.label,
    title: step.title,
    why: step.why,
    form: step.form,
    optional: !!step.optional,
    fields: step.fieldsFor?.(g) ?? step.fields ?? [],
    notes: step.notes ?? [],
    choices: step.choices?.(g) ?? [],
    ...(step.form === 'table' ? { kinds: KINDS.map((k) => ({ id: k.id, label: k.label, covers: k.covers, lines: k.lines, loosens: k.loosens })) } : {}),
  }))
}

const reviewOf = (plan: Plan) => ({ review: plan.review, notes: plan.notes, problems: plan.problems, files: plan.files, same: plan.same })

const touchedOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])

/**
 * How each kind of action goes under a character and a level alone, before any row was changed
 * by hand. The table closes a choice looser than this where a kind cannot loosen the level.
 */
const levelActions = (a: Assistant, given: Partial<Answers>) => startingAnswers(a.paths, { character: given.character, power: given.power }).actions

registerRoute('GET', '/api/onboarding', async ({ assistant }) => {
  const answers = currentAnswers(assistant.paths)
  return {
    steps: stepsFor(assistant),
    answers,
    defaults: defaultAnswers(assistant.paths),
    levelActions: levelActions(assistant, answers),
    model: await checkModel(assistant.paths, assistant.config),
    done: onboardingDone(assistant.config),
    needed: needed(assistant),
  }
})

registerRoute('POST', '/api/onboarding/preview', async ({ assistant, body }) => {
  const sent = await body()
  const answers = startingAnswers(assistant.paths, (sent.answers ?? {}) as Partial<Answers>, touchedOf(sent.touched))
  return { answers, levelActions: levelActions(assistant, answers), ...reviewOf(planOf(assistant.paths, answers)) }
})

registerRoute('POST', '/api/onboarding', async ({ assistant, body }) => {
  if (process.env.AGENTOS_CONTRACT === '1') throw refuse(409, 'Under Agent OS the deployment sets the assistant up. Change its definition there.')
  const sent = await body()
  const given = (sent.answers ?? {}) as Partial<Answers>
  // Every step that was sent counts as answered, each row of the table too.
  const touched = [...Object.keys(given), ...Object.keys(given.actions ?? {}).map((k) => `actions.${k}`)]
  const answers = startingAnswers(assistant.paths, given, touched)
  const result = saveAnswers(assistant.paths, answers)
  if (!result.saved) return { saved: false, ...reviewOf(result) }
  assistant.reload()
  assistant.changed('config')
  assistant.changed('presets')
  assistant.store.log('setup', `Set up through Welcome on the dashboard${result.files.length ? `: ${result.files.map((f) => `${f.file} (${f.changes.join(', ')})`).join('; ')}` : ', nothing changed'}.`)
  return { saved: true, ...reviewOf(result) }
})

// The first conversation says in one line what it does alone and how to change that (prompts/first-run.md).
registerSection({
  name: 'setup',
  where: 'state',
  order: 140,
  render: ({ assistant, paths, config }) => {
    // Only after the onboarding ran: it is what was chosen there, said back once.
    if (assistant.store.kv('onboarded') || !onboardingDone(config)) return undefined
    const level = powerOf(paths, config.presets)
    const line = aloneLine({ paths, config, policy: assistant.policy() })
    return `How you are set up, from the onboarding (first conversation only):\nPower: ${labelOf(level.level)}.\nWhat you do alone: ${line}\n${config.owner} changes this under Make it yours › Power on the dashboard, or with "setup" at the command line.`
  },
})
