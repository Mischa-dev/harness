// Welcome: the onboarding on the dashboard. One question per screen, a progress bar, Back and
// Skip, every answer preselected (a new home: full power, nothing asks), then a review of
// everything in plain words before anything is saved, then one save. The steps, their words
// and their choices come from the server (GET /api/onboarding, src/onboarding/steps.ts), the
// same list `setup` walks at the command line; what each tap does to the answers is in
// welcome-flow.js, which has no browser code and is tested.
//
// It opens by itself once on a home that never went through it and has not chatted yet (the
// state says parts.onboarding.needed), and from "Set up again" under Make it yours, which goes
// to #/welcome. "Later" puts it off for this tab; nothing is written until Save.

import { button, h, icon, put } from './dom.js'
import { api, on, optional, refresh, state } from './state.js'
import { act, go, route, toast } from './ui.js'
import {
  backIndex,
  fieldText,
  fieldValue,
  MOVES_LATER,
  nextIndex,
  oneValue,
  pickBlocked,
  pickCharacter,
  pickOne,
  PICKS,
  progress,
  setPick,
  shouldOpen,
  skipStep,
  splitPresets,
  stepProblems,
  tally,
  toggleAddOn,
  toSave,
  touch,
  visibleFields,
} from './welcome-flow.js'
import { loadPower } from './yours-power.js'

const PUT_OFF = 'assistant-welcome-later'

/** One open Welcome at a time: what the server sent, the answers so far, and where it is. */
let flow = null
let opened = false

const putOff = () => {
  try {
    return sessionStorage.getItem(PUT_OFF) === '1'
  } catch {
    return false
  }
}

/** Open Welcome. `byHand` (Set up again) skips the opening screen's "Later". */
export async function openWelcome({ byHand = false } = {}) {
  opened = true
  if (document.querySelector('dialog.welcome')) return
  const got = await optional('/api/onboarding')
  if (!got.data) {
    if (byHand) toast(got.missing ? 'This version has no onboarding.' : got.error, 'error', 'welcome')
    return
  }
  const data = got.data
  flow = { data, steps: data.steps, start: JSON.parse(JSON.stringify(data.answers)), answers: data.answers, levelActions: data.levelActions ?? {}, touched: [], index: 0, stale: false, plan: null, problems: {}, saved: null, byHand, busy: false }
  const dialog = h('dialog', { class: 'welcome', 'aria-label': 'Welcome' })
  dialog.addEventListener('cancel', (e) => {
    // Esc is "Later" too, but a saved Welcome just closes.
    e.preventDefault()
    close(!flow?.saved)
  })
  dialog.addEventListener('close', () => {
    dialog.remove()
    flow = null
    // Arrived at #/welcome: go back to where the person was.
    if (route()[0] === 'welcome') go(...(cameFrom ?? ['yours']))
  })
  document.body.append(dialog)
  dialog.showModal()
  draw()
}

function close(later) {
  if (later) {
    try {
      sessionStorage.setItem(PUT_OFF, '1')
    } catch {
      // A browser that keeps nothing for the tab: it may open again on the next load, which is fine.
    }
  }
  document.querySelector('dialog.welcome')?.close()
}

// --- drawing -----------------------------------------------------------------------------------------

const stepAt = (i) => flow.steps[i - 1]

