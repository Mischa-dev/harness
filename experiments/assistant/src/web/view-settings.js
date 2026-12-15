// "Settings": config.json and the rules file (policy.json), each as a form drawn from its
// JSON schema (settings-form.js) or as raw JSON. Every edit is checked by the server before
// it can be saved (POST /api/config/check, /api/policy/check), and what the check finds is
// shown beside the field it is about. Only what differs from the defaults is written.
//
// A third document would be one more entry in DOCS: where to read it, check it and save it.

import { button, h, icon, put, segmented, tabs } from './dom.js'
import { plural } from './format.js'
import { equal } from './schema.js'
import { settingsForm } from './settings-form.js'
import { api, has, on } from './state.js'
import { act, go, toast } from './ui.js'

const DOCS = {
  config: { label: 'Settings', file: 'config.json', read: '/api/config', check: '/api/config/check', about: 'Everything that can be set: models and lanes, routines, limits, quiet hours, connected tools, and the settings of every add-on part. A saved change applies at once.' },
  rules: { label: 'Rules', file: 'policy.json', read: '/api/policy', check: '/api/policy/check', about: 'What it may do without asking. Every tool call is judged against these rules in code before it runs; a change applies to the very next call.' },
}

let root, tabsBox, body
let tab = 'config'
/** Per document: what the server sent, the working copy, and how it is being edited. */
const docs = {}
let wantedQuery = ''
/** A setting asked for by its path (from the palette, or a link on another view): shown, scrolled to and marked once. */
let wantedPath = ''

const clone = (value) => JSON.parse(JSON.stringify(value))

async function load(id) {
  const data = await api(DOCS[id].read)
  docs[id] = { data, file: clone(data.file), saved: clone(data.file), mode: docs[id]?.mode ?? 'form', query: docs[id]?.query ?? '', problems: data.problems ?? [], stale: false, raw: null, rawError: '' }
  if (tab === id) draw()
}

