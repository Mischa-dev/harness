// "Memory": the files the assistant remembers with, as an editor. Its memory files and
// notes, the area pages, its character (SOUL.md) and the prompts: list, open, edit, save,
// create, delete. A save that would overwrite a change made meanwhile (usually by the
// assistant itself) is refused by the server and shown side by side instead.
// "What it sees" shows the exact prompt, one named section at a time, with sizes.
// Search and History appear when the recall and history parts are loaded.
//
// A new tab is an entry in TABS; `when` shows it only if its route exists.

import { diffView, lineDiff, readPatch, tally, withContext } from './diff.js'
import { button, empty, h, icon, meter, put, segmented, tabs } from './dom.js'
import { bytes, compact, plural, relative, when } from './format.js'
import { markdown } from './markdown.js'
import { api, has, now, on, state, tz } from './state.js'
import { openInspector } from './inspector.js'
import { act, confirmButton, go, toast } from './ui.js'
import { historyLine } from './words.js'
import { promptSource } from './yours.js'

let root, tabsBox, body
let tab = 'files'

const stamp = (value) => (typeof value === 'number' ? value : value ? Date.parse(value) : 0)
const limits = () => state.config?.effective?.memory?.limits ?? {}

// --- files ---------------------------------------------------------------------------------------

const ROOTS = [
  { id: 'state', label: 'Memory', hint: 'What it knows and keeps: about you, what it learned, notes, skills.' },
  { id: 'home', label: 'Character', hint: 'Who it is.' },
  { id: 'areas', label: 'Areas', hint: 'Your direction pages, one per area it looks after. It cannot change these.' },
  { id: 'workspace', label: 'Workspace', hint: 'Where it works on files.' },
]
let lists = {}
let health = null
/** The file in the editor: { root, path, text, saved, modified, isNew, conflict, mode }. */
let open = null
let listBox, editorBox

let picked = false
/** A file or a prompt asked for by name (from the palette, or a routine's "Its prompt" link): opened once the list is there. */
let wantFile = null
let wantPrompt = ''
const wide = () => window.matchMedia('(min-width: 900px)').matches
const dirty = () => !!open && (open.isNew || open.text !== open.saved)

async function loadLists() {
  const found = await Promise.all(ROOTS.map((r) => api(`/api/files?root=${r.id}`).then((d) => d.files, () => [])))
  lists = Object.fromEntries(ROOTS.map((r, at) => [r.id, found[at].sort((a, b) => a.path.localeCompare(b.path))]))
  if (has('GET', '/api/memory/health')) health = await api('/api/memory/health').catch(() => null)
  drawList()
  if (wantFile) {
    const { root: rootId, path } = wantFile
    wantFile = null
    picked = true
    if (lists[rootId]?.some((f) => f.path === path)) return openFile(rootId, path)
    toast(`There is no file ${path} any more.`, 'error')
  }
  // With room for the list and the editor side by side, start with the file read most often, once.
  if (!open && !picked && wide() && lists.state?.some((f) => f.path === 'USER.md')) {
    picked = true
    await openFile('state', 'USER.md')
  }
}

async function openFile(rootId, path) {
  if (dirty() && !(open.root === rootId && open.path === path) && !confirm(`${open.path} has changes that are not saved. Leave them?`)) return
  try {
    const file = await api(`/api/files?root=${rootId}&path=${encodeURIComponent(path)}`)
    open = { root: rootId, path, text: file.text, saved: file.text, modified: file.modified, mode: 'edit' }
  } catch (e) {
    toast(e.message, 'error')
    return
  }
  drawList()
  drawEditor()
}

async function save(overwrite = false) {
  if (!open) return
  const sent = open.text
  try {
    const body = { root: open.root, path: open.path, text: sent }
    // The time the file had when it was read: the server refuses the save if it changed since.
    if (!open.isNew) body.modified = overwrite ? open.conflict.modified : open.modified
    const result = await api('/api/files', { method: 'PUT', body })
    if (result.conflict) {
      open.conflict = { text: result.text, modified: result.modified }
      return drawEditor()
    }
    open = { ...open, saved: sent, modified: result.modified, isNew: false, conflict: null }
    toast(`Saved ${open.path}.`)
    await loadLists()
    drawEditor()
  } catch (e) {
    toast(e.message, 'error')
  }
}