function draw() {
  const dialog = document.querySelector('dialog.welcome')
  if (!dialog || !flow) return
  if (flow.saved) return put(dialog, h('header', { class: 'welcome-head' }, h('div', { class: 'welcome-brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', {}, 'All set'))), savedScreen())
  const step = flow.index ? stepAt(flow.index) : null
  const bar = progress(flow.index, flow.steps)
  const head = h(
    'header',
    { class: 'welcome-head' },
    h('div', { class: 'welcome-brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', {}, flow.byHand ? 'Set up again' : 'Welcome')),
    h('p', { class: 'welcome-where' }, step ? step.label : ''),
    button(flow.byHand ? 'Close' : 'Later', () => close(true), { kind: 'quiet', small: true, title: 'Nothing is saved. Welcome is under Make it yours › Set up again.' }),
  )
  // The bar is one piece per step, so it says how many there are as well as how far along.
  const meter = h(
    'ol',
    { class: 'welcome-progress', role: 'progressbar', 'aria-label': 'How far along', 'aria-valuemin': 0, 'aria-valuemax': bar.total, 'aria-valuenow': bar.at, 'aria-valuetext': bar.label || 'Not started' },
    flow.steps.map((s, i) => h('li', { class: ['welcome-progress-step', i + 1 < flow.index && 'is-done', i + 1 === flow.index && 'is-here'], title: s.label })),
  )
  const body = h('div', { class: 'welcome-body' }, h('div', { class: 'welcome-page' }, step ? stepScreen(step, bar) : openingScreen()))
  put(dialog, head, meter, body, foot(step))
  // The question is read first, by eye and by screen reader.
  requestAnimationFrame(() => dialog.querySelector('.welcome-title')?.focus({ preventScroll: true }))
}

function openingScreen() {
  const level = flow.steps.find((s) => s.id === 'power')?.choices.find((c) => c.id === flow.answers.power.level)
  return h(
    'div',
    { class: 'welcome-hello' },
    h('div', { class: 'welcome-hero', 'aria-hidden': 'true' }, icon('yours', 34)),
    h('h1', { class: 'welcome-title', tabindex: -1 }, flow.data.done ? 'Set it up again' : 'Make it yours'),
    h('p', { class: 'welcome-lead' }, `${progress(0, flow.steps).questions} short questions: who you two are, how much it does by itself, what it should ask you about first, and how it reaches you. Each one comes preselected, so you only change what you want to.`),
    h(
      'ul',
      { class: 'welcome-promises' },
      h('li', {}, icon('bolt', 18), h('span', {}, h('strong', {}, `Now: ${level?.label.replace(' (the default)', '') ?? 'full power'}. `), flow.answers.power.level === 'full' ? 'It acts without asking you, and shows everything it did, with Undo.' : 'As this home is set up today.')),
      h('li', {}, icon('shield', 18), h('span', {}, h('strong', {}, 'Tighten any kind of action. '), 'Sending mail, paying, deleting, pushing: do it, ask me first, or never.')),
      h('li', {}, icon('undo', 18), h('span', {}, h('strong', {}, 'Nothing is saved until the end. '), 'You see everything on one page first, and can change every answer later.')),
    ),
  )
}

function stepScreen(step, bar) {
  const parts = [
    h('p', { class: 'welcome-count' }, `${bar.label}${step.optional ? ' · optional' : ''}`),
    h('h1', { class: 'welcome-title', tabindex: -1 }, step.title),
    step.why && h('p', { class: 'welcome-why' }, step.why),
  ]
  const form = { fields: fieldsForm, check: modelForm, one: oneForm, many: characterForm, table: tableForm, review: reviewForm }[step.form]
  parts.push(form ? form(step) : null)
  if (step.notes?.length && step.form !== 'review') parts.push(h('ul', { class: 'welcome-notes' }, step.notes.map((n) => h('li', {}, icon('info', 16), h('span', {}, n)))))
  return h('div', { class: `welcome-step welcome-form-${step.form}` }, parts)
}

function foot(step) {
  const last = flow.index === flow.steps.length
  const back = flow.index ? button('Back', () => move(backIndex(flow.index)), { kind: 'quiet' }) : button(flow.byHand ? 'Close' : 'Not now', () => close(true), { kind: 'quiet' })
  const skip = step && !last ? button(step.optional ? 'Skip' : 'Keep as it was', () => skip_(step), { kind: 'soft', title: 'Leave this one as it was when Welcome opened' }) : null
  const next = last
    ? button(flow.plan?.same ? 'Finish' : 'Save', (e) => save(e.currentTarget), { kind: 'primary', icon: 'check', disabled: flow.busy || !!flow.plan?.problems?.length })
    : button(flow.index ? 'Next' : 'Start', () => forward(), { kind: 'primary', disabled: flow.busy })
  return h('footer', { class: 'welcome-foot' }, h('div', { class: 'welcome-foot-inner' }, back, h('span', { class: 'welcome-foot-gap' }), skip, next))
}

