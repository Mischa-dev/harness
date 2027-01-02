// "Connections": the owner's real tools, one card each (GET /api/connections), grouped as
// calendar and mail, files and notes, work, home, reading. A card says what the connection gives
// the assistant, where it stands (connected, needs a key, not set up), what is still missing,
// and how to set it up by hand. Test runs one real request to the service, and only when pressed
// (POST /api/connections/:id/test). Connecting is done in Welcome, step "Connect your things".
// The grouping and the words are in connections.js; docs/connections.md is the guide.

import { button, empty, h, icon, put, segmented } from './dom.js'
import { groupCards, needsSomething, setupLines, standingLine, summaryLine, toneOf } from './connections.js'
import { api, has, on } from './state.js'
import { act, go, toast } from './ui.js'

let root, body
let data = null
let filter = 'all'
/** The answer of the last test of each card, kept while the page is open. */
const tested = new Map()
/** Cards opened to show how to set them up. */
const opened = new Set()

async function load() {
  try {
    data = await api('/api/connections')
  } catch (e) {
    data = { error: e.message, connections: [] }
  }
  draw()
}

async function test(card, control) {
  await act(control, async () => {
    const got = await api(`/api/connections/${encodeURIComponent(card.id)}/test`, { method: 'POST', body: {} })
    tested.set(card.id, got)
    const at = data.connections.findIndex((c) => c.id === card.id)
    if (at >= 0 && got.status) data.connections[at] = { ...data.connections[at], ...got.status }
    toast(got.ok ? `${card.name}: it works.` : `${card.name}: not yet.`, got.ok ? 'ok' : 'error', 'connections')
    draw()
  })
}

const command = (line) => (data?.keysSet ? data.keysSet.replace('keys set NAME', line) : line)

function card(c) {
  const lines = setupLines(c, command)
  const result = tested.get(c.id)
  const open = opened.has(c.id) || needsSomething(c.status)
  const list = (items, cls = 'conn-list') => (items.length ? h('ul', { class: cls }, items.map((line) => h('li', {}, line))) : null)
  const toggle = () => {
    if (opened.has(c.id)) opened.delete(c.id)
    else opened.add(c.id)
    draw()
  }
  return h(
    'article',
    { class: ['conn-card', `is-${c.status}`], 'aria-label': c.name, data: { id: c.id } },
    h('div', { class: 'conn-head' }, h('h3', { class: 'conn-name' }, c.name), h('span', { class: `tag tag-${toneOf(c.status)}` }, c.words)),
    h('p', { class: 'conn-gives' }, c.gives),
    standingLine(c) && h('p', { class: 'conn-detail hint' }, standingLine(c)),
    lines.missing.length ? h('div', { class: 'conn-missing', role: 'note' }, icon('warn', 16), list(lines.missing)) : null,
    result && h('p', { class: ['conn-result', result.ok ? 'is-ok' : 'is-bad'], role: 'status' }, icon(result.ok ? 'check' : 'warn', 16), h('span', {}, result.text)),
    h(
      'div',
      { class: 'control-row conn-actions' },
      c.status !== 'not-set-up' ? button('Test', (e) => test(c, e.currentTarget), { small: true, icon: 'refresh', title: `Try ${c.name} now: one real request` }) : c.onboarding === 'connect' ? button('Connect', () => go('welcome'), { small: true, kind: 'soft', icon: 'link' }) : null,
      button(open ? 'Hide the setup' : 'How to set it up', toggle, { small: true, kind: 'quiet', 'aria-expanded': String(open) }),
    ),
    open &&
      h(
        'div',
        { class: 'conn-setup' },
        list(lines.steps, 'conn-list conn-steps'),
        lines.keys.length ? [h('p', { class: 'conn-sub' }, 'Keys'), list(lines.keys)] : null,
        c.needs?.signIn ? h('p', { class: 'hint' }, `Sign-in: ${c.needs.signIn}`) : null,
        c.limits?.length ? [h('p', { class: 'conn-sub' }, 'Good to know'), list(c.limits)] : null,
        h('p', { class: 'hint conn-checked' }, c.checked),
      ),
  )
}

function draw() {
  if (!root || root.hidden) return
  if (!data) return put(body, h('p', { class: 'hint' }, 'Loading'))
  if (data.error) return put(body, empty('The connections could not be loaded.', data.error, button('Try again', load, { small: true })))
  const groups = groupCards(data.connections, filter)
  put(
    body,
    h('p', { class: 'lead' }, 'Your own tools, connected to it: each one gives it more to work with. Keys are never typed here; each card says the command that stores one on this machine.'),
    h(
      'div',
      { class: 'conn-bar' },
      h('p', { class: 'conn-summary' }, summaryLine(data.connections)),
      segmented([{ value: 'all', label: 'All' }, { value: 'set-up', label: 'Set up' }, { value: 'not-set-up', label: 'Not set up' }], filter, (v) => {
        filter = v
        draw()
      }, 'Which connections'),
    ),
    groups.length ? groups.map((g) => h('section', { class: 'conn-group' }, h('h2', { class: 'conn-group-name' }, g.group), h('div', { class: 'conn-grid' }, g.cards.map(card)))) : empty(filter === 'set-up' ? 'Nothing is set up yet.' : 'Everything is set up.', filter === 'set-up' ? 'Connect your things in Welcome, or by hand with each card\'s steps.' : null),
  )
}

export default {
  id: 'connections',
  label: 'Connections',
  icon: 'link',
  when: () => has('GET', '/api/connections'),
  init(el) {
    root = el
    body = h('div', { class: 'conn' })
    put(el, h('h1', { class: 'view-title' }, 'Connections'), body)
    // Settings saved elsewhere (Welcome, the settings editor) can change where a connection stands.
    let stale
    on('changed', (what) => {
      if (what !== 'config' || root.hidden) return
      clearTimeout(stale)
      stale = setTimeout(load, 300)
    })
  },
  show() {
    draw()
    load()
  },
}
