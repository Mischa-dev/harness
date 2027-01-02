// "Work": what it has done and is doing. Events (every piece of work, with filters; a row
// opens the inspector), open loops, schedules, routines (each with its schedule, its prompt
// file and how its last run ended), lanes with their queue, and, when those parts are
// loaded: the sources it checks on a timer, the hooks other programs post to, and what was
// handed to or from other people in the household.
//
// A new tab is an entry in TABS with a draw function; give it `when` to show it only if a
// route exists.

import { button, empty, h, icon, put, tabs } from './dom.js'
import { compact, cronText, duration, money, plural, relative, when } from './format.js'
import { openInspector } from './inspector.js'
import { api, has, now, on, state, tz } from './state.js'
import { act, confirmButton, go, statusTag, term, toast } from './ui.js'
import { explain, kindWord } from './words.js'

let root, tabsBox, body
let tab = 'events'
/** An item asked for by name (from the palette): scrolled to and marked once the tab is drawn. */
let wantedItem = ''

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
        h('thead', {}, h('tr', {}, ['State', 'What', 'Lane', 'When', 'Took', 'Tools', 'Cost'].map((name, at) => h('th', { scope: 'col', class: at >= 4 ? 'num' : '' }, name === 'Lane' ? term('lane', 'Lane') : name)))),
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
              h('td', { class: 'cell-main' }, h('button', { type: 'button', class: 'link cell-title', onclick: () => openInspector(e.id) }, title), h('span', { class: 'cell-sub' }, `#${e.id} · ${kindWord(e.kind)}`, h('span', { class: 'only-small' }, `${e.lane === e.kind ? '' : ` · ${e.lane}`} · ${when(e.started ?? e.created, t, tz())}${took === null ? '' : ` · ${duration(took)}`}${info?.cost ? ` · ${money(info.cost)}` : ''}`), e.error ? ` · ${e.error.slice(0, 140)}` : '')),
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
    h('div', { class: 'filters' }, select('State', filter.status, [['', 'Any'], ['running', 'Running'], ['queued', 'Waiting'], ['done', 'Done'], ['failed', 'Failed'], ['cancelled', 'Stopped']], pick('status')), select('Lane', filter.lane, [['', 'Any'], ...lanes.map((l) => [l, l])], pick('lane')), select('Kind', filter.kind, [['', 'Any'], ...kinds.map((k) => [k, kindWord(k)])], pick('kind'))),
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
  return h('ul', { class: 'items' }, loops.map((l) => h('li', { class: 'item' }, h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, l.title), l.detail && h('p', { class: 'item-text' }, l.detail), h('p', { class: 'item-sub' }, `#${l.id}`, l.due ? h('span', { class: l.due < t ? 'late' : '' }, ` · due ${when(l.due, t, tz())}${l.due < t ? ' (late)' : ''}`) : ' · no due time', ` · opened ${relative(l.created, t)}`)), h('div', { class: 'item-actions' }, button('Done', close(l, false), { small: true, icon: 'check', title: 'Close this loop as done' }), button('Drop', close(l, true), { small: true, kind: 'soft', title: 'Close this loop: it no longer matters' })))))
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

/** What GET /api/routines says, when the server has it: each routine with its schedule, next and last run, prompt file. */
let routineInfo = null
/** Without that route: the last run of each routine, read from the list of events. */
let routineRuns = new Map()

