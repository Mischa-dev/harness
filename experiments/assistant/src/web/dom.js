// Small helpers for building the page without a framework.
//
// h('div', { class: 'card', onclick }, child, 'text') makes an element. Text always goes in as
// text nodes, never as HTML, so nothing the model or the outside world wrote can become markup.
// To add an icon, add its path data to ICONS below (24x24 box, drawn as strokes).

const SVG = 'http://www.w3.org/2000/svg'

function fill(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue
    if (Array.isArray(child)) fill(el, child)
    else el.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
}

function setProps(el, props, svg) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue
    if (key === 'class') el.setAttribute('class', Array.isArray(value) ? value.filter(Boolean).join(' ') : value)
    else if (key === 'text') el.textContent = String(value)
    else if (key === 'data') for (const [k, v] of Object.entries(value)) el.dataset[k] = String(v)
    // Styles go through the style object: a style attribute would be refused by the page's security policy.
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, String(v))
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value)
    else if (!svg && (key === 'value' || key === 'checked' || key === 'disabled' || key === 'selected' || key === 'hidden' || key === 'open' || key === 'indeterminate')) el[key] = value
    else el.setAttribute(key, value === true ? '' : String(value))
  }
}

/** Make an HTML element. */
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  setProps(el, props, false)
  fill(el, children)
  return el
}

/** Make an SVG element. */
export function s(tag, props, ...children) {
  const el = document.createElementNS(SVG, tag)
  setProps(el, props, true)
  fill(el, children)
  return el
}

/** Replace everything inside an element. */
export function put(el, ...children) {
  el.replaceChildren()
  fill(el, children)
  return el
}

export const $ = (id) => document.getElementById(id)

const ICONS = {
  now: 'M4 13h4l1.5 3h5L16 13h4 M5.5 5h13l1.5 8v6H4v-6z',
  chat: 'M5 5h14v10H10l-4 4v-4H5z',
  work: 'M4 6h3 M4 12h3 M4 18h3 M10 6h10 M10 12h10 M10 18h10',
  memory: 'M5 4h10l4 4v12H5z M15 4v4h4 M8.5 12h7 M8.5 16h5',
  settings: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 4.5v5 M9 14.5v5',
  usage: 'M5 20V10 M10 20V4 M15 20v-7 M20 20V8',
  exam: 'M9 12l2 2 4-4 M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.500-7-10V6z',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14z M20 20l-4-4',
  send: 'M5 12h13 M12 6l6 6-6 6',
  stop: 'M7 7h10v10H7z',
  attach: 'M8 12.5l5.500-5.500a3 3 0 0 1 4.200 4.200l-7 7a4.500 4.500 0 0 1-6.400-6.400l6.500-6.500',
  copy: 'M9 9h10v11H9z M5 15V4h10',
  check: 'M5 12.5l4.500 4.500L19 7',
  close: 'M6 6l12 12 M18 6L6 18',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  up: 'M6 15l6-6 6 6',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.600 5.600l1.400 1.400 M17 17l1.400 1.400 M5.600 18.400L7 17 M17 7l1.400-1.400',
  moon: 'M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z',
  auto: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z M12 4v16',
  play: 'M8 5l11 7-11 7z',
  trash: 'M5 7h14 M10 7V4h4v3 M7 7l1 13h8l1-13',
  refresh: 'M19 12a7 7 0 1 1-2.100-5 M19 5v4h-4',
  warn: 'M12 4l9 16H3z M12 10v4 M12 17h.01',
  pause: 'M9 6v12 M15 6v12',
  shield: 'M12 3l7 3v5c0 4.500-3 8-7 10-4-2-7-5.500-7-10V6z',
  clock: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z M12 8v4l3 2',
  plus: 'M12 5v14 M5 12h14',
  file: 'M6 4h8l4 4v12H6z M14 4v4h4',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  moonZ: 'M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z',
  link: 'M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1 M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1',
  keyboard: 'M3 7h18v10H3z M7 11h.01 M11 11h.01 M15 11h.01 M8 14h8',
  ready: 'M6 4h8l4 4v12H6z M14 4v4h4 M9 14.500l1.800 1.800 4-4.300',
  mic: 'M12 4a2.500 2.500 0 0 0-2.500 2.500v5a2.500 2.500 0 0 0 5 0v-5A2.500 2.500 0 0 0 12 4z M6.500 11.500a5.500 5.500 0 0 0 11 0 M12 17v3 M9 20h6',
  people: 'M9 11a3 3 0 1 0 0-6a3 3 0 0 0 0 6z M3.500 19a5.500 5.500 0 0 1 11 0 M16 5.500a3 3 0 0 1 0 5.500 M17.500 14.500a5.500 5.500 0 0 1 3 4.500',
  edit: 'M5 19h4l10-10-4-4L5 15z M13.500 6.500l4 4',
  info: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z M12 11v5 M12 8h.01',
  yours: 'M11 5l1.700 4.300L17 11l-4.300 1.700L11 17l-1.700-4.300L5 11l4.300-1.700z M18 15v4 M16 17h4 M18 4v3 M16.500 5.500h3',
  layers: 'M12 4l8 4-8 4-8-4z M4 12l8 4 8-4 M4 16l8 4 8-4',
  mission: 'M6 21V4 M6 4h11l-2.500 4 2.500 4H6',
}