function sizeBar(chars, limit) {
  return h('div', { class: 'size' }, meter(chars, limit, 'Size against the limit'), h('span', { class: chars > limit ? 'size-text late' : 'size-text' }, `${chars.toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} characters${chars > limit ? ': over the limit, the end is cut when shown to the model' : ''}`))
}

function drawList() {
  if (!listBox) return
  const fileRow = (rootId, file) => {
    const limit = rootId === 'state' ? limits()[file.path] : undefined
    const current = open && open.root === rootId && open.path === file.path
    return h('li', {}, h('button', { type: 'button', class: 'file', 'aria-current': current ? 'true' : undefined, onclick: () => openFile(rootId, file.path) }, h('span', { class: 'file-name' }, file.path), h('span', { class: 'file-size' }, limit ? `${Math.round((file.size / limit) * 100)}%` : bytes(file.size)), limit ? meter(file.size, limit, `${file.path}: size against its limit`) : null))
  }
  const group = (r) => {
    const files = lists[r.id] ?? []
    // The files shown to the model every session come first; the rest follow by folder.
    const pinned = r.id === 'state' ? ['USER.md', 'MEMORY.md', 'handoff.md'] : []
    const ordered = [...files.filter((f) => pinned.includes(f.path)).sort((a, b) => pinned.indexOf(a.path) - pinned.indexOf(b.path)), ...files.filter((f) => !pinned.includes(f.path))]
    return h('details', { class: 'file-group', open: r.id !== 'workspace' || (open && open.root === 'workspace') }, h('summary', {}, h('span', { class: 'file-group-name' }, r.label), h('span', { class: 'count' }, String(files.length))), h('p', { class: 'hint' }, r.hint), ordered.length ? h('ul', { class: 'files' }, ordered.map((f) => fileRow(r.id, f))) : h('p', { class: 'hint' }, r.id === 'areas' ? 'None yet. An area page says where a part of your work lives and what good means there.' : 'Empty.'))
  }
  put(
    listBox,
    health && h('div', { class: 'health' }, h('p', { class: 'health-line' }, icon('search', 14), health.recall?.enabled ? `Recall is on: up to ${health.recall.max} notes are put in front of it each turn.` : 'Recall is off.'), health.indexed && h('p', { class: 'hint' }, `${plural(health.indexed.files ?? 0, 'file')} indexed in ${plural(health.indexed.chunks ?? 0, 'piece')}${health.indexed.at ? `, updated ${relative(stamp(health.indexed.at), now())}` : ''}.`), (health.files ?? []).filter((f) => f.over).map((f) => h('p', { class: 'health-over' }, icon('warn', 14), `${f.path} is over its limit (${f.chars.toLocaleString('en-US')} of ${f.limit.toLocaleString('en-US')}).`))),
    h('div', { class: 'list-tools' }, button('New file', newFile, { small: true, icon: 'plus' })),
    ROOTS.map(group),
  )
}

