// The dashboard's frame: which views exist, the navigation (a side bar on a wide screen, a
// tab bar on a phone), the status line at the top, the theme switch, the command palette and
// the keyboard shortcuts. Each view is its own module (view-*.js) with the same small shape:
//
//   export default { id, label, icon, init(el), show(parts), hide?(), when?(), badge?(), places?() }
//
// To add a view: write view-<name>.js and add it to VIEWS below. `when` shows it only if a
// route exists, so a view for an optional part appears by itself when the part is loaded.
// docs/dashboard.md has the tour.

import { $, button, copyText, h, icon, put, segmented } from './dom.js'
import { clock, cronText, duration, plural } from './format.js'
import { modes, onNow, switchMode, untilText } from './modes.js'
import { closePalette, openPalette } from './palette.js'
import { levelOf } from './power.js'
import * as S from './schema.js'
import { api, boot, has, now, on, state } from './state.js'
import { act, go, panel, route, toast } from './ui.js'
import chat from './view-chat.js'
import connections from './view-connections.js'
import exam from './view-exam.js'
import life from './view-life.js'
import memory from './view-memory.js'
import missions from './view-missions.js'
import nowView from './view-now.js'
import ready from './view-prepared.js'
import settings from './view-settings.js'
import usage from './view-usage.js'
import work from './view-work.js'
import yours, { morePlaces } from './view-yours.js'
import { TERMS, explain } from './words.js'
// Welcome, the onboarding: it opens by itself on a new home, and at #/welcome.
import './welcome.js'
import { promptSource } from './yours.js'
import { power } from './yours-power.js'

const VIEWS = [nowView, ready, chat, work, missions, memory, life, yours, connections, settings, usage, exam]
/** On a phone the first four get a tab; the rest are behind "More". */
const TABS = 4

const main = $('main')
const sections = new Map()
let current = null
let unseen = 0

const available = () => VIEWS.filter((v) => !v.when || v.when())

// --- navigation ----------------------------------------------------------------------------------

function navButton(view, compact) {
  const count = view.badge?.() ?? 0
  // A loud count is for what blocks work; a view may ask for a quiet one (drafts on offer).
  return h('button', { type: 'button', class: compact ? 'tabbar-item' : 'side-item', 'aria-current': current === view.id ? 'page' : undefined, onclick: () => go(view.id), data: { view: view.id } }, icon(view.icon, compact ? 22 : 18), h('span', { class: 'nav-label' }, view.label), count ? h('span', { class: view.quietBadge ? 'count count-quiet' : 'count', 'aria-label': view.quietBadge ? `${count} ready` : `${count} waiting for you` }, String(count)) : null)
}

let navSig = ''
function drawNav() {
  const views = available()
  // Built again only when a label, a count or the open view changed, so a tap never lands on a button that is being replaced.
  const sig = JSON.stringify([current, views.map((v) => [v.id, v.badge?.() ?? 0])])
  if (sig === navSig) return
  navSig = sig
  put($('side-nav'), views.map((v) => navButton(v, false)))
  const more = views.slice(TABS)
  put($('tabbar'), views.slice(0, TABS).map((v) => navButton(v, true)), h('button', { type: 'button', class: 'tabbar-item', 'aria-current': more.some((v) => v.id === current) ? 'page' : undefined, 'aria-haspopup': 'dialog', onclick: openMore }, icon('more', 22), h('span', { class: 'nav-label' }, 'More')))
}

function themeSwitch() {
  const pick = (value) => {
    window.assistantTheme.set(value)
    for (const el of document.querySelectorAll('.theme-switch')) el.replaceWith(themeSwitch())
  }
  const control = segmented([{ value: 'system', label: 'Auto', icon: 'auto', title: 'Follow the system' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }], window.assistantTheme.get(), pick, 'Theme')
  control.classList.add('theme-switch')
  return control
}