// --- moving --------------------------------------------------------------------------------------

async function move(index) {
  flow.problems = {}
  // A later step follows the character and the level: ask the server once those changed.
  const goingToReview = stepAt(index)?.form === 'review'
  if ((flow.stale && index > flow.steps.findIndex((s) => s.id === 'power') + 1) || goingToReview) await preview()
  flow.index = index
  draw()
}

async function forward() {
  const step = flow.index ? stepAt(flow.index) : null
  if (step) {
    const problems = stepProblems(step, flow.answers[step.id])
    if (Object.keys(problems).length) {
      flow.problems = problems
      draw()
      document.querySelector('.welcome .is-wrong input, .welcome .is-wrong textarea')?.focus()
      return
    }
  }
  await move(nextIndex(flow.index, flow.steps))
}

function skip_(step) {
  Object.assign(flow, skipStep(flow.answers, flow.touched, flow.start, step.id))
  if (MOVES_LATER.includes(step.id)) flow.stale = true
  move(nextIndex(flow.index, flow.steps))
}

/** Change the answer of a step: it now counts as answered by hand. */
function answer(step, value, { redraw = true } = {}) {
  flow.answers = { ...flow.answers, [step.id]: value }
  flow.touched = touch(flow.touched, step.id)
  if (MOVES_LATER.includes(step.id)) flow.stale = true
  if (flow.problems[step.id]) flow.problems = {}
  if (redraw) draw()
}

async function preview() {
  flow.busy = true
  try {
    const got = await api('/api/onboarding/preview', { body: { answers: toSave(flow.answers), touched: flow.touched } })
    flow.answers = got.answers
    flow.levelActions = got.levelActions ?? flow.levelActions
    flow.plan = got
    flow.stale = false
  } catch (e) {
    toast(e.message, 'error', 'welcome')
  } finally {
    flow.busy = false
  }
}

async function save(control) {
  await act(control, async () => {
    const got = await api('/api/onboarding', { body: { answers: toSave(flow.answers) } })
    if (!got.saved) {
      flow.plan = { ...flow.plan, ...got }
      draw()
      toast('Nothing was saved. The review says why.', 'error', 'welcome')
      return
    }
    flow.saved = got
    try {
      sessionStorage.removeItem(PUT_OFF)
    } catch {
      // Nothing kept: nothing to take away.
    }
    draw()
    refresh()
    loadPower()
  })
}

// --- the forms ---------------------------------------------------------------------------------------

const TIMEZONES = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return []
  }
})()

function input(field, value, onvalue, id) {
  const common = { id, class: ['input', field.kind === 'variable' && 'input-code'], placeholder: field.placeholder, autocomplete: 'off', spellcheck: field.kind === 'text' ? undefined : 'false' }
  if (field.kind === 'toggle') {
    return h('button', { type: 'button', id, class: 'switch', role: 'switch', 'aria-checked': String(!!value), onclick: () => onvalue(!value, true) }, h('span', { class: 'switch-knob' }))
  }
  if (field.kind === 'lines') return h('textarea', { ...common, rows: 4, value: fieldText(field, value), oninput: (e) => onvalue(fieldValue(field, e.target.value)) })
  if (field.kind === 'time') return h('input', { ...common, class: 'input input-short', type: 'time', value: fieldText(field, value), oninput: (e) => onvalue(fieldValue(field, e.target.value)) })
  if (field.kind === 'number') return h('input', { ...common, class: 'input input-number', type: 'number', inputmode: 'decimal', min: field.min, max: field.max, step: 'any', value: fieldText(field, value), oninput: (e) => onvalue(fieldValue(field, e.target.value)) })
  const list = field.id === 'timezone' ? 'welcome-timezones' : field.kind === 'model' ? 'welcome-models' : undefined
  return h('input', { ...common, type: 'text', list, value: fieldText(field, value), oninput: (e) => onvalue(fieldValue(field, e.target.value)) })
}

