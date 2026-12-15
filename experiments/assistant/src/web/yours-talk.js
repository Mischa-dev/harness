// "How it talks": the style settings (settings.style: language, length, tone, format, emoji,
// explain, extra, and the same per channel and per lane) as a small form of one-tap choices,
// with a line under each choice saying what it does. It is the settings form of the Settings
// view (settings-form.js) drawn over one group, so a setting the style part adds shows up here
// by itself, and it saves to config.json the same way, checked by the server first.
//
// Under the form: what the model is told right now because of these choices (the "style"
// section of the prompt, from GET /api/prompt-sections), so a person sees the effect of a tap.
// The words behind each choice are in prompts/style.md; a link opens it.

import { block, button, empty, h, icon, put, unavailable } from './dom.js'
import { plural } from './format.js'
import * as S from './schema.js'
import { settingsForm } from './settings-form.js'
import { api, has, on, optional, reloadConfig, state } from './state.js'
import { act, go, longText, toast } from './ui.js'
import { optionNotes } from './yours.js'

/** Where the style settings live in config.json. */
const AT = ['settings', 'style']

/** Lines for options whose description does not explain each one as "option: what it does". */
const FALLBACK = {
  emoji: { never: 'No emoji at all.', sometimes: 'Now and then, where one carries meaning.', often: 'Freely, wherever one fits.' },
}

let box
let visible = () => false
/** The whole config.json being edited, as last read, and the copy being changed. */
let config = null
let file = null
let saved = null
let problems = []
let preview = null

const clone = (value) => JSON.parse(JSON.stringify(value ?? {}))
const dirty = () => !S.equal(file, saved)
/** The style group of the settings schema, or null when this version has no style part. */
const schemaOf = (c) => c?.schema?.properties?.settings?.properties?.style ?? null

async function load() {
  const fresh = await api('/api/config').catch(() => null)
  if (!fresh) return
  config = fresh
  if (!file || !dirty()) {
    file = clone(fresh.file)
    saved = clone(fresh.file)
    problems = []
  }
  render()
  loadPreview()
}

async function loadPreview() {
  if (!has('GET', '/api/prompt-sections')) return
  const found = await optional('/api/prompt-sections?lane=chat')
  const sections = found.data?.sections ?? []
  preview = sections.filter((s) => /^style/.test(s.name))
  if (visible()) drawPreview()
}

let previewBox
function drawPreview() {
  if (!previewBox) return
  const text = (preview ?? []).map((s) => s.text).filter(Boolean).join('\n\n')
  put(previewBox, preview === null ? h('p', { class: 'hint' }, 'Loading') : text ? longText(text, 1600) : h('p', { class: 'hint' }, 'Nothing: every choice is on its default, so the model is told nothing extra about how to write.'))
}

let timer
let round = 0
function check(status, saveButton, form) {
  const sync = () => {
    const changed = dirty()
    status.textContent = problems.length ? `${plural(problems.length, 'problem')} to fix` : changed ? 'Changes not saved' : 'Saved'
    status.classList.toggle('is-dirty', changed || !!problems.length)
    saveButton.disabled = !changed
    const prefix = `${AT.join('.')}.`
    form.setProblems(problems.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)))
  }
  sync()
  clearTimeout(timer)
  if (!has('POST', '/api/config/check')) return
  timer = setTimeout(async () => {
    const mine = ++round
    const found = await optional('/api/config/check', { body: { file } })
    if (mine !== round || !found.data) return
    problems = found.data.problems ?? []
    sync()
  }, 300)
}

async function save() {
  const result = await api('/api/config', { method: 'PUT', body: { file } })
  if (!result.saved) {
    problems = result.problems ?? []
    toast('Not saved: the check found problems.', 'error', 'style')
    return render()
  }
  toast('Saved. It writes this way from its next answer.', 'ok', 'style')
  file = null
  await reloadConfig()
  await load()
}

