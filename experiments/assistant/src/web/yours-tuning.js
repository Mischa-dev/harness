// "Proposals": changes the assistant proposes to itself (a setting, a rule, a prompt, a
// sentence), each with the reason and the exact before and after, and the log of every change
// made this way with Undo.
//
// A proposal is also a card of the part "tuning" under Now; the buttons here press that same
// card (POST /api/cards/tuning/:id with the action), so the part decides what Apply, Not now
// and Never do, and both places agree. A proposal that grew out of a turn that read outside
// content (a mail, a web page) is marked, because outside text must never quietly reshape the
// assistant. GET /api/tuning lists both; POST /api/tuning/changes/:id/undo takes one back.

import { diffView } from './diff.js'
import { block, button, empty, h, icon, put, unavailable } from './dom.js'
import { relative } from './format.js'
import { api, now, on, optional, refresh, state } from './state.js'
import { act, confirmButton, toast } from './ui.js'
import { changeView, proposalActions, proposalOpen } from './yours.js'

let box
let visible = () => false
let found = null
let wanted = ''

async function load() {
  found = await optional('/api/tuning')
  render()
}

const proposals = () => found?.data?.proposals ?? []

/** The exact change, readable: one line before and after side by side, or the lines that differ. */
function changeBox(change) {
  const v = changeView(change)
  return h(
    'div',
    { class: 'tune-change' },
    v.where && h('p', { class: 'tune-where' }, icon('file', 15), h('code', {}, v.where)),
    v.short
      ? h('div', { class: 'tune-pair' }, h('div', { class: 'tune-side tune-before' }, h('span', { class: 'tune-side-label' }, 'Now'), h('code', {}, v.short.before)), h('span', { class: 'delta-arrow', 'aria-hidden': 'true' }, '→'), h('div', { class: 'tune-side tune-after' }, h('span', { class: 'tune-side-label' }, 'After'), h('code', {}, v.short.after)))
      : v.lines.length
        ? diffView(v.lines, 'The change, line by line')
        : h('p', { class: 'hint' }, 'Nothing would change.'),
  )
}

function press(p, action) {
  return (e) =>
    act(e.currentTarget, async () => {
      const { card } = proposalActions(p, state.snap?.cards ?? [])
      const result = await api(`/api/cards/tuning/${encodeURIComponent(card)}`, { body: { action: action.id, note: '' } })
      toast(result?.text || `${action.label}.`, result?.ok === false ? 'error' : 'ok', `tune:${p.id}`)
      await Promise.all([load(), refresh()])
    })
}

function proposalCard(p) {
  const { actions } = proposalActions(p, state.snap?.cards ?? [])
  return h(
    'article',
    { class: ['tune', p.outside && 'is-outside'], data: { proposal: p.id }, 'aria-label': p.title },
    h('header', { class: 'tune-head' }, h('span', { class: 'tag tag-accent' }, p.kind || 'change'), p.from === 'signal' ? h('span', { class: 'tag' }, 'from what you did') : h('span', { class: 'tag' }, 'it noticed'), h('span', { class: 'card-meta' }, p.created ? relative(p.created, now()) : '')),
    h('h3', { class: 'tune-title' }, p.title),
    p.why && h('p', { class: 'tune-why' }, p.why),
    p.outside && h('p', { class: 'card-warn', role: 'note' }, icon('warn', 16), h('span', {}, 'It came from a turn that read outside content, such as a mail or a web page. Read the change closely: outside text must not reshape the assistant.')),
    changeBox(p.change),
    h('div', { class: 'card-actions' }, actions.map((a) => button(a.label, press(p, a), { kind: a.primary ? 'primary' : /^(never|no|deny|decline)$/.test(a.id) ? 'soft' : 'plain' }))),
    h('p', { class: 'card-hint' }, 'Apply makes the change now, and it can be undone below. Not now keeps it for later. Never drops it, and it is not proposed again.'),
  )
}

