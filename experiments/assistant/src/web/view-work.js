// "Work": what it has done and is doing. Events (every piece of work, with filters; a row
// opens the inspector), open loops, schedules, routines, lanes with their queue, and, when
// the sources part is loaded, the things it checks on a timer.
//
// A new tab is an entry in TABS with a draw function; give it `when` to show it only if a
// route exists.

import { button, empty, h, icon, put, tabs } from './dom.js'
import { compact, cronText, duration, money, plural, relative, when } from './format.js'
import { openInspector } from './inspector.js'
import { api, has, now, on, state, tz } from './state.js'
import { act, confirmButton, go, statusTag, toast } from './ui.js'

let root, tabsBox, body
let tab = 'events'

/** A time as the optional parts may send it: milliseconds, or an ISO string. */
const stamp = (value) => (typeof value === 'number' ? value : value ? Date.parse(value) : 0)

// --- events --------------------------------------------------------------------------------------

const filter = { status: '', lane: '', kind: '' }
let events = []
let turnInfo = new Map()
let more = true
let wanted = 60
let listBox
let drawnSig = ''

async function loadEvents(extend = false) {
  if (extend) wanted = Math.min(wanted + 60, 300)
  const query = new URLSearchParams({ limit: String(wanted) })
  for (const [key, value] of Object.entries(filter)) if (value) query.set(key, value)
  try {
    events = (await api(`/api/events?${query}`)).events
    more = events.length >= wanted && wanted < 300
    if (events.length) {
      const found = await api(`/api/turns?ids=${events.map((e) => e.id).join(',')}`).catch(() => ({ turns: [] }))
      turnInfo = new Map(found.turns.map((t) => [t.id, t]))
    }
    // Drawn again only when a row changed, so a click is never lost to a redraw.
    const sig = JSON.stringify([events, [...turnInfo]])
    if (sig === drawnSig && listBox?.querySelector('table')) return
    drawnSig = sig
    drawEvents()
  } catch (e) {
    if (listBox) put(listBox, empty('The list could not be loaded.', e.message, button('Try again', () => loadEvents(), { small: true })))
  }
}

function drawEvents() {
  if (!listBox || tab !== 'events') return
  const t = now()
  if (!events.length) {
    drawnSig = ''
    const filtered = Object.values(filter).some(Boolean)
    return put(listBox, empty(filtered ? 'Nothing matches these filters.' : 'Nothing has run yet.', filtered ? 'Clear a filter to see more.' : 'Every message you send, routine, schedule and background task shows up here with what it did.', filtered ? button('Clear the filters', () => {
      filter.status = filter.lane = filter.kind = ''
      draw()
    }, { small: true }) : null))
  }
  put(
    listBox,
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'table table-events' },
        h('thead', {}, h('tr', {}, ['State', 'What', 'Lane', 'When', 'Took', 'Tools', 'Cost'].map((name, at) => h('th', { scope: 'col', class: at >= 4 ? 'num' : '' }, name)))),
        h(
          'tbody',
          {},
          events.map((e) => {
            const info = turnInfo.get(e.id)
            const took = e.started && e.finished ? e.finished - e.started : null
            // A message is named by what was said, not by "Your message".
            const title = info?.said ? `"${info.said}"` : e.title
            return h(
              'tr',
              { class: 'row-link' },
              h('td', {}, statusTag(e.status)),
              h('td', { class: 'cell-main' }, h('button', { type: 'button', class: 'link cell-title', onclick: () => openInspector(e.id) }, title), h('span', { class: 'cell-sub' }, `#${e.id} · ${e.kind}`, h('span', { class: 'only-small' }, `${e.lane === e.kind ? '' : ` · ${e.lane}`} · ${when(e.started ?? e.created, t, tz())}${took === null ? '' : ` · ${duration(took)}`}${info?.cost ? ` · ${money(info.cost)}` : ''}`), e.error ? ` · ${e.error.slice(0, 140)}` : '')),
              h('td', {}, h('span', { class: 'tag' }, e.lane)),
              h('td', { class: 'nowrap', title: relative(e.created, t) }, when(e.started ?? e.created, t, tz())),
              h('td', { class: 'num nowrap' }, took === null ? '' : duration(took)),
              h('td', { class: 'num' }, info && e.started ? String(info.tools + info.refused) : ''),
              h('td', { class: 'num nowrap' }, info?.cost ? money(info.cost) : ''),
            )
          }),
        ),
      ),
    ),
    more ? h('div', { class: 'more-row' }, button('Show more', (e) => act(e.currentTarget, () => loadEvents(true)), { small: true })) : null,
  )
}

