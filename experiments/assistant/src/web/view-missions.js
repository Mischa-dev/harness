// "Missions": goals it works on over days. The list (#/missions) has one card per mission:
// the goal, a bar of milestones reached, its status, when it moves next, the latest lines of
// its log, and buttons (pause or resume, drop, do the next step now). A mission's own page
// (#/missions/<id>) has the plan as a timeline of milestones beside the whole log, and the
// crews it ran. Crews started outside a mission are listed under the cards.
//
// What is shown is worked out in missions.js (tested in Node); this file only draws it. The
// view exists only when the missions part is loaded (GET /api/missions). docs/missions.md has
// the owner's guide.

import { button, empty, h, icon, keyed, put } from './dom.js'
import { when } from './format.js'
import { openInspector } from './inspector.js'
import { actionsFor, crewText, isOpen, logLine, nextText, progressOf, sortMissions, statusOf, summaryText, timeline } from './missions.js'
import { api, has, now, on, state, tz } from './state.js'
import { act, confirmButton, go, longText, toast } from './ui.js'

let root, listPage, onePage, lead, cards, crewsBox, emptyBox
let open = null
const data = { list: null, error: '', one: null, oneError: '' }

const available = () => has('GET', '/api/missions')

async function load() {
  try {
    data.list = await api('/api/missions')
    data.error = ''
  } catch (e) {
    data.error = e.message
  }
  drawList()
}

async function loadOne(id) {
  try {
    data.one = await api(`/api/missions/${id}`)
    data.oneError = ''
  } catch (e) {
    data.one = null
    data.oneError = e.message
  }
  drawOne()
}

/** Press a mission's button: the server says what happened, and both pages are read again. */
async function press(control, m, action) {
  const result = await act(control, () => api(`/api/missions/${m.id}/${action}`, { method: 'POST', body: {} }))
  if (!result) return
  toast(result.text, result.ok ? 'ok' : 'error', `mission:${m.id}`)
  await load()
  if (open === m.id) await loadOne(m.id)
}

function actionButtons(m) {
  return h(
    'div',
    { class: 'mission-actions' },
    actionsFor(m).map((a) => (a.sure ? confirmButton(a.label, a.sure, () => press(null, m, a.id), { icon: a.icon, kind: 'quiet' }) : button(a.label, (e) => press(e.currentTarget, m, a.id), { small: true, icon: a.icon, kind: a.primary ? 'primary' : 'plain' }))),
  )
}

const statusTagOf = (m) => {
  const s = statusOf(m)
  return h('span', { class: `tag tag-${s.tone}` }, s.word)
}

function progressBar(m) {
  const p = progressOf(m)
  return h(
    'div',
    { class: 'mission-progress' },
    h('div', { class: 'mission-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': p.total || 1, 'aria-valuenow': p.total ? p.done : m.status === 'done' ? 1 : 0, 'aria-label': `Milestones reached: ${p.label}` }, (m.milestones?.length ? m.milestones : [{ state: m.status === 'done' ? 'done' : 'todo' }]).map((x) => h('span', { class: `mission-seg mission-seg-${x.state}` }))),
    h('span', { class: 'mission-progress-label' }, p.label),
  )
}

function logItem(entry, full) {
  const line = logLine(entry)
  // On a card: one line each, the word first, the time on hover. The page has the whole line.
  if (!full) return h('li', { class: ['mission-log-item', line.strong && 'is-strong', line.tone && `is-${line.tone}`], title: when(line.at, now(), tz()) }, h('span', { class: 'mission-log-word' }, line.word), ' ', h('span', { class: 'mission-log-text' }, line.text))
  return h(
    'li',
    { class: ['mission-log-item', line.strong && 'is-strong', line.tone && `is-${line.tone}`] },
    h('span', { class: 'mission-log-word' }, line.word),
    h(
      'span',
      { class: 'mission-log-text' },
      line.outside ? h('span', { class: 'tag tag-warn', title: 'Written by a turn that had read outside content' }, 'outside') : null,
      ' ',
      line.text,
      full && line.evidence ? h('span', { class: 'mission-evidence' }, ` Evidence: ${line.evidence}`) : null,
    ),
    h('span', { class: 'mission-log-meta' }, h('time', {}, when(line.at, now(), tz())), full && line.event ? button(`#${line.event}`, () => openInspector(line.event), { kind: 'quiet', small: true, title: `Open turn #${line.event}` }) : null),
  )
}