function fieldRow(step, field) {
  const id = `welcome-${step.id}-${field.id}`
  const problem = flow.problems[field.id]
  const value = flow.answers[step.id]?.[field.id]
  const control = input(field, value, (next, redraw) => answer(step, { ...flow.answers[step.id], [field.id]: next }, { redraw: !!redraw }), id)
  const label = h('label', { class: 'welcome-field-label', for: id }, field.label)
  if (field.kind === 'toggle') return h('div', { class: 'welcome-field welcome-toggle' }, h('div', { class: 'welcome-field-text' }, label, field.hint && h('p', { class: 'hint' }, field.hint)), control)
  return h('div', { class: ['welcome-field', problem && 'is-wrong'] }, label, control, problem ? h('p', { class: 'field-error', role: 'alert' }, problem) : field.hint && h('p', { class: 'hint' }, field.hint))
}

/** The fields of a step, with the ones that belong to a toggle side by side under it. */
function fieldRows(step) {
  const out = []
  for (const field of visibleFields(step, flow.answers[step.id])) {
    const row = fieldRow(step, field)
    const last = out.at(-1)
    if (!field.when) out.push(row)
    else if (last?.dataset?.when === field.when) last.append(row)
    else out.push(h('div', { class: 'welcome-nested', data: { when: field.when } }, row))
  }
  return out
}

function fieldsForm(step) {
  return h('div', { class: 'welcome-fields' }, fieldRows(step), step.id === 'who' && h('datalist', { id: 'welcome-timezones' }, TIMEZONES.map((tz) => h('option', { value: tz }))))
}

function modelForm(step) {
  const check = flow.data.model
  const status = h(
    'div',
    { class: ['welcome-check', check.ready ? 'is-ready' : 'is-waiting'], role: 'status' },
    h('span', { class: 'welcome-check-mark', 'aria-hidden': 'true' }, icon(check.ready ? 'check' : 'warn', 18)),
    h(
      'div',
      { class: 'welcome-check-main' },
      h('p', { class: 'welcome-check-title' }, check.ready ? 'It can think' : 'Not signed in yet'),
      h('p', {}, check.status),
      check.fix?.length ? h('ol', { class: 'welcome-fix' }, check.fix.map((line) => h('li', {}, line))) : null,
      h('div', { class: 'control-row' }, button('Check again', (e) => recheck(e.currentTarget), { small: true, icon: 'refresh' })),
    ),
  )
  const fields = h('div', { class: 'welcome-fields' }, fieldRows(step), h('datalist', { id: 'welcome-models' }, (check.usable ?? []).map((m) => h('option', { value: m }))))
  return h('div', { class: 'welcome-model' }, status, h('p', { class: 'welcome-sub' }, `Engine: ${flow.answers.model.engine}. ${check.usable?.length ? `It can use ${check.usable.length} model${check.usable.length === 1 ? '' : 's'}; pick from the list or leave empty.` : 'Once signed in, the list of models it can use appears here.'}`), fields)
}

async function recheck(control) {
  await act(control, async () => {
    const got = await api('/api/onboarding')
    flow.data = { ...flow.data, model: got.model }
    draw()
    toast(got.model.ready ? 'Signed in.' : 'Still not signed in.', got.model.ready ? 'ok' : 'error', 'welcome')
  })
}

