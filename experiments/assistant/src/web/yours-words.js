// "Words": every sentence the assistant's own code says to you (card titles, button labels,
// notices, answers to chat commands), searchable, each reworded in place. A changed sentence
// shows the default beside it, where the wording comes from (yours, or a preset by name), and
// a reset. The values a sentence fills in ({{count}}) are shown, and a new wording that drops
// one or names one that does not exist says so before it is saved.
//
// GET /api/words lists them with the problems the words files have. PUT /api/words/:key
// { text } writes the home's own words.json; DELETE /api/words/:key removes the home's line,
// so the preset's wording or the default applies again. A preset's file is never written here.

import { block, button, empty, h, icon, put, segmented, unavailable } from './dom.js'
import { plural } from './format.js'
import { api, on, optional } from './state.js'
import { act, sourceTag, toast } from './ui.js'
import { filterWords, groupWords, placeholderNotes, placeholders, sourceOf, wordChanged } from './yours.js'

/** How many sentences are drawn before "Show more": a few hundred text boxes would make a phone crawl. */
const PAGE = 80

let box
let visible = () => false
let found = null
let query = ''
let only = 'all'
let shown = PAGE
/** The sentence being edited: its key and the text typed so far, kept across redraws. */
let editing = null
let wanted = ''
let listBox, countBox

async function load() {
  found = await optional('/api/words')
  render()
}

const words = () => found?.data?.words ?? []

async function saveWord(word, text, control) {
  await act(control, async () => {
    const result = await api(`/api/words/${encodeURIComponent(word.key)}`, { method: 'PUT', body: { text } })
    editing = null
    const notes = result?.problems ?? []
    toast(notes.length ? `Saved, with a note: ${notes[0]}` : 'Saved. It says it this way from now on.', notes.length ? 'error' : 'ok', 'words')
    await load()
  })
}

async function resetWord(word, control) {
  await act(control, async () => {
    await api(`/api/words/${encodeURIComponent(word.key)}`, { method: 'DELETE' })
    editing = null
    toast('Back to the default wording.', 'ok', 'words')
    await load()
  })
}

function editor(word) {
  const area = h('textarea', { class: 'input word-input', rows: Math.min(6, Math.max(2, Math.ceil(editing.text.length / 70))), 'aria-label': `New wording of ${word.key}`, value: editing.text })
  const notes = h('div', { class: 'word-notes', 'aria-live': 'polite' })
  const saveButton = button('Save', (e) => saveWord(word, area.value, e.currentTarget), { kind: 'primary', small: true })
  const sync = () => {
    editing.text = area.value
    const { missing, unknown } = placeholderNotes(word.default, area.value)
    put(notes, unknown.length > 0 && h('p', { class: 'field-error' }, `Nothing fills in ${unknown.map((n) => `{{${n}}}`).join(', ')}: it would be shown as written.`), missing.length > 0 && h('p', { class: 'hint word-warn' }, icon('warn', 14), `Leaves out ${missing.map((n) => `{{${n}}}`).join(', ')}. Allowed, but then that is not said.`))
    saveButton.disabled = !area.value.trim() || area.value === word.text || unknown.length > 0
  }
  area.addEventListener('input', sync)
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !saveButton.disabled) saveButton.click()
    if (e.key === 'Escape') {
      editing = null
      drawList()
    }
  })
  queueMicrotask(() => {
    sync()
    area.focus()
  })
  return h('div', { class: 'word-edit' }, area, notes, h('div', { class: 'word-actions' }, saveButton, button('Cancel', () => {
    editing = null
    drawList()
  }, { kind: 'quiet', small: true }), h('span', { class: 'hint' }, 'Ctrl or Cmd + Enter saves.')))
}

function row(word) {
  const changed = wordChanged(word)
  const source = word.from ? sourceOf(word.from) : null
  const values = placeholders(word.default)
  const open = editing?.key === word.key
  return h(
    'li',
    { class: ['word', changed && 'is-changed'], data: { word: word.key } },
    h('div', { class: 'word-head' }, h('code', { class: 'word-key' }, word.key), source && sourceTag(source), values.length > 0 && h('span', { class: 'word-values', title: 'Values it fills in when it says this' }, values.map((v) => `{{${v}}}`).join(' '))),
    open
      ? editor(word)
      : h('button', { type: 'button', class: 'word-text', title: 'Tap to reword', onclick: () => {
          editing = { key: word.key, text: word.text }
          drawList()
        } }, h('span', {}, word.text), icon('edit', 15)),
    changed && !open && h('p', { class: 'word-default' }, h('span', { class: 'word-default-label' }, 'Default: '), word.default),
    word.note && h('p', { class: 'hint word-note' }, word.note),
    source?.kind === 'you' && !open && h('div', { class: 'word-actions' }, button('Back to the default', (e) => resetWord(word, e.currentTarget), { kind: 'quiet', small: true, icon: 'undo', title: source ? 'Remove your wording. A preset\'s wording, if one has its own, applies again.' : undefined })),
    source?.kind === 'preset' && !open && h('p', { class: 'hint' }, `This wording comes from the preset ${source.name}. Rewording it here makes it yours, and yours wins.`),
  )
}

