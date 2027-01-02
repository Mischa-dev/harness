// The command palette (Ctrl or Cmd + K): type to jump to any view or tab, to any one setting
// (by its name, its path such as "limits.dailyCost", or a word of its description), to a
// routine, a prompt, a memory file, a source or a draft; to look up what a word means; to do
// one of a few actions; or to run a chat command ("/status", "/quiet 2h") and read its
// answer right here. Arrow keys move, Enter picks, Esc closes.
//
// What it lists is handed in by app.js: places ({ kind, label, hint, path } or, for a word,
// { kind, label, hint, say }), actions, and the commands from /api/commands. `more` is a
// promise of further places that need a request (prompts, files): they join the list when
// they arrive. rank() is pure, so test/dashboard.test.ts checks it under Node.

import { h, icon, put } from './dom.js'
import { api, state } from './state.js'
import { go } from './ui.js'

let dialog = null

/**
 * The entries that match what was typed, best first. Every word typed must be somewhere in an
 * entry's label or hint. A match in the label beats one in the hint, and a label that starts
 * with the words beats both, so "cost" brings "limits.dailyCost" before a setting that only
 * mentions cost in its description.
 */
export function rank(entries, query, limit = 60) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return entries.slice(0, limit)
  const scored = []
  entries.forEach((entry, at) => {
    const label = entry.label.toLowerCase()
    // `words` is text an entry is found by without showing it: what a group of settings may hold, say.
    const all = `${label} ${(entry.hint ?? '').toLowerCase()} ${(entry.kind ?? '').toLowerCase()} ${(entry.words ?? '').toLowerCase()}`
    if (!words.every((w) => all.includes(w))) return
    const inLabel = words.every((w) => label.includes(w))
    // The last part of a path is its name: "dailyCost" in "limits.dailyCost".
    const name = label.split(/[.:/ ]/).pop()
    // Best first: the whole label is what was typed, then its name is, then one of them starts with it, then it is in the label at all.
    const typed = words.join(' ')
    const score = label === typed ? 0 : name === typed ? 1 : label.startsWith(words[0]) || name.startsWith(words[0]) ? 2 : inLabel ? 3 : 4
    scored.push({ entry, score, at })
  })
  return scored.sort((a, b) => a.score - b.score || a.at - b.at).slice(0, limit).map((s) => s.entry)
}

export function closePalette() {
  dialog?.close()
}

export function openPalette({ places, actions, more }) {
  if (dialog) return
  const input = h('input', { class: 'palette-input', type: 'text', placeholder: 'Find a view, a setting, a routine, a file, a word. Or type / for a command', 'aria-label': 'Jump or run', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' })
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

  const show = (text) => {
    output.hidden = false
    output.textContent = text
  }

  const find = () => {
    const query = input.value.trim()
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (query.startsWith('/')) {
      const [name, ...rest] = query.slice(1).split(/\s+/)
      const exact = state.commands.find((c) => c.name === name.toLowerCase())
      // With arguments typed, the one thing to do is run exactly what was typed.
      if (exact && rest.length) return [{ kind: 'Run', label: query, hint: exact.description, pick: () => run(query), stay: true }]
      return state.commands.filter((c) => c.name.startsWith(name.toLowerCase())).map((c) => ({ kind: 'Command', label: `/${c.usage}`, hint: c.description, pick: () => (c.usage === c.name ? run(`/${c.name}`) : ((input.value = `/${c.name} `), input.focus(), refresh())), stay: true }))
    }
    const commands = state.commands.map((c) => ({ kind: 'Command', label: `/${c.usage}`, hint: c.description, pick: () => (c.usage === c.name ? run(`/${c.name}`) : ((input.value = `/${c.name} `), input.focus(), refresh())), stay: true }))
    // A word's entry shows its explanation right here; every other place is somewhere to go.
    const all = [...places.map((p) => ({ kind: p.kind ?? 'Go to', label: p.label, hint: p.hint ?? '', words: p.words ?? '', pick: p.say ? () => show(p.say) : () => go(...p.path), stay: !!p.say })), ...actions.map((a) => ({ kind: 'Do', label: a.label, hint: a.hint ?? '', pick: a.run })), ...commands]
    // With nothing typed: the views and the actions. Everything else is found by typing.
    return words.length ? rank(all, query) : all.filter((item) => item.kind === 'Go to' || item.kind === 'Do')
  }

  const refresh = () => {
    items = find()
    at = Math.min(at, Math.max(0, items.length - 1))
    put(list, items.length ? items.map((item, index) => h('li', { id: `pal-${index}`, class: 'palette-item', role: 'option', 'aria-selected': String(index === at), onmousedown: (e) => {
      e.preventDefault()
      at = index
      choose()
    } }, h('span', { class: 'palette-kind' }, item.kind), h('span', { class: 'palette-label' }, item.label), item.hint && h('span', { class: 'palette-hint' }, item.hint))) : h('li', { class: 'palette-none' }, 'Nothing matches. Try part of a setting, a routine, a file name or a word you want explained, or / for commands.'))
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
  // What needed a request joins the list when it arrives, without moving what is highlighted.
  const mine = dialog
  more?.then((extra) => {
    if (dialog !== mine || !extra?.length) return
    places = [...places, ...extra]
    refresh()
  }, () => {})
}