function newFile() {
  const where = h('select', { class: 'input input-select', 'aria-label': 'Where' }, [['state', 'Memory'], ['areas', 'Areas'], ['workspace', 'Workspace']].map(([v, label]) => h('option', { value: v }, label)))
  const name = h('input', { class: 'input', type: 'text', placeholder: 'notes/ideas.md', 'aria-label': 'File name', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
  const create = (e) => {
    e.preventDefault()
    const path = name.value.trim().replace(/^\/+/, '')
    if (!path) return name.focus()
    if ((lists[where.value] ?? []).some((f) => f.path === path)) return openFile(where.value, path)
    if (dirty() && !confirm(`${open.path} has changes that are not saved. Leave them?`)) return
    open = { root: where.value, path, text: '', saved: '', modified: undefined, isNew: true, mode: 'edit' }
    drawList()
    drawEditor()
  }
  put(editorBox, h('form', { class: 'new-file', onsubmit: create }, h('h2', { class: 'editor-title' }, 'New file'), h('p', { class: 'hint' }, 'A folder in the name is made for you. Notes go in notes/, an area page is one .md file in Areas.'), h('div', { class: 'control-row' }, where, name), h('div', { class: 'control-row' }, h('button', { type: 'submit', class: 'btn btn-primary' }, h('span', {}, 'Create')), button('Cancel', drawEditor))))
  root.classList.add('has-open')
  name.focus()
}

function drawEditor() {
  if (!editorBox) return
  root.classList.toggle('has-open', !!open)
  if (!open) return put(editorBox, empty('Pick a file to read or edit it.', 'USER.md is what it knows about you, MEMORY.md what it has learned. Both are shown to it every session, so they have a size limit. Everything else it looks up when needed.'))
  const limit = open.root === 'state' ? limits()[open.path] : undefined
  const area = h('textarea', { class: 'editor-text', spellcheck: 'false', 'aria-label': `Contents of ${open.path}`, value: open.text })
  const sizeBox = h('div', {})
  const status = h('span', { class: 'editor-status' })
  const saveButton = button('Save', (e) => act(e.currentTarget, () => save()), { kind: 'primary', title: 'Save (Ctrl or Cmd + S)' })
  const sync = () => {
    put(sizeBox, limit ? sizeBar(open.text.length, limit) : h('span', { class: 'size-text' }, `${open.text.length.toLocaleString('en-US')} characters`))
    status.textContent = open.isNew ? 'New, not saved yet' : dirty() ? 'Changes not saved' : 'Saved'
    status.classList.toggle('is-dirty', dirty())
    saveButton.disabled = !dirty()
  }
  area.addEventListener('input', () => {
    open.text = area.value
    sync()
  })
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (dirty()) save()
    }
  })
  const conflict = open.conflict
  const mine = conflict ? withContext(lineDiff(conflict.text, open.text)) : null
  put(
    editorBox,
    h('div', { class: 'editor-head' }, button('', () => {
      if (dirty() && !confirm(`${open.path} has changes that are not saved. Leave them?`)) return
      open = null
      drawList()
      drawEditor()
    }, { kind: 'quiet', icon: 'close', title: 'Close this file', class: 'btn btn-quiet btn-icon editor-back' }), h('h2', { class: 'editor-title' }, open.path), h('span', { class: 'tag' }, ROOTS.find((r) => r.id === open.root)?.label), h('span', { class: 'grow' }), status),
    sizeBox,
    conflict &&
      h(
        'div',
        { class: 'banner banner-warn', role: 'alert' },
        icon('warn', 18),
        h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'This file changed while you were editing'), h('p', { class: 'banner-text' }, 'Most likely the assistant wrote to it. Nothing was saved. Below: what your version would change in the newer one.'), diffView(mine.length ? mine : [{ type: 'skip', text: 'No difference: your text is the same as the newer file.' }], 'Your version against the newer file')),
        h('div', { class: 'banner-actions' }, button('Keep mine', (e) => act(e.currentTarget, () => save(true)), { small: true, kind: 'primary', title: 'Save your text over the newer file' }), button('Take the newer one', () => {
          open = { ...open, text: conflict.text, saved: conflict.text, modified: conflict.modified, conflict: null }
          drawEditor()
        }, { small: true, title: 'Drop your changes and load the newer file' })),
      ),
    h('div', { class: 'editor-tools' }, segmented([{ value: 'edit', label: 'Edit' }, { value: 'read', label: 'Read' }], open.mode, (mode) => {
      open.mode = mode
      drawEditor()
    }, 'How to show the file'), h('span', { class: 'grow' }), open.root !== 'home' && !open.isNew && confirmButton('Delete', 'Delete this file?', async () => {
      await api(`/api/files?root=${open.root}&path=${encodeURIComponent(open.path)}`, { method: 'DELETE' })
      toast(`Deleted ${open.path}.`)
      open = null
      await loadLists()
      drawEditor()
    }, { icon: 'trash' }), saveButton),
    open.mode === 'read' ? h('div', { class: 'editor-read' }, open.text.trim() ? markdown(open.text) : h('p', { class: 'hint' }, 'Empty.')) : area,
  )
  sync()
}

