// Pieces every view shares: moving between views (the address after # says where you are),
// short confirmations at the bottom of the screen, panels that slide in, buttons that ask
// once more before they delete something, and term(): a word with its one-line explanation
// on hover, focus or tap (the explanations are in words.js).

import { button, h, icon } from './dom.js'
import { explain } from './words.js'

/** Go to a view: go('work/events'), go('settings/config', 'limits'). The address bar keeps it, so reload and Back work. */
export function go(...parts) {
  const hash = `#/${parts.filter((p) => p !== undefined && p !== null && p !== '').map(encodeURIComponent).join('/')}`
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'))
  else location.hash = hash
}

/** Where the address says we are, as a list: ['work', 'event', '12']. */
export const route = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)

/**
 * A short message at the bottom of the screen that goes away by itself. Errors stay longer.
 * One message at a time per subject, and the newest wins: "Saved" replaces the "Not saved"
 * that came before it. Messages that name no subject share one.
 */
export function toast(text, kind = 'ok', subject = '') {
  const box = document.getElementById('toasts')
  for (const old of [...box.children]) if (old.dataset.subject === subject) old.remove()
  const item = h('div', { class: `toast toast-${kind}`, data: { subject } }, kind === 'error' ? icon('warn', 16) : icon('check', 16), h('span', {}, text))
  box.append(item)
  while (box.children.length > 2) box.firstElementChild.remove()
  setTimeout(() => item.classList.add('leaving'), kind === 'error' ? 6500 : 2600)
  setTimeout(() => item.remove(), kind === 'error' ? 7000 : 3000)
}

// --- a word with its explanation ------------------------------------------------------------------

let tipBox = null
let tipFor = null
let tipTimer

function hideTip() {
  clearTimeout(tipTimer)
  tipBox?.remove()
  tipFor?.setAttribute('aria-expanded', 'false')
  tipBox = tipFor = null
}

function showTip(anchor, text) {
  if (tipFor === anchor) return
  hideTip()
  tipFor = anchor
  tipBox = h('div', { class: 'tip', role: 'tooltip', id: 'tip' }, text)
  // An open panel is drawn above the page, so the tip goes inside it to be seen.
  ;(anchor.closest('dialog') ?? document.body).append(tipBox)
  anchor.setAttribute('aria-expanded', 'true')
  const at = anchor.getBoundingClientRect()
  const size = tipBox.getBoundingClientRect()
  const left = Math.max(8, Math.min(at.left, window.innerWidth - size.width - 8))
  const below = at.bottom + 6 + size.height <= window.innerHeight - 8
  tipBox.style.left = `${Math.round(left)}px`
  tipBox.style.top = `${Math.round(below ? at.bottom + 6 : Math.max(8, at.top - 6 - size.height))}px`
}

/**
 * Give an element a one-line explanation: shown on hover, on keyboard focus, and on a tap
 * (a second tap, Esc, or a tap elsewhere puts it away).
 */
export function tip(anchor, text) {
  anchor.setAttribute('aria-describedby', 'tip')
  anchor.setAttribute('aria-expanded', 'false')
  anchor.addEventListener('click', (e) => {
    // The word may sit inside a label, a heading button or a fold: the tap is for the explanation only.
    e.preventDefault()
    e.stopPropagation()
    if (tipFor === anchor) hideTip()
    else showTip(anchor, text)
  })
  anchor.addEventListener('mouseenter', () => {
    if (!matchMedia('(hover: hover)').matches) return
    clearTimeout(tipTimer)
    tipTimer = setTimeout(() => showTip(anchor, text), 250)
  })
  anchor.addEventListener('mouseleave', () => matchMedia('(hover: hover)').matches && hideTip())
  anchor.addEventListener('focus', () => anchor.matches(':focus-visible') && showTip(anchor, text))
  anchor.addEventListener('blur', hideTip)
  return anchor
}

/**
 * A word the page explains: term('lane') or term('open loop', 'Open loops'). Drawn with a
 * dotted underline. A word words.js does not know comes back as plain text.
 */
