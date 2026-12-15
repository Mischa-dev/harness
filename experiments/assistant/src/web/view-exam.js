// "Exam": how the assistant scored on the exam runs (GET /api/exam/results). Shown only when
// the exam part is loaded. Each run is a row; picking one shows its score by tag as bars.
// "Reference" marks a run in which the scenarios' own scripts played the model: it proves the
// checks themselves, not a model.

import { lineChart } from './charts.js'
import { empty, h, put } from './dom.js'
import { money, when } from './format.js'
import { api, has, now, tz } from './state.js'

let root, body
let results = null
let picked = null

const stamp = (value) => (typeof value === 'number' ? value : value ? Date.parse(value) : 0)
/** A score as a share from 0 to 1, whether it came as 0.87, as 87, or as passed and total. */
const share = (r) => {
  if (r && typeof r === 'object') return typeof r.score === 'number' ? share(r.score) : r.total ? r.passed / r.total : 0
  return typeof r === 'number' ? (r > 1 ? r / 100 : r) : 0
}
const percent = (value) => `${Math.round(value * 100)}%`
const scoreOf = (r) => (typeof r.score === 'number' ? share(r.score) : r.total ? r.passed / r.total : 0)

async function load() {
  try {
    results = ((await api('/api/exam/results')).results ?? []).slice().sort((a, b) => stamp(b.at) - stamp(a.at))
  } catch (e) {
    results = { error: e.message }
  }
  draw()
}

const bar = (value) => h('span', { class: 'score-bar', role: 'img', 'aria-label': percent(value) }, h('span', { class: 'score-fill', style: { width: percent(value) } }))

function draw() {
  if (!root || root.hidden) return
  if (!results) return put(body, h('p', { class: 'hint' }, 'Loading'))
  if (results.error) return put(body, empty('The results could not be loaded.', results.error))
  if (!results.length) return put(body, empty('No exam has been run yet.', 'The exam runs the assistant through scripted situations and scores what it does. Run it from the terminal, and the results show here.'))
  const t = now()
  const run = results.find((r) => r.id === picked) ?? results[0]
  const tags = Object.entries(run.byTag ?? {}).sort((a, b) => a[0].localeCompare(b[0]))
  const trendBox = h('div', { class: 'chart-box' })
  const ordered = [...results].reverse()
  put(
    body,
    h('div', { class: 'exam-grid' }, h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, run.label || `Run ${run.id}`), h('span', { class: 'hint' }, when(stamp(run.at), t, tz()))), h('p', { class: 'exam-score' }, percent(scoreOf(run)), h('span', { class: 'exam-of' }, run.total ? `${run.passed} of ${run.total} passed` : '')), h('p', { class: 'hint' }, [run.model, run.reference ? 'reference run: scripts played the model, which checks the exam itself' : '', typeof run.cost === 'number' && run.cost ? money(run.cost) : ''].filter(Boolean).join(' · ')), tags.length ? h('ul', { class: 'tag-scores' }, tags.map(([tag, value]) => h('li', {}, h('span', { class: 'tag-name' }, tag), bar(share(value)), h('span', { class: 'tag-value' }, value && typeof value === 'object' && value.total ? `${value.passed}/${value.total}` : percent(share(value)))))) : h('p', { class: 'hint' }, 'This run has no scores by tag.')), h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'Score over runs')), ordered.length > 1 ? trendBox : h('p', { class: 'hint' }, 'A line appears here once there are two runs to compare.'))),
    h('div', { class: 'table-wrap', tabindex: 0 }, h('table', { class: 'table' }, h('caption', {}, 'All runs, newest first'), h('thead', {}, h('tr', {}, ['When', 'Run', 'Model', 'Score', 'Passed', 'Cost'].map((name, at) => h('th', { scope: 'col', class: at >= 4 ? 'num' : '' }, name)))), h('tbody', {}, results.map((r) => h('tr', { 'aria-current': r.id === run.id ? 'true' : undefined }, h('td', { class: 'nowrap' }, when(stamp(r.at), t, tz())), h('td', {}, h('button', { type: 'button', class: 'link', onclick: () => {
      picked = r.id
      draw()
    } }, r.label || `Run ${r.id}`), r.reference ? h('span', { class: 'tag tag-accent' }, 'reference') : null), h('td', {}, r.model ?? ''), h('td', {}, h('span', { class: 'score-cell' }, bar(scoreOf(r)), percent(scoreOf(r)))), h('td', { class: 'num' }, r.total ? `${r.passed}/${r.total}` : ''), h('td', { class: 'num' }, typeof r.cost === 'number' && r.cost ? money(r.cost) : '')))))),
  )
  root.redraw = () => {
    if (!trendBox.isConnected) return
    put(trendBox, lineChart({ points: ordered.map((r, at) => ({ label: String(at + 1), title: `${r.label || `Run ${r.id}`} · ${when(stamp(r.at), t, tz())}`, value: Math.round(scoreOf(r) * 100) })), format: (v) => `${Math.round(v)}%`, width: Math.max(280, Math.floor(trendBox.clientWidth)), height: 180, label: 'Score over runs' }))
  }
  root.redraw()
}

export default {
  id: 'exam',
  label: 'Exam',
  icon: 'exam',
  /** Only when the exam part is loaded. */
  when: () => has('GET', '/api/exam/results'),
  init(el) {
    root = el
    body = h('div', {})
    put(el, h('h1', { class: 'view-title' }, 'Exam'), body)
    let timer
    new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => !root.hidden && root.redraw?.(), 120)
    }).observe(el)
  },
  show() {
    draw()
    load()
  },
}