function select(label, value, options, onpick) {
  const control = h('select', { class: 'input input-select', 'aria-label': label }, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)))
  control.addEventListener('change', () => onpick(control.value))
  return h('label', { class: 'filter' }, h('span', {}, label), control)
}

function eventsTab() {
  const snap = state.snap
  const kinds = [...new Set(['chat', 'routine', 'job', 'task', 'approved', 'answer', 'pitch', 'hook', 'source', ...events.map((e) => e.kind), filter.kind].filter(Boolean))]
  const lanes = [...new Set([...Object.keys(snap?.lanes ?? {}), filter.lane].filter(Boolean))]
  const pick = (key) => (value) => {
    filter[key] = value
    wanted = 60
    loadEvents()
  }
  listBox = h('div', { class: 'events' }, h('p', { class: 'hint' }, 'Loading'))
  drawnSig = ''
  loadEvents()
  return [
    h('div', { class: 'filters' }, select('State', filter.status, [['', 'Any'], ['running', 'Running'], ['queued', 'Waiting'], ['done', 'Done'], ['failed', 'Failed'], ['cancelled', 'Stopped']], pick('status')), select('Lane', filter.lane, [['', 'Any'], ...lanes.map((l) => [l, l])], pick('lane')), select('Kind', filter.kind, [['', 'Any'], ...kinds.map((k) => [k, k])], pick('kind'))),
    listBox,
  ]
}

// --- open loops ----------------------------------------------------------------------------------

function loopsTab() {
  const loops = state.snap?.loops ?? []
  const t = now()
  if (!loops.length) return empty('No open loops.', 'When it promises something, or you are waiting on something, it records a loop and sees it at the start of every turn until it is closed.')
  const close = (loop, dropped) => (e) => act(e.currentTarget, async () => {
    const done = await api(`/api/loops/${loop.id}/close`, { body: { dropped, outcome: dropped ? 'dropped by the owner' : 'closed by the owner' } })
    toast(done.closed ? (dropped ? `Dropped: ${loop.title}` : `Done: ${loop.title}`) : 'It was already closed.')
  })
  return h('ul', { class: 'items' }, loops.map((l) => h('li', { class: 'item' }, h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, l.title), l.detail && h('p', { class: 'item-text' }, l.detail), h('p', { class: 'item-sub' }, `#${l.id}`, l.due ? h('span', { class: l.due < t ? 'late' : '' }, ` · due ${when(l.due, t, tz())}${l.due < t ? ' (late)' : ''}`) : ' · no due time', ` · opened ${relative(l.created, t)}`)), h('div', { class: 'item-actions' }, button('Done', close(l, false), { small: true, icon: 'check', title: 'Close this loop as done' }), button('Drop', close(l, true), { small: true, kind: 'quiet', title: 'Close this loop: it no longer matters' })))))
}

// --- schedules -----------------------------------------------------------------------------------