/** On a phone: the views that have no tab, and the theme. */
function openMore() {
  const sheet = panel('More', { className: 'sheet' })
  put(sheet.body, h('div', { class: 'sheet-list' }, available().slice(TABS).map((v) => h('button', { type: 'button', class: 'sheet-item', onclick: () => {
    sheet.close()
    go(v.id)
  } }, icon(v.icon, 20), h('span', {}, v.label))), h('button', { type: 'button', class: 'sheet-item', onclick: () => {
    sheet.close()
    palette()
  } }, icon('search', 20), h('span', {}, 'Jump to anything'))), h('p', { class: 'sheet-label' }, 'Theme'), themeSwitch())
}

function show() {
  const parts = route()
  const views = available()
  const view = views.find((v) => v.id === parts[0]) ?? views[0]
  if (current && current !== view.id) VIEWS.find((v) => v.id === current)?.hide?.()
  current = view.id
  for (const [id, el] of sections) el.hidden = id !== view.id
  main.dataset.view = view.id
  drawNav()
  drawTop()
  view.show(parts.slice(1))
}

// --- the status line -----------------------------------------------------------------------------

/** "Background task "X"" reads better in a sentence as "X", and "Routine "x"" as "routine "x"". */
const workName = (title) => /^Background task (".+")$/.exec(title)?.[1] ?? title.charAt(0).toLowerCase() + title.slice(1)

/** States worth seeing from every view, worst first. Each has its banner, with the fix, under Now. */
function flags(snap) {
  if (!snap) return []
  const out = []
  if (snap.problems.length) out.push({ kind: 'danger', text: plural(snap.problems.length, 'problem'), title: 'The settings or the rules have a problem. Open it to see the fix.' })
  if (snap.overBudget) out.push({ kind: 'warn', text: 'Over budget', title: 'Unasked background work is paused until the limit allows it again.' })
  if (snap.paused) out.push({ kind: 'warn', text: 'Routines paused', title: 'Routines wait after repeated failures.' })
  if (snap.quietUntil) out.push({ kind: 'info', text: `Quiet until ${clock(snap.quietUntil, snap.timezone)}`, title: 'Unprompted messages and routines wait.' })
  else if (snap.quiet) out.push({ kind: 'info', text: 'Quiet hours', title: 'Unprompted messages wait until quiet hours end.' })
  return out
}

function toBanners() {
  go('now')
  // The view is drawn first; then its banners are brought into sight.
  setTimeout(() => document.querySelector('.banners')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)
}

function drawTop() {
  const snap = state.snap
  const status = $('top-status')
  const tools = $('top-tools')
  const dot = status.querySelector('.dot')
  const text = status.querySelector('.top-text')
  let stop = status.querySelector('.top-stop')
  // What you are waiting for comes first: the answer to your message, then background work.
  const first = snap?.working.find((w) => w.kind === 'chat') ?? snap?.working[0]
  let word = 'Connecting'
  let look = 'dot dot-wait'
  if (state.online === 'signedout') word = 'Signed out'
  else if (state.online === 'reconnecting') word = 'Reconnecting'
  else if (snap && first) {
    const others = snap.working.length - 1
    word = `${first.kind === 'chat' ? 'Working on your message' : `Working on ${workName(first.title)}`} · ${first.lane}${first.started ? ` · ${duration(now() - first.started)}` : ''}${others ? ` · and ${plural(others, 'other')}` : ''}`
    look = 'dot dot-busy'
  } else if (snap) {
    word = snap.quietUntil || snap.quiet ? 'Idle · quiet' : 'Idle'
    look = 'dot dot-idle'
  }
  if (text.textContent !== word) text.textContent = word
  dot.className = look
  // The Stop button is kept between redraws, so it is never swapped out mid-tap.
  if (first && state.online === 'live') {
    if (!stop || stop.dataset.event !== String(first.event)) {
      stop?.remove()
      stop = button('Stop', (e) => act(e.currentTarget, async () => toast((await api(`/api/events/${first.event}/cancel`, { method: 'POST' })).cancelled ? 'Stopped.' : 'It had already finished.')), { small: true, icon: 'stop', title: `Stop ${first.title}`, class: 'btn btn-small top-stop', data: { event: first.event } })
      status.append(stop)
    }
  } else stop?.remove()

  const cards = snap?.cards.length ?? 0
  const marks = flags(snap)
  const modesNow = onNow()
  const signature = JSON.stringify([cards, current, snap?.name, marks.map((f) => f.text), modesNow.map((m) => [m.name, m.until, m.description]), power.level])
  if (tools.dataset.sig === signature) return
  tools.dataset.sig = signature
  put(tools, powerPill(), modesNow.map(modePill), marks.map((f) => h('button', { type: 'button', class: `pill pill-${f.kind} flag-pill`, title: f.title, onclick: toBanners }, f.text)), cards && current !== 'now' ? h('button', { type: 'button', class: 'pill pill-warn need-pill', onclick: () => go('now') }, `${cards} ${cards === 1 ? 'needs' : 'need'} you`) : null, h('button', { type: 'button', class: 'pill pill-quiet jump-pill', onclick: palette, title: 'Jump to anything (Ctrl or Cmd + K)' }, icon('search', 15), h('span', {}, 'Jump to'), h('kbd', {}, navigator.platform?.startsWith('Mac') ? '⌘K' : 'Ctrl K')))
}