/** Four little bars: how much it does by itself, so the levels read at a glance. */
const bars = (filled, total = 4) => h('span', { class: 'welcome-bars', 'aria-hidden': 'true' }, Array.from({ length: total }, (_, i) => h('span', { class: ['welcome-bar', i < filled && 'is-on'] })))

function oneForm(step) {
  const current = oneValue(step, flow.answers)
  const fresh = oneValue(step, flow.data.defaults)
  const strength = (choice, i) => (step.id === 'power' ? step.choices.length - i : Number(choice.id))
  return h(
    'div',
    { class: 'welcome-choices', role: 'radiogroup', 'aria-label': step.title },
    step.choices.map((choice, i) =>
      h(
        'button',
        { type: 'button', role: 'radio', class: ['welcome-choice', current === choice.id && 'is-picked'], 'aria-checked': String(current === choice.id), onclick: () => answer(step, pickOne(flow.answers, step, choice.id)[step.id]) },
        h('span', { class: 'welcome-choice-head' }, bars(strength(choice, i)), h('span', { class: 'welcome-choice-title' }, choice.label.replace(' (the default)', '')), fresh === choice.id && h('span', { class: 'tag' }, 'default'), h('span', { class: 'welcome-radio', 'aria-hidden': 'true' }, current === choice.id && icon('check', 14))),
        h('span', { class: 'welcome-choice-line' }, choice.line),
        choice.example && h('span', { class: 'welcome-choice-example' }, icon('chat', 14), h('span', {}, choice.example)),
      ),
    ),
  )
}

function characterForm(step) {
  const presets = flow.answers.character.presets
  const { characters, addOns } = splitPresets(presets, step.choices)
  const picked = characters[0] ?? ''
  const freshChar = splitPresets(flow.data.defaults.character.presets, step.choices).characters[0] ?? ''
  const set = (list) => answer(step, { presets: list })
  const characterChoices = [{ id: '', label: 'Plain', line: 'The assistant as it comes: no preset. Its character grows from what you tell it.' }, ...step.choices.filter((c) => c.group !== 'add-on')]
  const card = (choice) =>
    h(
      'button',
      { type: 'button', role: 'radio', class: ['welcome-choice', 'welcome-preset', picked === choice.id && 'is-picked'], 'aria-checked': String(picked === choice.id), onclick: () => set(pickCharacter(presets, choice.id, step.choices)) },
      h('span', { class: 'welcome-choice-head' }, h('span', { class: 'welcome-choice-title' }, choice.label), freshChar === choice.id && h('span', { class: 'tag' }, 'default'), h('span', { class: 'welcome-radio', 'aria-hidden': 'true' }, picked === choice.id && icon('check', 14))),
      h('span', { class: 'welcome-choice-line' }, choice.line),
    )
  const extras = step.choices.filter((c) => c.group === 'add-on')
  return h(
    'div',
    { class: 'welcome-characters' },
    h('div', { class: 'welcome-grid', role: 'radiogroup', 'aria-label': 'Character' }, characterChoices.map(card)),
    extras.length
      ? h(
          'div',
          { class: 'welcome-addons' },
          h('h2', { class: 'welcome-sub-title' }, 'Small ones to add'),
          h('div', { class: 'welcome-addon-list' }, extras.map((c) => h('button', { type: 'button', class: ['welcome-addon', addOns.includes(c.id) && 'is-picked'], 'aria-pressed': String(addOns.includes(c.id)), onclick: () => set(toggleAddOn(presets, c.id)) }, h('span', { class: 'welcome-addon-box', 'aria-hidden': 'true' }, addOns.includes(c.id) && icon('check', 13)), h('span', { class: 'welcome-addon-text' }, h('span', { class: 'welcome-addon-name' }, c.label), h('span', { class: 'welcome-addon-line' }, c.line))))),
        )
      : null,
  )
}

