// "Now": what did it do, does it need me, and what is it doing? It leads with what the
// assistant did by itself since you last looked (now-did.js), because it acts without asking
// and this is where that is seen and undone. Then the cards waiting for an answer (approvals,
// questions, ideas, and cards an add-on part put up), the drafts it prepared for you, and what
// is running and anything that is holding it back, each with its fix one tap away. The dials
// and the at-a-glance lists sit beside (below on a phone).
//
// A new kind of card is a new case in card(); a new banner is a new entry in notices().

import { classify, diffView, tally } from './diff.js'
import { button, empty, h, icon, keyed, meter, put, segmented } from './dom.js'
import { compact, duration, money, plural, relative, when } from './format.js'
import { openInspector } from './inspector.js'
import { onNow, switchMode, untilText } from './modes.js'
import { didBlock, markSeen, showDid } from './now-did.js'
import { todayBlock } from './now-today.js'
import { levelOf } from './power.js'
import * as drafts from './prepared.js'
import { api, now, on, refresh, state, tz } from './state.js'
import { act, go, holder, term, tip, toast } from './ui.js'
import { explain } from './words.js'
import { power } from './yours-power.js'
import { pocketBlock } from './pocket.js'
import { canListen } from './voice-chat.js'

const INITIATIVE = ['', 'Only answers.', 'Also proposes work, and waits for your yes.', 'Also does small things in its own folders, then tells you.', 'Acts wherever the rules allow.']

let root
let cardsBox, runsBox, chipsBox, noticesBox, dialsBox, loopsBox, comingBox, todayBox, latestBox, countEl, readyBlock, readyBox, readyMore, readyCount
let renderDrafts = () => {}
/** Cards just answered stay a moment showing what was chosen and what happens next (ui.js holder). */
let held

// --- cards -------------------------------------------------------------------------------------

const keyOf = (c) => (c.type === 'part' ? `part:${c.part}:${c.id}` : `${c.type}:${c.id}`)

/** One tap answered a card: send it, then show the answer and what happens next in the card's place. */
async function answer(el, key, request, said, next) {
  const controls = [...el.querySelectorAll('button, input, textarea')]
  for (const c of controls) c.disabled = true
  try {
    const result = await request()
    if (result && result.ok === false) {
      toast(result.text, 'error', 'card')
      for (const c of controls) c.disabled = false
      refresh()
      return
    }
    held.hold(el, key, said(result), next(result))
    refresh()
  } catch (e) {
    toast(e.message, 'error', 'card')
    for (const c of controls) c.disabled = false
  }
}

function noteField(placeholder = 'A note for it (optional)', open = false) {
  const input = h('input', { class: 'input', type: 'text', placeholder, 'aria-label': 'A note for it' })
  return { input, el: h('details', { class: 'card-note', open }, h('summary', {}, 'Add a note'), input) }
}

/** The rule on a card, with what it stands for when the page knows. */
const ruleWord = (rule) => (explain(rule) ? tip(h('button', { type: 'button', class: 'term term-code' }, rule), explain(rule)) : h('code', {}, rule))