function filesTab() {
  listBox = h('div', { class: 'file-list' })
  editorBox = h('div', { class: 'editor' })
  loadLists()
  queueMicrotask(drawEditor)
  return h('div', { class: 'split' }, listBox, editorBox)
}

/** The assistant changed a file: refresh the list, and the open file too unless it has unsaved changes. */
async function filesChanged() {
  if (tab !== 'files' || !root || root.hidden) return
  await loadLists()
  if (!open || open.isNew || dirty()) return
  try {
    const file = await api(`/api/files?root=${open.root}&path=${encodeURIComponent(open.path)}`)
    if (file.modified !== open.modified && !dirty()) {
      open = { ...open, text: file.text, saved: file.text, modified: file.modified }
      drawEditor()
    }
  } catch {
    // Deleted meanwhile: the list already shows that.
  }
}

// --- prompts -------------------------------------------------------------------------------------

let prompts = []
let prompt = null
let promptPicked = false

async function loadPrompts(keep) {
  prompts = (await api('/api/prompts')).prompts
  if (keep && prompt) {
    const fresh = prompts.find((p) => p.name === prompt.name)
    prompt = fresh ? { ...fresh, draft: fresh.text, compare: false } : null
  }
  pickWantedPrompt()
  if (!prompt && !promptPicked && wide()) {
    promptPicked = true
    const first = prompts.find((p) => p.name === 'system.md') ?? prompts[0]
    if (first) prompt = { ...first, draft: first.text, compare: false }
  }
  if (tab === 'prompts') draw()
}

/** Open the prompt that was asked for by name, unless that would throw away unsaved text. */
function pickWantedPrompt() {
  if (!wantPrompt || !prompts.length) return
  const found = prompts.find((p) => p.name === wantPrompt)
  const name = wantPrompt
  wantPrompt = ''
  if (!found) return toast(`There is no prompt called ${name}.`, 'error')
  if (prompt && prompt.name !== found.name && prompt.draft !== prompt.text && !confirm(`${prompt.name} has changes that are not saved. Leave them?`)) return
  if (prompt?.name !== found.name) prompt = { ...found, draft: found.text, compare: false }
  promptPicked = true
}