function schedulesTab() {
  const jobs = state.snap?.schedules ?? []
  const t = now()
  if (!jobs.length) return empty('Nothing scheduled.', 'Ask it to remind you of something or to check something later, and the schedule it sets for itself shows here.')
  return h('ul', { class: 'items' }, jobs.map((j) => h('li', { class: 'item' }, h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, j.title, j.tainted ? h('span', { class: 'tag tag-warn', title: 'It was set in a turn that had read outside content, so it starts out distrusting.' }, 'from outside content') : null), h('p', { class: 'item-sub' }, `#${j.id} · ${j.cron ? cronText(j.cron) : j.every_min ? `every ${j.every_min} min` : 'once'} · next ${when(j.due, t, tz())} (${relative(j.due, t)})`, j.runs ? ` · ran ${plural(j.runs, 'time')}` : ''), h('details', { class: 'item-more' }, h('summary', {}, 'What it will be told'), h('pre', { class: 'pre' }, j.prompt))), h('div', { class: 'item-actions' }, confirmButton('Delete', 'Delete for good?', async () => {
    const done = await api(`/api/schedules/${j.id}`, { method: 'DELETE' })
    toast(done.cancelled ? `Deleted: ${j.title}` : 'It was already gone.')
  }, { icon: 'trash' })))))
}

// --- routines ------------------------------------------------------------------------------------

let routineRuns = new Map()
async function loadRoutineRuns() {
  try {
    const found = (await api('/api/events?kind=routine&limit=200')).events
    const next = new Map()
    for (const e of found) {
      const name = /"(.+)"$/.exec(e.title)?.[1]
      if (name && !next.has(name)) next.set(name, e)
    }
    const changed = JSON.stringify([...next]) !== JSON.stringify([...routineRuns])
    routineRuns = next
    if (changed && tab === 'routines') draw()
  } catch {
    // Without it the list still shows when each runs next.
  }
}

function routinesTab() {
  const routines = state.snap?.routines ?? []
  const t = now()
  loadRoutineRuns()
  if (!routines.length) return empty('No routines.', 'Routines are things it does on a timer. Add one under Settings, in "routines".', button('Open the settings', () => go('settings', 'config', 'routines'), { small: true }))
  const command = (text) => (e) => act(e.currentTarget, async () => toast((await api('/api/command', { body: { text } })).text))
  return h('ul', { class: 'items' }, routines.map((r) => {
    const last = routineRuns.get(r.name)
    return h(
      'li',
      { class: 'item' },
      h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, r.name, h('span', { class: r.enabled ? 'tag tag-ok' : 'tag' }, r.enabled ? 'on' : 'off')), h('p', { class: 'item-sub' }, `${cronText(r.when)} · ${r.lane} lane`), h('p', { class: 'item-sub' }, r.enabled ? (r.next ? `Next run: ${when(r.next, t, tz())} (${relative(r.next, t)})` : 'Next run: at the next check of the clock') : 'Switched off: it does not run by itself.'), h('p', { class: 'item-sub' }, last ? ['Last run: ', statusTag(last.status), ` ${when(last.finished ?? last.started ?? last.created, t, tz())} `, h('button', { type: 'button', class: 'link', onclick: () => openInspector(last.id) }, 'what it did')] : 'Has not run yet.')),
      h('div', { class: 'item-actions' }, button('Run now', (e) => act(e.currentTarget, async () => {
        const started = await api(`/api/routines/${encodeURIComponent(r.name)}/run`, { method: 'POST' })
        toast(`${r.name} started as #${started.event}.`)
      }), { small: true, icon: 'play', title: `Run ${r.name} now, whatever its schedule says` }), button(r.enabled ? 'Switch off' : 'Switch on', command(`/routines ${r.enabled ? 'off' : 'on'} ${r.name}`), { small: true, kind: 'quiet' })),
    )
  }))
}

// --- lanes and the queue -------------------------------------------------------------------------

