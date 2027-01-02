// "Make it yours": the place where a person turns this assistant into their own. Seven tabs,
// each in its own file:
//
//   Power              yours-power.js       how much it does by itself: full power, with the outside-text guard, careful, locked down
//   Character          yours-character.js   presets: the gallery, the stack in use, the before and after list
//   Modes              yours-modes.js       ways of behaving that are switched on for a while
//   How it talks       yours-talk.js        language, length, tone: the style settings as one-tap choices
//   Words              yours-words.js       every sentence its own code says, editable in place
//   Proposals          yours-tuning.js      changes it proposes to itself, and the change log with Undo
//   What is different  yours-different.js   everything in which it differs from a fresh one, and who decided
//
// Each tab draws from one route of an optional part. Where this version has no such route, the
// tab says so calmly and the rest of the page goes on. The thinking (stacks, before and after,
// wording) is in yours.js, which has no browser code and is tested.
//
// A tab is { id, label, init(box, { visible }), show(item), count?(), places?() }. To add one:
// write yours-<name>.js in that shape and add it to TABS.

import { button, h, put, tabs } from './dom.js'
import { on } from './state.js'
import { go } from './ui.js'
import character from './yours-character.js'
import different from './yours-different.js'
import modesTab from './yours-modes.js'
import powerTab from './yours-power.js'
import talk from './yours-talk.js'
import tuning from './yours-tuning.js'
import wordsTab from './yours-words.js'

const TABS = [powerTab, character, modesTab, talk, wordsTab, tuning, different]

let root, tabsBox
let tab = TABS[0].id
const boxes = new Map()
let tabsSig = ''

/** The row of tabs is built again only when a count changed, so a tap never lands on a tab that is being replaced. */
function drawTabs(force) {
  const items = TABS.map((t) => ({ id: t.id, label: t.label, count: t.count?.() || 0 }))
  const sig = JSON.stringify([tab, items])
  if (!force && sig === tabsSig) return
  tabsSig = sig
  put(tabsBox, tabs(items, tab, (id) => go('yours', id), 'Make it yours'))
}

export default {
  id: 'yours',
  label: 'Make it yours',
  icon: 'yours',
  /** Proposals that wait for an answer. Quiet: a proposal is an offer, and it is also a card under Now. */
  badge: () => tuning.count(),
  quietBadge: true,
  init(el) {
    root = el
    tabsBox = h('div', {})
    const body = h('div', { class: 'tab-body', role: 'tabpanel' })
    // Set up again: the onboarding's questions once more, starting from this home's answers (welcome.js).
    const again = button('Set up again', () => go('welcome'), { kind: 'soft', small: true, icon: 'refresh', title: 'Walk through the first questions again: power, what it may do alone, messages and more' })
    put(el, h('div', { class: 'yours-head' }, h('h1', { class: 'view-title' }, 'Make it yours'), again), h('p', { class: 'lead' }, 'Everything that decides how it behaves towards you: how much it does by itself, its character, the modes you switch on, how it talks, and what it has changed about itself. Nothing here is fixed.'), tabsBox, body)
    for (const t of TABS) {
      const box = h('div', { class: `yours-tab yours-${t.id}`, hidden: true })
      boxes.set(t.id, box)
      body.append(box)
      t.init(box, { visible: () => !root.hidden && tab === t.id, redrawTabs: () => drawTabs() })
    }
    // A count on a tab (open proposals) follows the state.
    on('state', () => !root.hidden && drawTabs())
  },
  show([sub, item]) {
    if (sub && TABS.some((t) => t.id === sub)) tab = sub
    for (const [id, box] of boxes) box.hidden = id !== tab
    drawTabs()
    TABS.find((t) => t.id === tab).show(item ?? '')
  },
  /** The tabs, for Jump to. What is inside them (each preset, mode, sentence, proposal) needs requests: morePlaces() below. */
  places: () => TABS.map((t) => ({ label: `Make it yours: ${t.label}`, hint: t.about, path: ['yours', t.id] })),
}

/** Every preset, mode, style setting, sentence and proposal as a place to jump to. Each tab answers for itself; one that cannot leaves nothing. */
export async function morePlaces() {
  const found = await Promise.all(TABS.map((t) => Promise.resolve(t.places?.() ?? []).catch(() => [])))
  return found.flat()
}