/**
 * A mode that is on, small but on every view: its name (a tap shows what it changes) and a
 * button that switches it off. Nobody should wonder why it behaves differently right now.
 */
function modePill(mode) {
  const until = untilText(mode.until)
  const off = (e) =>
    act(e.currentTarget, async () => {
      const result = await switchMode(mode.name, false)
      toast(result?.text || `${mode.name} is off.`, result?.ok === false ? 'error' : 'ok', `mode:${mode.name}`)
    })
  return h(
    'span',
    { class: 'pill pill-mode', title: `${mode.description ? `${mode.description} ` : ''}It lies over your own settings while it is on.` },
    h('button', { type: 'button', class: 'pill-mode-name', onclick: () => go('yours', 'modes', mode.name) }, icon('bolt', 14), h('span', {}, mode.name), until && h('span', { class: 'pill-mode-until' }, `until ${until}`)),
    h('button', { type: 'button', class: 'pill-mode-off', 'aria-label': `Switch ${mode.name} off`, title: `Switch ${mode.name} off`, onclick: off }, icon('close', 13)),
  )
}

/**
 * Which assistant this is, when it is not the full-power one a new home has: the outside-text
 * guard is on, or the rules are careful or locked down. Small, on every view; a tap opens Power.
 */
function powerPill() {
  if (!power.level || power.level === 'full') return null
  const level = levelOf(power.level)
  return h('button', { type: 'button', class: 'pill pill-info power-pill', title: level.says, onclick: () => go('yours', 'power') }, icon('shield', 14), h('span', {}, level.short))
}

function drawTitle() {
  const snap = state.snap
  if (!snap) return
  const waiting = snap.cards.length + unseen
  document.title = `${waiting ? `(${waiting}) ` : ''}${snap.name}`
  $('brand-name').textContent = snap.name
}

// --- the palette and the keyboard ----------------------------------------------------------------

/**
 * Everything the palette finds beyond the views and their tabs, from what the page already
 * has: every setting the schema describes (nested ones and named entries too, by path and by
 * description), the routines, open loops and schedules, and the words the page explains.
 */
