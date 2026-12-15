// "Character": the presets. A preset is a ready-made way of being (settings, rules, prompts,
// a character, wording); a home stacks a few, and its own files lie over all of them.
//
// Three parts, top to bottom: the layers in use drawn as a stack with the winner on top (move
// up, move down, remove), the before and after list that appears as soon as the stack is
// changed and stays until it is applied or discarded, and the gallery of every installed
// preset with what it changes in words.
//
// Nothing is saved until Apply: the stack on screen is a draft. Apply sends the whole list
// (PUT /api/presets) and shows the problems the server answers with right there.
// The before and after list is worked out here from what the presets route says each preset
// changes, the home's own config.json and its own prompts (yours.js previewStack).

import { block, button, empty, h, icon, put, unavailable } from './dom.js'
import { plural } from './format.js'
import { onNow, untilText } from './modes.js'
import * as S from './schema.js'
import { api, on, optional, reloadConfig, state } from './state.js'
import { go, longText, panel, toast } from './ui.js'
import { addToStack, changeGroups, moveInStack, previewStack, promptSource, removeFromStack, resolveStack, ruleList, settingName, stackRows } from './yours.js'

let box
let visible = () => false
/** What GET /api/presets answered: { data }, { missing } or { error }. */
let found = null
/** The list being edited, or null while it is the saved one. */
let draft = null
/** What the last Apply was refused for. */
let problems = []
let ownPrompts = []
let wanted = ''

const saved = () => found?.data?.inUse ?? []
const names = () => draft ?? saved()
const presets = () => found?.data?.presets ?? []
const byName = () => new Map(presets().map((p) => [p.name, p]))

async function load() {
  const [list, prompts] = await Promise.all([optional('/api/presets'), optional('/api/prompts')])
  found = list
  ownPrompts = (prompts.data?.prompts ?? []).filter((p) => promptSource(p).kind === 'yours').map((p) => p.name)
  if (draft && S.equal(draft, saved())) draft = null
  render()
}