function approvalCard(c, key) {
  const note = noteField()
  const lines = c.detail ? classify(c.detail) : []
  const { added, removed } = tally(lines)
  const name = state.snap?.name ?? 'It'
  const send = (decision, said, next) => (e) => answer(e.currentTarget.closest('.card'), key, () => api(`/api/approvals/${c.id}`, { body: { decision, note: note.input.value } }), () => said, (r) => (r?.text && !/^(Approved|Denied|Declined|OK|Okay|Noted)\.?$/i.test(r.text) ? r.text : next))
  return h(
    'article',
    { class: 'card card-approval', 'aria-label': `Approval: ${c.summary}` },
    h('header', { class: 'card-head' }, h('span', { class: 'tag tag-warn' }, 'Needs your yes'), h('span', { class: 'card-meta' }, term('lane', `${c.lane} lane`), ` · ${relative(c.created, now())}`)),
    h('p', { class: 'card-lead' }, 'It wants to run'),
    h('pre', { class: 'card-call', tabindex: 0 }, c.summary),
    lines.length ? h('details', { class: 'card-diff', open: lines.length <= 24 }, h('summary', {}, `The change: ${plural(added, 'line')} added, ${removed} removed`), diffView(lines, 'The change')) : null,
    h('p', { class: 'card-reason' }, c.reason),
    c.outside && h('p', { class: 'card-warn' }, icon('warn', 16), h('span', {}, 'It read ', term('outside content'), ' earlier in this turn. Check that this is something you want, not something that text asked for.')),
    h(
      'div',
      { class: 'card-actions' },
      button('Approve', send('approve', 'Approved.', `${name} runs this one call now and carries on. It shows under What it did.`), { kind: 'primary' }),
      c.offerAlways && button('Always allow', send('always', 'Approved, and allowed from now on.', `${name} runs it now. The rule ${c.rule} is in your rules, so the same kind of call stops asking.`)),
      button('Deny', send('decline', 'Denied.', `${name} is told no and carries on without this call.`), { kind: 'danger' }),
    ),
    h('p', { class: 'card-hint' }, c.offerAlways ? ['Approve runs this one call. Always allow also adds the rule ', ruleWord(c.rule), ' to your rules, so the same kind of call stops asking.'] : 'Approve runs this one call and nothing else. Deny tells it no; it carries on without it.'),
    note.el,
  )
}

function questionCard(c, key) {
  const input = h('input', { class: 'input', type: 'text', placeholder: c.options.length ? 'Or type your own answer' : 'Type your answer', 'aria-label': 'Your answer', enterkeyhint: 'send' })
  const name = state.snap?.name ?? 'It'
  const send = (text) => (e) => {
    e.preventDefault()
    if (!text().trim()) return input.focus()
    const given = text().trim()
    answer(e.currentTarget.closest('.card'), key, () => api(`/api/questions/${c.id}`, { body: { answer: given } }), () => `Answered: ${given}`, () => `${name} carries on with what the question was for.`)
  }
  return h(
    'article',
    { class: 'card card-question', 'aria-label': `Question: ${c.question}` },
    h('header', { class: 'card-head' }, h('span', { class: 'tag tag-accent' }, 'Question'), h('span', { class: 'card-meta' }, relative(c.created, now()))),
    h('p', { class: 'card-title' }, c.question),
    // Every option is drawn the same: none of them is a recommendation.
    c.options.length ? h('div', { class: 'card-actions card-options', role: 'group', 'aria-label': 'Answers to pick from' }, c.options.map((option) => button(option, send(() => option)))) : null,
    h('form', { class: 'card-answer', onsubmit: send(() => input.value) }, input, h('button', { type: 'submit', class: 'btn' }, h('span', {}, 'Send'))),
    h('p', { class: 'card-hint' }, c.options.length ? 'One tap sends that answer. No option is preferred: pick what is true, or type your own.' : 'It carries on with what the question was for once you answer.'),
  )
}

function ideaCard(c, key) {
  const note = noteField()
  const name = state.snap?.name ?? 'It'
  const send = (verdict, said, next) => (e) => answer(e.currentTarget.closest('.card'), key, () => api(`/api/pitches/${c.id}`, { body: { verdict, note: note.input.value } }), () => said, () => next)
  return h(
    'article',
    { class: 'card card-idea', 'aria-label': `Idea: ${c.title}` },
    h('header', { class: 'card-head' }, tip(h('button', { type: 'button', class: 'tag tag-term' }, 'Idea'), explain('idea')), h('span', { class: 'card-meta' }, [c.effort && `${c.effort} · `, relative(c.created, now())])),
    h('p', { class: 'card-title' }, c.title),
    h('dl', { class: 'card-facts' }, h('dt', {}, 'Why'), h('dd', {}, c.why), h('dt', {}, 'Plan'), h('dd', {}, c.plan)),
    h(
      'div',
      { class: 'card-actions' },
      button('Do it', send('do', 'On it.', `${name} starts the work in the background and tells you when it is done.`), { kind: 'primary' }),
      button('Later', send('later', 'Kept for later.', `${name} may bring it up again when it fits better.`)),
      button('No', send('no', 'Declined.', `${name} will not do this.`)),
      button('Less like this', send('less', 'Noted: fewer ideas like this.', `${name} will not do this, and proposes fewer ideas of this kind.`), { kind: 'soft' }),
    ),
    h('p', { class: 'card-hint' }, 'Do it starts the work now. Every answer teaches it what you want to hear about.'),
    note.el,
  )
}