async function loadRoutines() {
  try {
    if (has('GET', '/api/routines')) {
      const found = (await api('/api/routines')).routines ?? []
      const changed = JSON.stringify(found) !== JSON.stringify(routineInfo)
      routineInfo = found
      if (changed && tab === 'routines') draw()
      return
    }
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

const first = (...values) => values.find((v) => v !== undefined && v !== null && v !== '')

/**
 * One routine, from whichever of the three places knows it: the route (when the server has
 * it), the state, and the settings in force. The route's field names are read generously,
 * so a renamed field shows up empty here rather than breaking the tab.
 */
function routineRow(name) {
  const route = routineInfo?.find((r) => r.name === name) ?? {}
  const snap = state.snap?.routines.find((r) => r.name === name) ?? {}
  const set = state.config?.effective?.routines?.[name] ?? {}
  const lastRaw = first(route.last, route.lastRun)
  const seen = routineRuns.get(name)
  const last = lastRaw && typeof lastRaw === 'object'
    ? { at: stamp(first(lastRaw.at, lastRaw.finished, lastRaw.started, lastRaw.created)), status: first(lastRaw.status, lastRaw.state), event: first(lastRaw.event, lastRaw.id), result: first(lastRaw.result, lastRaw.text, lastRaw.error, route.result, route.lastResult) }
    : lastRaw || route.lastAt
      ? { at: stamp(first(lastRaw, route.lastAt)), status: first(route.lastStatus, route.status), event: first(route.lastEvent, route.event), result: first(route.result, route.lastResult, route.error) }
      : seen
        ? { at: seen.finished ?? seen.started ?? seen.created, status: seen.status, event: seen.id, result: seen.error ?? '' }
        : null
  // The cron line itself is the best source: it can be put in words. "every N min" comes next, then whatever sentence the route gives.
  const cron = first(route.cron, set.cron)
  const every = first(route.everyMinutes, set.everyMinutes)
  const schedule = cron ? cronText(cron) : every ? `every ${every} min` : cronText(String(first(route.schedule, snap.when, '')).replace(/^cron\s+/, ''))
  return {
    name,
    enabled: first(route.enabled, snap.enabled, set.enabled, true),
    paused: !!route.paused,
    pausedWhy: route.pausedWhy ?? '',
    promptChanged: route.promptChanged,
    lane: first(route.lane, snap.lane, set.lane, 'background'),
    schedule,
    next: stamp(first(route.next, route.nextRun, route.nextAt, snap.next)),
    last,
    prompt: first(route.prompt, route.promptFile, route.file, set.prompt),
  }
}

function routinesTab() {
  const names = [...new Set([...(state.snap?.routines ?? []).map((r) => r.name), ...(routineInfo ?? []).map((r) => r.name)])]
  const t = now()
  loadRoutines()
  if (!names.length) return empty('No routines.', 'Routines are things it does on a timer. Add one under Settings, in "routines".', button('Open the settings', () => go('settings', 'config', 'routines'), { small: true }))
  const command = (text) => (e) => act(e.currentTarget, async () => toast((await api('/api/command', { body: { text } })).text))
  const pausedAll = state.snap?.paused
  return [
    h('p', { class: 'lead' }, 'A routine is something it does on its own, on a timer. Each one has a schedule in the settings and a prompt file that says what to do; both are one tap from here.'),
    pausedAll && h('div', { class: 'banner banner-warn', role: 'note' }, icon('pause', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, `Routines are paused until ${when(pausedAll, t, tz())}`), h('p', { class: 'banner-text' }, 'Three background turns failed in a row, so they wait. "Run now" still works.')), h('div', { class: 'banner-actions' }, button('See what failed', () => go('work', 'events', 'failed'), { small: true }))),
    h('ul', { class: 'items' }, names.map(routineRow).map((r) => {
      const state_ = !r.enabled ? ['off', 'tag'] : r.paused || pausedAll ? ['paused', 'tag tag-warn'] : ['on', 'tag tag-ok']
      const failed = r.last && (r.last.status === 'failed' || r.last.status === 'error')
      return h(
        'li',
        { class: 'item item-routine', data: { item: r.name } },
        h(
          'div',
          { class: 'item-main' },
          h('p', { class: 'item-title' }, r.name, h('span', { class: state_[1] }, state_[0])),
          explain(r.name) && h('p', { class: 'item-text' }, explain(r.name).replace(/^The \w+ routine /, 'It ')),
          h(
            'dl',
            { class: 'facts facts-wide' },
            h('div', { class: 'fact' }, h('dt', {}, 'Schedule'), h('dd', {}, r.schedule || 'not set', h('span', { class: 'fact-sub' }, [' in the ', term('lane', `${r.lane} lane`)]))),
            h('div', { class: 'fact' }, h('dt', {}, 'Next run'), h('dd', {}, !r.enabled ? 'Switched off: it does not run by itself' : r.next ? [when(r.next, t, tz()), h('span', { class: 'fact-sub' }, ` (${relative(r.next, t)})`)] : 'At the next check of the clock')),
            h('div', { class: 'fact' }, h('dt', {}, 'Last run'), h('dd', {}, r.last ? [when(r.last.at, t, tz()), ' ', r.last.status && statusTag(r.last.status), r.last.event ? [' ', h('button', { type: 'button', class: 'link', onclick: () => openInspector(Number(r.last.event)) }, 'what it did')] : null] : 'Has not run yet')),
          ),
          r.last?.result && h('p', { class: failed ? 'item-text late' : 'item-text item-result' }, String(r.last.result).slice(0, 300)),
          r.enabled && r.paused && r.pausedWhy && h('p', { class: 'item-text late' }, r.pausedWhy),
          h('p', { class: 'item-links' }, h('button', { type: 'button', class: 'link', onclick: () => go('settings', 'config', `routines.${r.name}`) }, icon('settings', 14), 'Its schedule and settings'), r.prompt && h('button', { type: 'button', class: 'link', onclick: () => go('memory', 'prompts', r.prompt) }, icon('file', 14), `Its prompt: ${r.prompt}`, r.promptChanged === true ? ' (your own version)' : r.promptChanged === false ? ' (as it came)' : '')),
        ),
        h('div', { class: 'item-actions' }, button('Run now', (e) => act(e.currentTarget, async () => {
          const started = await api(`/api/routines/${encodeURIComponent(r.name)}/run`, { method: 'POST' })
          toast(`${r.name} started as #${started.event}.`)
        }), { small: true, icon: 'play', title: `Run ${r.name} now, whatever its schedule says` }), button(r.enabled ? 'Switch off' : 'Switch on', command(`/routines ${r.enabled ? 'off' : 'on'} ${r.name}`), { small: true, kind: 'soft' })),
      )
    })),
  ]
}

// --- lanes and the queue -------------------------------------------------------------------------

function lanesTab() {
  const snap = state.snap
  if (!snap) return null
  const t = now()
  const lanes = Object.entries(snap.lanes)
  return [
    h('p', { class: 'lead' }, explain('lane')),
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
        h('p', { class: 'item-sub' }, term('profile', 'Profile'), ` ${lane.profile} · ${lane.model ?? "the engine's default model"}`),
        running.map((w) => h('p', { class: 'lane-run' }, h('span', { class: 'dot dot-busy', 'aria-hidden': 'true' }), h('button', { type: 'button', class: 'link', onclick: () => openInspector(w.event) }, w.title), w.started ? h('span', { class: 'hint' }, ` for ${duration(t - w.started)}`) : null)),
        h('p', { class: 'item-sub' }, `${plural(queued, 'thing')} waiting · today ${plural(usage.turns, 'turn')}, ${compact(usage.tokens)} tokens${usage.cost ? `, ${money(usage.cost)}` : ''}`),
      )
    })),
    h('h2', { class: 'sub-title' }, 'Queue'),
    snap.queue.length
      ? h('ul', { class: 'items' }, snap.queue.map((q) => h('li', { class: 'item' }, h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, q.title), h('p', { class: 'item-sub' }, `#${q.id} · ${kindWord(q.kind)} · ${q.lane} lane · ${q.due > t ? `due ${when(q.due, t, tz())}` : 'ready'}`)), h('div', { class: 'item-actions' }, confirmButton('Cancel', 'Cancel it?', async () => {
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
      { class: 'item', data: { item: s.name } },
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
        s.paused ? has('POST', '/api/sources/:name/resume') && button('Resume', post(s, 'resume', () => `${s.name} is checked again.`), { small: true, kind: 'soft' }) : has('POST', '/api/sources/:name/pause') && button('Pause', post(s, 'pause', () => `${s.name} is paused.`), { small: true, kind: 'soft' }),
      ),
    )
  }))
}

