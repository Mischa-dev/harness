// Charts drawn as inline SVG, with no library: stacked bars per day and a running-total line.
// Both take plain numbers, size themselves to the width they are given, show a cap as a dashed
// line with its name and number, and say the exact values on hover and on keyboard focus.
// Colours come from the --series-N variables in style.css (one fixed colour per name, light
// and dark); text stays in the page's text colours. The view puts a table under each chart,
// so nothing is readable from colour alone.
//
// niceTicks() and stackUp() are pure, and test/web.test.ts checks them.

import { h, s } from './dom.js'

/** Round axis steps for a scale that must reach `max`: { step, top, ticks }. */
export function niceTicks(max, about = 4) {
  if (!(max > 0)) return { step: 1, top: 1, ticks: [0, 1] }
  const rough = max / about
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= rough)
  const top = Math.ceil(max / step - 1e-9) * step
  const ticks = []
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(+v.toFixed(10))
  return { step, top, ticks }
}

/** For one column: where each series' segment starts and ends, bottom up. Zero values draw nothing. */
export function stackUp(values) {
  let from = 0
  return values.map((value) => {
    const segment = { from, to: from + Math.max(0, value || 0) }
    from = segment.to
    return segment
  })
}

/** A rectangle with the top corners rounded: the end of a bar that carries the value. */
const roundedTop = (x, y, w, height, r) => {
  const q = Math.min(r, w / 2, height)
  return `M${x},${y + height}V${y + q}Q${x},${y} ${x + q},${y}H${x + w - q}Q${x + w},${y} ${x + w},${y + q}V${y + height}Z`
}

const MARGIN = { top: 14, right: 12, bottom: 26, left: 48 }

function frame(width, height, top, format) {
  const { ticks } = niceTicks(top)
  const scaleTop = ticks.at(-1)
  const plot = { x: MARGIN.left, y: MARGIN.top, w: Math.max(40, width - MARGIN.left - MARGIN.right), h: height - MARGIN.top - MARGIN.bottom }
  const y = (value) => plot.y + plot.h - (value / scaleTop) * plot.h
  const grid = ticks.map((tick) => s('g', {}, s('line', { class: tick === 0 ? 'chart-base' : 'chart-grid', x1: plot.x, x2: plot.x + plot.w, y1: y(tick), y2: y(tick) }), s('text', { class: 'chart-tick', x: plot.x - 8, y: y(tick) + 4, 'text-anchor': 'end' }, format(tick))))
  return { plot, y, grid, scaleTop }
}

function capLine(cap, plot, y, scaleTop, format) {
  if (!cap || !(cap.value > 0) || cap.value > scaleTop) return null
  return s('g', {}, s('line', { class: 'chart-cap', x1: plot.x, x2: plot.x + plot.w, y1: y(cap.value), y2: y(cap.value) }), s('text', { class: 'chart-cap-label', x: plot.x + plot.w, y: y(cap.value) - 6, 'text-anchor': 'end' }, `${cap.label} ${format(cap.value)}`))
}

/** The small box that follows the pointer (or the focused column) with the exact numbers. */
function tooltip(wrap) {
  const tip = h('div', { class: 'chart-tip', hidden: true, role: 'status' })
  wrap.append(tip)
  return {
    show(lines, x, y) {
      tip.replaceChildren(...lines)
      tip.hidden = false
      const room = wrap.clientWidth - tip.offsetWidth - 4
      tip.style.left = `${Math.max(4, Math.min(x + 12, room))}px`
      tip.style.top = `${Math.max(0, y - tip.offsetHeight - 8)}px`
    },
    hide() {
      tip.hidden = true
    },
  }
}

const xLabels = (labels, plot, band) => {
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(plot.w / 64))))
  return labels.map((label, at) => (at % every === 0 ? s('text', { class: 'chart-tick', x: plot.x + at * band + band / 2, y: plot.y + plot.h + 18, 'text-anchor': 'middle' }, label) : null))
}

/**
 * Bars per column, stacked by series.
 * columns: [{ label, title }] · series: [{ name, slot (1-8), values: number[] }] · cap: { value, label }
 */