/**
 * A card an add-on part put up (registerCards): a title, a text, the details folded, and one
 * button per action. The note goes along with whichever button is pressed; an action called
 * "edit" needs one, because the note says what to change.
 */
/**
 * A handoff card says in its last lines what leaves this home ("Only the words above are
 * shared…"). Everything before that line is the words themselves. A card that puts the words in
 * `detail` needs none of this; this is for one that has only a text.
 */
const SAYS_WHAT = /^(Only the words|Only this line|This came from|This was approved|I finished what)/
function wordsOf(text) {
  const parts = String(text ?? '').split(/\n{2,}/).filter(Boolean)
  const at = parts.findIndex((part, i) => i > 0 && SAYS_WHAT.test(part))
  return at > 0 ? { words: parts.slice(0, at).join('\n\n'), rest: parts.slice(at) } : { words: '', rest: parts }
}
const PRIVACY = /^Only (the words|this line)|Only this line would be added\.?$/

function partCard(c, key) {
  const name = state.snap?.name ?? 'It'
  const handoff = c.part === 'handoff'
  const edits = c.actions.some((a) => a.id === 'edit')
  const partName = c.part.charAt(0).toUpperCase() + c.part.slice(1)
  const { words, rest } = handoff && !c.detail ? wordsOf(c.text) : { words: '', rest: String(c.text ?? '').split(/\n{2,}/).filter(Boolean) }
  // With an Edit button the field holds the new text; otherwise it is a note that goes along with the answer.
  const field = edits ? h('textarea', { class: 'input card-edit', rows: 4, 'aria-label': 'The new words', placeholder: 'The new words' }) : null
  const note = edits ? { input: field, el: h('details', { class: 'card-note' }, h('summary', {}, 'Change the words'), field) } : c.detail || handoff ? noteField() : null
  const press = (action) => async (e) => {
    const el = e.currentTarget.closest('.card')
    const send = () => api(`/api/cards/${encodeURIComponent(c.part)}/${encodeURIComponent(c.id)}`, { body: { action: action.id, note: note?.input.value ?? '' } })
    if (action.id !== 'edit') return answer(el, key, send, (r) => r?.text || `${action.label}.`, () => (handoff && action.primary && /^(share|send)$/.test(action.id) ? 'Only the words that were shown are shared. Nothing else goes with them.' : handoff ? '' : `${name} takes it from here.`))
    if (!field.value.trim()) {
      // The first tap opens the words to change. For a handoff, only the request itself: the added context stays unless you write it below a line of three dashes.
      note.el.open = true
      field.value = (words || c.detail || '').split(/\n\nAdded for [^\n]+:\n/)[0]
      return field.focus()
    }
    // An edit leaves the card open with the new words on it, so nothing is folded away.
    const button_ = e.currentTarget
    button_.disabled = true
    try {
      const result = await send()
      toast(result?.text || 'Changed.', result?.ok === false ? 'error' : 'ok', 'card')
      if (result?.ok !== false) field.value = ''
      refresh()
    } catch (err) {
      toast(err.message, 'error', 'card')
    }
    button_.disabled = false
  }
  const lines = c.detail ? c.detail.split('\n').length : 0
  const says = (part) => (PRIVACY.test(part) ? h('p', { class: 'card-privacy' }, icon('shield', 16), h('span', {}, part)) : h('p', { class: 'card-text' }, part))
  const sharing = handoff && c.actions.some((a) => /^(share|send)$/.test(a.id))
  return h(
    'article',
    { class: 'card card-part', 'aria-label': c.title },
    h('header', { class: 'card-head' }, explain(c.part) ? tip(h('button', { type: 'button', class: 'tag tag-accent tag-term' }, partName), explain(c.part)) : h('span', { class: 'tag tag-accent' }, partName), h('span', { class: 'card-meta' }, relative(c.created, now()))),
    h('p', { class: 'card-title' }, c.title),
    words && h('pre', { class: 'card-call card-words', tabindex: 0, 'aria-label': 'The exact words' }, words),
    rest.map(says),
    // For a handoff the details are the exact words that would be shared, so they are open: you approve what you can see.
    c.detail && h('details', { class: 'card-detail', open: handoff || lines <= 10 }, h('summary', {}, handoff ? 'The exact words that would be shared' : 'The details'), h('pre', { class: 'card-call card-words', tabindex: 0 }, c.detail)),
    sharing && !rest.some((part) => PRIVACY.test(part)) && h('p', { class: 'card-privacy' }, icon('shield', 16), h('span', {}, 'Only the words shown here are shared. Nothing else from your memory, your files or your conversation goes with them.')),
    h('div', { class: 'card-actions' }, c.actions.map((action) => button(action.label, press(action), { kind: action.primary ? 'primary' : /^(no|deny|decline|refuse|drop|discard|skip)$/.test(action.id) ? 'soft' : 'plain' }))),
    note && h('p', { class: 'card-hint' }, edits ? 'One tap answers. To change the words first, tap Edit, change them and tap Edit again: the card then shows the new words, and nothing leaves until you say so.' : 'One tap answers. A note, if you add one, goes along with it.'),
    note?.el,
  )
}

