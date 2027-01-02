// "Usage": what it spent. Turns, tokens and cost per day (GET /api/usage), stacked by lane or
// by model, with the daily cap as a line; the month adding up against the monthly cap; and
// the same numbers as tables underneath, so nothing depends on reading a colour.
// When the state carries a limit on tokens or turns a day (spent.dailyTokens, spent.dailyTurns),
// that limit gets a tile and a line on the chart too; without the fields nothing is drawn for it.

import { legend, lineChart, stackedBars } from './charts.js'
import { button, empty, h, icon, meter, put, segmented } from './dom.js'
import { compact, isoDay, money, shortDay } from './format.js'
import { api, on, state, tz } from './state.js'
import { go } from './ui.js'

let root, body
let data = null
let range = 30
let measure = 'cost'
let split = 'lane'

const MEASURES = { cost: { label: 'Cost', format: money, axis: (v) => (v >= 10 ? `$${Math.round(v)}` : `$${+v.toFixed(2)}`) }, tokens: { label: 'Tokens', format: compact, axis: compact }, turns: { label: 'Turns', format: (v) => String(Math.round(v)), axis: (v) => String(Math.round(v)) } }
/** The lanes that ship keep their colour whatever else exists; anything else follows in name order. */
const LANE_ORDER = ['chat', 'background', 'worker', 'review']

/** "2026-12-14" plus or minus days, as plain date arithmetic. */
const shift = (day, days) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** One colour slot per name, fixed. Past eight names the smallest fold into "other". */
function slots(names, totals) {
  const ordered = split === 'lane' ? [...LANE_ORDER.filter((n) => names.includes(n)), ...names.filter((n) => !LANE_ORDER.includes(n)).sort()] : [...names].sort()
  if (ordered.length <= 8) return { kept: ordered, other: [] }
  const keep = new Set([...ordered].sort((a, b) => totals[b] - totals[a]).slice(0, 7))
  return { kept: ordered.filter((n) => keep.has(n)), other: ordered.filter((n) => !keep.has(n)) }
}

async function load() {
  try {
    data = await api('/api/usage?days=92')
  } catch (e) {
    data = { error: e.message, rows: [], limits: {} }
  }
  draw()
}

function table(caption, head, rows, numeric = []) {
  return h('div', { class: 'table-wrap', tabindex: 0 }, h('table', { class: 'table' }, h('caption', {}, caption), h('thead', {}, h('tr', {}, head.map((name, at) => h('th', { scope: 'col', class: numeric.includes(at) ? 'num' : '' }, name)))), h('tbody', {}, rows.map((row) => h('tr', {}, row.map((cell, at) => h(at === 0 ? 'th' : 'td', { scope: at === 0 ? 'row' : undefined, class: numeric.includes(at) ? 'num' : '' }, cell)))))))
}