function promptsTab() {
  if (!prompts.length) {
    loadPrompts().catch((e) => toast(e.message, 'error'))
    return h('p', { class: 'hint' }, 'Loading')
  }
  pickWantedPrompt()
  // Which layer each prompt comes from: yours, a preset's (by name), or the one it ships with.
  const layerTag = (source) => (source.kind === 'yours' ? h('span', { class: 'tag tag-accent' }, 'yours') : source.kind === 'preset' ? h('span', { class: 'tag tag-ok', title: `From the preset ${source.name}` }, source.label) : h('span', { class: 'file-size' }, 'built in'))
  const list = h('div', { class: 'file-list' }, h('p', { class: 'hint' }, 'The words it is given. Your own copy wins over a preset\'s, and a preset\'s over the built-in one; removing your copy brings the one below back.'), h('ul', { class: 'files' }, prompts.map((p) => h('li', {}, h('button', { type: 'button', class: 'file', 'aria-current': prompt?.name === p.name ? 'true' : undefined, onclick: () => {
    if (prompt && prompt.draft !== prompt.text && !confirm(`${prompt.name} has changes that are not saved. Leave them?`)) return
    prompt = { ...p, draft: p.text, compare: false }
    draw()
  } }, h('span', { class: 'file-name' }, p.name), layerTag(promptSource(p)))))))
  root.classList.toggle('has-open', !!prompt)
  if (!prompt) return h('div', { class: 'split' }, list, h('div', { class: 'editor' }, empty('Pick a prompt to read or change it.', 'system.md is how it behaves in general. Each routine has its own file. initiative.md says what each initiative level means.')))
  const source = promptSource(prompt)
  // A built-in or a preset's prompt is read here, not changed: editing it means making your own copy first, which then wins.
  const locked = source.kind !== 'yours' && !prompt.copying
  const area = h('textarea', { class: 'editor-text', spellcheck: 'false', 'aria-label': `Contents of ${prompt.name}`, value: prompt.draft, readonly: locked })
  const status = h('span', { class: 'editor-status' })
  const from = source.kind === 'preset' ? `the preset ${source.name}` : 'the built-in prompt'
  const copyNote = locked
    ? h('div', { class: 'banner banner-info prompt-copy' }, icon('file', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, source.kind === 'preset' ? `From the preset ${source.name}` : 'Built in'), h('p', { class: 'banner-text' }, `To change it, make your own copy. Yours then wins over ${from}, and removing it brings ${from} back.`)), h('div', { class: 'banner-actions' }, button('Make my own copy', () => {
        prompt.copying = true
        draw()
        requestAnimationFrame(() => document.querySelector('.view-memory .editor-text')?.focus())
      }, { small: true, kind: 'primary', icon: 'copy' })))
    : prompt.copying && source.kind !== 'yours'
      ? h('p', { class: 'hint prompt-copy-hint' }, `Your own copy, starting from ${from}. Nothing is written until you save.`)
      : null
  const saveButton = button('Save', (e) => act(e.currentTarget, async () => {
    await api(`/api/prompts/${encodeURIComponent(prompt.name)}`, { method: 'PUT', body: { text: prompt.draft } })
    toast(`Saved ${prompt.name}. It applies from the next turn.`)
    await loadPrompts(true)
  }), { kind: 'primary' })
  const sync = () => {
    const changed = prompt.draft !== prompt.text
    status.textContent = changed ? 'Changes not saved' : source.kind === 'yours' ? 'Your own copy' : prompt.copying ? 'Your copy, not saved yet' : source.kind === 'preset' ? `From ${source.label}` : 'Built in'
    status.classList.toggle('is-dirty', changed)
    saveButton.disabled = !changed && !(prompt.copying && source.kind !== 'yours')
  }
  area.addEventListener('input', () => {
    prompt.draft = area.value
    sync()
  })
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (!saveButton.disabled) saveButton.click()
    }
  })
  const against = prompt.builtin !== null && prompt.builtin !== undefined ? withContext(lineDiff(prompt.builtin, prompt.draft)) : null
  const counts = against ? tally(against) : null
  const editor = h(
    'div',
    { class: 'editor' },
    h('div', { class: 'editor-head' }, button('', () => {
      prompt = null
      draw()
    }, { kind: 'quiet', icon: 'close', title: 'Close this prompt', class: 'btn btn-quiet btn-icon editor-back' }), h('h2', { class: 'editor-title' }, prompt.name), h('span', { class: 'grow' }), status),
    h('div', { class: 'editor-tools' }, against && button(prompt.compare ? 'Back to editing' : `Compare with built-in${counts.added + counts.removed ? ` (+${counts.added} −${counts.removed})` : ''}`, () => {
      prompt.compare = !prompt.compare
      draw()
    }, { small: true }), h('span', { class: 'grow' }), source.kind === 'yours' && confirmButton(prompt.from && !/^(home|you|yours)$/.test(prompt.from) ? 'Remove my copy' : 'Back to built-in', 'Remove your copy?', async () => {
      await api(`/api/prompts/${encodeURIComponent(prompt.name)}`, { method: 'DELETE' })
      toast(`${prompt.name}: your copy is removed.`)
      await loadPrompts(true)
    }, { icon: 'undo' }), saveButton),
    copyNote,
    prompt.compare ? (against.length ? diffView(against, 'Your text against the built-in prompt') : h('p', { class: 'hint' }, 'The same as the built-in prompt.')) : area,
  )
  queueMicrotask(sync)
  return h('div', { class: 'split' }, list, editor)
}

// --- what the model sees -------------------------------------------------------------------------

let previewLane = 'chat'
let preview = null

async function loadPreview() {
  try {
    if (has('GET', '/api/prompt-sections')) preview = await api(`/api/prompt-sections?lane=${encodeURIComponent(previewLane)}`)
    else {
      // Without the per-section route, split the whole prompt where sections are joined.
      const whole = await api(`/api/prompt-preview?lane=${encodeURIComponent(previewLane)}`)
      preview = { lane: whole.lane, sections: [...whole.system.split('\n\n---\n\n').map((text, at) => ({ name: `part ${at + 1}`, where: 'system', text })), { name: 'state', where: 'state', text: whole.state }] }
    }
  } catch (e) {
    preview = { error: e.message, sections: [] }
  }
  if (tab === 'preview') draw()
}