function card(c) {
  if (c.held) return h('article', { class: 'card is-answered' })
  const key = keyOf(c)
  return c.type === 'approval' ? approvalCard(c, key) : c.type === 'question' ? questionCard(c, key) : c.type === 'part' ? partCard(c, key) : ideaCard(c, key)
}

function renderCards(snap) {
  // A card just answered stays where it was while it shows the result, so nothing jumps under the thumb.
  const items = held.place(snap.cards, keyOf)
  countEl.textContent = snap.cards.length ? String(snap.cards.length) : ''
  countEl.hidden = !snap.cards.length
  root.querySelector('.cards-empty').hidden = items.length > 0
  // The age on a card is drawn once; leaving it out of the signature keeps a card (and a half-typed note) in place.
  keyed(cardsBox, items, (c) => (c.held ? c.key : keyOf(c)), card, (c) => (c.held || held.has(keyOf(c)) ? 'held' : JSON.stringify({ ...c, created: 0, name: snap.name })))
}

// --- ready for you: drafts it prepared before being asked -------------------------------------------

/** How many drafts the Now view shows before it points at the Ready view. */
const READY_HERE = 2

function renderReady() {
  if (!root || root.hidden) return
  const on = drafts.available()
  readyBlock.hidden = !on
  if (!on) return
  const open = drafts.prepared.open
  renderDrafts()
  const count = open?.length ?? 0
  readyCount.textContent = count ? String(count) : ''
  readyCount.hidden = !count
  const rest = count - READY_HERE
  put(readyMore, !open ? h('p', { class: 'hint' }, 'Loading') : !readyBox.childElementCount ? h('p', { class: 'hint' }, `Nothing prepared right now. When ${state.snap?.name ?? 'it'} sees something you will have to answer or write, the draft shows up here before you ask.`) : rest > 0 ? h('button', { type: 'button', class: 'link', onclick: () => go('ready') }, `and ${plural(rest, 'more draft')}`) : null)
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
    h('div', { class: 'run-main' }, h('button', { type: 'button', class: 'link run-title', onclick: () => openInspector(w.event) }, w.title), h('div', { class: 'run-sub' }, tip(h('button', { type: 'button', class: 'tag tag-term' }, `${w.lane} lane`), explain('lane')), h('span', { data: { since: w.started ?? '' } }, w.started ? `for ${duration(now() - w.started)}` : 'starting'), h('span', { class: 'run-step mono' }))),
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
  once(chipsBox, [snap.queue.length, snap.mode, power.level, sandbox, snap.channels], () => [
    snap.queue.length ? h('button', { type: 'button', class: 'chip chip-link', onclick: () => go('work', 'lanes') }, `${plural(snap.queue.length, 'thing')} waiting in the queue`) : null,
    h('button', { type: 'button', class: 'chip chip-link', title: levelOf(power.level ?? (snap.mode === 'careful' ? 'careful' : 'full')).says, onclick: () => go('yours', 'power') }, icon('shield', 14), levelOf(power.level ?? (snap.mode === 'careful' ? 'careful' : 'full')).short),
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
    out.push({ kind: 'danger', title: rules ? 'The rules file has a problem' : 'The settings have a problem', text: `${problem} ${rules ? 'Until it is fixed, the last rules that worked stay in force.' : 'Until it is fixed, the last good settings stay in force.'}`, actions: [button(rules ? 'Open the rules' : 'Open the settings', () => go('settings', rules ? 'rules' : 'config'), { small: true, kind: 'primary' })] })
  }
  if (snap.overBudget) out.push({ kind: 'warn', title: 'Unasked background work is paused', text: `${snap.overBudget.charAt(0).toUpperCase()}${snap.overBudget.slice(1)}. It still answers you and does what you ask.`, actions: [button('Change the limits', () => go('settings', 'config', 'limits'), { small: true, kind: 'primary' }), button('See usage', () => go('usage'), { small: true })] })
  if (snap.paused) out.push({ kind: 'warn', title: 'Routines are paused', text: `Three background turns failed in a row, so routines wait until ${when(snap.paused, now(), tz())}.`, actions: [button('See what failed', () => go('work', 'events', 'failed'), { small: true, kind: 'primary' })] })
  // A mode that is on changes how it behaves: say which, until when, and how to end it, so nobody has to wonder.
  for (const mode of onNow()) {
    const until = untilText(mode.until)
    const off = (e) => act(e.currentTarget, async () => toast((await switchMode(mode.name, false))?.text || `${mode.name} is off.`))
    out.push({ kind: 'info', icon: 'bolt', title: `${mode.name} is on${until ? ` until ${until}` : mode.why === 'schedule' ? ', on its schedule' : ''}`, text: `${mode.description ? `${mode.description.replace(/\.?$/, '.')} ` : ''}While it is on, its settings lie over yours.`, actions: [button('Switch off', off, { small: true, kind: 'primary' }), button('What it changes', () => go('yours', 'modes', mode.name), { small: true })] })
  }
  if (snap.quietUntil) out.push({ kind: 'info', title: `Quiet until ${when(snap.quietUntil, now(), tz())}`, text: 'Unprompted messages and routines wait. Urgent messages still come through.', actions: [button('End quiet now', command('/quiet off'), { small: true, kind: 'primary' })] })
  else if (snap.quiet) out.push({ kind: 'info', title: 'Quiet hours', text: 'Unprompted messages wait until quiet hours end. Urgent ones still come through.', actions: [button('Change quiet hours', () => go('settings', 'config', 'quietHours'), { small: true })] })
  return out
}

function renderNotices(snap) {
  once(noticesBox, [snap.problems, snap.overBudget, snap.paused, snap.quietUntil, snap.quiet, onNow()], () => notices(snap).map((n) => h('div', { class: `banner banner-${n.kind}`, role: n.kind === 'danger' ? 'alert' : 'note' }, icon(n.icon ?? (n.kind === 'info' ? 'pause' : 'warn'), 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, n.title), h('p', { class: 'banner-text' }, n.text)), h('div', { class: 'banner-actions' }, n.actions))))
}

