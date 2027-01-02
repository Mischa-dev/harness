// "Plan for today" on the Now view: the chief of staff's plan for the day (src/parts/chief.ts),
// ranked, with why, a tick box per item, the time blocks and what the assistant does itself.
// It draws from the state (parts.chief), so it is there from the first load and follows every
// change without a request of its own. Ticking an item posts /api/chief/plan/:n. When no plan
// exists yet it says when the next one comes and offers to make one now. When the part is not
// loaded, or the plan is switched off, the block hides.
//
// To change what an item shows: itemEl(). The words the owner reads come from the server where
// they are the plan's own; the few here are the block's labels.

import { block, button, h, icon, put } from './dom.js'
import { when } from './format.js'
import { api, has, now, on, state, tz } from './state.js'
import { act, toast } from './ui.js'

let el, body, countEl
let sig = ''

const chief = () => state.snap?.parts?.chief

async function tick(n, done, control) {
  control.disabled = true
  try {
    await api(`/api/chief/plan/${n}`, { body: { done } })
  } catch (e) {
    toast(e.message, 'error', 'today')
    control.checked = !done
  } finally {
    control.disabled = false
  }
}

function itemEl(item) {
  const id = `today-item-${item.n}`
  const box = h('input', { type: 'checkbox', id, class: 'today-check', checked: item.done, onchange: (e) => tick(item.n, e.currentTarget.checked, e.currentTarget) })
  return h(
    'li',
    { class: ['today-item', item.done && 'is-done'] },
    box,
    h('label', { for: id, class: 'today-main' }, h('span', { class: 'today-rank', 'aria-hidden': 'true' }, String(item.n)), h('span', { class: 'today-title' }, item.title, item.at ? h('span', { class: 'today-at' }, item.at) : null), item.why ? h('span', { class: 'today-why' }, item.why) : null),
  )
}

function draw() {
  if (!el) return
  const c = chief()
  el.hidden = !c || !c.on
  if (el.hidden) return
  const signature = JSON.stringify([c, Math.floor(now() / 60_000)])
  if (signature === sig) return
  sig = signature
  const plan = c.plan
  const open = plan ? plan.items.filter((i) => !i.done).length : 0
  countEl.hidden = !plan || !open
  countEl.textContent = String(open)
  if (!plan) {
    const runNow = has('POST', '/api/chief/run/:job') ? button('Plan now', (e) => act(e.currentTarget, async () => toast((await api('/api/chief/run/plan', { method: 'POST' })).text)), { small: true, kind: 'soft', icon: 'play' }) : null
    return put(body, h('div', { class: 'today-empty' }, h('p', { class: 'hint' }, c.next ? `No plan yet for ${c.title}. The next one comes ${when(c.next, now(), tz())}.` : `No plan yet for ${c.title}.`), runNow))
  }
  put(
    body,
    h('ol', { class: 'today-list', 'aria-label': `The plan for ${c.title}, most important first` }, plan.items.map(itemEl)),
    plan.blocks?.length ? h('div', { class: 'today-row' }, h('span', { class: 'today-label' }, icon('clock', 14), 'Time blocks'), h('ul', { class: 'today-blocks' }, plan.blocks.map((b) => h('li', {}, h('span', { class: 'today-time mono' }, `${b.from}${b.to ? `–${b.to}` : ''}`), ' ', b.what)))) : null,
    plan.mine?.length ? h('div', { class: 'today-row' }, h('span', { class: 'today-label' }, icon('check', 14), 'It does itself'), h('ul', { class: 'today-mine' }, plan.mine.map((m) => h('li', {}, m)))) : null,
    plan.note ? h('p', { class: 'hint today-note' }, plan.note) : null,
    h('p', { class: 'today-foot' }, plan.sent ? `Sent ${when(plan.sent, now(), tz())}` : 'Not sent', plan.revision > 1 ? ' · updated since' : '', c.needsYou ? ` · ${c.needsYou} mail${c.needsYou === 1 ? '' : 's'} still need${c.needsYou === 1 ? 's' : ''} you` : ''),
  )
}

/** The block for the Now view. It hides itself when there is no plan part. */
export function todayBlock() {
  body = h('div', { class: 'today-body' })
  countEl = h('span', { class: 'count count-quiet', hidden: true, title: 'Items not done yet' })
  el = block('Plan for today', body, countEl, 'block-today')
  el.hidden = true
  on('state', draw)
  on('changed', (what) => what === 'chief' && draw())
  draw()
  return el
}
