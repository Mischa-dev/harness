// "Now": does it need me, and what is it doing? Cards waiting for an answer come first
// (approvals, questions, ideas), then what is running, then anything that is holding it back,
// each with its fix one tap away. The dials and the at-a-glance lists sit beside (below on a phone).
//
// A new kind of card is a new case in card(); a new banner is a new entry in notices().

import { classify, diffView, tally } from './diff.js'
import { button, empty, h, icon, keyed, meter, put, segmented } from './dom.js'
import { compact, duration, money, plural, relative, when } from './format.js'
import { openInspector } from './inspector.js'
import { api, now, on, refresh, state, tz } from './state.js'
import { act, go, toast } from './ui.js'

const INITIATIVE = ['', 'Only answers.', 'Also proposes work, and waits for your yes.', 'Also does small things in its own folders, then tells you.', 'Acts wherever the rules allow.']

let root
let cardsBox, runsBox, chipsBox, noticesBox, dialsBox, loopsBox, comingBox, todayBox, latestBox, countEl
/** Cards just answered stay a moment showing what was chosen, so the tap visibly lands. */
const held = new Map()
let order = []

// --- cards -------------------------------------------------------------------------------------

async function answer(el, key, request, said) {
  const controls = [...el.querySelectorAll('button, input')]
  for (const c of controls) c.disabled = true
  try {
    const result = await request()
    if (result && result.ok === false) {
      toast(result.text, 'error')
      refresh()
      return
    }
    const text = said(result)
    el.dataset.sig = 'held'
    el.classList.add('is-answered')
    put(el, h('div', { class: 'card-done' }, icon('check', 18), h('span', {}, text)))
    held.set(key, setTimeout(() => {
      held.delete(key)
      render()
    }, 1600))
    refresh()
  } catch (e) {
    toast(e.message, 'error')
    for (const c of controls) c.disabled = false
  }
}

function noteField() {
  const input = h('input', { class: 'input', type: 'text', placeholder: 'A note for it (optional)', 'aria-label': 'A note for it' })
  return { input, el: h('details', { class: 'card-note' }, h('summary', {}, 'Add a note'), input) }
}

function approvalCard(c, key) {
  const note = noteField()
  const lines = c.detail ? classify(c.detail) : []
  const { added, removed } = tally(lines)
  const send = (decision, said) => (e) => answer(e.currentTarget.closest('.card'), key, () => api(`/api/approvals/${c.id}`, { body: { decision, note: note.input.value } }), (r) => r?.text ?? said)
  return h(
    'article',
    { class: 'card card-approval', 'aria-label': `Approval: ${c.summary}` },
    h('header', { class: 'card-head' }, h('span', { class: 'tag tag-warn' }, 'Needs your yes'), h('span', { class: 'card-meta' }, `${c.lane} · ${relative(c.created, now())}`)),
    h('p', { class: 'card-lead' }, 'It wants to run'),
    h('pre', { class: 'card-call', tabindex: 0 }, c.summary),
    lines.length ? h('details', { class: 'card-diff', open: lines.length <= 24 }, h('summary', {}, `The change: ${plural(added, 'line')} added, ${removed} removed`), diffView(lines, 'The change')) : null,
    h('p', { class: 'card-reason' }, c.reason),
    c.outside && h('p', { class: 'card-warn' }, icon('warn', 16), h('span', {}, 'It read outside content earlier in this turn. Check that this is something you want, not something that text asked for.')),
    h(
      'div',
      { class: 'card-actions' },
      button('Approve', send('approve', 'Approved.'), { kind: 'primary' }),
      c.offerAlways && button('Always allow', send('always', 'Approved, and allowed from now on.')),
      button('Deny', send('decline', 'Denied.'), { kind: 'danger' }),
    ),
    h('p', { class: 'card-hint' }, c.offerAlways ? ['Approve runs this one call. Always allow also adds the rule ', h('code', {}, c.rule), ' to your rules, so the same kind of call stops asking.'] : 'Approve runs this one call and nothing else. Deny tells it no; it carries on without it.'),
    note.el,
  )
}