function tableForm(step) {
  const actions = flow.answers.actions
  const count = tally(actions)
  const total = step.kinds.length
  const level = flow.steps.find((s) => s.id === 'power')?.choices.find((c) => c.id === flow.answers.power.level)
  const summary = h(
    'div',
    { class: 'welcome-tally' },
    h('div', { class: 'welcome-tally-bar', 'aria-hidden': 'true' }, PICKS.map((p) => count[p.id] && h('span', { class: `welcome-tally-part tally-kind-${p.id}`, style: { flex: String(count[p.id]) } }))),
    h('p', { class: 'welcome-tally-words' }, PICKS.map((p) => h('span', { class: 'welcome-tally-item' }, h('span', { class: `welcome-tally-dot tally-kind-${p.id}`, 'aria-hidden': 'true' }), `${p.label}: ${count[p.id]} of ${total}`))),
    level && h('p', { class: 'hint' }, `Preselected from "${level.label.replace(' (the default)', '')}". A choice the level holds is closed: pick a lower level on the step before to open it.`),
  )
  const rows = step.kinds.map((kind) => {
    const pick = actions[kind.id]
    const levelPick = flow.levelActions[kind.id]
    return h(
      'div',
      { class: ['welcome-kind', pick !== levelPick && 'is-changed'], role: 'group', 'aria-label': kind.label },
      h('div', { class: 'welcome-kind-text' }, h('p', { class: 'welcome-kind-name' }, kind.label), h('p', { class: 'welcome-kind-covers' }, kind.covers)),
      h(
        'div',
        { class: 'welcome-picks', role: 'radiogroup', 'aria-label': kind.label },
        PICKS.map((p) => {
          const blocked = pickBlocked(kind, p.id, levelPick)
          if (blocked && !kind.lines?.[p.id]) return null
          return h('button', { type: 'button', role: 'radio', class: ['welcome-pick', `pick-kind-${p.id}`], 'aria-checked': String(pick === p.id), disabled: !!blocked, title: blocked || kind.lines[p.id], onclick: () => {
            const next = setPick(flow.answers, flow.touched, kind.id, p.id)
            flow.answers = next.answers
            flow.touched = next.touched
            draw()
          } }, icon(p.icon, 15), h('span', {}, p.label))
        }),
      ),
      h('p', { class: 'welcome-kind-line' }, kind.lines[pick] ?? ''),
    )
  })
  return h('div', { class: 'welcome-table' }, summary, h('div', { class: 'welcome-kinds' }, rows))
}

function reviewForm() {
  const plan = flow.plan
  if (!plan) return h('p', { class: 'hint' }, 'Reading everything…')
  const jump = (stepId) => move(flow.steps.findIndex((s) => s.id === stepId) + 1)
  const differs = plan.review.filter((r) => r.differs).length
  return h(
    'div',
    { class: 'welcome-review' },
    h('p', { class: 'welcome-review-sum' }, icon(plan.same ? 'check' : 'edit', 16), h('span', {}, plan.same ? 'Nothing would change: this home already answers all of this.' : `${differs ? `${differs} answer${differs === 1 ? '' : 's'} differ${differs === 1 ? 's' : ''} from a new assistant.` : 'Everything as a new assistant comes.'} Saving writes ${plan.files.map((f) => f.file).join(' and ') || 'nothing'}.`)),
    plan.problems?.length ? h('div', { class: 'welcome-alert is-danger', role: 'alert' }, icon('warn', 18), h('div', {}, h('p', { class: 'welcome-alert-title' }, 'This cannot be saved yet'), h('ul', {}, plan.problems.map((p) => h('li', {}, p))))) : null,
    plan.notes?.length ? h('div', { class: 'welcome-alert' }, icon('info', 18), h('ul', {}, plan.notes.map((n) => h('li', {}, n)))) : null,
    h(
      'ol',
      { class: 'welcome-review-list' },
      plan.review.map((item) =>
        h(
          'li',
          { class: ['welcome-review-item', item.differs && 'is-different'] },
          h('div', { class: 'welcome-review-head' }, h('span', { class: 'welcome-review-label' }, item.label), item.changed ? h('span', { class: 'tag tag-accent' }, 'changes now') : item.differs ? h('span', { class: 'tag' }, 'not the default') : null, button('Change', () => jump(item.step), { kind: 'quiet', small: true, class: 'btn btn-quiet btn-small welcome-review-edit', title: `Back to ${item.label}` })),
          item.step === 'actions' ? actionsLines(item.lines) : h('div', { class: 'welcome-review-lines' }, item.lines.map((l) => h('p', {}, l))),
        ),
      ),
    ),
    plan.files?.length
      ? h('details', { class: 'welcome-files' }, h('summary', {}, 'What will be written, setting by setting'), plan.files.map((f) => h('div', { class: 'welcome-file' }, h('p', { class: 'welcome-file-name' }, icon('file', 15), h('span', {}, f.file)), h('p', { class: 'welcome-file-changes' }, f.changes.join(', ')))))
      : null,
  )
}