// --- dials: the few choices worth one tap --------------------------------------------------------

function renderDials(snap) {
  const run = (text) => act(null, async () => toast((await api('/api/command', { body: { text } })).text))
  const level = levelOf(power.level ?? (snap.mode === 'careful' ? 'careful' : 'full'))
  once(dialsBox, [snap.initiative, snap.quietUntil, snap.quiet, snap.mode, power.level], () => [
    h('div', { class: 'dial' }, h('div', { class: 'dial-head' }, h('span', { class: 'dial-name', id: 'dial-initiative' }, 'Initiative'), h('span', { class: 'dial-value' }, `Level ${snap.initiative}`)), segmented([1, 2, 3, 4].map((n) => ({ value: n, label: String(n), title: INITIATIVE[n] })), snap.initiative, (n) => n !== snap.initiative && run(`/initiative ${n}`), 'Initiative'), h('p', { class: 'dial-hint' }, INITIATIVE[snap.initiative])),
    h(
      'div',
      { class: 'dial' },
      h('div', { class: 'dial-head' }, h('span', { class: 'dial-name' }, 'Quiet'), h('span', { class: 'dial-value' }, snap.quietUntil ? `until ${when(snap.quietUntil, now(), tz())}` : snap.quiet ? 'quiet hours' : 'off')),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Quiet' }, [['1h', '1 hour'], ['2h', '2 hours'], ['8h', '8 hours']].map(([arg, label]) => h('button', { type: 'button', class: 'seg-item', onclick: () => run(`/quiet ${arg}`) }, label)), h('button', { type: 'button', class: 'seg-item', disabled: !snap.quietUntil, onclick: () => run('/quiet off') }, 'End')),
      h('p', { class: 'dial-hint' }, 'Holds unprompted messages and routines for that long. Urgent messages still come through.'),
    ),
    // How much it does by itself: the level in force, and one tap to the four choices.
    h('div', { class: 'dial' }, h('div', { class: 'dial-head' }, h('span', { class: 'dial-name' }, 'Power'), h('span', { class: 'dial-value' }, level.short)), h('p', { class: 'dial-hint' }, level.brief), button('Change how much it does alone', () => go('yours', 'power'), { small: true, kind: 'soft', icon: 'shield' })),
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
  // The limits on tokens and turns a day: each is drawn only when one is set.
  const extra = [[snap.tokens?.today, snap.tokens?.dailyLimit, 'Tokens today', compact], [snap.turns?.today, snap.turns?.dailyLimit, 'Turns today', String], [snap.turns?.unasked, snap.turns?.unaskedLimit, 'Unasked turns today', String]].filter(([used, limit]) => typeof used === 'number' && limit > 0)
  once(todayBox, [snap.usage, snap.spent, snap.tokens, snap.turns], () => [
    h('div', { class: 'stats' }, h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, String(turns)), h('span', { class: 'stat-label' }, turns === 1 ? 'turn today' : 'turns today')), h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, compact(tokens)), h('span', { class: 'stat-label' }, 'tokens')), h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, money(today)), h('span', { class: 'stat-label' }, 'spent today'))),
    dailyLimit > 0 && h('div', { class: 'cap' }, h('div', { class: 'cap-text' }, h('span', {}, 'Today'), h('span', {}, `${money(today)} of ${money(dailyLimit)}`)), meter(today, dailyLimit, 'Spent today against the daily cap')),
    monthlyLimit > 0 && h('div', { class: 'cap' }, h('div', { class: 'cap-text' }, h('span', {}, 'This month'), h('span', {}, `${money(month)} of ${money(monthlyLimit)}`)), meter(month, monthlyLimit, 'Spent this month against the monthly cap')),
    extra.map(([used, limit, label, write]) => h('div', { class: 'cap' }, h('div', { class: 'cap-text' }, h('span', {}, label), h('span', {}, `${write(used)} of ${write(limit)}`)), meter(used, limit, `${label} against the limit`))),
    !dailyLimit && !monthlyLimit && h('p', { class: 'hint' }, `${money(month)} this month. No spending cap is set.`),
  ])
  const last = [...snap.messages].reverse().find((m) => m.role === 'assistant')
  once(latestBox, [last?.id, snap.name], () => last ? [h('p', { class: 'latest-text' }, last.text.replace(/[*_`#>]/g, '').slice(0, 260), last.text.length > 260 ? '…' : ''), h('p', { class: 'latest-when' }, when(last.created, t, tz()), last.channel === 'notify' ? ' · on its own' : '')] : h('p', { class: 'hint' }, `Nothing yet. Say hello, or tell ${snap.name} what to keep an eye on.`))
}

function render() {
  const snap = state.snap
  if (!snap || !root || root.hidden) return
  renderCards(snap)
  renderReady()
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
    held = holder(cardsBox, render)
    readyBox = h('div', { class: 'preps' })
    readyMore = h('div', { class: 'preps-more' })
    readyCount = h('span', { class: 'count count-quiet', hidden: true })
    renderDrafts = drafts.draftList(readyBox, { limit: READY_HERE })
    readyBlock = section('Ready for you', [h('p', { class: 'hint' }, 'Drafts it prepared before you asked. Edit, copy, or hand one back. Nothing is sent until you press Do it.'), readyBox, readyMore], [readyCount, button('All', () => go('ready'), { small: true, kind: 'quiet' })], 'block-ready')
    readyBlock.hidden = true
    const quick = h('input', { class: 'input', type: 'text', placeholder: 'Tell it something', 'aria-label': 'A quick message', enterkeyhint: 'send' })
    const quickForm = h('form', { class: 'quick', onsubmit: async (e) => {
      e.preventDefault()
      const text = quick.value.trim()
      if (!text) return
      quick.value = ''
      await act(null, () => api('/api/message', { body: { text } }))
      go('chat')
    } }, quick, canListen() ? button('', () => go('chat', 'talk'), { icon: 'mic', title: 'Talk by voice', class: 'btn btn-icon quick-talk' }) : null, h('button', { type: 'submit', class: 'btn btn-primary' }, icon('send', 16), h('span', {}, 'Send')))
    put(
      el,
      h('h1', { class: 'view-title' }, 'Now'),
      // Install the app, turn notifications on: offered once per device, until done or put off (pocket.js).
      pocketBlock(),
      h(
        'div',
        { class: 'now-grid' },
        h(
          'div',
          { class: 'now-main' },
          didBlock(() => !!root && !root.hidden),
          todayBlock(),
          section('Needs you', [cardsBox, h('div', { class: 'cards-empty' }, empty('Nothing needs you.', 'When it has a question or an idea, or the rules hold a call back (after it read text someone else wrote, say), the card shows up here, and one tap answers it.'))], countEl, 'block-cards'),
          readyBlock,
          noticesBox,
          section('Right now', [runsBox, chipsBox]),
          section('Latest from it', [latestBox, quickForm], button('Open the chat', () => go('chat'), { small: true, kind: 'quiet', icon: 'chat' })),
        ),
        h('div', { class: 'now-side' }, section('Dials', dialsBox), section(term('open loop', 'Open loops'), loopsBox, button('All', () => go('work', 'loops'), { small: true, kind: 'quiet' })), section('Coming up', comingBox, button('All', () => go('work', 'schedules'), { small: true, kind: 'quiet' })), section('Today', todayBox, button('Usage', () => go('usage'), { small: true, kind: 'quiet' }))),
      ),
    )
    on('state', render)
    on('ready', render)
    on('prepared', renderReady)
    on('modes', render)
    on('power', render)
    on('live', () => root && !root.hidden && renderSteps())
    // The "for 12s" on running work counts up without asking the server.
    setInterval(() => {
      if (!root || root.hidden) return
      for (const el of root.querySelectorAll('[data-since]')) if (el.dataset.since) el.textContent = `for ${duration(now() - Number(el.dataset.since))}`
    }, 1000)
  },
  show() {
    render()
    showDid()
  },
  /** Leaving the view: "Updated" notes that were on screen count as seen, and so does what it did. */
  hide() {
    drafts.leftView()
    markSeen()
  },
}