export function term(word, label = word) {
  const text = explain(word)
  if (!text) return String(label)
  return tip(h('button', { type: 'button', class: 'term' }, label), text)
}

globalThis.document?.addEventListener('keydown', (e) => e.key === 'Escape' && hideTip())
globalThis.document?.addEventListener('click', (e) => tipFor && !tipFor.contains(e.target) && hideTip())
globalThis.addEventListener?.('scroll', hideTip, { capture: true, passive: true })
globalThis.addEventListener?.('hashchange', hideTip)

/**
 * Run something a button asked for: the button is disabled meanwhile, and a failure is said
 * in words instead of being lost. Returns what the action returned, or undefined if it failed.
 */
export async function act(control, action) {
  if (control) control.disabled = true
  try {
    return await action()
  } catch (e) {
    toast(e.message || 'That did not work. Try again.', 'error')
    return undefined
  } finally {
    if (control?.isConnected) control.disabled = false
  }
}

/** A button for something that cannot be taken back: the first tap asks, the second does it. */
export function confirmButton(label, sure, action, options = {}) {
  let armed = false
  let timer
  const control = button(label, async () => {
    if (!armed) {
      armed = true
      control.classList.add('is-armed')
      control.querySelector('span').textContent = sure
      timer = setTimeout(disarm, 4000)
      return
    }
    clearTimeout(timer)
    await act(control, action)
    disarm()
  }, { kind: 'quiet', small: true, ...options })
  const disarm = () => {
    armed = false
    control.classList.remove('is-armed')
    const text = control.querySelector('span')
    if (text) text.textContent = label
  }
  control.addEventListener('blur', () => armed && (clearTimeout(timer), disarm()))
  return control
}

/**
 * A panel over the page: at the side on a wide screen, the whole screen on a phone. Esc, the
 * close button and a tap outside close it, and focus returns to where it was.
 */
export function panel(title, { className = 'drawer', onclose } = {}) {
  const heading = h('h2', { class: 'panel-title' }, title)
  const tools = h('div', { class: 'panel-tools' })
  const body = h('div', { class: 'panel-body' })
  const dialog = h('dialog', { class: className, 'aria-label': typeof title === 'string' ? title : undefined }, h('div', { class: 'panel-head' }, heading, tools, button('', () => dialog.close(), { kind: 'quiet', icon: 'close', title: 'Close' })), body)
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close()
  })
  dialog.addEventListener('close', () => {
    dialog.remove()
    onclose?.()
  })
  document.body.append(dialog)
  dialog.showModal()
  return { dialog, heading, tools, body, close: () => dialog.open && dialog.close() }
}

/** A small labelled value, used in rows of facts. */
export const fact = (label, value) => h('div', { class: 'fact' }, h('dt', {}, label), h('dd', {}, value))

/** A coloured word that says what state something is in. The word carries the meaning; the colour only helps. */
export function statusTag(status) {
  const kinds = { done: 'ok', running: 'accent', queued: 'plain', failed: 'danger', cancelled: 'warn', pending: 'warn', approved: 'ok', used: 'ok', declined: 'danger', expired: 'plain', answered: 'ok', waiting: 'warn', sent: 'ok', shared: 'ok', accepted: 'ok', received: 'accent', refused: 'danger', withdrawn: 'plain', skipped: 'plain', ok: 'ok', error: 'danger', proposed: 'warn', sending: 'warn', seen: 'accent', dismissed: 'plain' }
  const words = { done: 'done', running: 'running', queued: 'waiting', failed: 'failed', cancelled: 'stopped', pending: 'waiting for a yes', proposed: 'waiting for your yes', sending: 'not delivered yet', dismissed: 'put aside' }
  return h('span', { class: `tag tag-${kinds[status] ?? 'plain'}` }, words[status] ?? String(status))
}

/**
 * A tag that says who decided something: you, a preset, a mode, the local file, the
 * environment, or what ships. `source` is what sourceOf() in yours.js gives.
 */