function lanesTab() {
  const snap = state.snap
  if (!snap) return null
  const t = now()
  const lanes = Object.entries(snap.lanes)
  return [
    h('div', { class: 'lane-grid' }, lanes.map(([name, lane]) => {
      const running = snap.working.filter((w) => w.lane === name)
      const queued = snap.queue.filter((q) => q.lane === name).length
      const usage = snap.usage[name] ?? { turns: 0, tokens: 0, cost: 0 }
      return h(
        'section',
        { class: 'lane' },
        h('div', { class: 'lane-head' }, h('h3', {}, name), h('span', { class: running.length ? 'tag tag-accent' : 'tag' }, running.length ? `${running.length} of ${lane.concurrency} running` : 'idle')),
        // One box per worker the lane may run at once: filled while that worker is busy.
        h('div', { class: 'slots', role: 'img', 'aria-label': `${running.length} of ${lane.concurrency} workers busy` }, Array.from({ length: lane.concurrency }, (_v, at) => h('span', { class: at < running.length ? 'slot slot-busy' : 'slot' }))),
        h('p', { class: 'item-sub' }, `Profile ${lane.profile} · ${lane.model ?? "the engine's default model"}`),
        running.map((w) => h('p', { class: 'lane-run' }, h('span', { class: 'dot dot-busy', 'aria-hidden': 'true' }), h('button', { type: 'button', class: 'link', onclick: () => openInspector(w.event) }, w.title), w.started ? h('span', { class: 'hint' }, ` for ${duration(t - w.started)}`) : null)),
        h('p', { class: 'item-sub' }, `${plural(queued, 'thing')} waiting · today ${plural(usage.turns, 'turn')}, ${compact(usage.tokens)} tokens${usage.cost ? `, ${money(usage.cost)}` : ''}`),
      )
    })),
    h('h2', { class: 'sub-title' }, 'Queue'),
    snap.queue.length
      ? h('ul', { class: 'items' }, snap.queue.map((q) => h('li', { class: 'item' }, h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, q.title), h('p', { class: 'item-sub' }, `#${q.id} · ${q.kind} · ${q.lane} lane · ${q.due > t ? `due ${when(q.due, t, tz())}` : 'ready'}`)), h('div', { class: 'item-actions' }, confirmButton('Cancel', 'Cancel it?', async () => {
          const done = await api(`/api/events/${q.id}/cancel`, { method: 'POST' })
          toast(done.cancelled ? `Cancelled: ${q.title}` : 'It had already started or ended.')
        })))))
      : empty('The queue is empty.', 'Work that has to wait for a free worker in its lane lines up here.'),
  ]
}

// --- sources (only when that part is loaded) -------------------------------------------------------

let sources = null
let sourcesSig = ''
async function loadSources() {
  try {
    sources = (await api('/api/sources')).sources ?? []
  } catch {
    sources = []
  }
  const sig = JSON.stringify(sources)
  if (tab === 'sources' && sig !== sourcesSig) draw()
  sourcesSig = sig
}