function drawList() {
  if (!listBox) return
  // By part, as the groups are drawn, so "Show more" adds to the end instead of into the middle.
  const partOf = (w) => w.part ?? String(w.key).split('.')[0]
  const list = filterWords(words(), query, only).sort((a, b) => partOf(a).localeCompare(partOf(b)))
  // A sentence asked for by name is drawn even when it is past the first page.
  const at = wanted ? list.findIndex((w) => w.key === wanted) : -1
  if (at >= shown) shown = at + 1
  const groups = groupWords(list.slice(0, shown))
  countBox.textContent = `${plural(list.length, 'sentence')}${only === 'changed' ? ' reworded' : ''}${query ? ' match' : ''}`
  put(
    listBox,
    list.length
      ? [groups.map((g) => h('section', { class: 'word-group' }, h('h3', { class: 'word-part' }, g.part, g.changed > 0 && h('span', { class: 'tag tag-accent' }, `${g.changed} reworded`)), h('ul', { class: 'words' }, g.words.map(row)))), list.length > shown && h('div', { class: 'more-row' }, button(`Show ${Math.min(PAGE, list.length - shown)} more of ${list.length - shown}`, () => {
          shown += PAGE
          drawList()
        }, { small: true }))]
      : empty(only === 'changed' && !query ? 'Every sentence says what it shipped with.' : 'No sentence matches.', only === 'changed' && !query ? 'Tap a sentence under "All" to reword it. Your wording is kept in words.json in the home folder.' : 'Search looks at the name, both wordings, the part and the note. Try a shorter word.'),
  )
  if (wanted) {
    const el = listBox.querySelector(`[data-word="${CSS.escape(wanted)}"]`)
    wanted = ''
    if (el) {
      el.classList.add('is-wanted')
      setTimeout(() => el.classList.remove('is-wanted'), 2400)
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }))
    }
  }
}

function render() {
  if (!box) return
  if (!found) return put(box, h('p', { class: 'hint' }, 'Loading'))
  if (found.missing) return put(box, unavailable('Rewording is', 'Every sentence the assistant says itself keeps its built-in wording in this version. Everything else works as usual.'))
  if (found.error) return put(box, empty('The sentences could not be loaded.', found.error, button('Try again', load, { small: true })))
  const problems = found.data.problems ?? []
  const changed = words().filter(wordChanged).length
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search the sentences: a word, a part, a name', 'aria-label': 'Search the sentences', value: query })
  search.addEventListener('input', () => {
    query = search.value
    shown = PAGE
    drawList()
  })
  listBox = h('div', { class: 'word-list' })
  countBox = h('span', { class: 'hint' })
  put(
    box,
    h('p', { class: 'lead' }, `Everything it says by itself, word for word: card titles, buttons, notices, answers to commands. ${changed ? `${plural(changed, 'sentence')} ${changed === 1 ? 'is' : 'are'} reworded for this home.` : 'All of them say what they shipped with.'} What the model writes is not here: that follows how it talks and its prompts.`),
    problems.length > 0 && h('div', { class: 'banner banner-warn', role: 'note' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, `The words files have ${plural(problems.length, 'problem')}`), h('ul', { class: 'banner-list' }, problems.map((p) => h('li', {}, p))), h('p', { class: 'banner-text' }, 'A line with a problem is still used as written, or skipped when it cannot be read.'))),
    h('div', { class: 'settings-bar' }, h('div', { class: 'search-row' }, icon('search', 16), search), segmented([{ value: 'all', label: 'All' }, { value: 'changed', label: `Reworded${changed ? ` (${changed})` : ''}` }], only, (value) => {
      only = value
      shown = PAGE
      render()
    }, 'Which sentences')),
    h('div', { class: 'word-count' }, countBox),
    listBox,
  )
  drawList()
}

export default {
  id: 'words',
  label: 'Words',
  about: 'Every sentence its own code says, reworded in place',
  count: () => 0,
  init(el, context) {
    box = el
    visible = context.visible
    on('changed', (what) => (what === 'words' || what === 'config') && visible() && !editing && load())
  },
  show(item) {
    if (item) {
      wanted = item
      query = ''
      only = 'all'
    }
    render()
    load()
  },
  places: async () => ((await optional('/api/words')).data?.words ?? []).map((w) => ({ kind: 'Sentence', label: w.key, hint: w.text, path: ['yours', 'words', w.key] })),
}