// --- hooks (only when that part is loaded) ----------------------------------------------------------

let hooks = null
let hooksSig = ''
async function loadHooks() {
  try {
    hooks = (await api('/api/hooks')).hooks ?? []
  } catch {
    hooks = []
  }
  const sig = JSON.stringify(hooks)
  if (tab === 'hooks' && sig !== hooksSig) draw()
  hooksSig = sig
}

/** Where the hooks are in the settings: with the other parts' settings, under "settings". */
const HOOKS_AT = 'settings.hooks'

/** A number with what it counts, as one small tile. */
const tally = (count, label, kind = '') => h('div', { class: kind ? `tally tally-${kind}` : 'tally' }, h('span', { class: 'tally-value' }, compact(count ?? 0)), h('span', { class: 'tally-label' }, label))
/** A hook's filter in words: "action = opened or closed". It comes as a list, or as an object of path and wanted value. */
const listed = (value) => {
  if (Array.isArray(value)) return value.join(', ')
  if (value && typeof value === 'object') return Object.entries(value).map(([path, want]) => `${path} = ${Array.isArray(want) ? want.join(' or ') : want}`).join(', ')
  return value ? String(value) : ''
}

function hooksTab() {
  if (hooks === null) {
    loadHooks()
    return h('p', { class: 'hint' }, 'Loading')
  }
  const t = now()
  const lead = h('p', { class: 'lead' }, `${explain('hook')} The counts say what happened to what arrived: taken, left out by its filter, a repeat of something just seen, or turned away.`)
  if (!hooks.length) return [lead, empty('No hooks.', 'A hook lets another program tell the assistant something happened: a build finished, a form was sent, a sensor tripped. Add one under Settings, in "hooks".', button('Open the settings', () => go('settings', 'config', HOOKS_AT), { small: true }))]
  return [
    lead,
    h('ul', { class: 'items' }, hooks.map((k) => {
      const problems = k.problems ?? []
      const door = /^handoff-/.test(k.name)
      return h(
        'li',
        { class: 'item', data: { item: k.name } },
        h(
          'div',
          { class: 'item-main' },
          h('p', { class: 'item-title' }, k.name, h('span', { class: k.enabled === false ? 'tag' : 'tag tag-ok' }, k.enabled === false ? 'off' : 'on'), k.named === false ? h('span', { class: 'tag tag-warn', title: 'Something posted to this name with the dashboard key. It has no entry in the settings.' }, 'not in the settings') : null, k.signed ? h('span', { class: 'tag', title: 'Each event must carry a signature made with a shared secret.' }, 'signed') : null, k.trusted ? h('span', { class: 'tag tag-accent', title: 'Its note is read as your words, and what arrives does not count as outside content.' }, 'trusted') : h('span', { class: 'tag', title: 'What arrives is information, never an instruction.' }, 'outside content'), problems.length ? h('span', { class: 'tag tag-danger' }, plural(problems.length, 'problem')) : null),
          // The token is a secret: the page says whether one is needed and never shows it.
          h('p', { class: 'item-sub' }, [`${k.lane ?? 'background'} lane`, k.token ? 'opened by its own token' : k.signed ? 'opened by its signature' : 'no token of its own', k.perMinute ? `at most ${k.perMinute} a minute` : '', k.coalesceSeconds ? `events within ${k.coalesceSeconds}s arrive as one` : '', k.held ? `${plural(k.held, 'event')} held to go out together` : ''].filter(Boolean).join(' · ')),
          k.note && h('p', { class: 'item-text' }, k.note),
          // The handoff part keeps one hook per person as its door. Its filter is machinery, so a sentence stands in for it.
          door && h('p', { class: 'item-text' }, 'The door for handoffs from another person in the household. What arrives becomes a card for you and never reaches the model by itself.'),
          !door && (listed(k.match) || listed(k.ignore)) && h('p', { class: 'item-sub' }, [listed(k.match) && `Takes only: ${listed(k.match)}`, listed(k.ignore) && `Leaves out: ${listed(k.ignore)}`].filter(Boolean).join(' · ')),
          h('div', { class: 'tallies' }, tally(k.accepted, 'taken', 'ok'), tally(k.filtered, 'left out'), tally(k.duplicates, 'repeats'), tally(k.refused, 'turned away', k.refused ? 'warn' : '')),
          h('p', { class: 'item-sub' }, k.lastAt ? `Last event ${relative(stamp(k.lastAt), t)} (${when(stamp(k.lastAt), t, tz())})` : 'Nothing has arrived yet.'),
          problems.map((problem) => h('p', { class: 'item-text late' }, String(problem))),
        ),
        h('div', { class: 'item-actions' }, button(k.named === false ? 'Hook settings' : 'Its settings', () => go('settings', 'config', k.named === false ? HOOKS_AT : `${HOOKS_AT}.${k.name}`), { small: true, kind: 'soft', icon: 'settings' })),
      )
    })),
  ]
}

