// "What it did": the first thing on the Now view. What the assistant did by itself since you
// last looked (commands, files, mail and messages, coding agents, changes to its own setup),
// grouped by piece of work, newest first, each piece with how it ended, a way into the
// inspector, and Undo where the change can be taken back.
//
// It reads GET /api/did (src/parts/did.ts) and, where they are there, the records other parts
// keep (did.js SOURCES: tuning, self, mail, agents). A part that is not there adds nothing and
// shows nothing. The grouping and the wording are in did.js, which is tested; this file draws.
//
// "Since you last looked": the time is kept by the server (POST /api/did/seen), so the phone and
// the laptop agree. It moves when you leave the Now view, when the page goes to the background
// while Now is open, or when you press "Mark as seen". While you look, the marks stay put.

import { didSummary, groupDid, LINE_KINDS, looseItems, pickRoute, SOURCES } from './did.js'
import { block, button, empty, h, icon, put } from './dom.js'
import { plural, when } from './format.js'
import { openInspector } from './inspector.js'
import { api, has, now, on, optional, state, tz } from './state.js'
import { confirmButton, toast } from './ui.js'

/** Pieces of work shown before "Show all", and lines shown per piece before "and N more". */
const SHOWN = 4
const LINES = 5

let body, markButton
let visible = () => false
let data = null
let extras = []
/** The "last looked" this visit started from. It stays while you look, so the marks do not vanish under you. */
let visitSeen
let all = false
let loading = false
let again = false
let timer
let lastActivity = null

export const available = () => has('GET', '/api/did')

async function load() {
  if (!available()) return
  if (loading) {
    again = true
    return
  }
  loading = true
  try {
    const routes = state.routes
    const [did, ...more] = await Promise.all([
      optional('/api/did'),
      ...SOURCES.map(async (source) => {
        const path = pickRoute(routes, source.prefix)
        if (!path) return []
        const found = await optional(path)
        return found.data ? looseItems(found.data, source, routes) : []
      }),
    ])
    if (did.data) {
      if (visitSeen === undefined) visitSeen = did.data.seen
      data = { ...did.data, seen: visitSeen }
      extras = more.flat().filter((x) => x.at >= did.data.since)
    } else data = { error: did.missing ? null : did.error, missing: !!did.missing }
    draw()
  } finally {
    loading = false
    if (again) {
      again = false
      load()
    }
  }
}

/** Many changes close together cost one request. */
function soon() {
  clearTimeout(timer)
  timer = setTimeout(() => visible() && load(), 300)
}

/** Undo: the requests that take it back, one after the other, then the account again. */
function undoButton(undo) {
  return confirmButton(
    undo.label,
    undo.sure,
    async () => {
      let said = ''
      for (const call of undo.calls) said = (await api(call.path, call.body ? { body: call.body } : { method: 'POST' }))?.text || said
      toast(said || 'Put back as it was before.', 'ok', 'did-undo')
      await load()
    },
    { icon: 'undo', kind: 'plain' },
  )
}

function lineEl(l) {
  const kind = LINE_KINDS[l.kind] ?? LINE_KINDS.tool
  return h(
    'li',
    { class: ['did-line', `did-kind-${l.kind}`, l.verdict !== 'done' && 'is-held', l.undone && 'is-undone'] },
    h('span', { class: 'did-icon', title: kind.label }, icon(kind.icon, 15)),
    h('span', { class: 'did-text' }, l.kind === 'command' ? h('code', {}, l.line) : l.line, l.result ? h('span', { class: 'did-line-result' }, ` → ${l.result}`) : null),
    l.verdict === 'asked' && h('span', { class: 'tag tag-warn' }, 'waited for your yes'),
    l.verdict === 'refused' && h('span', { class: 'tag tag-danger' }, 'a rule refused it'),
    l.undone && h('span', { class: 'tag' }, 'undone'),
    l.undo && !l.undone ? undoButton(l.undo) : null,
  )
}

function groupEl(g) {
  const title = g.said ? ['You asked: ', h('q', {}, g.said)] : g.title
  const rest = g.lines.length - LINES
  return h(
    'article',
    { class: ['did', g.isNew && 'is-new'], 'aria-label': g.said ? `You asked: ${g.said}` : g.title },
    h(
      'header',
      { class: 'did-head' },
      g.isNew && h('span', { class: 'did-dot', title: 'New since you last looked' }, h('span', { class: 'offscreen' }, 'New. ')),
      g.event ? h('button', { type: 'button', class: 'link did-title', onclick: () => openInspector(g.event), title: 'Every step of this piece of work' }, title) : h('span', { class: 'did-title' }, title),
      h('span', { class: 'did-when' }, when(g.at, now(), tz())),
    ),
    (g.status && g.status !== 'done') || g.outside ? h('div', { class: 'did-tags' }, g.status && g.status !== 'done' ? h('span', { class: `tag ${g.status === 'failed' ? 'tag-danger' : g.status === 'running' ? 'tag-accent' : ''}` }, g.status === 'running' ? 'still running' : g.status === 'cancelled' ? 'stopped' : g.status) : null, g.outside && h('span', { class: 'tag tag-warn' }, 'read outside content')) : null,
    h('ul', { class: 'did-lines' }, g.lines.slice(0, LINES).map(lineEl)),
    rest > 0 && (g.event ? h('button', { type: 'button', class: 'link did-more', onclick: () => openInspector(g.event) }, `and ${plural(rest, 'more step')}`) : h('p', { class: 'did-more' }, `and ${rest} more`)),
    g.error ? h('p', { class: 'did-result did-failed' }, h('strong', {}, 'It failed: '), g.error) : g.result ? h('p', { class: 'did-result' }, h('strong', {}, 'How it ended: '), g.result) : null,
    g.event || g.undo ? h('div', { class: 'did-foot' }, g.event ? button('Details', () => openInspector(g.event), { small: true, kind: 'soft', icon: 'right' }) : null, g.undo ? undoButton(g.undo) : null) : null,
  )
}