function draw() {
  if (!root || root.hidden) return
  if (!data) {
    put(body, h('p', { class: 'hint' }, 'Loading'))
    return
  }
  if (data.error) return put(body, empty('The numbers could not be loaded.', data.error, button('Try again', load, { small: true })))
  const today = isoDay(state.snap?.now ?? Date.now(), tz())
  const first = shift(today, -(range - 1))
  const rows = data.rows.filter((r) => r.day >= first && r.day <= today)
  const days = Array.from({ length: range }, (_v, at) => shift(first, at))
  const spec = MEASURES[measure]
  const nameOf = (r) => (split === 'lane' ? r.lane : r.model || 'unknown model')
  const sum = (list, key) => list.reduce((total, r) => total + r[key], 0)

  const names = [...new Set(rows.map(nameOf))]
  const totals = Object.fromEntries(names.map((n) => [n, sum(rows.filter((r) => nameOf(r) === n), measure)]))
  const { kept, other } = slots(names, totals)
  const series = [...kept.map((name, at) => ({ name, slot: at + 1, values: days.map((day) => sum(rows.filter((r) => r.day === day && nameOf(r) === name), measure)) })), ...(other.length ? [{ name: 'other', slot: 8, values: days.map((day) => sum(rows.filter((r) => r.day === day && other.includes(nameOf(r))), measure)) }] : [])]

  const { dailyCost = 0, monthlyCost = 0 } = data.limits ?? {}
  const month = today.slice(0, 7)
  const monthRows = data.rows.filter((r) => r.day.startsWith(month) && r.day <= today)
  const spentToday = sum(data.rows.filter((r) => r.day === today), 'cost')
  const spentMonth = sum(monthRows, 'cost')
  let running = 0
  const monthPoints = Array.from({ length: Number(today.slice(8)) }, (_v, at) => {
    const day = `${month}-${String(at + 1).padStart(2, '0')}`
    running += sum(monthRows.filter((r) => r.day === day), 'cost')
    return { label: String(at + 1), title: shortDay(day), value: running }
  })
  const highest = Math.max(0, ...days.map((_d, at) => series.reduce((total, one) => total + one.values[at], 0)))
  // Limits on tokens and turns a day: drawn only when the state (or the settings) names one.
  const tokenLimit = state.snap?.tokens?.dailyLimit ?? data.limits?.dailyTokens ?? 0
  const tokensToday = typeof state.snap?.tokens?.today === 'number' ? state.snap.tokens.today : sum(data.rows.filter((r) => r.day === today), 'tokens')
  const turnLimit = state.snap?.turns?.dailyLimit ?? data.limits?.dailyTurns ?? 0
  const turnsToday = typeof state.snap?.turns?.today === 'number' ? state.snap.turns.today : sum(data.rows.filter((r) => r.day === today), 'turns')
  const dayCap = measure === 'cost' ? dailyCost : measure === 'tokens' ? tokenLimit : turnLimit
  const capNote = dayCap > 0 && dayCap > highest * 3 ? `The daily ${measure === 'cost' ? `cap of ${money(dayCap)}` : `limit of ${spec.format(dayCap)} ${measure}`} is well above every bar, so it is not drawn.` : ''
  const over = state.snap?.overBudget

  const chartBox = h('div', { class: 'chart-box' })
  const monthBox = h('div', { class: 'chart-box' })
  const drawCharts = () => {
    const width = Math.max(280, Math.floor(chartBox.clientWidth))
    put(chartBox, stackedBars({ columns: days.map((day) => ({ label: shortDay(day), title: shortDay(day) })), series, cap: dayCap > 0 ? { value: dayCap, label: measure === 'cost' ? 'Daily cap' : 'Daily limit' } : null, format: spec.axis === compact ? compact : spec.axis, width, label: `${spec.label} per day, by ${split}` }))
    // The tooltip shows full precision even where the axis rounds.
    const monthWidth = Math.max(280, Math.floor(monthBox.clientWidth))
    put(monthBox, lineChart({ points: monthPoints, cap: monthlyCost > 0 ? { value: monthlyCost, label: 'Monthly cap' } : null, format: MEASURES.cost.axis, width: monthWidth, label: 'Cost this month, adding up' }))
  }

  const tile = (label, value, extra) => h('div', { class: 'tile' }, h('p', { class: 'tile-label' }, label), h('p', { class: 'tile-value' }, value), extra)
  const cap = (spent, limit, what) => (limit > 0 ? [meter(spent, limit, what), h('p', { class: 'tile-sub' }, `${money(spent)} of ${money(limit)}${spent >= limit ? ': reached, unasked work is paused' : ''}`)] : h('p', { class: 'tile-sub' }, h('button', { type: 'button', class: 'link', onclick: () => go('settings', 'config', 'limits') }, 'Set a cap')))

  const byName = [...kept, ...other].map((name) => {
    const mine = rows.filter((r) => nameOf(r) === name)
    return [h('span', { class: 'name-cell' }, h('span', { class: `swatch s${kept.includes(name) ? kept.indexOf(name) + 1 : 8}` }), name), String(sum(mine, 'turns')), compact(sum(mine, 'tokens')), money(sum(mine, 'cost'))]
  })
  const byDay = [...days].reverse().filter((day) => rows.some((r) => r.day === day)).map((day) => {
    const mine = rows.filter((r) => r.day === day)
    return [shortDay(day), String(sum(mine, 'turns')), compact(sum(mine, 'tokens')), money(sum(mine, 'cost'))]
  })

  const count = (used, limit, write, what) => [meter(used, limit, what), h('p', { class: 'tile-sub' }, `${write(used)} of ${write(limit)}${used >= limit ? ': reached' : ''}`)]
  put(
    body,
    // Why it stopped, said once at the top, with where to change it.
    over && h('div', { class: 'banner banner-warn usage-over', role: 'note' }, icon('pause', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'Unasked background work is paused'), h('p', { class: 'banner-text' }, `${over.charAt(0).toUpperCase()}${over.slice(1)}. It still answers you and does what you ask; routines and other unasked work wait until the limit allows them again.`)), h('div', { class: 'banner-actions' }, button('Change the limits', () => go('settings', 'config', 'limits'), { small: true, kind: 'primary' }))),
    h(
      'div',
      { class: 'tiles' },
      tile('Today', money(spentToday), cap(spentToday, dailyCost, 'Spent today against the daily cap')),
      tile('This month', money(spentMonth), cap(spentMonth, monthlyCost, 'Spent this month against the monthly cap')),
      tokenLimit > 0 ? tile('Tokens today', compact(tokensToday), count(tokensToday, tokenLimit, compact, 'Tokens today against the daily limit')) : tile(`Tokens, last ${range} days`, compact(sum(rows, 'tokens'))),
      turnLimit > 0 ? tile('Turns today', String(turnsToday), count(turnsToday, turnLimit, String, 'Turns today against the daily limit')) : tile(`Turns, last ${range} days`, String(sum(rows, 'turns'))),
    ),
    !data.rows.length
      ? empty('No usage yet.', 'Every turn adds its tokens and cost here, by day, lane and model.')
      : [
          h(
            'section',
            { class: 'block' },
            h('div', { class: 'block-head block-head-wrap' }, h('h2', {}, `${spec.label} per day`), h('div', { class: 'chart-controls' }, segmented([{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }], range, (v) => {
              range = v
              draw()
            }, 'Days shown'), segmented(Object.entries(MEASURES).map(([value, m]) => ({ value, label: m.label })), measure, (v) => {
              measure = v
              draw()
            }, 'What is counted'), segmented([{ value: 'lane', label: 'By lane' }, { value: 'model', label: 'By model' }], split, (v) => {
              split = v
              draw()
            }, 'Split by'))),
            series.length > 1 ? legend(series) : series.length ? h('p', { class: 'hint' }, `All of it is ${series[0].name}.`) : null,
            rows.length ? chartBox : empty(`Nothing in the last ${range} days.`, 'Pick a longer range to see earlier days.'),
            capNote && h('p', { class: 'hint' }, capNote),
          ),
          h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, 'This month, adding up'), h('span', { class: 'hint' }, monthlyCost > 0 ? `${money(spentMonth)} of ${money(monthlyCost)}` : money(spentMonth))), monthBox),
          h('div', { class: 'table-pair' }, table(`By ${split}, last ${range} days`, [split === 'lane' ? 'Lane' : 'Model', 'Turns', 'Tokens', 'Cost'], byName, [1, 2, 3]), table(`By day, last ${range} days`, ['Day', 'Turns', 'Tokens', 'Cost'], byDay, [1, 2, 3])),
        ],
  )
  if (chartBox.isConnected) drawCharts()
  root.redraw = drawCharts
}

export default {
  id: 'usage',
  label: 'Usage',
  icon: 'usage',
  init(el) {
    root = el
    body = h('div', {})
    put(el, h('h1', { class: 'view-title' }, 'Usage'), body)
    // Charts are drawn to the width they have, so a resize draws them again.
    let timer
    new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => !root.hidden && root.redraw?.(), 120)
    }).observe(el)
    // A finished turn adds to today's numbers.
    let stale
    on('changed', (what) => {
      if (what !== 'activity' || root.hidden) return
      clearTimeout(stale)
      stale = setTimeout(load, 800)
    })
    // A limit reached or lifted shows without waiting for the next turn.
    let overWas
    on('state', (snap) => {
      if (snap.overBudget !== overWas && overWas !== undefined && !root.hidden) draw()
      overWas = snap.overBudget
    })
  },
  show() {
    draw()
    load()
  },
}