/** What a check found, in a line. The route answers with more or less detail depending on the part's version. */
const checkLine = (name, result) => {
  if (result?.ok === false) return `${name}: the check failed. ${result.error ?? ''}`
  const found = Array.isArray(result?.items) ? result.items.length : 0
  return `${name}: ${found ? `${plural(found, 'new item')}` : 'nothing new'}${result?.event ? `. It was woken with it (#${result.event})` : ''}.`
}

function sourcesTab() {
  if (sources === null) {
    loadSources()
    return h('p', { class: 'hint' }, 'Loading')
  }
  const t = now()
  if (!sources.length) return empty('No sources.', 'A source is something checked on a timer with no model call: a page, a feed, a file, a command. It wakes the assistant only when it changes. Add one under Settings, in "sources".', button('Open the settings', () => go('settings', 'config', 'sources'), { small: true }))
  const post = (s, what, done) => (e) => act(e.currentTarget, async () => {
    const result = await api(`/api/sources/${encodeURIComponent(s.name)}/${what}`, { method: 'POST' })
    toast(done(result), result?.ok === false ? 'error' : 'ok')
    await loadSources()
  })
  return h('ul', { class: 'items' }, sources.map((s) => {
    const off = s.enabled === false
    return h(
      'li',
      { class: 'item' },
      h(
        'div',
        { class: 'item-main' },
        h('p', { class: 'item-title' }, s.name, h('span', { class: 'tag' }, s.kind), off ? h('span', { class: 'tag' }, 'off') : null, s.paused ? h('span', { class: 'tag tag-warn' }, 'paused') : null, s.lastError ? h('span', { class: 'tag tag-danger' }, 'error') : null, s.checking ? h('span', { class: 'tag tag-accent' }, 'checking') : null),
        h('p', { class: 'item-sub' }, typeof s.every === 'number' ? `every ${s.every} min` : String(s.every ?? ''), s.lastCheck ? ` · checked ${relative(stamp(s.lastCheck), t)}` : ' · not checked yet', s.lastChange ? ` · last change ${relative(stamp(s.lastChange), t)}` : '', s.nextCheck ? ` · next check ${when(stamp(s.nextCheck), t, tz())}` : ''),
        h('p', { class: 'item-sub' }, `${plural(s.items ?? 0, 'item')} seen · woke it ${plural(s.wakesToday ?? 0, 'time')} today`, s.pending ? ` · ${plural(s.pending, 'new item')} waiting${s.held ? `: ${s.held}` : ''}` : ''),
        s.lastError && h('p', { class: 'item-text late' }, String(s.lastError)),
        (s.problems ?? []).map((problem) => h('p', { class: 'item-text late' }, String(problem))),
      ),
      h(
        'div',
        { class: 'item-actions' },
        // "wake=1" checks as the timer would, only now: what is new is kept and the assistant is woken with it.
        has('POST', '/api/sources/:name/check') && button('Check now', post(s, 'check?wake=1', (result) => checkLine(s.name, result)), { small: true, icon: 'refresh', title: 'Check it now, as the timer would' }),
        s.paused ? has('POST', '/api/sources/:name/resume') && button('Resume', post(s, 'resume', () => `${s.name} is checked again.`), { small: true, kind: 'quiet' }) : has('POST', '/api/sources/:name/pause') && button('Pause', post(s, 'pause', () => `${s.name} is paused.`), { small: true, kind: 'quiet' }),
      ),
    )
  }))
}

// --- the view ------------------------------------------------------------------------------------

const TABS = [
  { id: 'events', label: 'Events', draw: eventsTab },
  { id: 'loops', label: 'Open loops', draw: loopsTab, count: () => state.snap?.loops.length },
  { id: 'schedules', label: 'Schedules', draw: schedulesTab, count: () => state.snap?.schedules.length },
  { id: 'routines', label: 'Routines', draw: routinesTab },
  { id: 'lanes', label: 'Lanes and queue', draw: lanesTab, count: () => state.snap?.queue.length },
  { id: 'sources', label: 'Sources', draw: sourcesTab, when: () => has('GET', '/api/sources') },
]
const visible = () => TABS.filter((t) => !t.when || t.when())

function draw() {
  if (!root || root.hidden) return
  if (!visible().some((t) => t.id === tab)) tab = 'events'
  put(tabsBox, tabs(visible().map((t) => ({ id: t.id, label: t.label, count: t.count?.() })), tab, (id) => go('work', id), 'Work'))
  put(body, TABS.find((t) => t.id === tab).draw())
}

/** Draw again when the data behind the open tab changed, and only then. */
let lastSig = ''
function refreshTab() {
  if (!root || root.hidden || !state.snap) return
  const snap = state.snap
  if (tab === 'events') return loadEvents()
  const sig = JSON.stringify(tab === 'loops' ? snap.loops : tab === 'schedules' ? snap.schedules : tab === 'routines' ? snap.routines : tab === 'lanes' ? [snap.lanes, snap.queue, snap.working, snap.usage] : 0)
  if (tab === 'sources') return loadSources()
  if (sig !== lastSig) draw()
  lastSig = sig
}

export default {
  id: 'work',
  label: 'Work',
  icon: 'work',
  init(el) {
    root = el
    tabsBox = h('div', {})
    body = h('div', { class: 'tab-body', role: 'tabpanel' })
    put(el, h('h1', { class: 'view-title' }, 'Work'), tabsBox, body)
    on('state', refreshTab)
    on('ready', draw)
  },
  show([sub, arg]) {
    if (sub && TABS.some((t) => t.id === sub)) tab = sub
    if (tab === 'events' && arg) filter.status = arg
    lastSig = ''
    draw()
  },
  /** Places the command palette can jump to. */
  places: () => visible().map((t) => ({ label: `Work: ${t.label}`, path: ['work', t.id] })),
}