function previewTab() {
  const lanes = Object.keys(state.snap?.lanes ?? { chat: 0 })
  const picker = h('div', { class: 'filters' }, h('label', { class: 'filter' }, h('span', {}, 'Lane'), (() => {
    const control = h('select', { class: 'input input-select' }, lanes.map((l) => h('option', { value: l, selected: l === previewLane }, l)))
    control.addEventListener('change', () => {
      previewLane = control.value
      preview = null
      draw()
    })
    return control
  })()), button('Refresh', () => {
    preview = null
    draw()
  }, { small: true, icon: 'refresh' }))
  if (!preview) {
    loadPreview()
    return [picker, h('p', { class: 'hint' }, 'Loading')]
  }
  if (preview.error) return [picker, empty('The prompt could not be built.', preview.error)]
  const shown = preview.sections.filter((s) => s.text)
  const largest = Math.max(1, ...shown.map((s) => s.text.length))
  const part = (where, title, hint) => {
    const sections = preview.sections.filter((s) => s.where === where)
    const total = sections.reduce((sum, s) => sum + s.text.length, 0)
    return h(
      'section',
      { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', {}, title), h('span', { class: 'hint' }, `${total.toLocaleString('en-US')} characters, about ${compact(Math.round(total / 4))} tokens`)),
      h('p', { class: 'hint' }, hint),
      h('ul', { class: 'sections' }, sections.map((s) => h(
        'li',
        { class: s.text ? 'section' : 'section section-off' },
        h(
          'details',
          {},
          // The bar shows each section's share of the largest one, so the long ones stand out at a glance.
          h('summary', { class: 'section-head' }, h('span', { class: 'step-caret' }, icon('right', 14)), h('span', { class: 'section-name mono' }, s.name), h('span', { class: 'section-bar', 'aria-hidden': 'true' }, h('span', { class: 'section-fill', style: { width: `${((s.text.length / largest) * 100).toFixed(1)}%` } })), h('span', { class: 'section-size' }, s.off ? 'left out in settings' : s.text ? `${s.text.length.toLocaleString('en-US')} chars` : 'nothing to say now')),
          s.text ? h('pre', { class: 'pre', tabindex: 0 }, s.text) : h('p', { class: 'hint' }, s.off ? 'Named in prompt.without in the settings, so it is not shown to the model.' : 'This section has nothing to add right now, so it is skipped.'),
        ),
      ))),
    )
  }
  return [picker, part('system', 'The stable part', 'Who it is, how it works, its memory files. Sent as the system prompt; it changes a few times a day at most, so the provider can cache it.'), part('state', 'What opens every turn', 'The time, open loops, schedules, what is waiting. Built fresh for each turn, as it would be right now.')]
}

// --- search (only when the recall part is loaded) --------------------------------------------------

let recallQuery = ''
let hits = null

/** The memory file a search result came from, when it is one the Files tab lists. */
const noteOf = (hit) => {
  const path = String(hit.path ?? '').replace(/^state\//, '')
  return hit.source !== 'conversation' && (lists.state ?? []).some((f) => f.path === path) ? path : null
}

function searchTab() {
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Search its notes and past conversations', 'aria-label': 'Search memory', value: recallQuery, enterkeyhint: 'search' })
  const results = h('div', { class: 'hits', 'aria-live': 'polite' })
  const drawHits = () => {
    if (hits === null) return put(results, h('p', { class: 'hint' }, 'This is the same lookup that puts notes in front of it before each turn, so it shows what it would recall for these words.'))
    if (hits.error) return put(results, empty('The search did not work.', hits.error))
    if (!hits.length) return put(results, empty('Nothing found.', 'Try other words. Only what is written in its files and conversations can be found.'))
    put(results, h('ul', { class: 'items' }, hits.map((hit) => h('li', { class: 'item' }, h('div', { class: 'item-main' }, h('p', { class: 'item-title' }, hit.heading || hit.path || hit.source, typeof hit.score === 'number' ? h('span', { class: 'tag', title: 'How well it matches' }, hit.score.toFixed(2)) : null), h('p', { class: 'item-text' }, hit.text), h('p', { class: 'item-sub' }, [hit.source === 'conversation' ? 'said in conversation' : hit.path && `${hit.path}${hit.line ? `, line ${hit.line}` : ''}`, hit.at && when(stamp(hit.at), now(), tz())].filter(Boolean).join(' · '))), noteOf(hit) ? h('div', { class: 'item-actions' }, button('Open', () => {
      go('memory', 'files')
      openFile('state', noteOf(hit))
    }, { small: true })) : null))))
  }
  let timer
  const run = async () => {
    recallQuery = input.value.trim()
    if (!recallQuery) {
      hits = null
      return drawHits()
    }
    try {
      hits = (await api(`/api/recall?q=${encodeURIComponent(recallQuery)}`)).hits ?? []
    } catch (e) {
      hits = { error: e.message }
    }
    drawHits()
  }
  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(run, 250)
  })
  drawHits()
  // The list of files says which results can be opened; fetch it when the Files tab has not been open yet.
  if (!lists.state) api('/api/files?root=state').then((d) => {
    lists = { ...lists, state: d.files }
    drawHits()
  }, () => {})
  return [h('div', { class: 'search-row' }, icon('search', 16), input), results]
}