function edit(next) {
  draft = S.equal(next, saved()) ? null : next
  problems = []
  render()
  if (draft) requestAnimationFrame(() => box.querySelector('.change-block')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

async function apply(control) {
  control.disabled = true
  try {
    const result = await api('/api/presets', { method: 'PUT', body: { presets: draft } })
    if (result?.ok === false) {
      problems = result.problems?.length ? result.problems : ['It was not applied, and the answer did not say why.']
      toast('Not applied: the check found problems.', 'error', 'presets')
      return render()
    }
    draft = null
    problems = []
    toast('Applied. It behaves this way from its next turn.', 'ok', 'presets')
    await Promise.all([load(), reloadConfig()])
  } catch (e) {
    problems = [e.message || 'It was not applied.']
    render()
  } finally {
    if (control.isConnected) control.disabled = false
  }
}

// --- the stack --------------------------------------------------------------------------------------

const layerMain = (name, sub, tags) => h('div', { class: 'layer-main' }, h('span', { class: 'layer-name' }, name, tags), sub && h('span', { class: 'layer-sub' }, sub))

function layer(row) {
  if (row.kind === 'mode') return h('li', { class: 'layer layer-mode' }, h('span', { class: 'layer-mark' }, icon('bolt', 16)), layerMain(`The mode "${row.name}"`, `${row.until ? `On until ${untilText(row.until)}` : 'On until you switch it off'}. While it is on it lies over everything below.`), button('Modes', () => go('yours', 'modes', row.name), { small: true, kind: 'quiet' }))
  if (row.kind === 'own') return h('li', { class: 'layer layer-own' }, h('span', { class: 'layer-mark' }, icon('edit', 16)), layerMain('What you set yourself', 'Your own settings, rules, prompts and wording always win over every preset.'), button('Settings', () => go('settings', 'config'), { small: true, kind: 'quiet' }))
  if (row.kind === 'base') return h('li', { class: 'layer layer-base' }, h('span', { class: 'layer-mark' }, icon('file', 16)), layerMain('As it ships', 'The defaults. Every layer above lies over them.'))
  const isNew = !saved().includes(row.name)
  const tags = [isNew && h('span', { class: 'tag tag-warn' }, 'not applied yet'), !row.known && h('span', { class: 'tag tag-danger' }, 'not installed'), row.problems.length > 0 && h('span', { class: 'tag tag-danger' }, 'has a problem')]
  const sub = [row.description, row.brings.length ? `Brings ${row.brings.join(', ')} with it.` : ''].filter(Boolean).join(' ')
  return h(
    'li',
    { class: isNew ? 'layer layer-preset is-new' : 'layer layer-preset', data: { layer: row.name } },
    h('span', { class: 'layer-mark layer-place', title: `Place ${row.place} from the bottom` }, String(row.place)),
    layerMain(row.name, sub, tags),
    h(
      'div',
      { class: 'layer-actions' },
      button('', () => edit(moveInStack(names(), row.name, 'up')), { small: true, icon: 'up', title: `Move ${row.name} up: it then wins over the one above it`, disabled: !row.canUp }),
      button('', () => edit(moveInStack(names(), row.name, 'down')), { small: true, icon: 'down', title: `Move ${row.name} down: the one below it then wins over it`, disabled: !row.canDown }),
      button('Remove', () => edit(removeFromStack(names(), row.name)), { small: true, kind: 'soft', title: `Stop using ${row.name}` }),
    ),
  )
}

function stackBlock() {
  const rows = stackRows(names(), byName(), onNow())
  return block('In use', [h('p', { class: 'hint' }, 'Layers, with the winner on top. Where two say something about the same thing, the higher one decides.'), h('ol', { class: 'layers', 'aria-label': 'The layers in use, the winner first' }, rows.map(layer)), !names().length && h('p', { class: 'hint layers-none' }, 'No preset is in use: it behaves as it ships, plus whatever you set yourself. Pick one below to see what it would change.')], null, 'stack-block')
}

// --- before and after -------------------------------------------------------------------------------

const from = (name) => (name ? `the preset ${name}` : 'as it ships')

/** One line of the list: what, how it is now, how it will be, and a word on why. */
function delta(what, code, before, after, why, held = false) {
  return h('li', { class: held ? 'delta is-held' : 'delta' }, h('span', { class: 'delta-what' }, what, code && h('code', { class: 'field-key' }, code)), held ? h('span', { class: 'delta-values' }, h('span', { class: 'delta-after' }, h('span', { class: 'offscreen' }, 'Stays: '), after)) : h('span', { class: 'delta-values' }, h('span', { class: 'delta-before' }, h('span', { class: 'offscreen' }, 'Now: '), before), h('span', { class: 'delta-arrow', 'aria-hidden': 'true' }, '→'), h('span', { class: 'delta-after' }, h('span', { class: 'offscreen' }, 'After: '), after)), why && h('span', { class: 'delta-why' }, why))
}

function changeBlock() {
  if (!draft) return null
  const config = state.config ?? {}
  const p = previewStack({ presets: presets(), before: saved(), after: draft, file: config.file ?? {}, defaults: config.defaults ?? {}, ownPrompts })
  const doing = [p.added.length && `adding ${p.added.join(', ')}`, p.removed.length && `removing ${p.removed.join(', ')}`, p.moved && 'a new order'].filter(Boolean).join(', ')
  const group = (label, rows) => (rows.length ? h('div', { class: 'delta-group' }, h('h3', { class: 'delta-title' }, label), h('ul', { class: 'deltas' }, rows)) : null)
  const blocked = p.missing.length > 0 || draft.some((name) => (byName().get(name)?.problems ?? []).length > 0)
  const body = [
    h('p', { class: 'change-lead' }, `For this home, ${doing || 'this'} changes ${p.count ? plural(p.count, 'thing') : 'nothing'}. Nothing is applied until you say so.`),
    p.brings.length > 0 && h('p', { class: 'hint' }, `${p.brings.join(', ')} ${p.brings.length === 1 ? 'comes' : 'come'} along, because what you added builds on ${p.brings.length === 1 ? 'it' : 'them'}.`),
    p.missing.length > 0 && h('p', { class: 'field-error' }, `Not installed: ${p.missing.join(', ')}. Remove ${p.missing.length === 1 ? 'it' : 'them'} from the stack first.`),
    group('Settings', p.settings.map((s) => (s.held ? delta(settingName(s.path), s.path, S.brief(s.before), S.brief(s.after), `Stays as it is: you set it yourself, and that wins over ${from(s.from)} (which says ${S.brief(s.wanted)}).`, true) : delta(settingName(s.path), s.path, S.brief(s.before), S.brief(s.after), s.from ? `from ${from(s.from)}` : 'back to how it ships')))),
    group('Rules', p.rules.map((r) => h('li', { class: 'delta' }, h('span', { class: `delta-sign delta-sign-${r.change}`, 'aria-hidden': 'true' }, r.change === 'added' ? '+' : '−'), h('span', { class: 'delta-what' }, r.change === 'added' ? `${ruleList(r.list)}: ` : `No longer ${ruleList(r.list).toLowerCase()}: `, h('code', {}, r.rule)), h('span', { class: 'delta-why' }, `${r.change === 'added' ? 'added by' : 'came from'} ${from(r.from)}`)))),
    group('Prompts', p.prompts.map((x) => delta(x.name, '', x.held ? 'your own copy' : from(x.before), x.held ? 'your own copy' : from(x.after), x.held ? `Stays as it is: your own copy wins over ${from(x.after ?? x.before)}.` : '', x.held))),
    group('Character', p.character ? [delta('The character (SOUL.md)', '', from(p.character.before), from(p.character.after), 'Used while you have not written your own.')] : []),
    group('Words', p.words.map((w) => h('li', { class: 'delta' }, h('span', { class: `delta-sign delta-sign-${w.change}`, 'aria-hidden': 'true' }, w.change === 'added' ? '+' : '−'), h('span', { class: 'delta-what' }, w.change === 'added' ? `${plural(w.count, 'sentence')} it says itself ${w.count === 1 ? 'is' : 'are'} reworded` : `${plural(w.count, 'sentence')} ${w.count === 1 ? 'goes' : 'go'} back to the wording below`), h('span', { class: 'delta-why' }, `${w.change === 'added' ? 'by' : 'without'} ${from(w.preset)}`)))),
    group('Skills', p.skills.map((s) => h('li', { class: 'delta' }, h('span', { class: `delta-sign delta-sign-${s.change}`, 'aria-hidden': 'true' }, s.change === 'added' ? '+' : '−'), h('span', { class: 'delta-what' }, s.change === 'added' ? 'Gains the skill ' : 'Loses the skill ', h('code', {}, s.name))))),
    !p.count && !p.settings.length && !p.prompts.length && h('p', { class: 'hint' }, 'These presets say nothing that the layers already in use do not say.'),
    problems.length > 0 && h('div', { class: 'banner banner-danger', role: 'alert' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'Not applied'), h('ul', { class: 'banner-list' }, problems.map((line) => h('li', {}, line))))),
    h('div', { class: 'change-actions' }, button('Apply', (e) => apply(e.currentTarget), { kind: 'primary', disabled: blocked }), button('Discard', () => edit(saved()), { kind: 'quiet' }), h('span', { class: 'hint' }, 'It applies from its next turn. You can undo it here the same way.')),
  ]
  return block('What will change', body, h('span', { class: 'tag tag-warn' }, 'not applied yet'), 'change-block')
}

// --- the gallery ------------------------------------------------------------------------------------

/** How many lines of each group a card shows before "and n more". */
const SHORT = 3

/** One group of what a preset changes. A setting leads to that setting, a prompt to that prompt. */
function groupLines(lines, limit) {
  const line = (l) => (l.path ? h('button', { type: 'button', class: 'link', title: `Open ${l.path} in the settings`, onclick: () => go('settings', 'config', l.path) }, l.text) : l.prompt ? h('button', { type: 'button', class: 'link', title: `Open ${l.prompt}`, onclick: () => go('memory', 'prompts', l.prompt) }, l.text) : l.text)
  return h('ul', { class: 'change-lines' }, lines.slice(0, limit).map((l) => h('li', {}, limit === Infinity ? line(l) : (l.short ?? l.text))), lines.length > limit && h('li', { class: 'change-more' }, `and ${lines.length - limit} more`))
}

async function seeAll(preset) {
  const sheet = panel(preset.name)
  const groups = changeGroups(preset.changes)
  const files = h('div', { class: 'preset-files' }, h('p', { class: 'hint' }, 'Loading its files'))
  put(
    sheet.body,
    h('p', { class: 'lead' }, preset.description || 'This preset has no description.'),
    h('div', { class: 'chips-row' }, h('span', { class: 'chip' }, preset.builtin ? 'Ships with the assistant' : 'Yours: it lives in the presets folder of this home'), preset.extends.length > 0 && h('span', { class: 'chip' }, `Builds on ${preset.extends.join(', ')}`)),
    preset.problems.length > 0 && h('div', { class: 'banner banner-danger preset-problems' }, icon('warn', 18), h('div', { class: 'banner-main' }, h('p', { class: 'banner-title' }, 'It cannot be used until this is fixed'), h('ul', { class: 'banner-list' }, preset.problems.map((line) => h('li', {}, line))))),
    h('h3', { class: 'sub-title' }, 'What it changes'),
    groups.length ? h('dl', { class: 'preset-changes preset-changes-all' }, groups.map((g) => [h('dt', {}, g.label), h('dd', {}, groupLines(g.lines, Infinity))])) : h('p', { class: 'hint' }, 'Nothing by itself.'),
    h('h3', { class: 'sub-title' }, 'Its files'),
    files,
  )
  // A link inside the panel leads elsewhere: the panel steps aside.
  sheet.body.addEventListener('click', (e) => e.target instanceof Element && e.target.closest('.change-lines .link') && sheet.close())
  const more = await optional(`/api/presets/${encodeURIComponent(preset.name)}`)
  if (!sheet.dialog.isConnected) return
  const list = more.data?.files ?? []
  put(files, list.length ? list.map((f) => h('details', { class: 'preset-file' }, h('summary', {}, h('code', {}, f.path)), longText(String(f.text ?? ''), 4000))) : h('p', { class: 'hint' }, more.error ?? 'Its files cannot be shown in this version. They are in its folder on disk.'))
}

function card(p) {
  const was = saved().includes(p.name)
  const will = names().includes(p.name)
  // In use without being named: something in the stack builds on it.
  const through = !will && resolveStack(names(), byName()).stack.includes(p.name)
  const broken = p.problems.length > 0
  const groups = changeGroups(p.changes)
  const state_ = was && will ? h('span', { class: 'tag tag-ok' }, 'in use') : will ? h('span', { class: 'tag tag-warn' }, 'will be added') : was ? h('span', { class: 'tag tag-warn' }, 'will be removed') : through ? h('span', { class: 'tag tag-ok' }, 'in use, built on') : null
  const main = will ? button(was ? 'Remove' : 'Take it out again', () => edit(removeFromStack(names(), p.name)), { kind: 'soft' }) : button(was ? 'Keep it' : 'Add', () => edit(addToStack(names(), p.name)), { kind: was ? 'plain' : 'primary', icon: was ? undefined : 'plus', disabled: broken || through, title: broken ? 'It has a problem, so it cannot be chosen.' : through ? 'It is already in use: a preset in the stack builds on it.' : 'See what it would change before anything is applied' })
  return h(
    'article',
    { class: ['preset', will && 'is-used', broken && 'has-problems'], data: { preset: p.name }, 'aria-label': `Preset ${p.name}` },
    h('header', { class: 'preset-head' }, h('h3', { class: 'preset-name' }, p.name), state_, h('span', { class: 'tag' }, p.builtin ? 'built in' : 'yours')),
    h('p', { class: 'preset-desc' }, p.description || 'No description.'),
    p.extends.length > 0 && h('p', { class: 'preset-extends' }, `Builds on ${p.extends.join(', ')}.`),
    broken && h('div', { class: 'preset-problems', role: 'note' }, icon('warn', 16), h('div', {}, h('p', { class: 'preset-problems-title' }, 'It has a problem, so it cannot be chosen'), h('ul', { class: 'banner-list' }, p.problems.map((line) => h('li', {}, line))))),
    groups.length ? h('dl', { class: 'preset-changes' }, groups.map((g) => [h('dt', {}, g.label), h('dd', {}, groupLines(g.lines, SHORT))])) : h('p', { class: 'hint' }, 'It changes nothing by itself.'),
    h('div', { class: 'preset-actions' }, main, button('See everything', () => seeAll(p), { kind: 'quiet', small: true })),
  )
}

// --- the tab ----------------------------------------------------------------------------------------

function render() {
  if (!box) return
  if (!found) return put(box, h('p', { class: 'hint' }, 'Loading'))
  if (found.missing) return put(box, unavailable('Presets are', 'A preset is a ready-made character you can stack on this assistant. The part that lists them is not installed, or is switched off. Everything else works as usual.'))
  if (found.error) return put(box, empty('The presets could not be loaded.', found.error, button('Try again', load, { small: true })))
  const all = presets()
  put(
    box,
    stackBlock(),
    changeBlock(),
    h('h2', { class: 'sub-title' }, 'Presets you can use'),
    h('p', { class: 'hint gallery-hint' }, 'Each one says what it changes. Adding one shows exactly what changes for this home first; nothing happens before you apply it.'),
    all.length ? h('div', { class: 'preset-grid' }, all.map(card)) : empty('No preset is installed.', 'A preset is a folder under presets/ in the home folder, with a preset.json and whatever it wants to change.'),
  )
  if (wanted) {
    const el = box.querySelector(`[data-preset="${CSS.escape(wanted)}"]`)
    wanted = ''
    if (el) {
      el.classList.add('is-wanted')
      setTimeout(() => el.classList.remove('is-wanted'), 2400)
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }))
    }
  }
}

export default {
  id: 'character',
  label: 'Character',
  about: 'Presets: ready-made characters to stack',
  init(el, context) {
    box = el
    visible = context.visible
    // Someone else changed the presets (a command, another window): read them again, and keep a draft that still differs.
    on('changed', (what) => (what === 'config' || what === 'presets') && visible() && load())
    on('modes', () => visible() && found?.data && render())
    on('config', () => visible() && draft && render())
  },
  show(item) {
    wanted = item
    render()
    load()
  },
  places: async () => ((await optional('/api/presets')).data?.presets ?? []).map((p) => ({ kind: 'Preset', label: p.name, hint: `${p.inUse ? 'In use. ' : ''}${p.description ?? ''}`, path: ['yours', 'character', p.name] })),
}
