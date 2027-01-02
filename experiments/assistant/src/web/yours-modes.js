// "Modes": named ways of behaving that are switched on for a while ("focus", "night",
// "holiday"). Each mode is a card: what it is for, whether it is on and until when, its
// schedule in words, and what it changes. One tap switches it on, with three quick choices
// (an hour, until tonight, until you switch it off), or off.
//
// The list comes from GET /api/modes (modes.js keeps it, because the top bar and the Now view
// show the modes that are on as well). A mode is an entry under "modes" in the settings, or
// comes with a preset; the empty state says so and leads to both.

import { block, button, empty, h, icon, put, unavailable } from './dom.js'
import { loadModes, modes, switchMode, untilText } from './modes.js'
import { now, on, state, tz } from './state.js'
import { go, toast } from './ui.js'
import { changeGroups, modeLine, quickChoices, scheduleWords } from './yours.js'

let box
let visible = () => false
let wanted = ''

async function flip(control, mode, turnOn, minutes) {
  control.disabled = true
  try {
    const result = await switchMode(mode.name, turnOn, minutes)
    toast(result?.text || (turnOn ? `${mode.name} is on.` : `${mode.name} is off.`), result?.ok === false ? 'error' : 'ok', `mode:${mode.name}`)
  } catch (e) {
    toast(e.message || 'That did not work. Try again.', 'error', `mode:${mode.name}`)
  } finally {
    if (control.isConnected) control.disabled = false
  }
}

/** The three ways to switch a mode on, as one row of buttons. On a mode that is on, the same row changes when it ends. */
function quickRow(mode) {
  const choices = quickChoices(now(), tz())
  return h(
    'div',
    { class: 'mode-quick', role: 'group', 'aria-label': mode.on ? `Change when ${mode.name} ends` : `Switch ${mode.name} on` },
    choices.map((c) => button(c.label, (e) => flip(e.currentTarget, mode, true, c.minutes ?? undefined), { kind: !mode.on && c.id === 'hour' ? 'primary' : 'plain', small: true, title: `${mode.on ? 'Keep it on' : 'Switch it on'} ${c.says}` })),
  )
}

function modeCard(mode) {
  const groups = changeGroups({ settings: mode.settings })
  const schedule = scheduleWords(mode.when)
  const until = untilText(mode.until)
  return h(
    'article',
    { class: ['mode', mode.on && 'is-on'], data: { mode: mode.name }, 'aria-label': `Mode ${mode.name}` },
    h('header', { class: 'mode-head' }, h('span', { class: 'mode-mark', 'aria-hidden': 'true' }, icon(mode.on ? 'bolt' : 'clock', 18)), h('h3', { class: 'mode-name' }, mode.name), h('span', { class: mode.on ? 'tag tag-warn' : 'tag' }, mode.on ? 'on' : 'off')),
    h('p', { class: 'mode-desc' }, mode.description || 'No description. Add one under "modes" in the settings.'),
    mode.on && h('p', { class: 'mode-state' }, modeLine(mode, until)),
    (schedule || mode.next) && h('p', { class: 'mode-when' }, icon('clock', 15), h('span', {}, schedule ? `On by itself ${schedule}.` : '', !mode.on && mode.next ? ` Next: ${untilText(mode.next)}.` : '')),
    h(
      'dl',
      { class: 'preset-changes' },
      mode.presets?.length > 0 && [h('dt', {}, 'Presets'), h('dd', {}, h('ul', { class: 'change-lines' }, mode.presets.map((name) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => go('yours', 'character', name) }, name)))))],
      groups.map((g) => [h('dt', {}, g.label), h('dd', {}, h('ul', { class: 'change-lines' }, g.lines.map((l) => h('li', {}, l.path ? h('button', { type: 'button', class: 'link', title: `Open ${l.path} in the settings`, onclick: () => go('settings', 'config', l.path) }, l.text) : l.text))))]),
    ),
    !mode.presets?.length && !groups.length && h('p', { class: 'hint' }, 'It changes nothing yet. Give it settings or presets under "modes" in the settings.'),
    h('div', { class: 'mode-actions' }, mode.on ? [button('Switch off', (e) => flip(e.currentTarget, mode, false), { kind: 'primary', small: true, icon: 'stop' }), h('span', { class: 'mode-or' }, 'or keep it on'), quickRow(mode)] : quickRow(mode)),
  )
}

function render() {
  if (!box) return
  if (modes.missing) return put(box, unavailable('Modes are', 'A mode is a way of behaving you switch on for a while, such as "focus" or "night". This version has no modes to switch. Everything else works as usual.'))
  if (modes.error && !modes.list) return put(box, empty('The modes could not be loaded.', modes.error, button('Try again', loadModes, { small: true })))
  if (!modes.list) return put(box, h('p', { class: 'hint' }, 'Loading'))
  const list = modes.list
  const onNow = list.filter((m) => m.on)
  put(
    box,
    h('p', { class: 'lead' }, 'A mode lies over everything else while it is on: your settings, your presets, your prompts. The modes that are on show in the top bar on every view, so you always know why it behaves differently.'),
    onNow.length > 0 && block('On now', h('div', { class: 'mode-grid' }, onNow.map(modeCard)), null, 'modes-on'),
    list.length ? block(onNow.length ? 'The others' : 'Your modes', list.filter((m) => !m.on).length ? h('div', { class: 'mode-grid' }, list.filter((m) => !m.on).map(modeCard)) : h('p', { class: 'hint' }, 'Every mode is on.'), button('Add one', () => go('settings', 'config', 'modes'), { small: true, kind: 'quiet', icon: 'plus' })) : empty('No modes yet.', 'A mode is an entry under "modes" in the settings, with a description, the settings and presets it brings, and if you like a time of day it switches itself on. The preset everyday-modes brings three: focus, holiday and night.', h('div', { class: 'chips-row' }, button('Add one in the settings', () => go('settings', 'config', 'modes'), { small: true, kind: 'primary' }), button('See the presets', () => go('yours', 'character', 'everyday-modes'), { small: true }))),
  )
  if (wanted) {
    const el = box.querySelector(`[data-mode="${CSS.escape(wanted)}"]`)
    wanted = ''
    if (el) {
      el.classList.add('is-wanted')
      setTimeout(() => el.classList.remove('is-wanted'), 2400)
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }))
    }
  }
}

export default {
  id: 'modes',
  label: 'Modes',
  about: 'Ways of behaving you switch on for a while',
  /** How many are on: worth a number on the tab, because they change how it behaves right now. */
  count: () => (state.snap?.modes ?? modes.list?.filter((m) => m.on) ?? []).length,
  init(el, context) {
    box = el
    visible = context.visible
    on('modes', () => visible() && render())
  },
  show(item) {
    wanted = item
    render()
    loadModes()
  },
  places: async () => {
    if (!modes.list && !modes.missing) await loadModes()
    return (modes.list ?? []).map((m) => ({ kind: 'Mode', label: m.name, hint: `${m.on ? 'On now. ' : ''}${m.description ?? ''}`, path: ['yours', 'modes', m.name] }))
  },
}