// --- history (only when the history part is loaded) ------------------------------------------------

let history = null

async function loadHistory() {
  try {
    history = await api('/api/history?limit=60')
  } catch (e) {
    history = { available: false, entries: [], error: e.message }
  }
  if (tab === 'history') draw()
}

function historyTab() {
  if (!history) {
    loadHistory()
    return h('p', { class: 'hint' }, 'Loading')
  }
  if (!history.available) return empty('No history is being kept.', history.reason ?? history.error ?? 'Switch on memory.history in the settings to keep every version of the memory files, so a change can be looked at and undone.', button('Open the settings', () => go('settings', 'config', 'memory.history'), { small: true }))
  if (!history.entries.length) return empty('No changes recorded yet.', 'Each time a memory file changes, the version is kept here with what changed.')
  const t = now()
  const name = state.snap?.name ?? 'The assistant'
  const refresh = () => {
    history = null
    draw()
  }
  return [
    h('p', { class: 'lead' }, `Every change to the memory files, newest first: what changed, and who changed it (${name} during a piece of work, or you by hand). Any file can be put back to how it was.`),
    h('div', { class: 'list-tools' }, has('POST', '/api/history/undo') && confirmButton(`Undo ${name}'s last change`, 'Undo it?', async () => {
      const done = await api('/api/history/undo', { method: 'POST' })
      toast(done?.text || 'The last change is undone.')
      refresh()
    }, { icon: 'undo', title: `Puts the files back to how they were before the last change ${name} made` }), button('Refresh', refresh, { small: true, kind: 'quiet', icon: 'refresh' })),
    h('ol', { class: 'timeline' }, history.entries.map((entry) => {
      const line = historyLine(entry, name)
      return h(
        'li',
        { class: 'timeline-item' },
        h('div', { class: 'timeline-head' }, h('span', { class: entry.by === 'assistant' ? 'who who-it' : 'who', 'aria-hidden': 'true' }, icon(entry.by === 'assistant' ? 'bolt' : entry.by === 'undo' || entry.by === 'restore' ? 'undo' : 'edit', 15)), h('div', { class: 'timeline-main' }, h('p', { class: 'item-title' }, line.what), h('p', { class: 'item-sub' }, line.who, line.who ? ' ' : '', h('span', { class: 'nowrap' }, `${when(stamp(entry.at), t, tz())} · ${relative(stamp(entry.at), t)}`), line.event ? [' · ', h('button', { type: 'button', class: 'link', onclick: () => openInspector(line.event) }, 'what else it did')] : null))),
        h('ul', { class: 'changes' }, (entry.files ?? []).map((file) => {
          const diffBox = h('div', { class: 'change-diff', hidden: true })
          const toggle = button('Show the change', async () => {
            if (!diffBox.hidden) {
              diffBox.hidden = true
              toggle.querySelector('span').textContent = 'Show the change'
              return
            }
            diffBox.hidden = false
            toggle.querySelector('span').textContent = 'Hide the change'
            if (diffBox.childElementCount) return
            try {
              const found = await api(`/api/history/diff?id=${encodeURIComponent(entry.id)}&path=${encodeURIComponent(file.path)}`)
              // The patch is read into plain added and removed lines: none of git's own headers reach the page.
              const parts = readPatch(found.diff ?? '').filter((part) => part.lines.length)
              put(diffBox, parts.length ? parts.map((part) => [parts.length > 1 && h('p', { class: 'change-file mono' }, part.path), diffView(part.lines, `What changed in ${part.path || file.path}`)]) : h('p', { class: 'hint' }, 'No text difference.'))
            } catch (e) {
              put(diffBox, h('p', { class: 'hint' }, e.message))
            }
          }, { small: true, kind: 'soft' })
          return h('li', { class: 'change' }, h('div', { class: 'change-head' }, icon('file', 15), h('span', { class: 'mono change-path' }, file.path), h('span', { class: 'change-count' }, h('span', { class: 'plus' }, `${file.added ?? 0} added`), ', ', h('span', { class: 'minus' }, `${file.removed ?? 0} removed`)), h('span', { class: 'grow' }), toggle, has('POST', '/api/history/restore') && confirmButton('Restore', 'Put this version back?', async () => {
            await api('/api/history/restore', { body: { id: entry.id, path: file.path } })
            toast(`${file.path} is back to how it was at this point.`)
            refresh()
          }, { title: `Put ${file.path} back to how it was right after this change` })), diffBox)
        })),
      )
    })),
  ]
}

