// The thinking behind Welcome, kept apart from the drawing: where the flow is, what the progress
// bar shows, which fields of a step are shown, how a typed value becomes an answer, which choice
// of a kind of action can be picked under the level, and how a character and its add-ons make
// one list of presets. Pure functions with no browser API, so test/onboarding.test.ts checks
// them under Node. welcome.js draws them; the steps themselves come from the server
// (GET /api/onboarding, src/onboarding/steps.ts).

/** The words for each choice of a kind of action, shortest first. */
export const PICKS = [
  { id: 'do', label: 'Do it', icon: 'bolt' },
  { id: 'ask', label: 'Ask me first', icon: 'shield' },
  { id: 'never', label: 'Never', icon: 'close' },
]
const RANK = { do: 0, ask: 1, never: 2 }

/**
 * How far along: the screen before the first step is 0 of n. The label counts the questions, so
 * the opening screen's "10 short questions" and "10 of 10" agree; the review is the last screen.
 */
export function progress(index, steps) {
  const total = steps.length
  const at = Math.max(0, Math.min(index, total))
  const questions = steps.filter((s) => s.form !== 'review').length
  const step = steps[at - 1]
  const label = at < 1 ? '' : step?.form === 'review' ? 'Last: the review' : `${at} of ${questions}`
  return { at, total, questions, share: total ? at / total : 0, label }
}

/** Where Next and Back go: from the opening screen (0) through the steps (1..n). */
export const nextIndex = (index, steps) => Math.min(index + 1, steps.length)
export const backIndex = (index) => Math.max(index - 1, 0)

/** The fields of a step that are shown for this answer: one that belongs to a toggle only while it is on. */
export const visibleFields = (step, answer) => (step.fields ?? []).filter((f) => !f.when || !!answer?.[f.when])

/** What was typed, as the answer stores it: numbers as numbers, a list one per line, times as HH:MM. */
export function fieldValue(field, raw) {
  if (field.kind === 'toggle') return !!raw
  if (field.kind === 'number') {
    const n = Number(String(raw).trim())
    return String(raw).trim() === '' || !Number.isFinite(n) ? raw : n
  }
  if (field.kind === 'lines') return String(raw).split(/[\n,]+/).map((l) => l.trim()).filter(Boolean)
  if (field.kind === 'time') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw).trim())
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(raw).trim()
  }
  return String(raw)
}

/** What a field shows for an answer's value. */
export const fieldText = (field, value) => (field.kind === 'lines' ? (value ?? []).join('\n') : value === undefined || value === null ? '' : String(value))

/** A problem with what was typed in a field, in words, or ''. The server checks everything again before saving. */
export function fieldProblem(field, value) {
  if (field.kind === 'number' && (typeof value !== 'number' || (field.min !== undefined && value < field.min))) return `A number${field.min !== undefined ? `, ${field.min} or more` : ''}.`
  if (field.kind === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return 'A time such as 08:15.'
  if (field.kind === 'variable' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) return 'The name of the variable, such as TELEGRAM_BOT_TOKEN. Never the token itself.'
  if (field.kind === 'lines') return (value ?? []).filter((url) => !/^https?:\/\/\S+$/.test(url)).map((url) => `"${url}" is not a web address.`)[0] ?? ''
  if (field.kind === 'text' && !String(value ?? '').trim() && field.id !== 'chatId') return 'This one needs an answer.'
  return ''
}

/** Problems on a fields step for this answer, by field id. */
export function stepProblems(step, answer) {
  if (step.form !== 'fields') return {}
  const out = {}
  for (const field of visibleFields(step, answer)) {
    const problem = fieldProblem(field, answer?.[field.id])
    if (problem) out[field.id] = problem
  }
  return out
}

/**
 * Why a choice of a kind of action cannot be picked, or ''. A kind written as rules cannot loosen
 * what the level asks for (a preset's rules are added, never taken away), so a choice looser than
 * the level's is closed there, with the reason.
 */
export function pickBlocked(kind, pick, levelPick) {
  if (!kind.lines?.[pick]) return kind.id === 'outside' && pick === 'never' ? 'There is no "never" here: it would mean never acting after reading anything.' : 'Not offered for this kind.'
  if (!kind.loosens && levelPick && RANK[pick] < RANK[levelPick]) return 'The level you picked asks for this. Pick a lower power level to change it.'
  return ''
}

/** A row of the table changed by hand is remembered as "actions.<kind>", so it keeps its answer when the level changes. */
export function setPick(answers, touched, kindId, pick) {
  const next = { ...answers, actions: { ...answers.actions, [kindId]: pick } }
  return { answers: next, touched: [...new Set([...touched, `actions.${kindId}`])] }
}

/** The character (one, or none) and the add-ons in a list of presets, by what the server says each is. */
export function splitPresets(presets, choices) {
  const group = new Map((choices ?? []).map((c) => [c.id, c.group]))
  return { characters: presets.filter((p) => group.get(p) !== 'add-on'), addOns: presets.filter((p) => group.get(p) === 'add-on') }
}

/** Pick a character: it replaces the character(s) and keeps the add-ons. '' is the plain one. */
export function pickCharacter(presets, id, choices) {
  const { addOns } = splitPresets(presets, choices)
  return id ? [id, ...addOns] : addOns
}

/** Add or take away an add-on. Add-ons stack on the character, in the order they were added. */
export function toggleAddOn(presets, id) {
  return presets.includes(id) ? presets.filter((p) => p !== id) : [...presets, id]
}

/** Welcome opens by itself once per page load, on a home that never went through it, unless it was put off in this tab. */
export const shouldOpen = (snap, { opened, putOff }) => !!snap?.parts?.onboarding?.needed && !opened && !putOff

/** The steps the answers of which depend on the character and the level: after a change there, the server is asked again. */
export const MOVES_LATER = ['character', 'power']

/** The answers to save: every step as it is shown, so what is saved is what was seen. */
export const toSave = (answers) => JSON.parse(JSON.stringify(answers))

/** One line for a step on the review: its words, joined. */
export const reviewText = (item) => (item.lines ?? []).join(' ')

/** The answer a "pick one" step holds: the power level, or the initiative as a number. */
export const oneValue = (step, answers) => String(answers?.[step.id]?.level ?? '')

/** Pick one choice of a "pick one" step. The initiative is kept as a number, the level as a word. */
export function pickOne(answers, step, id) {
  const was = answers?.[step.id]?.level
  return { ...answers, [step.id]: { ...answers?.[step.id], level: typeof was === 'number' ? Number(id) : id } }
}

/** How many kinds of action it does alone, asks about, and never does: the bar over the table. */
export function tally(actions) {
  const out = { do: 0, ask: 0, never: 0 }
  for (const pick of Object.values(actions ?? {})) if (pick in out) out[pick]++
  return out
}

/** A step put back as it was when Welcome opened: what Skip does. Its rows of the table forget they were changed. */
export function skipStep(answers, touched, start, stepId) {
  const next = { ...answers, [stepId]: JSON.parse(JSON.stringify(start[stepId])) }
  return { answers: next, touched: touched.filter((t) => t !== stepId && !(stepId === 'actions' && t.startsWith('actions.'))) }
}

/** Mark a step as answered by hand, so the server keeps it when the character or the level change. */
export const touch = (touched, stepId) => (touched.includes(stepId) ? touched : [...touched, stepId])