function knownPlaces() {
  const snap = state.snap
  const out = []
  const config = state.config
  if (config?.schema) {
    for (const { path, description, more } of S.flatten(config.schema, config.effective)) {
      if (!path.length) continue
      const value = S.get(config.effective, path)
      // A group has no single value to show; a setting says what it is now.
      const now = value === undefined || (value && typeof value === 'object' && !Array.isArray(value)) ? '' : `Now: ${S.brief(value)}. `
      out.push({ kind: 'Setting', label: path.join('.'), hint: `${now}${description || explain(path.at(-1)) || ''}`, words: more, path: ['settings', 'config', path.join('.')] })
    }
  }
  for (const r of snap?.routines ?? []) out.push({ kind: 'Routine', label: r.name, hint: `${cronText(r.when)}${r.enabled ? '' : ', switched off'}. ${explain(r.name) ?? ''}`, path: ['work', 'routines', r.name] })
  for (const l of snap?.loops ?? []) out.push({ kind: 'Open loop', label: l.title, hint: l.detail ?? '', path: ['work', 'loops'] })
  for (const j of snap?.schedules ?? []) out.push({ kind: 'Schedule', label: j.title, hint: j.cron ? cronText(j.cron) : '', path: ['work', 'schedules'] })
  for (const [word, text] of Object.entries(TERMS)) out.push({ kind: 'Word', label: word, hint: text, say: `${word}\n\n${text}` })
  return out
}

/** The same for what needs a request: prompts, memory files, the rules, sources and hooks. Each list is optional. */
async function fetchedPlaces() {
  const quiet = (path) => api(path).catch(() => null)
  const [prompts, state_, areas, home, rules, sources, hooks] = await Promise.all([quiet('/api/prompts'), quiet('/api/files?root=state'), quiet('/api/files?root=areas'), quiet('/api/files?root=home'), quiet('/api/policy'), has('GET', '/api/sources') ? quiet('/api/sources') : null, has('GET', '/api/hooks') ? quiet('/api/hooks') : null])
  const out = []
  for (const p of prompts?.prompts ?? []) out.push({ kind: 'Prompt', label: p.name, hint: { yours: 'Your own copy', preset: `From the ${promptSource(p).label}`, builtin: 'Built in' }[promptSource(p).kind], path: ['memory', 'prompts', p.name] })
  for (const [root, found, where] of [['state', state_, 'Memory'], ['areas', areas, 'Areas'], ['home', home, 'Character']]) for (const f of found?.files ?? []) out.push({ kind: 'File', label: f.path, hint: where, path: ['memory', 'files', root, f.path] })
  if (rules?.schema) {
    for (const { path, description } of S.flatten(rules.schema, rules.effective)) {
      if (!path.length) continue
      const value = S.get(rules.effective, path)
      out.push({ kind: 'Rule', label: path.join('.'), hint: `${Array.isArray(value) || value === undefined ? '' : `Now: ${S.brief(value)}. `}${description || explain(path.at(-1)) || ''}`, path: ['settings', 'rules', path.join('.')] })
    }
    // A rule is found by what it says, too: "git push" finds the list it is in.
    for (const list of ['allow', 'alwaysAsk', 'deny', 'learned']) for (const rule of rules.effective?.[list] ?? []) out.push({ kind: 'Rule', label: rule, hint: `In ${list}. ${explain(rule) ?? ''}`, path: ['settings', 'rules', list] })
  }
  for (const source of sources?.sources ?? []) out.push({ kind: 'Source', label: source.name, hint: `${source.kind ?? ''} source`, path: ['work', 'sources', source.name] })
  for (const hook of hooks?.hooks ?? []) out.push({ kind: 'Hook', label: hook.name, hint: hook.enabled === false ? 'Switched off' : 'Outside events arrive here', path: ['work', 'hooks', hook.name] })
  return out
}