// --- the view ------------------------------------------------------------------------------------

const TABS = [
  { id: 'files', label: 'Files', draw: filesTab },
  { id: 'prompts', label: 'Prompts', draw: promptsTab },
  { id: 'preview', label: 'What it sees', draw: previewTab },
  { id: 'search', label: 'Search', draw: searchTab, when: () => has('GET', '/api/recall') },
  { id: 'history', label: 'History', draw: historyTab, when: () => has('GET', '/api/history') },
]
const visible = () => TABS.filter((t) => !t.when || t.when())

function draw() {
  if (!root || root.hidden) return
  if (!visible().some((t) => t.id === tab)) tab = 'files'
  root.classList.remove('has-open')
  put(tabsBox, tabs(visible().map((t) => ({ id: t.id, label: t.label })), tab, (id) => go('memory', id), 'Memory'))
  put(body, TABS.find((t) => t.id === tab).draw())
}

export default {
  id: 'memory',
  label: 'Memory',
  icon: 'memory',
  init(el) {
    root = el
    tabsBox = h('div', {})
    body = h('div', { class: 'tab-body', role: 'tabpanel' })
    put(el, h('h1', { class: 'view-title' }, 'Memory'), tabsBox, body)
    on('changed', (what) => what === 'files' && filesChanged())
    on('ready', () => put(tabsBox, tabs(visible().map((t) => ({ id: t.id, label: t.label })), tab, (id) => go('memory', id), 'Memory')))
    // Leaving the page with unsaved text asks first.
    window.addEventListener('beforeunload', (e) => {
      if (dirty() || (prompt && prompt.draft !== prompt.text)) e.preventDefault()
    })
  },
  show([sub, first, second]) {
    const next = sub && TABS.some((t) => t.id === sub) ? sub : tab
    // A file or a prompt named in the address is opened: memory/files/state/notes%2Fx.md, memory/prompts/morning.md.
    if (next === 'files' && first && second) wantFile = { root: first, path: second }
    if (next === 'prompts' && first) wantPrompt = first
    const same = next === tab && body.childElementCount > 0
    tab = next
    // The name has done its job: without it in the address, coming back later keeps whatever is open by then.
    if (wantFile || wantPrompt) window.history.replaceState(null, '', `#/memory/${next}`)
    if (same && wantFile && listBox?.isConnected) return void loadLists()
    // Coming back to the same tab keeps the open file and what was typed.
    if (same && !wantPrompt && !wantFile) return
    draw()
  },
  places: () => visible().map((t) => ({ label: `Memory: ${t.label}`, path: ['memory', t.id] })),
}