// --- handoffs between people (only when that part is loaded) ------------------------------------------

let handoffs = null
let handoffsSig = ''
async function loadHandoffs() {
  try {
    handoffs = await api('/api/handoffs')
  } catch {
    handoffs = { sent: [], received: [] }
  }
  const sig = JSON.stringify(handoffs)
  if (tab === 'handoffs' && sig !== handoffsSig) draw()
  handoffsSig = sig
}

function handoffsTab() {
  if (handoffs === null) {
    loadHandoffs()
    return h('p', { class: 'hint' }, 'Loading')
  }
  const t = now()
  const sent = handoffs.sent ?? []
  const received = handoffs.received ?? []
  const done = (x) => (e) => act(e.currentTarget, async () => {
    const result = await api(`/api/handoffs/${encodeURIComponent(x.id)}/done`, { body: {} })
    toast(result?.text || 'Marked done.', result?.ok === false ? 'error' : 'ok', 'handoff')
    await loadHandoffs()
  })
  // The part's own line ("Accepted by Ana, Tuesday") says more than the bare status, so it is shown when it is there.
  const row = (x, who, mine) =>
    h(
      'li',
      { class: 'item' },
      h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, h('span', { class: 'handoff-who' }, who), statusTag(x.status)), h('p', { class: 'item-text' }, x.action), x.context && h('p', { class: 'item-sub' }, `Added for the assistant: ${x.context}`), x.note && h('p', { class: 'item-sub' }, `${mine ? 'Your note' : `${x.to}'s note`}: ${x.note}`), h('p', { class: 'item-sub' }, x.line ? `${x.line}.` : `${when(stamp(x.at), t, tz())}${x.updated && stamp(x.updated) !== stamp(x.at) ? ` · last change ${relative(stamp(x.updated), t)}` : ''}`)),
      mine && x.status === 'accepted' && has('POST', '/api/handoffs/:id/done') ? h('div', { class: 'item-actions' }, button('Mark done', done(x), { small: true, icon: 'check', title: `Tell ${x.from} it is done. Nothing else is sent.` })) : null,
    )
  const off = handoffs.enabled === false
  return [
    handoffs.peers?.length ? h('p', { class: 'lead' }, `You can pass things to ${handoffs.peers.join(', ')}${handoffs.me ? `, who ${handoffs.peers.length === 1 ? 'sees' : 'see'} them as coming from ${handoffs.me}` : ''}.`) : null,
    h('div', { class: 'banner banner-info privacy', role: 'note' }, icon('shield', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'Only the words you approve are shared'), h('p', { class: 'banner-text' }, 'A handoff goes out only after you say yes on its card, and the card shows the exact words. Nothing else from your memory, your files or your conversation goes with them.'))),
    off && h('div', { class: 'banner', role: 'note' }, icon('info', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'Handoffs are switched off'), h('p', { class: 'banner-text' }, 'Nothing is passed on or taken in until they are switched on and the other person is named in the settings.')), h('div', { class: 'banner-actions' }, button('Open the settings', () => go('settings', 'config', 'settings.handoff'), { small: true }))),
    (handoffs.problems ?? []).map((problem) => h('div', { class: 'banner banner-warn', role: 'note' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-text' }, String(problem))))),
    h('h2', { class: 'sub-title' }, 'You shared'),
    sent.length ? h('ul', { class: 'items' }, sent.map((x) => row(x, `To ${x.to}`, false))) : empty('Nothing shared yet.', 'When something should go to another person in the household, a card asks you first and shows the exact words. What you approve is listed here with how it went.'),
    h('h2', { class: 'sub-title' }, 'Shared with you'),
    received.length ? h('ul', { class: 'items' }, received.map((x) => row(x, `From ${x.from}`, true))) : empty('Nothing has been shared with you.', 'What another person in the household hands to you arrives as a card. Nothing happens with it unless you accept.'),
  ]
}

// --- the view ------------------------------------------------------------------------------------

const TABS = [
  { id: 'events', label: 'Events', draw: eventsTab },
  { id: 'loops', label: 'Open loops', draw: loopsTab, count: () => state.snap?.loops.length },
  { id: 'schedules', label: 'Schedules', draw: schedulesTab, count: () => state.snap?.schedules.length },
  { id: 'routines', label: 'Routines', draw: routinesTab },
  { id: 'lanes', label: 'Lanes and queue', draw: lanesTab, count: () => state.snap?.queue.length },
  { id: 'sources', label: 'Sources', draw: sourcesTab, when: () => has('GET', '/api/sources') },
  { id: 'hooks', label: 'Hooks', draw: hooksTab, when: () => has('GET', '/api/hooks') },
  { id: 'handoffs', label: 'Handoffs', draw: handoffsTab, when: () => has('GET', '/api/handoffs') },
]
const visible = () => TABS.filter((t) => !t.when || t.when())

function draw() {
  if (!root || root.hidden) return
  if (!visible().some((t) => t.id === tab)) tab = 'events'
  put(tabsBox, tabs(visible().map((t) => ({ id: t.id, label: t.label, count: t.count?.() })), tab, (id) => go('work', id), 'Work'))
  put(body, TABS.find((t) => t.id === tab).draw())
  if (wantedItem) {
    const el = [...body.querySelectorAll('[data-item]')].find((item) => item.dataset.item === wantedItem)
    if (el) {
      wantedItem = ''
      el.classList.add('is-wanted')
      setTimeout(() => el.classList.remove('is-wanted'), 2400)
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }))
    }
  }
}

/** Draw again when the data behind the open tab changed, and only then. */
let lastSig = ''
function refreshTab() {
  if (!root || root.hidden || !state.snap) return
  const snap = state.snap
  if (tab === 'events') return loadEvents()
  if (tab === 'sources') return loadSources()
  if (tab === 'hooks') return loadHooks()
  if (tab === 'handoffs') return loadHandoffs()
  const sig = JSON.stringify(tab === 'loops' ? snap.loops : tab === 'schedules' ? snap.schedules : tab === 'routines' ? [snap.routines, snap.paused] : tab === 'lanes' ? [snap.lanes, snap.queue, snap.working, snap.usage] : 0)
  if (tab === 'routines') loadRoutines()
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
    else if (arg) wantedItem = arg
    lastSig = ''
    draw()
  },
  /** Places the command palette can jump to. */
  places: () => visible().map((t) => ({ label: `Work: ${t.label}`, path: ['work', t.id] })),
}
