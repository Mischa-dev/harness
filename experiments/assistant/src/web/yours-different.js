// "What is different": everything in which this assistant differs from a fresh one, grouped
// (settings, prompts, rules, words, character), each line saying who decided it (you, a
// preset by name, a mode, the local file, the environment) and leading to where it is edited.
// A bar at the top shows at a glance how much comes from where; tapping a part of it (or its
// legend) shows only those lines.
//
// GET /api/differences answers; yours.js groupDifferences() turns it into the groups and the
// tally, and says where each line is edited.

import { block, button, empty, h, icon, put, unavailable } from './dom.js'
import { plural } from './format.js'
import { on, optional } from './state.js'
import { go, sourceTag } from './ui.js'
import { groupDifferences } from './yours.js'

let box
let visible = () => false
let found = null
/** Show only what one kind of source decided ('' for all). */
let only = ''

async function load() {
  found = await optional('/api/differences')
  render()
}

/** Where to change something that was not set here: said instead of a link. */
const NOT_HERE = { local: 'Set in config.local.json on this machine.', environment: 'Set in ASSISTANT_CONFIG when it was started.', other: '' }

function line(item) {
  const action = item.place ? button(item.source.kind === 'you' ? 'Edit' : item.source.kind === 'preset' ? 'The preset' : 'The mode', () => go(...item.place), { small: true, kind: 'quiet', icon: 'right' }) : null
  return h(
    'li',
    { class: 'differ-row' },
    h(
      'div',
      { class: 'differ-row-main' },
      h('span', { class: item.mono ? 'differ-row-title is-mono' : 'differ-row-title' }, item.title),
      item.code && item.code !== item.title && h('code', { class: 'field-key' }, item.code),
      h('span', { class: 'differ-row-values' }, item.was !== undefined && item.was !== item.now ? [h('span', { class: 'delta-before' }, item.was), h('span', { class: 'delta-arrow', 'aria-hidden': 'true' }, '→')] : null, h('span', { class: 'delta-after' }, item.now)),
      !item.place && NOT_HERE[item.source.kind] && h('span', { class: 'hint' }, NOT_HERE[item.source.kind]),
    ),
    h('div', { class: 'differ-row-side' }, sourceTag(item.source), action),
  )
}

/** One bar, a part per kind of source, as wide as its share. The words beside it carry the same numbers. */
function sourceBar(sources, total) {
  const pick = (kind) => {
    only = only === kind ? '' : kind
    render()
  }
  return h(
    'div',
    { class: 'source-summary' },
    h('div', { class: 'source-bar', role: 'img', 'aria-label': sources.map((s) => `${s.label}: ${s.count}`).join(', ') }, sources.map((s) => h('button', { type: 'button', class: `source-part source-${s.kind}`, style: { 'flex-grow': String(s.count) }, title: `${s.label}: ${s.count}`, 'aria-pressed': String(only === s.kind), tabindex: -1, onclick: () => pick(s.kind) }))),
    h('div', { class: 'source-legend' }, sources.map((s) => h('button', { type: 'button', class: 'source-key', 'aria-pressed': String(only === s.kind), onclick: () => pick(s.kind) }, h('span', { class: `source-dot source-${s.kind}`, 'aria-hidden': 'true' }), h('span', {}, s.label), h('strong', {}, String(s.count)))), only && button('Show all', () => pick(''), { small: true, kind: 'quiet' })),
    h('p', { class: 'hint' }, `${plural(total, 'thing')} differ from a fresh assistant. Tap a colour to see only those.`),
  )
}

function render() {
  if (!box) return
  if (!found) return put(box, h('p', { class: 'hint' }, 'Loading'))
  if (found.missing) return put(box, unavailable('This overview is', 'It lists everything in which this assistant differs from a fresh one, and who decided each. Your settings, prompts and rules are still in their own views. Everything else works as usual.'))
  if (found.error) return put(box, empty('It could not be worked out.', found.error, button('Try again', load, { small: true })))
  const { groups, total, sources } = groupDifferences(found.data)
  if (!total) return put(box, empty('This assistant is exactly as it ships.', 'Nothing you set, no preset and no mode changes anything yet. Pick a character, switch on a mode or change how it talks, and each change is listed here with who made it.', button('Pick a character', () => go('yours', 'character'), { small: true, kind: 'primary' })))
  if (only && !sources.some((s) => s.kind === only)) only = ''
  const shown = groups.map((g) => ({ ...g, items: only ? g.items.filter((i) => i.source.kind === only) : g.items })).filter((g) => g.items.length)
  put(
    box,
    h('p', { class: 'lead' }, 'Everything in which it differs from a fresh assistant, and who decided each. Where two layers say something about the same thing, the one shown is the one in force.'),
    sourceBar(sources, total),
    shown.map((g) => block(g.label, h('ul', { class: 'differ-rows' }, g.items.map(line)), h('span', { class: 'count count-quiet' }, String(g.items.length)), `differs-${g.id}`)),
    h('p', { class: 'hint differ-foot' }, icon('info', 14), ' A preset or a mode is changed by choosing others, under Character and Modes. What you set yourself is edited where it lives.'),
  )
}

export default {
  id: 'different',
  label: 'What is different',
  about: 'Everything that differs from a fresh assistant, and who decided it',
  init(el, context) {
    box = el
    visible = context.visible
    on('changed', (what) => ['config', 'modes', 'words', 'presets'].includes(what) && visible() && load())
  },
  show() {
    render()
    load()
  },
}
