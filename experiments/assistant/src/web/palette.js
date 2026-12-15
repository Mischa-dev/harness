// The command palette (Ctrl or Cmd + K): type to jump to any view, tab or group of settings,
// to do one of a few actions, or to run a chat command ("/status", "/quiet 2h") and read its
// answer right here. Arrow keys move, Enter picks, Esc closes.
//
// What it lists is handed in by app.js: places from every view's places(), actions, and the
// commands from /api/commands.

import { h, icon, put } from './dom.js'
import { api, state } from './state.js'
import { go } from './ui.js'

let dialog = null

export function closePalette() {
  dialog?.close()
}

export function openPalette({ places, actions }) {
  if (dialog) return
  const input = h('input', { class: 'palette-input', type: 'text', placeholder: 'Jump to a view, find a setting, or type / for a command', 'aria-label': 'Jump or run', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' })
  const list = h('ul', { class: 'palette-list', id: 'palette-list', role: 'listbox', 'aria-label': 'Results' })
  const output = h('pre', { class: 'palette-output', hidden: true, tabindex: 0, 'aria-live': 'polite' })
  dialog = h('dialog', { class: 'palette', 'aria-label': 'Jump or run' }, h('div', { class: 'palette-head' }, icon('search', 18), input, h('kbd', {}, 'Esc')), list, output)
  let items = []
  let at = 0

  const run = async (text) => {
    output.hidden = false
    output.textContent = 'Running'
    try {
      output.textContent = (await api('/api/command', { body: { text } })).text || 'Done.'
    } catch (e) {
      output.textContent = e.message
    }
  }

  const find = () => {
    const query = input.value.trim()
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (text) => words.every((w) => text.toLowerCase().includes(w))
    if (query.startsWith('/')) {
      const [name, ...rest] = query.slice(1).split(/\s+/)
      const exact = state.commands.find((c) => c.name === name.toLowerCase())
      // With arguments typed, the one thing to do is run exactly what was typed.
      if (exact && rest.length) return [{ kind: 'Run', label: query, hint: exact.description, pick: () => run(query), stay: true }]
      return state.commands.filter((c) => c.name.startsWith(name.toLowerCase())).map((c) => ({ kind: 'Command', label: `/${c.usage}`, hint: c.description, pick: () => (c.usage === c.name ? run(`/${c.name}`) : ((input.value = `/${c.name} `), input.focus(), refresh())), stay: true }))
    }
    const commands = state.commands.map((c) => ({ kind: 'Command', label: `/${c.usage}`, hint: c.description, pick: () => (c.usage === c.name ? run(`/${c.name}`) : ((input.value = `/${c.name} `), input.focus(), refresh())), stay: true }))
    const all = [...places.map((p) => ({ kind: 'Go to', label: p.label, hint: p.hint ?? '', pick: () => go(...p.path) })), ...actions.map((a) => ({ kind: 'Do', label: a.label, hint: a.hint ?? '', pick: a.run })), ...commands]
    return (words.length ? all.filter((item) => hit(`${item.label} ${item.hint}`)) : all.filter((item) => item.kind !== 'Command' && !item.label.startsWith('Setting:'))).slice(0, 40)
  }

  const refresh = () => {
    items = find()
    at = Math.min(at, Math.max(0, items.length - 1))
    put(list, items.length ? items.map((item, index) => h('li', { id: `pal-${index}`, class: 'palette-item', role: 'option', 'aria-selected': String(index === at), onmousedown: (e) => {
      e.preventDefault()
      at = index
      choose()
    } }, h('span', { class: 'palette-kind' }, item.kind), h('span', { class: 'palette-label' }, item.label), item.hint && h('span', { class: 'palette-hint' }, item.hint))) : h('li', { class: 'palette-none' }, 'Nothing matches. Try a view name, a setting, or / for commands.'))
    input.setAttribute('aria-activedescendant', items.length ? `pal-${at}` : '')
    list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }

  const choose = () => {
    const item = items[at]
    if (!item) return
    item.pick()
    if (!item.stay) dialog.close()
  }

  input.addEventListener('input', () => {
    at = 0
    output.hidden = true
    refresh()
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (items.length) at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
      refresh()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose()
    }
  })
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close())
  dialog.addEventListener('close', () => {
    dialog.remove()
    dialog = null
  })
  document.body.append(dialog)
  dialog.showModal()
  refresh()
  input.focus()
}