export function sourceTag(source) {
  // The dot has the colour the same kind of source has in the bar on "What is different".
  return h('span', { class: 'tag from-tag', title: `From ${source.label}` }, h('span', { class: `source-dot source-${source.kind}`, 'aria-hidden': 'true' }), source.short)
}

/** Text that may be long: cut after `max` characters, with a button that shows the rest. */
export function longText(text, max = 1200, className = 'pre') {
  const box = h('pre', { class: className, tabindex: 0 })
  if (text.length <= max) {
    box.textContent = text
    return box
  }
  box.textContent = `${text.slice(0, max)}…`
  const more = button(`Show all (${text.length.toLocaleString('en-US')} characters)`, () => {
    const open = more.dataset.open === '1'
    box.textContent = open ? `${text.slice(0, max)}…` : text
    more.dataset.open = open ? '' : '1'
    more.querySelector('span').textContent = open ? `Show all (${text.length.toLocaleString('en-US')} characters)` : 'Show less'
  }, { kind: 'quiet', small: true })
  return h('div', { class: 'long' }, box, more)
}

// --- a card that was just answered ------------------------------------------------------------------

let lastTap = null
globalThis.document?.addEventListener('pointerdown', (e) => {
  lastTap = { x: e.clientX, y: e.clientY }
}, { capture: true, passive: true })

/**
 * For a list of cards that are answered with one tap. An answered card must not vanish at
 * once: the card below would slide up under the finger, and a second tap would land on its
 * buttons. So the answered card keeps its height and says what happens next; it folds away
 * a moment later (on a screen with a pointer, only once the pointer has left it); and while
 * the list moves, and for a moment after, the buttons in it take no taps.
 *
 *   const held = holder(listElement, render)
 *   held.hold(cardElement, key, 'Approved.', 'It runs this one call now.')
 *   held.place(items, keyOf)   // inside render: the answered ones keep their place
 *   held.has(key)
 */
export function holder(container, render) {
  const held = new Map()
  let order = []
  const settle = () => {
    container.classList.add('is-settling')
    // Longer when a button did land where the last tap was.
    requestAnimationFrame(() => {
      const under = lastTap ? document.elementFromPoint(lastTap.x, lastTap.y) : null
      const risky = !!under && container.contains(under) && !!under.closest('button')
      setTimeout(() => container.classList.remove('is-settling'), risky ? 1600 : 700)
    })
  }
  const leave = (el, key) => {
    el.style.height = `${el.getBoundingClientRect().height}px`
    el.style.minHeight = '0'
    // The height is read back so the browser starts the fold from it.
    void el.offsetHeight
    el.classList.add('is-leaving')
    el.style.height = '0px'
    container.classList.add('is-settling')
    setTimeout(() => {
      held.delete(key)
      render()
      settle()
    }, 260)
  }
  return {
    has: (key) => held.has(key),
    hold(el, key, title, next = '', ms = 2600) {
      el.style.minHeight = `${Math.round(el.getBoundingClientRect().height)}px`
      el.dataset.sig = 'held'
      el.classList.add('is-answered')
      el.replaceChildren(h('div', { class: 'card-done', role: 'status' }, icon('check', 18), h('div', { class: 'card-done-main' }, h('p', { class: 'card-done-title' }, title), next && h('p', { class: 'card-done-next' }, next))))
      held.set(key, el)
      const hover = matchMedia('(hover: hover)').matches
      const wait = (left) => {
        if (hover && left > 0 && el.matches(':hover')) setTimeout(() => wait(left - 300), 300)
        else leave(el, key)
      }
      setTimeout(() => wait(6000), ms)
    },
    /** The live items, with a stand-in for each answered one at the place it had. */
    place(items, keyOf) {
      const out = items.slice()
      const live = new Set(items.map(keyOf))
      for (const key of held.keys()) {
        if (live.has(key)) continue
        const was = order.indexOf(key)
        out.splice(Math.min(was < 0 ? out.length : was, out.length), 0, { held: true, key })
      }
      order = out.map((item) => (item.held ? item.key : keyOf(item)))
      return out
    },
  }
}