export function stackedBars({ columns, series, cap, format, width, height = 240, label }) {
  const wrap = h('div', { class: 'chart' })
  const totals = columns.map((_c, at) => series.reduce((sum, one) => sum + (one.values[at] || 0), 0))
  const highest = Math.max(0, ...totals)
  // A cap far above the bars would flatten them, so it only joins the scale when it is near; otherwise the view says it in words.
  const top = cap?.value > 0 && cap.value <= highest * 3 ? Math.max(highest, cap.value) : highest
  const { plot, y, grid, scaleTop } = frame(width, height, top || 1, format)
  const band = plot.w / Math.max(1, columns.length)
  const bar = Math.max(2, Math.min(24, band - 4))
  const tip = tooltip(wrap)
  const describe = (at) => [h('p', { class: 'chart-tip-title' }, columns[at].title ?? columns[at].label), ...series.filter((one) => one.values[at]).map((one) => h('p', { class: 'chart-tip-row' }, h('span', { class: `swatch s${one.slot}` }), h('span', {}, one.name), h('span', { class: 'chart-tip-value' }, format(one.values[at])))), series.length > 1 || !totals[at] ? h('p', { class: 'chart-tip-row chart-tip-total' }, h('span', {}, totals[at] ? 'Total' : 'Nothing'), h('span', { class: 'chart-tip-value' }, totals[at] ? format(totals[at]) : '')) : null]

  const cols = columns.map((column, at) => {
    const x = plot.x + at * band + (band - bar) / 2
    const stack = stackUp(series.map((one) => one.values[at]))
    const last = stack.findLastIndex((seg) => seg.to > seg.from)
    const marks = stack.map((seg, index) => {
      if (seg.to <= seg.from) return null
      const y1 = y(seg.to)
      // Two pixels of the surface between touching segments keep them apart without an outline.
      const tall = Math.max(1, y(seg.from) - y1 - (seg.from > 0 ? 2 : 0))
      return index === last ? s('path', { class: `s${series[index].slot}`, d: roundedTop(x, y1, bar, tall, 4) }) : s('rect', { class: `s${series[index].slot}`, x, y: y1, width: bar, height: tall })
    })
    const text = `${column.title ?? column.label}: ${totals[at] ? series.filter((one) => one.values[at]).map((one) => `${one.name} ${format(one.values[at])}`).join(', ') : 'nothing'}`
    const group = s('g', { class: 'chart-col', tabindex: 0, role: 'img', 'aria-label': text }, s('rect', { class: 'chart-hit', x: plot.x + at * band, y: plot.y, width: band, height: plot.h }), marks)
    const show = () => tip.show(describe(at), x + bar / 2, y(totals[at]))
    group.addEventListener('pointerenter', show)
    group.addEventListener('pointerleave', tip.hide)
    group.addEventListener('focus', show)
    group.addEventListener('blur', tip.hide)
    return group
  })

  wrap.prepend(s('svg', { class: 'chart-svg', viewBox: `0 0 ${width} ${height}`, width, height, role: 'group', 'aria-label': label }, grid, cols, capLine(cap, plot, y, scaleTop, format), xLabels(columns.map((c) => c.label), plot, band)))
  return wrap
}

/** One line of running totals, with a soft fill under it and a dot at the end. points: [{ label, title, value }]. */
export function lineChart({ points, cap, format, width, height = 200, label }) {
  const wrap = h('div', { class: 'chart' })
  const highest = Math.max(0, ...points.map((p) => p.value))
  const top = cap?.value > 0 && cap.value <= highest * 4 ? Math.max(highest, cap.value) : highest
  const { plot, y, grid, scaleTop } = frame(width, height, top || 1, format)
  const band = plot.w / Math.max(1, points.length)
  const x = (at) => plot.x + at * band + band / 2
  const path = points.map((p, at) => `${at ? 'L' : 'M'}${x(at).toFixed(1)},${y(p.value).toFixed(1)}`).join('')
  const tip = tooltip(wrap)
  const marker = s('circle', { class: 'chart-dot', r: 4, cx: x(points.length - 1), cy: y(points.at(-1)?.value ?? 0) })
  const hits = points.map((p, at) => {
    const hit = s('rect', { class: 'chart-hit', tabindex: 0, role: 'img', 'aria-label': `${p.title ?? p.label}: ${format(p.value)}`, x: plot.x + at * band, y: plot.y, width: band, height: plot.h })
    const show = () => {
      marker.setAttribute('cx', x(at))
      marker.setAttribute('cy', y(p.value))
      tip.show([h('p', { class: 'chart-tip-title' }, p.title ?? p.label), h('p', { class: 'chart-tip-row' }, h('span', {}, 'So far'), h('span', { class: 'chart-tip-value' }, format(p.value)))], x(at), y(p.value))
    }
    const hide = () => {
      marker.setAttribute('cx', x(points.length - 1))
      marker.setAttribute('cy', y(points.at(-1).value))
      tip.hide()
    }
    hit.addEventListener('pointerenter', show)
    hit.addEventListener('pointerleave', hide)
    hit.addEventListener('focus', show)
    hit.addEventListener('blur', hide)
    return hit
  })
  wrap.prepend(
    s(
      'svg',
      { class: 'chart-svg', viewBox: `0 0 ${width} ${height}`, width, height, role: 'group', 'aria-label': label },
      grid,
      points.length > 1 ? s('path', { class: 'chart-area', d: `${path}L${x(points.length - 1).toFixed(1)},${plot.y + plot.h}L${x(0).toFixed(1)},${plot.y + plot.h}Z` }) : null,
      points.length > 1 ? s('path', { class: 'chart-line', d: path }) : null,
      capLine(cap, plot, y, scaleTop, format),
      points.length ? marker : null,
      xLabels(points.map((p) => p.label), plot, band),
      hits,
    ),
  )
  return wrap
}

/** The key above a chart: a swatch and a name per series. */
export function legend(series) {
  return h('ul', { class: 'legend' }, series.map((one) => h('li', {}, h('span', { class: `swatch s${one.slot}` }), one.name)))
}
