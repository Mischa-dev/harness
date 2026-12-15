// "Power": how much it does by itself, picked in one tap. Four levels: full power (what a new
// home has), full power without the outside-text guard, careful, and locked down, each with a
// sentence on what it means. Built on what exists: the presets route (PUT /api/presets puts the
// careful or locked-down preset in the list or takes it out) and the rules route (PUT
// /api/policy sets the rules mode and the guard). What picking a level writes is worked out in
// power.js, which is tested.
//
// This file also keeps `power` current (the level in force), for the mark in the top bar and
// the dial on Now: it reads the rules again when the state says the mode or the presets moved,
// and when the settings changed. Listen with on('power', fn).

import { button, h, icon, put } from './dom.js'
import { equal } from './schema.js'
import { api, emit, on, optional, state } from './state.js'
import { act, confirmButton, go, toast } from './ui.js'
import { bringsCareful, guardOff, guardSetting, levelOf, LEVELS, planPower, powerLevel } from './power.js'

/** What is known right now: the level in force, the guard setting, the rules and the presets answers. */
export const power = { level: null, guard: null, rules: null, presets: null }

let box
let visible = () => false
let loading = null

export function loadPower() {
  loading ??= (async () => {
    const [rules, presets] = await Promise.all([optional('/api/policy'), optional('/api/presets')])
    if (!rules.data) return
    const list = presets.data?.presets ?? []
    const inUse = presets.data ? list.filter((p) => p.inUse).map((p) => p.name) : (state.snap?.presets ?? [])
    power.rules = rules.data
    power.presets = presets.data ?? null
    power.guard = guardSetting(rules.data.schema)
    power.level = powerLevel({ policy: rules.data.effective, inUse, guard: power.guard })
    emit('power', power.level)
    if (visible()) draw()
  })().finally(() => {
    loading = null
  })
  return loading
}

/** The home's own list of presets (what config.json names), as the presets route says, or the state. */
const homeList = () => power.presets?.inUse ?? state.snap?.presets ?? []

async function pick(level) {
  const rules = power.rules
  if (!rules) return
  const installed = (power.presets?.presets ?? []).map((p) => p.name)
  const extendsOf = Object.fromEntries((power.presets?.presets ?? []).map((p) => [p.name, p.extends ?? []]))
  const before = homeList()
  const plan = planPower(level, { file: rules.file, defaults: rules.defaults, presets: before, installed, guard: power.guard, extendsOf })
  // The presets first: the server checks the list, and a refusal leaves the rules as they were.
  if (!equal(plan.presets, before)) {
    const done = await api('/api/presets', { method: 'PUT', body: { presets: plan.presets } })
    if (done?.ok === false) return toast(`Nothing was changed. ${(done.problems ?? []).join(' ')}`, 'error', 'power')
  }
  if (!equal(plan.file, rules.file)) {
    const done = await api('/api/policy', { method: 'PUT', body: { file: plan.file } })
    if (done?.saved === false) return toast(`The rules were not saved. ${(done.problems ?? []).join(' ')}`, 'error', 'power')
  }
  await loadPower()
  const name = state.snap?.name ?? 'It'
  toast(power.level === level ? `${levelOf(level).label}: in force now.` : `Saved, but ${name} is still ${levelOf(power.level).label.toLowerCase()}. Something else decides it: see below.`, power.level === level ? 'ok' : 'error', 'power')
}

/** Why a level cannot be picked in this version, or '' when it can. */
function missing(level) {
  const installed = power.presets ? power.presets.presets.map((p) => p.name) : null
  if (level === 'open' && !power.guard) return 'This version has no switch for the outside-text guard.'
  if (level === 'locked' && !installed?.includes('locked-down')) return 'This version has no locked-down preset.'
  return ''
}