let sig = ''
function draw() {
  if (!body) return
  if (!data) return put(body, h('p', { class: 'hint' }, 'Loading'))
  if (data.missing || !available()) return put(body, h('p', { class: 'hint' }, 'This version does not keep an account of what it did.'))
  if (data.error) return put(body, empty('What it did could not be loaded.', data.error, button('Try again', load, { small: true })))
  const groups = groupDid(data, extras)
  const signature = JSON.stringify([groups, all, data.seen, state.snap?.cards.length ?? 0])
  // Drawn again only when something changed, so a tap never lands on a button that is being replaced.
  if (signature === sig) return
  sig = signature
  const fresh = groups.filter((g) => g.isNew)
  const name = state.snap?.name ?? 'It'
  markButton.hidden = !fresh.length || data.seen === null
  if (!groups.length)
    return put(body, empty(`Nothing yet. ${name} has not done anything by itself ${data.seen ? 'since you last looked' : 'lately'}.`, 'Commands it runs, files it changes, mail and messages it sends, coding agents it starts and changes to its own setup show up here as they happen, grouped by piece of work, with Undo where it can be undone.'))
  const lead = data.seen ? `Since you last looked (${when(data.seen, now(), tz())})` : `Since ${when(data.since, now(), tz())}`
  const summary = fresh.length ? didSummary(fresh) : `Nothing new since you last looked (${when(data.seen, now(), tz())}).`
  const shown = all ? groups : groups.slice(0, SHOWN)
  // The account comes first, but what waits for an answer must not be lost under it.
  const waiting = state.snap?.cards.length ?? 0
  put(
    body,
    waiting > 0 && h('button', { type: 'button', class: 'chip chip-link did-waiting', onclick: () => document.querySelector('.block-cards')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, icon('down', 14), `${waiting} ${waiting === 1 ? 'card needs' : 'cards need'} you, below`),
    h('p', { class: 'did-summary' }, fresh.length ? h('span', { class: 'did-since' }, `${lead}: `) : null, summary),
    !fresh.length && h('p', { class: 'hint did-before' }, 'Before that:'),
    h('div', { class: 'did-list' }, shown.map(groupEl)),
    groups.length > shown.length && button(`Show all ${groups.length}`, () => {
      all = true
      draw()
    }, { small: true, kind: 'soft' }),
  )
}

/** You have looked: from now on, what comes is new. */
export function markSeen() {
  if (!data || data.error || data.missing || !available()) return
  const at = data.now
  visitSeen = undefined
  api('/api/did/seen', { body: { at } }).catch(() => {})
}

/** The block for the Now view. `isVisible` says whether Now is on screen. */
export function didBlock(isVisible) {
  visible = isVisible
  body = h('div', { class: 'did-body' })
  markButton = button('Mark as seen', async (e) => {
    const control = e.currentTarget
    control.disabled = true
    await api('/api/did/seen', { body: { at: data?.now } }).catch(() => {})
    control.disabled = false
    visitSeen = data?.now ?? null
    if (data) data = { ...data, seen: visitSeen }
    draw()
  }, { small: true, kind: 'quiet', icon: 'check', hidden: true, title: 'From now on, only what comes next is marked new' })
  const el = block('What it did', body, markButton, 'block-did')
  // New work shows in the state's activity first: read the account again when that moves.
  on('state', (snap) => {
    if (data && visible()) draw()
    const last = snap.activity?.at(-1)?.id ?? null
    if (last !== lastActivity) {
      lastActivity = last
      soon()
    }
  })
  on('changed', (what) => ['files', 'tuning', 'config', 'cards', 'self', 'mail', 'agents'].includes(what) && soon())
  on('ready', () => visible() && load())
  document.addEventListener('visibilitychange', () => document.hidden && visible() && markSeen())
  return el
}

/** Now came into view: read the account. */
export function showDid() {
  all = false
  sig = ''
  if (body && !data) put(body, h('p', { class: 'hint' }, 'Loading'))
  load()
}