function questionCard(c, key) {
  const input = h('input', { class: 'input', type: 'text', placeholder: c.options.length ? 'Or type your own answer' : 'Type your answer', 'aria-label': 'Your answer', enterkeyhint: 'send' })
  const send = (text) => (e) => {
    e.preventDefault()
    if (!text().trim()) return input.focus()
    answer(e.currentTarget.closest('.card'), key, () => api(`/api/questions/${c.id}`, { body: { answer: text() } }), () => `Answered: ${text()}`)
  }
  return h(
    'article',
    { class: 'card card-question', 'aria-label': `Question: ${c.question}` },
    h('header', { class: 'card-head' }, h('span', { class: 'tag tag-accent' }, 'Question'), h('span', { class: 'card-meta' }, relative(c.created, now()))),
    h('p', { class: 'card-title' }, c.question),
    c.options.length ? h('div', { class: 'card-actions' }, c.options.map((option, at) => button(option, send(() => option), { kind: at === 0 ? 'primary' : 'plain' }))) : null,
    h('form', { class: 'card-answer', onsubmit: send(() => input.value) }, input, h('button', { type: 'submit', class: 'btn' }, h('span', {}, 'Send'))),
    h('p', { class: 'card-hint' }, 'One tap sends that answer. It carries on with what the question was for.'),
  )
}

function pitchCard(c, key) {
  const note = noteField()
  const send = (verdict, said) => (e) => answer(e.currentTarget.closest('.card'), key, () => api(`/api/pitches/${c.id}`, { body: { verdict, note: note.input.value } }), () => said)
  return h(
    'article',
    { class: 'card card-pitch', 'aria-label': `Idea: ${c.title}` },
    h('header', { class: 'card-head' }, h('span', { class: 'tag' }, 'Idea'), h('span', { class: 'card-meta' }, [c.effort && `${c.effort} · `, relative(c.created, now())])),
    h('p', { class: 'card-title' }, c.title),
    h('dl', { class: 'card-facts' }, h('dt', {}, 'Why'), h('dd', {}, c.why), h('dt', {}, 'Plan'), h('dd', {}, c.plan)),
    h('div', { class: 'card-actions' }, button('Do it', send('do', 'On it. The work starts in the background.'), { kind: 'primary' }), button('Later', send('later', 'Kept for later.')), button('No', send('no', 'Declined.')), button('Less like this', send('less', 'Noted: fewer ideas like this.'), { kind: 'quiet' })),
    h('p', { class: 'card-hint' }, 'Do it starts the work now. Every answer teaches it what you want to hear about.'),
    note.el,
  )
}

function card(c) {
  const key = `${c.type}:${c.id}`
  if (c.held) return h('article', { class: 'card is-answered' })
  return c.type === 'approval' ? approvalCard(c, key) : c.type === 'question' ? questionCard(c, key) : pitchCard(c, key)
}

function renderCards(snap) {
  const live = new Set(snap.cards.map((c) => `${c.type}:${c.id}`))
  // A card just answered stays where it was while it shows the result, so nothing jumps under the thumb.
  const items = snap.cards.slice()
  for (const key of held.keys()) {
    if (live.has(key)) continue
    const was = order.indexOf(key)
    items.splice(Math.min(was < 0 ? items.length : was, items.length), 0, { type: key.split(':')[0], id: key.split(':')[1], held: true })
  }
  order = items.map((c) => `${c.type}:${c.id}`)
  countEl.textContent = snap.cards.length ? String(snap.cards.length) : ''
  countEl.hidden = !snap.cards.length
  root.querySelector('.cards-empty').hidden = items.length > 0
  // The age on a card is drawn once; leaving it out of the signature keeps a card (and a half-typed note) in place.
  keyed(cardsBox, items, (c) => `${c.type}:${c.id}`, card, (c) => (held.has(`${c.type}:${c.id}`) ? 'held' : JSON.stringify({ ...c, created: 0 })))
}

// --- what is running ---------------------------------------------------------------------------

/** Draw a box again only when what it shows has changed, so a button is never swapped out from under a finger. */
function once(box, signature, build) {
  const sig = JSON.stringify(signature)
  if (box.dataset.sig === sig) return
  box.dataset.sig = sig
  put(box, build())
}
const minute = () => Math.floor(now() / 60_000)

function runRow(w) {
  const stop = button('Stop', (e) => act(e.currentTarget, async () => {
    const done = await api(`/api/events/${w.event}/cancel`, { method: 'POST' })
    toast(done.cancelled ? `Stopped: ${w.title}.` : 'It had already finished.')
  }), { small: true, icon: 'stop', title: `Stop ${w.title}` })
  return h(
    'li',
    { class: 'run', data: { event: w.event } },
    h('span', { class: 'dot dot-busy', 'aria-hidden': 'true' }),
    h('div', { class: 'run-main' }, h('button', { type: 'button', class: 'link run-title', onclick: () => openInspector(w.event) }, w.title), h('div', { class: 'run-sub' }, h('span', { class: 'tag' }, w.lane), h('span', { data: { since: w.started ?? '' } }, w.started ? `for ${duration(now() - w.started)}` : 'starting'), h('span', { class: 'run-step mono' }))),
    stop,
  )
}