function card(m) {
  const log = (m.log ?? []).slice(-2)
  return h(
    'article',
    { class: ['mission-card', !isOpen(m) && 'is-finished'] },
    h('div', { class: 'mission-head' }, h('button', { type: 'button', class: 'mission-title', onclick: () => go('missions', String(m.id)) }, h('span', { class: 'mission-id' }, `#${m.id}`), ' ', m.title), statusTagOf(m)),
    h('p', { class: 'mission-goal' }, m.goal),
    progressBar(m),
    h('p', { class: 'mission-next' }, icon('clock', 15), h('span', {}, nextText(m, now(), tz()))),
    log.length ? h('ul', { class: 'mission-log is-short' }, log.map((l) => logItem(l, false))) : null,
    isOpen(m) ? h('div', { class: 'mission-foot' }, actionButtons(m)) : null,
  )
}

function crewCard(crew) {
  return h(
    'li',
    { class: 'mission-crew' },
    h('div', { class: 'mission-crew-head' }, h('strong', {}, `Crew #${crew.id}`), h('span', { class: 'hint' }, crewText(crew)), crew.outside ? h('span', { class: 'tag tag-warn' }, 'outside') : null),
    h('p', { class: 'mission-crew-goal' }, crew.goal),
    h(
      'ul',
      { class: 'mission-crew-turns' },
      crew.turns.map((t) => h('li', {}, h('span', { class: `tag tag-${t.status === 'done' ? 'ok' : t.status === 'queued' ? 'accent' : 'danger'}` }, t.status === 'queued' ? 'working' : t.status), ' ', `${t.role}${t.profile ? ` (${t.profile})` : ''}${crew.mode === 'review' ? `, round ${t.round}` : ''}`, t.event > 0 ? button(`#${t.event}`, () => openInspector(t.event), { kind: 'quiet', small: true, title: `Open turn #${t.event}` }) : null)),
    ),
    crew.result ? h('details', { class: 'mission-crew-result' }, h('summary', {}, 'Result'), longText(crew.result, 1600)) : null,
  )
}

function drawList() {
  if (!root || listPage.hidden) return
  const list = data.list
  if (!list) {
    put(emptyBox, data.error ? empty('The missions could not be loaded.', data.error, button('Try again', load, { small: true })) : h('p', { class: 'hint' }, 'Loading'))
    emptyBox.hidden = false
    return
  }
  const missions = sortMissions(list.missions)
  lead.textContent = summaryText(missions, list.limits)
  lead.hidden = !missions.length
  emptyBox.hidden = missions.length > 0
  if (!missions.length) put(emptyBox, empty('No missions yet.', 'A mission is a goal it works on over days, one step at a time: finding a flat, getting a refund, getting a project over the line. Ask in the chat ("make it a mission to find a new dentist"), or let it start one itself at initiative 3 or 4. Each one shows here with its plan, its progress and what it did.'))
  keyed(cards, missions, (m) => m.id, card, (m) => JSON.stringify([m, Math.floor(now() / 60_000)]))
  crewsBox.hidden = !list.crews.length
  if (list.crews.length) put(crewsBox, h('h2', { class: 'mission-section-title' }, 'Crews outside missions'), h('ul', { class: 'mission-crews' }, list.crews.map(crewCard)))
}