function render() {
  if (!box) return
  if (!config) return put(box, h('p', { class: 'hint' }, 'Loading'))
  const schema = schemaOf(config)
  if (!schema) return put(box, unavailable('Style settings are', 'The part that lets you choose how it writes (length, tone, language) is not installed. It writes as its prompts say. Everything else works as usual.'))
  const style = S.get(file, AT) ?? {}
  // The form edits the style part of the file in place: it is put back into the file on every change.
  const own = clone(style)
  const status = h('span', { class: 'editor-status', 'aria-live': 'polite' })
  const saveButton = button('Save', (e) => act(e.currentTarget, save), { kind: 'primary' })
  const discard = button('Discard changes', () => {
    file = clone(saved)
    problems = []
    render()
  }, { kind: 'quiet' })
  let form
  const onchange = () => {
    if (Object.keys(own).length) S.set(file, AT, clone(own))
    else S.unset(file, AT)
    discard.hidden = !dirty()
    check(status, saveButton, form)
  }
  // Where a description explains each option ("brief: a few sentences. normal: ..."), the line under the
  // buttons says it for the picked one, so the description above keeps only what comes before.
  const notes = {}
  const shorten = (sub, key) => {
    if (!sub || typeof sub !== 'object') return sub
    const out = { ...sub }
    if (Array.isArray(sub.anyOf) && sub.anyOf.every((o) => o && 'const' in o)) {
      const found = optionNotes(sub.description, S.choices(sub))
      if (Object.keys(found).length) {
        notes[key] = found
        const first = Math.min(...Object.keys(found).map((o) => String(sub.description).search(new RegExp(`(^|\\s)${o}:`))).filter((at) => at >= 0))
        out.description = String(sub.description).slice(0, first).trim()
      }
    }
    if (sub.properties) out.properties = Object.fromEntries(Object.entries(sub.properties).map(([k, v]) => [k, shorten(v, k)]))
    if (sub.patternProperties) out.patternProperties = Object.fromEntries(Object.entries(sub.patternProperties).map(([k, v]) => [k, shorten(v, key)]))
    return out
  }
  form = settingsForm({
    schema: shorten(schema, ''),
    file: own,
    defaults: S.get(config.defaults, AT) ?? {},
    effective: S.get(config.effective, AT) ?? {},
    saved: S.get(saved, AT) ?? {},
    onchange,
    what: 'config.json',
    prefix: AT,
    plain: true,
    explainChoice: (path, option) => notes[path.at(-1)]?.[String(option)] ?? FALLBACK[path.at(-1)]?.[String(option)] ?? '',
  })
  const prefix = `${AT.join('.')}.`
  const loose = problems.filter((p) => !p.startsWith(prefix))
  previewBox = h('div', { class: 'talk-preview' })
  put(
    box,
    h('p', { class: 'lead' }, 'How it writes to you. Each choice adds a few words to what it is told; a choice left on its default adds nothing. Tap one and the line under it says what it does.'),
    loose.length > 0 && h('div', { class: 'banner banner-danger', role: 'alert' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'Fix this before saving'), h('ul', { class: 'banner-list' }, loose.map((p) => h('li', {}, p))))),
    form.el,
    h('div', { class: 'save-bar' }, status, h('span', { class: 'grow' }), discard, saveButton),
    block('What it is told right now', [h('p', { class: 'hint' }, 'The words these choices add to its prompt, for the chat lane, as they are saved. A channel of its own (a phone, say) adds its lines at the start of each turn there.'), previewBox], button('The words behind each choice', () => go('memory', 'prompts', 'style.md'), { small: true, kind: 'quiet', icon: 'file' }), 'talk-told'),
  )
  discard.hidden = !dirty()
  check(status, saveButton, form)
  drawPreview()
}

export default {
  id: 'talk',
  label: 'How it talks',
  about: 'Language, length, tone, format, emoji, how much it explains',
  init(el, context) {
    box = el
    visible = context.visible
    // Saved elsewhere (the Settings view, a preset, a command): take it, unless something is being edited here.
    on('config', () => {
      if (!visible() || !state.config) return
      if (!file || !dirty()) load()
    })
  },
  show() {
    if (config) render()
    else put(box, h('p', { class: 'hint' }, 'Loading'))
    load().catch((e) => put(box, empty('The settings could not be loaded.', e.message)))
  },
  places: () => {
    const schema = schemaOf(state.config)
    return Object.entries(schema?.properties ?? {}).map(([key, sub]) => ({ kind: 'How it talks', label: `style.${key}`, hint: sub.description ?? '', path: ['yours', 'talk'] }))
  },
}