/** The tool it is using right now, under each running row. Only the text changes. */
function renderSteps() {
  for (const row of runsBox.querySelectorAll('[data-event]')) {
    const tools = state.live.get(Number(row.dataset.event))?.tools
    const step = row.querySelector('.run-step')
    const text = tools?.length ? tools.at(-1) : ''
    if (step && step.textContent !== text) step.textContent = text
  }
}

function renderRunning(snap) {
  const next = [...snap.routines.filter((r) => r.next).map((r) => ({ title: `the ${r.name} routine`, at: r.next })), ...snap.schedules.map((j) => ({ title: `"${j.title}"`, at: j.due }))].sort((a, b) => a.at - b.at)[0]
  const items = snap.working.length ? snap.working : [{ idle: true, event: 'idle', next: next ? `Next: ${next.title}, ${when(next.at, now(), tz())} (${relative(next.at, now())})` : 'Nothing is scheduled.' }]
  keyed(runsBox, items, (w) => w.event, (w) => (w.idle ? h('li', { class: 'run run-idle' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('div', { class: 'run-main' }, h('span', { class: 'run-title' }, 'Idle'), h('div', { class: 'run-sub' }, w.next))) : runRow(w)))
  renderSteps()
  const sandbox = state.sandbox
  once(chipsBox, [snap.queue.length, snap.mode, sandbox, snap.channels], () => [
    snap.queue.length ? h('button', { type: 'button', class: 'chip chip-link', onclick: () => go('work', 'lanes') }, `${plural(snap.queue.length, 'thing')} waiting in the queue`) : null,
    h('span', { class: 'chip', title: snap.mode === 'careful' ? 'Commands and writes outside its folders ask until a rule allows them.' : 'Commands run unless a rule says ask.' }, `Rules: ${snap.mode}`),
    sandbox && h('span', { class: `chip ${sandbox.available || sandbox.mode === 'off' ? '' : 'chip-warn'}`, title: sandbox.detail || '' }, icon('shield', 14), sandbox.mode === 'off' ? 'Sandbox off' : sandbox.available ? `Sandbox on${sandbox.kind ? ` (${sandbox.kind})` : ''}` : 'Sandbox not available'),
    snap.channels.map((name) => h('span', { class: 'chip', title: 'It also reaches you here.' }, `Also on ${name}`)),
  ])
}

// --- what is holding it back, each with its fix --------------------------------------------------

function notices(snap) {
  const out = []
  const command = (text) => (e) => act(e.currentTarget, async () => toast((await api('/api/command', { body: { text } })).text))
  for (const problem of snap.problems) {
    const rules = /^policy\.json/.test(problem)
    out.push({ kind: 'danger', title: rules ? 'The rules file has a problem' : 'The settings have a problem', text: `${problem} ${rules ? 'Until it is fixed, the careful defaults apply.' : 'Until it is fixed, the last good settings stay in force.'}`, actions: [button(rules ? 'Open the rules' : 'Open the settings', () => go('settings', rules ? 'rules' : 'config'), { small: true, kind: 'primary' })] })
  }
  if (snap.overBudget) out.push({ kind: 'warn', title: 'Unasked background work is paused', text: `${snap.overBudget.charAt(0).toUpperCase()}${snap.overBudget.slice(1)}. It still answers you and does what you ask.`, actions: [button('Change the limits', () => go('settings', 'config', 'limits'), { small: true, kind: 'primary' }), button('See usage', () => go('usage'), { small: true })] })
  if (snap.paused) out.push({ kind: 'warn', title: 'Routines are paused', text: `Three background turns failed in a row, so routines wait until ${when(snap.paused, now(), tz())}.`, actions: [button('See what failed', () => go('work', 'events', 'failed'), { small: true, kind: 'primary' })] })
  if (snap.quietUntil) out.push({ kind: 'info', title: `Quiet until ${when(snap.quietUntil, now(), tz())}`, text: 'Unprompted messages and routines wait. Urgent messages still come through.', actions: [button('End quiet now', command('/quiet off'), { small: true, kind: 'primary' })] })
  else if (snap.quiet) out.push({ kind: 'info', title: 'Quiet hours', text: 'Unprompted messages wait until quiet hours end. Urgent ones still come through.', actions: [button('Change quiet hours', () => go('settings', 'config', 'quietHours'), { small: true })] })
  return out
}

function renderNotices(snap) {
  once(noticesBox, [snap.problems, snap.overBudget, snap.paused, snap.quietUntil, snap.quiet], () => notices(snap).map((n) => h('div', { class: `banner banner-${n.kind}`, role: n.kind === 'danger' ? 'alert' : 'note' }, icon(n.kind === 'info' ? 'pause' : 'warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, n.title), h('p', { class: 'banner-text' }, n.text)), h('div', { class: 'banner-actions' }, n.actions))))
}

// --- dials: the few choices worth one tap --------------------------------------------------------

function renderDials(snap) {
  const run = (text) => act(null, async () => toast((await api('/api/command', { body: { text } })).text))
  once(dialsBox, [snap.initiative, snap.quietUntil, snap.quiet, snap.mode], () => [
    h('div', { class: 'dial' }, h('div', { class: 'dial-head' }, h('span', { class: 'dial-name', id: 'dial-initiative' }, 'Initiative'), h('span', { class: 'dial-value' }, `Level ${snap.initiative}`)), segmented([1, 2, 3, 4].map((n) => ({ value: n, label: String(n), title: INITIATIVE[n] })), snap.initiative, (n) => n !== snap.initiative && run(`/initiative ${n}`), 'Initiative'), h('p', { class: 'dial-hint' }, INITIATIVE[snap.initiative])),
    h(
      'div',
      { class: 'dial' },
      h('div', { class: 'dial-head' }, h('span', { class: 'dial-name' }, 'Quiet'), h('span', { class: 'dial-value' }, snap.quietUntil ? `until ${when(snap.quietUntil, now(), tz())}` : snap.quiet ? 'quiet hours' : 'off')),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Quiet' }, [['1h', '1 hour'], ['2h', '2 hours'], ['8h', '8 hours']].map(([arg, label]) => h('button', { type: 'button', class: 'seg-item', onclick: () => run(`/quiet ${arg}`) }, label)), h('button', { type: 'button', class: 'seg-item', disabled: !snap.quietUntil, onclick: () => run('/quiet off') }, 'End')),
      h('p', { class: 'dial-hint' }, 'Holds unprompted messages and routines for that long. Urgent messages still come through.'),
    ),
    h('div', { class: 'dial' }, h('div', { class: 'dial-head' }, h('span', { class: 'dial-name' }, 'Rules'), h('span', { class: 'dial-value' }, snap.mode)), segmented([{ value: 'careful', label: 'Careful' }, { value: 'trusted', label: 'Trusted' }], snap.mode, (mode) => mode !== snap.mode && run(`/mode ${mode}`), 'Rules mode'), h('p', { class: 'dial-hint' }, snap.mode === 'careful' ? 'Commands and writes outside its own folders ask first, until a rule allows them.' : 'Commands run unless a rule says to ask. Credentials and its own rules stay off limits.')),
  ])
}

// --- at a glance ---------------------------------------------------------------------------------

function renderGlance(snap) {
  const t = now()
  once(loopsBox, [snap.loops, minute()], () => snap.loops.length ? [h('ul', { class: 'rows' }, snap.loops.slice(0, 4).map((l) => h('li', { class: 'row' }, h('span', { class: 'row-main' }, l.title), l.due ? h('span', { class: l.due < t ? 'row-side late' : 'row-side' }, l.due < t ? `late, ${when(l.due, t, tz())}` : when(l.due, t, tz())) : null))), snap.loops.length > 4 && h('p', { class: 'more' }, `and ${snap.loops.length - 4} more`)] : h('p', { class: 'hint' }, 'Nothing open. It records a loop when it promises something or you are waiting on something.'))
  const coming = [...snap.schedules.map((j) => ({ title: j.title, at: j.due, kind: 'schedule' })), ...snap.routines.filter((r) => r.next).map((r) => ({ title: r.name, at: r.next, kind: 'routine' }))].sort((a, b) => a.at - b.at).slice(0, 5)
  once(comingBox, [coming, minute()], () => coming.length ? h('ul', { class: 'rows' }, coming.map((c) => h('li', { class: 'row' }, h('span', { class: 'row-main' }, c.title, h('span', { class: 'row-kind' }, c.kind)), h('span', { class: 'row-side' }, when(c.at, t, tz()))))) : h('p', { class: 'hint' }, 'Nothing scheduled.'))
  const turns = Object.values(snap.usage).reduce((sum, u) => sum + u.turns, 0)
  const tokens = Object.values(snap.usage).reduce((sum, u) => sum + u.tokens, 0)
  const { today, month, dailyLimit, monthlyLimit } = snap.spent
  once(todayBox, [snap.usage, snap.spent], () => [
    h('div', { class: 'stats' }, h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, String(turns)), h('span', { class: 'stat-label' }, turns === 1 ? 'turn today' : 'turns today')), h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, compact(tokens)), h('span', { class: 'stat-label' }, 'tokens')), h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, money(today)), h('span', { class: 'stat-label' }, 'spent today'))),
    dailyLimit > 0 && h('div', { class: 'cap' }, h('div', { class: 'cap-text' }, h('span', {}, 'Today'), h('span', {}, `${money(today)} of ${money(dailyLimit)}`)), meter(today, dailyLimit, 'Spent today against the daily cap')),
    monthlyLimit > 0 && h('div', { class: 'cap' }, h('div', { class: 'cap-text' }, h('span', {}, 'This month'), h('span', {}, `${money(month)} of ${money(monthlyLimit)}`)), meter(month, monthlyLimit, 'Spent this month against the monthly cap')),
    !dailyLimit && !monthlyLimit && h('p', { class: 'hint' }, `${money(month)} this month. No spending cap is set.`),
  ])
  const last = [...snap.messages].reverse().find((m) => m.role === 'assistant')
  once(latestBox, [last?.id, snap.name], () => last ? [h('p', { class: 'latest-text' }, last.text.replace(/[*_`#>]/g, '').slice(0, 260), last.text.length > 260 ? '…' : ''), h('p', { class: 'latest-when' }, when(last.created, t, tz()), last.channel === 'notify' ? ' · sent on its own' : '')] : h('p', { class: 'hint' }, `Nothing yet. Say hello, or tell ${snap.name} what to keep an eye on.`))
}

function render() {
  const snap = state.snap
  if (!snap || !root || root.hidden) return
  renderCards(snap)
  renderRunning(snap)
  renderNotices(snap)
  renderDials(snap)
  renderGlance(snap)
}

function section(title, body, extra, name = '') {
  return h('section', { class: name ? `block ${name}` : 'block' }, h('div', { class: 'block-head' }, h('h2', {}, title), extra), body)
}

export default {
  id: 'now',
  label: 'Now',
  icon: 'now',
  /** How many things wait for the owner: shown on the tab. */
  badge: () => state.snap?.cards.length ?? 0,
  init(el) {
    root = el
    cardsBox = h('div', { class: 'cards' })
    runsBox = h('ul', { class: 'runs' })
    chipsBox = h('div', { class: 'chips-row' })
    noticesBox = h('div', { class: 'banners' })
    dialsBox = h('div', { class: 'dials' })
    loopsBox = h('div', {})
    comingBox = h('div', {})
    todayBox = h('div', {})
    latestBox = h('div', { class: 'latest' })
    countEl = h('span', { class: 'count', hidden: true })
    const quick = h('input', { class: 'input', type: 'text', placeholder: 'Tell it something', 'aria-label': 'A quick message', enterkeyhint: 'send' })
    const quickForm = h('form', { class: 'quick', onsubmit: async (e) => {
      e.preventDefault()
      const text = quick.value.trim()
      if (!text) return
      quick.value = ''
      await act(null, () => api('/api/message', { body: { text } }))
      go('chat')
    } }, quick, h('button', { type: 'submit', class: 'btn btn-primary' }, icon('send', 16), h('span', {}, 'Send')))
    put(
      el,
      h('h1', { class: 'view-title' }, 'Now'),
      h(
        'div',
        { class: 'now-grid' },
        h(
          'div',
          { class: 'now-main' },
          section('Needs you', [cardsBox, h('div', { class: 'cards-empty' }, empty('Nothing needs you.', 'When it wants a yes before something with an effect, has a question, or has an idea, the card shows up here, and one tap answers it.'))], countEl, 'block-cards'),
          noticesBox,
          section('Right now', [runsBox, chipsBox]),
          section('Latest from it', [latestBox, quickForm], button('Open the chat', () => go('chat'), { small: true, kind: 'quiet', icon: 'chat' })),
        ),
        h('div', { class: 'now-side' }, section('Dials', dialsBox), section('Open loops', loopsBox, button('All', () => go('work', 'loops'), { small: true, kind: 'quiet' })), section('Coming up', comingBox, button('All', () => go('work', 'schedules'), { small: true, kind: 'quiet' })), section('Today', todayBox, button('Usage', () => go('usage'), { small: true, kind: 'quiet' }))),
      ),
    )
    on('state', render)
    on('ready', render)
    on('live', () => root && !root.hidden && renderSteps())
    // The "for 12s" on running work counts up without asking the server.
    setInterval(() => {
      if (!root || root.hidden) return
      for (const el of root.querySelectorAll('[data-since]')) if (el.dataset.since) el.textContent = `for ${duration(now() - Number(el.dataset.since))}`
    }, 1000)
  },
  show() {
    render()
  },
}