function palette() {
  const places = [...available().flatMap((v) => [{ label: v.label === 'Ready' ? 'Ready for you' : v.label, path: [v.id] }, ...(v.places?.() ?? [])]), ...knownPlaces()]
  const command = (text) => async () => toast((await api('/api/command', { body: { text } })).text)
  const actions = [
    { label: 'Stop what is running in chat', run: async () => toast((await api('/api/stop?lane=chat', { method: 'POST' })).stopped ? 'Stopped.' : 'Nothing was running in chat.') },
    { label: 'Quiet for 2 hours', hint: 'Hold unprompted messages and routines', run: command('/quiet 2h') },
    { label: 'End quiet', run: command('/quiet off') },
    { label: 'Start a fresh conversation', hint: 'Memory and open loops carry over; the transcript does not', run: command('/new') },
    { label: 'Theme: light', run: () => window.assistantTheme.set('light') },
    { label: 'Theme: dark', run: () => window.assistantTheme.set('dark') },
    { label: 'Theme: follow the system', run: () => window.assistantTheme.set('system') },
  ]
  // Each mode can be switched from here too: on for an hour, or off.
  for (const m of modes.list ?? []) actions.push(m.on ? { label: `Switch ${m.name} off`, hint: m.description, run: () => switchMode(m.name, false).then((r) => toast(r?.text || `${m.name} is off.`)) } : { label: `Switch ${m.name} on for an hour`, hint: m.description, run: () => switchMode(m.name, true, 60).then((r) => toast(r?.text || `${m.name} is on.`)) })
  const more = Promise.all([fetchedPlaces(), morePlaces()]).then((lists) => lists.flat())
  openPalette({ places, actions, more })
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (document.querySelector('dialog.palette')) closePalette()
    else palette()
    return
  }
  // "/" from anywhere that is not a text field goes to the message box.
  const typing = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')
  if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('dialog[open]')) {
    e.preventDefault()
    go('chat')
    requestAnimationFrame(() => document.querySelector('.composer-input')?.focus())
  }
})

// One listener copies any code block: the button says so by carrying data-copy.
document.addEventListener('click', (e) => {
  const control = e.target instanceof Element ? e.target.closest('[data-copy]') : null
  if (control) copyText(control.closest('.codeblock')?.querySelector('code')?.textContent ?? '', control)
})

// --- a phone's on-screen keyboard ----------------------------------------------------------------
// The page is as tall as what is actually visible, so the message box stays above the keyboard,
// and the tab bar steps aside while someone types. The class on the body is "keyboard-open":
// a name nothing else uses (it was "typing" once, which is also the three dots of a reply
// being written, and the two collided).
const viewport = window.visualViewport
if (viewport) {
  const fit = () => document.documentElement.style.setProperty('--vvh', `${Math.round(viewport.height)}px`)
  viewport.addEventListener('resize', fit)
  fit()
}
if (matchMedia('(pointer: coarse)').matches) {
  const field = (el) => el instanceof Element && el.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=file])')
  document.addEventListener('focusin', (e) => document.body.classList.toggle('keyboard-open', field(e.target)))
  document.addEventListener('focusout', () => document.body.classList.remove('keyboard-open'))
}

// --- start ---------------------------------------------------------------------------------------

for (const view of VIEWS) {
  const el = h('section', { class: `view view-${view.id}`, hidden: true, 'aria-label': view.label })
  sections.set(view.id, el)
  main.append(el)
  view.init(el)
}
put($('side-foot'), themeSwitch(), h('button', { type: 'button', class: 'side-item side-help', onclick: palette }, icon('keyboard', 18), h('span', { class: 'nav-label' }, 'Jump to'), h('kbd', {}, navigator.platform?.startsWith('Mac') ? '⌘K' : 'Ctrl K')))

window.addEventListener('hashchange', show)
on('state', () => {
  drawTop()
  drawTitle()
  drawNav()
})
on('online', (value) => {
  drawTop()
  if (value === 'signedout') put(main, h('div', { class: 'empty signed-out' }, h('p', { class: 'empty-title' }, 'Signed out'), h('p', { class: 'empty-hint' }, 'Open the link that was printed when the assistant started. It carries the key.')))
})
// Once the routes are known, views for optional parts can appear, and the address may name one.
on('ready', show)
on('config', drawNav)
on('modes', drawTop)
on('power', drawTop)
on('message', (m) => {
  if (m.role !== 'user' && document.hidden) unseen++
  drawTitle()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  unseen = 0
  drawTitle()
})
// The time on the status line counts up by itself.
setInterval(() => state.snap?.working.length && drawTop(), 1000)

show()
boot()