function drawOne() {
  if (!root || onePage.hidden) return
  const back = button('All missions', () => go('missions'), { small: true, kind: 'quiet', icon: 'up' })
  if (!data.one) {
    put(onePage, back, data.oneError ? empty('This mission could not be loaded.', data.oneError) : h('p', { class: 'hint' }, 'Loading'))
    return
  }
  const { mission: m, crews } = data.one
  const facts = [
    ['Goal', m.goal],
    ['Why it matters', m.why],
    ['Done when', m.doneWhen],
    ['Now', nextText(m, now(), tz())],
    m.status === 'waiting' && m.followUp ? ['Follow-up', m.followUp] : null,
    m.outcome ? [m.status === 'done' ? 'Outcome' : 'Why it ended', m.outcome] : null,
    ['Started', `${when(m.created, now(), tz())}, ${m.origin === 'owner' ? 'because you asked' : 'by itself'} · ${m.turns} ${m.turns === 1 ? 'turn' : 'turns'} so far`],
  ].filter((f) => f && f[1])
  const steps = timeline(m)
  put(
    onePage,
    back,
    h('div', { class: 'mission-page-head' }, h('h1', { class: 'view-title' }, h('span', { class: 'mission-id' }, `#${m.id}`), ' ', m.title), statusTagOf(m)),
    m.outside ? h('p', { class: 'hint mission-outside' }, icon('warn', 15), ' A turn that read outside content started or changed this mission. With the outside-text guard on, its effects beyond its own folders ask you first.') : null,
    h('dl', { class: 'mission-facts' }, facts.map(([label, value]) => h('div', { class: 'fact' }, h('dt', {}, label), h('dd', {}, value)))),
    progressBar(m),
    actionButtons(m),
    h(
      'div',
      { class: 'mission-columns' },
      h(
        'section',
        { class: 'block' },
        h('div', { class: 'block-head' }, h('h2', {}, 'Plan')),
        steps.length
          ? h(
              'ol',
              { class: 'mission-timeline' },
              steps.map((s) =>
                h(
                  'li',
                  { class: ['mission-milestone', `is-${s.state}`, s.current && 'is-current'] },
                  h('span', { class: 'mission-dot', 'aria-hidden': 'true' }, s.state === 'done' ? icon('check', 13) : String(s.n)),
                  h(
                    'div',
                    { class: 'mission-milestone-body' },
                    h('p', { class: 'mission-milestone-title' }, s.title, s.current ? h('span', { class: 'tag tag-accent' }, 'now') : null, s.state === 'done' && s.doneAt ? h('span', { class: 'hint' }, ` reached ${when(s.doneAt, now(), tz())}`) : null),
                    s.check ? h('p', { class: 'hint' }, `Check: ${s.check}`) : null,
                    s.steps.length ? h('ul', { class: 'mission-steps' }, s.steps.map((step) => h('li', {}, step))) : null,
                  ),
                ),
              ),
            )
          : h('p', { class: 'hint' }, m.status === 'planning' ? 'No plan yet. Its first turn writes one.' : 'No plan.'),
      ),
      h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Log')), m.log.length ? h('ul', { class: 'mission-log' }, [...m.log].reverse().map((l) => logItem(l, true))) : h('p', { class: 'hint' }, 'Nothing yet.')),
    ),
    crews.length ? h('section', { class: 'block mission-crews-block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Crews')), h('ul', { class: 'mission-crews' }, crews.map(crewCard))) : null,
  )
}

function show(id) {
  open = id ? Number(id) : null
  listPage.hidden = open !== null
  onePage.hidden = open === null
  if (open === null) {
    drawList()
    void load()
  } else {
    drawOne()
    void loadOne(open)
  }
}

let soon
/** Many changes close together cost one reload. */
function reloadSoon() {
  clearTimeout(soon)
  soon = setTimeout(() => {
    if (!root || root.hidden) return
    if (open === null) void load()
    else void loadOne(open)
  }, 150)
}

export default {
  id: 'missions',
  label: 'Missions',
  icon: 'mission',
  when: available,
  /** Blocked missions wait for you. */
  badge: () => state.snap?.parts?.missions?.blocked ?? 0,
  init(el) {
    root = el
    lead = h('p', { class: 'lead', hidden: true })
    cards = h('div', { class: 'mission-cards' })
    emptyBox = h('div', { class: 'block', hidden: true })
    crewsBox = h('section', { class: 'mission-crews-outside', hidden: true })
    listPage = h('div', { class: 'mission-list-page' }, h('h1', { class: 'view-title' }, 'Missions'), lead, emptyBox, cards, crewsBox)
    onePage = h('div', { class: 'mission-page', hidden: true })
    put(el, listPage, onePage)
    on('changed', (what) => (what === 'missions' || what === 'activity') && reloadSoon())
  },
  show([id]) {
    show(id)
  },
  /** Each open mission is a place the palette can jump to. */
  places: () => (data.list?.missions ?? []).filter(isOpen).map((m) => ({ kind: 'Mission', label: m.title, hint: m.goal, path: ['missions', String(m.id)] })),
}
