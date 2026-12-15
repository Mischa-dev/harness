// Pieces every view shares: moving between views (the address after # says where you are),
// short confirmations at the bottom of the screen, panels that slide in, and buttons that
// ask once more before they delete something.

import { button, h, icon } from './dom.js'

/** Go to a view: go('work/events'), go('settings/config', 'limits'). The address bar keeps it, so reload and Back work. */
export function go(...parts) {
  const hash = `#/${parts.filter((p) => p !== undefined && p !== null && p !== '').map(encodeURIComponent).join('/')}`
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'))
  else location.hash = hash
}

/** Where the address says we are, as a list: ['work', 'event', '12']. */
export const route = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)

/** A short message at the bottom of the screen that goes away by itself. Errors stay longer. */
export function toast(text, kind = 'ok') {
  const box = document.getElementById('toasts')
  const item = h('div', { class: `toast toast-${kind}` }, kind === 'error' ? icon('warn', 16) : icon('check', 16), h('span', {}, text))
  box.append(item)
  while (box.children.length > 3) box.firstElementChild.remove()
  setTimeout(() => item.classList.add('leaving'), kind === 'error' ? 6500 : 2600)
  setTimeout(() => item.remove(), kind === 'error' ? 7000 : 3000)
}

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
  const kinds = { done: 'ok', running: 'accent', queued: 'plain', failed: 'danger', cancelled: 'warn', pending: 'warn', approved: 'ok', used: 'ok', declined: 'danger', expired: 'plain', answered: 'ok' }
  const words = { done: 'done', running: 'running', queued: 'waiting', failed: 'failed', cancelled: 'stopped' }
  return h('span', { class: `tag tag-${kinds[status] ?? 'plain'}` }, words[status] ?? status)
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