function choice(l) {
  const current = power.level === l.id
  const why = missing(l.id)
  const use = l.id === 'open' ? confirmButton('Switch the guard off', 'Yes, switch it off', () => pick(l.id), { kind: 'soft', small: false, icon: 'warn' }) : button(`Use ${l.short.toLowerCase()}`, (e) => act(e.currentTarget, () => pick(l.id)), { kind: l.id === 'full' ? 'primary' : 'plain' })
  return h(
    'article',
    { class: ['power', `power-level-${l.id}`, current && 'is-current'], 'aria-current': current ? 'true' : undefined, 'aria-label': l.label },
    h('header', { class: 'power-head' }, h('h3', { class: 'power-title' }, l.label), current && h('span', { class: 'tag tag-ok' }, 'In force'), l.id === 'full' && h('span', { class: 'tag' }, 'what a new home has')),
    h('p', { class: 'power-says' }, l.says),
    !current && h('div', { class: 'power-actions' }, why ? h('p', { class: 'hint' }, why) : use),
  )
}

function draw() {
  if (!box) return
  if (!power.rules) return put(box, h('p', { class: 'hint' }, 'Loading'))
  const effective = power.rules.effective ?? {}
  const kept = power.level === 'careful' || power.level === 'locked' ? bringsCareful(homeList(), Object.fromEntries((power.presets?.presets ?? []).map((p) => [p.name, p.extends ?? []]))) : []
  const modeMakes = (state.snap?.modes ?? []).length && power.level !== 'full' ? h('p', { class: 'hint' }, 'A mode that is on can bring its own rules too. While it is on, they lie over what you pick here.') : null
  put(
    box,
    h('p', { class: 'lead' }, 'How much it does by itself. Whatever it does without asking shows first thing on Now, under What it did, with Undo where a change can be undone. The level in force is marked in the top bar whenever it is not full power.'),
    h('div', { class: 'power-list', role: 'list' }, LEVELS.map((l) => h('div', { role: 'listitem' }, choice(l)))),
    kept.length > 0 && h('p', { class: 'card-warn power-kept', role: 'note' }, icon('warn', 16), h('span', {}, `${kept.join(', ')} ${kept.length === 1 ? 'brings' : 'bring'} the careful rules with ${kept.length === 1 ? 'it' : 'them'}, so it stays careful while ${kept.length === 1 ? 'that preset is' : 'they are'} in use. Take ${kept.length === 1 ? 'it' : 'them'} out under Character to go further.`)),
    modeMakes,
    h(
      'section',
      { class: 'block power-now' },
      h('div', { class: 'block-head' }, h('h2', {}, 'In force right now')),
      h(
        'dl',
        { class: 'facts' },
        h('div', { class: 'fact' }, h('dt', {}, 'Rules mode'), h('dd', {}, effective.mode ?? 'unknown')),
        h('div', { class: 'fact' }, h('dt', {}, 'Outside-text guard'), h('dd', {}, !power.guard ? 'always on in this version' : guardOff(effective, power.guard) ? 'off' : 'on')),
        h('div', { class: 'fact' }, h('dt', {}, 'Presets'), h('dd', {}, homeList().length ? homeList().join(', ') : 'none')),
      ),
      h('div', { class: 'power-links' }, button('Every rule', () => go('settings', 'rules'), { small: true, kind: 'soft', icon: 'settings' }), button('Presets', () => go('yours', 'character'), { small: true, kind: 'soft', icon: 'layers' })),
    ),
  )
}

// The level follows the state: read the rules again when the mode, the presets or the modes that are on moved.
let lastKey = ''
on('state', (snap) => {
  const key = JSON.stringify([snap.mode, snap.presets, snap.modes])
  if (key === lastKey) return
  lastKey = key
  loadPower()
})
on('changed', (what) => what === 'config' && loadPower())

export default {
  id: 'power',
  label: 'Power',
  about: 'How much it does by itself: full power, without the outside-text guard, careful, or locked down',
  init(el, context) {
    box = el
    visible = context.visible
  },
  show() {
    draw()
    loadPower()
  },
  places: () => LEVELS.map((l) => ({ kind: 'Power', label: l.label, hint: l.says, path: ['yours', 'power'] })),
}