/** An icon by name. It is decoration: the control it sits in carries the label. */
export function icon(name, size = 18) {
  return s('svg', { class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, s('path', { d: ICONS[name] ?? ICONS.more }))
}

/**
 * A button. kind: "primary" (the one thing to do), "plain" (default), "soft" (a clear but
 * quiet button, for a choice that should not shout), "danger", or "quiet" (no outline: only
 * for icon buttons and links in a heading, where an outline would be noise).
 */
export function button(label, onclick, options = {}) {
  const { kind = 'plain', small = false, icon: iconName, title, ...rest } = options
  return h('button', { type: 'button', class: ['btn', kind !== 'plain' && `btn-${kind}`, small && 'btn-small', !label && 'btn-icon'], onclick, title, 'aria-label': !label ? title : undefined, ...rest }, iconName && icon(iconName, small ? 15 : 17), label && h('span', {}, label))
}

/**
 * Keep a list of elements in step with a list of items without rebuilding the ones that did
 * not change, so a half-typed note or a focused button survives a refresh.
 * key(item) names an item; sig(item) changes when it must be drawn again.
 */
export function keyed(container, items, key, render, sig = (item) => JSON.stringify(item)) {
  const old = new Map([...container.children].map((el) => [el.dataset.key, el]))
  let at = container.firstElementChild
  for (const item of items) {
    const k = String(key(item))
    const signature = sig(item)
    let el = old.get(k)
    if (!el || el.dataset.sig !== signature) {
      const made = render(item)
      made.dataset.key = k
      made.dataset.sig = signature
      if (el) el.replaceWith(made)
      else container.insertBefore(made, at)
      if (at === el) at = made
      el = made
    }
    old.delete(k)
    if (el !== at) container.insertBefore(el, at)
    else at = at.nextElementSibling
  }
  for (const el of old.values()) el.remove()
}

/** What an empty list says: what will appear here, and how to make it appear. */
export function empty(title, hint, action) {
  return h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), hint && h('p', { class: 'empty-hint' }, hint), action)
}

/** What a panel says when this version has no part behind it: calm, and clear that nothing is broken. */
export function unavailable(what, hint = 'The part that provides it is not installed, or is switched off. Everything else works as usual.') {
  return h('div', { class: 'empty unavailable' }, icon('info', 20), h('p', { class: 'empty-title' }, `${what} not available in this version.`), h('p', { class: 'empty-hint' }, hint))
}

/** A titled box: the heading, anything that belongs beside it, and the content. */
export function block(title, body, extra, name = '') {
  return h('section', { class: name ? `block ${name}` : 'block' }, h('div', { class: 'block-head' }, h('h2', {}, title), extra), body)
}

/**
 * A row of tabs that switch between panels of one view. On a narrow screen the row scrolls
 * sideways; a fade at an edge says there is more that way, and the picked tab is brought
 * into sight.
 */
export function tabs(items, current, onpick, label) {
  const row = h(
    'div',
    { class: 'tabs', role: 'tablist', 'aria-label': label },
    items.map((item) => h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(item.id === current), tabindex: item.id === current ? 0 : -1, onclick: () => onpick(item.id), data: { tab: item.id } }, item.label, item.count ? h('span', { class: 'count' }, item.count) : null)),
  )
  const wrap = h('div', { class: 'tabs-wrap' }, row)
  // A row drawn again while one of its tabs had the focus (arrow keys) gives the focus to the picked tab.
  const focused = globalThis.document?.activeElement?.closest?.('[role=tablist]')?.getAttribute('aria-label') === label
  const edges = () => {
    wrap.classList.toggle('more-left', row.scrollLeft > 4)
    wrap.classList.toggle('more-right', row.scrollLeft + row.clientWidth < row.scrollWidth - 4)
  }
  row.addEventListener('scroll', edges, { passive: true })
  // Sizes are known only once the row is on the page.
  globalThis.requestAnimationFrame?.(() => {
    const picked = row.querySelector('[aria-selected=true]')
    if (picked && (picked.offsetLeft < row.scrollLeft || picked.offsetLeft + picked.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = Math.max(0, picked.offsetLeft - 24)
    if (focused && picked && !row.contains(document.activeElement)) picked.focus()
    edges()
  })
  if (globalThis.ResizeObserver) new ResizeObserver(edges).observe(row)
  return wrap
}

/** Left and right arrows move between tabs, as people who use the keyboard expect. (No page when a test imports this file.) */
globalThis.document?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  const tab = e.target instanceof Element ? e.target.closest('[role=tab]') : null
  if (!tab) return
  const all = [...tab.parentElement.querySelectorAll('[role=tab]')]
  const next = all[(all.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]
  next.focus()
  next.click()
})

/** A segmented choice: a few options, one picked. */
export function segmented(options, current, onpick, label) {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': label },
    options.map((o) => h('button', { type: 'button', class: 'seg-item', 'aria-pressed': String(o.value === current), title: o.title, onclick: () => onpick(o.value) }, o.icon && icon(o.icon, 15), o.label)),
  )
}

/** A filled bar: how much of a limit is used. */
export function meter(value, max, label) {
  const share = max > 0 ? Math.min(value / max, 1) : 0
  const level = max > 0 && value >= max ? 'over' : share > 0.8 ? 'near' : 'ok'
  return h('div', { class: `meter meter-${level}`, role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': max, 'aria-valuenow': Math.round(value * 100) / 100, 'aria-label': label }, h('div', { class: 'meter-fill', style: { width: `${(share * 100).toFixed(1)}%` } }))
}

/** Copy text, and say so on the button that was pressed. */
export async function copyText(text, control) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // Without clipboard permission (plain http on another host), fall back to a hidden field.
    const area = h('textarea', { class: 'offscreen', value: text })
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  if (!control) return
  const label = control.querySelector('span')
  const before = label?.textContent
  if (label) label.textContent = 'Copied'
  control.classList.add('done')
  setTimeout(() => {
    if (label) label.textContent = before
    control.classList.remove('done')
  }, 1400)
}