function draw() {
  if (!root || root.hidden) return
  put(tabsBox, tabs(Object.entries(DOCS).map(([id, d]) => ({ id, label: d.label })), tab, (id) => go('settings', id), 'Settings'))
  const doc = docs[tab]
  const spec = DOCS[tab]
  if (!doc) {
    put(body, h('p', { class: 'hint' }, 'Loading'))
    load(tab).catch((e) => put(body, h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'The settings could not be loaded.'), h('p', { class: 'empty-hint' }, e.message), button('Try again', draw, { small: true }))))
    return
  }
  if (wantedQuery) {
    doc.query = wantedQuery
    doc.mode = 'form'
    wantedPath = wantedQuery
    wantedQuery = ''
  }

  const status = h('span', { class: 'editor-status', 'aria-live': 'polite' })
  const loose = h('div', { class: 'banners' })
  const saveButton = button('Save', (e) => act(e.currentTarget, save), { kind: 'primary' })
  const discard = button('Discard changes', () => {
    doc.file = clone(doc.saved)
    doc.raw = null
    doc.rawError = ''
    doc.problems = doc.data.problems ?? []
    draw()
  }, { kind: 'quiet' })
  let form = null

  const dirty = () => !equal(doc.file, doc.saved)
  const sync = () => {
    const count = doc.problems.length
    const changed = dirty()
    status.textContent = doc.rawError ? 'Not valid JSON' : count ? `${plural(count, 'problem')} to fix` : changed ? 'Changes not saved' : 'Saved'
    status.classList.toggle('is-dirty', changed || !!count)
    saveButton.disabled = !changed || !!doc.rawError
    discard.hidden = !changed
    form?.setProblems(doc.problems)
    // Problems that belong to no field on screen (or all of them, in the raw view) go above.
    const above = form ? form.loose() : doc.problems
    put(
      loose,
      doc.stale && h('div', { class: 'banner banner-info' }, icon('refresh', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, `${spec.file} changed on disk`), h('p', { class: 'banner-text' }, 'Something else changed it since you opened it (a command, or the assistant learning a rule). Saving now would overwrite that.')), h('div', { class: 'banner-actions' }, button('Load the new one', () => load(tab), { small: true, kind: 'primary' }))),
      above.length ? h('div', { class: 'banner banner-danger', role: 'alert' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, changed ? 'Fix this before saving' : `${spec.file} has a problem`), h('ul', { class: 'banner-list' }, above.map((p) => h('li', {}, p))))) : null,
    )
  }

  let timer
  let round = 0
  const check = () => {
    sync()
    clearTimeout(timer)
    if (!has('POST', spec.check) || doc.rawError) return
    timer = setTimeout(async () => {
      const mine = ++round
      try {
        const found = await api(spec.check, { body: { file: doc.file } })
        if (mine !== round) return
        doc.problems = found.problems ?? []
        sync()
      } catch {
        // The save itself checks again, so a failed check here costs nothing.
      }
    }, 300)
  }

  async function save() {
    const result = await api(spec.read, { method: 'PUT', body: { file: doc.file } })
    if (!result.saved) {
      doc.problems = result.problems ?? []
      sync()
      toast('Not saved: the check found problems.', 'error', `save:${spec.file}`)
      return
    }
    // The same subject as the failure above: "Saved" takes its place instead of standing beside it.
    toast(`Saved ${spec.file}. It applies now.`, 'ok', `save:${spec.file}`)
    await load(tab)
  }

  let content
  if (doc.mode === 'raw') {
    doc.raw ??= JSON.stringify(doc.file, null, 2)
    const error = h('p', { class: 'field-error', hidden: !doc.rawError }, doc.rawError)
    const area = h('textarea', { class: 'editor-text raw', spellcheck: 'false', 'aria-label': `${spec.file} as JSON`, value: doc.raw })
    area.addEventListener('input', () => {
      doc.raw = area.value
      try {
        const parsed = JSON.parse(area.value || '{}')
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('it must be an object: { ... }')
        doc.file = parsed
        doc.rawError = ''
      } catch (e) {
        doc.rawError = `Not valid JSON yet: ${e.message}`
      }
      error.textContent = doc.rawError
      error.hidden = !doc.rawError
      check()
    })
    content = h('div', { class: 'raw-wrap' }, h('p', { class: 'hint' }, `This is ${spec.file} itself: only what differs from the defaults. Objects merge with the defaults key by key; lists replace them whole.`), area, error)
  } else {
    doc.raw = null
    form = settingsForm({ schema: doc.data.schema, file: doc.file, defaults: doc.data.defaults, effective: doc.data.effective, saved: doc.saved, onchange: check, what: spec.file })
    if (doc.query) form.setQuery(doc.query)
    content = form.el
  }

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search settings by name or description', 'aria-label': 'Search settings', value: doc.query, disabled: doc.mode === 'raw' })
  search.addEventListener('input', () => {
    doc.query = search.value
    form?.setQuery(doc.query)
    form?.setProblems(doc.problems)
  })

  put(
    body,
    h('p', { class: 'lead' }, spec.about),
    h('div', { class: 'settings-bar' }, h('div', { class: 'search-row' }, icon('search', 16), search), segmented([{ value: 'form', label: 'Form' }, { value: 'raw', label: 'Raw JSON' }], doc.mode, (mode) => {
      if (doc.rawError && mode === 'form') return toast('Fix the JSON first, or discard the changes.', 'error')
      doc.mode = mode
      draw()
    }, 'How to edit')),
    loose,
    content,
    h('div', { class: 'save-bar' }, status, h('span', { class: 'grow' }), discard, saveButton),
  )
  sync()
  if (dirty()) check()
  if (wantedPath && form) {
    const escaped = CSS.escape(wantedPath)
    const target = form.el.querySelector(`[data-path="${escaped}"], [data-group="${escaped}"]`)
    wantedPath = ''
    if (target) {
      target.classList.add('is-wanted')
      setTimeout(() => target.classList.remove('is-wanted'), 2400)
      // A single setting goes to the middle of the screen; a whole group or entry starts at the top, so its name is in sight.
      requestAnimationFrame(() => target.scrollIntoView({ block: target.offsetHeight > window.innerHeight * 0.5 ? 'start' : 'center' }))
    }
  }
}

export default {
  id: 'settings',
  label: 'Settings',
  icon: 'settings',
  init(el) {
    root = el
    tabsBox = h('div', {})
    body = h('div', { class: 'tab-body', role: 'tabpanel' })
    put(el, h('h1', { class: 'view-title' }, 'Settings'), tabsBox, body)
    // A change made elsewhere (a command, a learned rule): take it at once if nothing is being edited, say so otherwise.
    on('changed', (what) => {
      if (what !== 'config' && what !== 'approvals') return
      for (const id of Object.keys(docs)) {
        const doc = docs[id]
        if (what === 'approvals' && id !== 'rules') continue
        api(DOCS[id].read)
          .then((data) => {
            if (equal(data.file, doc.saved) && equal(data.problems ?? [], doc.data.problems ?? [])) return
            if (equal(doc.file, doc.saved)) return load(id)
            doc.stale = true
            if (tab === id) draw()
          })
          .catch(() => {})
      }
    })
    window.addEventListener('beforeunload', (e) => {
      if (Object.values(docs).some((doc) => !equal(doc.file, doc.saved))) e.preventDefault()
    })
  },
  show([sub, query]) {
    if (sub && DOCS[sub]) tab = sub
    if (query) wantedQuery = query
    draw()
  },
  /** The two documents. Every single setting is listed for the palette by app.js, from the schema. */
  places: () => Object.entries(DOCS).map(([id, d]) => ({ label: id === 'config' ? 'Settings: everything' : `Settings: ${d.label}`, path: ['settings', id] })),
}