function changeRow(c) {
  return h(
    'li',
    { class: ['tune-log', c.undone && 'is-undone'] },
    h('div', { class: 'tune-log-main' }, h('p', { class: 'tune-log-title' }, c.title, c.undone && h('span', { class: 'tag' }, 'undone')), h('p', { class: 'hint' }, `${c.by === 'proposal' ? 'From a proposal you applied' : c.by === 'assistant' ? 'Made by itself' : 'By you'}, ${relative(c.at, now())}`), h('details', { class: 'item-more' }, h('summary', {}, 'The change'), changeBox(c.change))),
    !c.undone && h('div', { class: 'tune-log-actions' }, confirmButton('Undo', 'Undo it?', async () => {
      const result = await api(`/api/tuning/changes/${encodeURIComponent(c.id)}/undo`, { method: 'POST' })
      toast(result?.text || 'Undone. It is as it was before.', result?.ok === false ? 'error' : 'ok', `undo:${c.id}`)
      await load()
    }, { icon: 'undo', kind: 'plain' })),
  )
}

function render() {
  if (!box) return
  if (!found) return put(box, h('p', { class: 'hint' }, 'Loading'))
  if (found.missing) return put(box, unavailable('Proposals are', 'In a version with tuning, the assistant proposes changes to its own settings, rules and words here, each with the reason and the exact change, and nothing changes before you say yes. Everything else works as usual.'))
  if (found.error) return put(box, empty('The proposals could not be loaded.', found.error, button('Try again', load, { small: true })))
  const all = proposals()
  const open = all.filter(proposalOpen)
  const closed = all.filter((p) => !proposalOpen(p))
  const changes = [...(found.data.changes ?? [])].sort((a, b) => b.at - a.at)
  put(
    box,
    h('p', { class: 'lead' }, 'Changes it proposes to itself, with the reason and exactly what would change. Nothing changes before you apply it, and every applied change can be undone.'),
    block('Waiting for you', open.length ? h('div', { class: 'tune-list' }, open.map(proposalCard)) : h('p', { class: 'hint' }, 'Nothing proposed right now. When it notices something worth changing about how it works for you, the proposal shows up here and under Now.'), open.length ? h('span', { class: 'count count-quiet' }, String(open.length)) : null, 'tune-open'),
    block('Changes made', changes.length ? h('ul', { class: 'tune-logs' }, changes.map(changeRow)) : h('p', { class: 'hint' }, 'No change yet. Each one you apply is listed here, newest first, with Undo.'), null, 'tune-made'),
    closed.length > 0 && h('details', { class: 'item-more tune-closed' }, h('summary', {}, `Earlier proposals (${closed.length})`), h('ul', { class: 'rows' }, closed.map((p) => h('li', { class: 'row' }, h('span', { class: 'row-main' }, p.title), h('span', { class: 'row-side' }, p.status))))),
  )
  if (wanted) {
    const el = box.querySelector(`[data-proposal="${CSS.escape(wanted)}"]`)
    wanted = ''
    if (el) {
      el.classList.add('is-wanted')
      setTimeout(() => el.classList.remove('is-wanted'), 2400)
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }))
    }
  }
}

export default {
  id: 'tuning',
  label: 'Proposals',
  about: 'Changes it proposes to itself, and Undo for the ones made',
  /** Open proposals, as their cards in the state say: no request needed for the number on the tab. */
  count: () => (state.snap?.cards ?? []).filter((c) => c.type === 'part' && c.part === 'tuning').length,
  init(el, context) {
    box = el
    visible = context.visible
    on('changed', (what) => (what === 'cards' || what === 'tuning' || what === 'config') && visible() && load())
  },
  show(item) {
    wanted = item
    render()
    load()
  },
  places: async () => ((await optional('/api/tuning')).data?.proposals ?? []).filter(proposalOpen).map((p) => ({ kind: 'Proposal', label: p.title, hint: p.why ?? '', path: ['yours', 'tuning', String(p.id)] })),
}