/** The actions on the review as a compact grid: each kind with the mark of its choice. */
function actionsLines(lines) {
  const words = { 'does it': 'do', 'asks you first': 'ask', never: 'never' }
  return h(
    'ul',
    { class: 'welcome-review-kinds' },
    lines.map((line) => {
      const m = /^(.*): (does it|asks you first|never)( \(changed\))?\.$/.exec(line)
      const pick = m ? words[m[2]] : ''
      const p = PICKS.find((x) => x.id === pick)
      return h('li', { class: ['welcome-review-kind', `tally-text-${pick || 'none'}`, m?.[3] && 'is-changed'] }, p && icon(p.icon, 14), h('span', {}, m ? m[1] : line), m && h('span', { class: 'welcome-review-pick' }, m[2]))
    }),
  )
}

function savedScreen() {
  const level = flow.steps.find((s) => s.id === 'power')?.choices.find((c) => c.id === flow.answers.power.level)
  const first = !flow.data.done
  return h(
    'div',
    { class: 'welcome-body welcome-body-centered' },
    h(
      'div',
      { class: 'welcome-page welcome-done' },
      h('div', { class: 'welcome-hero is-done', 'aria-hidden': 'true' }, icon('check', 34)),
      h('h1', { class: 'welcome-title', tabindex: -1 }, flow.saved.same ? 'All set. Nothing needed changing.' : 'Saved. It is yours now.'),
      h('p', { class: 'welcome-lead' }, `${level?.label.replace(' (the default)', '') ?? ''}. ${first ? `Say hello in Chat: ${flow.answers.who.name} asks you up to three questions, to learn who you are and what you want help with.` : 'It works this way from its next turn.'}`),
      h('p', { class: 'hint' }, 'Change any of it under Make it yours: Power, Character and How it talks, or run Set up again.'),
      h('div', { class: 'welcome-done-actions' }, first && button('Say hello in Chat', () => {
        close(false)
        go('chat')
        requestAnimationFrame(() => document.querySelector('.composer-input')?.focus())
      }, { kind: 'primary', icon: 'chat' }), button(first ? 'Look around first' : 'Close', () => close(false), { kind: first ? 'soft' : 'primary' })),
    ),
  )
}

// --- when it opens --------------------------------------------------------------------------------

let cameFrom = null

window.addEventListener('hashchange', (e) => {
  if (route()[0] !== 'welcome') return
  const before = new URL(e.oldURL).hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  cameFrom = before.length && before[0] !== 'welcome' ? before : null
  openWelcome({ byHand: true })
})
on('ready', () => route()[0] === 'welcome' && openWelcome({ byHand: true }))
on('state', (snap) => {
  if (shouldOpen(snap, { opened, putOff: putOff() }) && route()[0] !== 'welcome') openWelcome()
  // The first chat turn marks the home as onboarded: a Welcome that was put off stays put off.
  if (!state.snap?.parts?.onboarding?.needed) opened = true
})
