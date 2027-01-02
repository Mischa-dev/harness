// A form drawn from a JSON schema: every setting with its description, the right control for
// its type, whether it differs from the default, and any problem the server's check found,
// beside the field it is about. A choice whose options carry a description says under the
// buttons what the picked one does.
//
// It edits `file` in place (the settings file: only what differs from the defaults) and calls
// onchange after every edit. The schema decides everything, so a part that registers its own
// settings shows up here with no change to this code. A new control type is a new case in
// control() and a new kind in schema.js.
//
// The same form draws one group by itself (the "How it talks" tab does this with
// settings.style): pass that group's schema, its part of the file and of the defaults, and
// `prefix` (where the group sits, so keys and links still say the whole path). `plain` leaves
// out the "General" box around the top-level settings. `explainChoice(path, option, schema)` gives a
// line for an option when the schema has none;
// `schema` is that choice's own schema, description and all.

import { button, h, icon } from './dom.js'
import * as S from './schema.js'
import { tip } from './ui.js'
import { explain } from './words.js'

const { humanise } = S
export { humanise }

let serial = 0

export function settingsForm({ schema, file, defaults, effective, saved, onchange, what = 'settings file', prefix = [], plain = false, explainChoice }) {
  const root = h('div', { class: plain ? 'sform sform-plain' : 'sform' })
  /** The whole path of a setting, as text: the place this form sits at, then the path inside it. */
  const whole = (path) => [...prefix, ...path].join('.')
  let query = ''
  let byPath = new Map()
  /** Every drawn field by its dotted path, so marks and problems are updated in place while someone types. */
  const drawn = new Map()

  const merged = () => S.merge(defaults, file)
  const valueAt = (path) => S.get(merged(), path)
  const inFile = (path) => S.get(file, path) !== undefined

  function commit(path, value, structural = false) {
    S.change(file, defaults, path, value)
    onchange()
    if (structural) render()
    else refreshMarks()
  }
  function reset(path) {
    S.unset(file, path)
    onchange()
    render()
  }

  // --- controls ---

  function toggle(path, value, label) {
    const control = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(!!value), 'aria-label': label, onclick: () => {
      const next = control.getAttribute('aria-checked') !== 'true'
      control.setAttribute('aria-checked', String(next))
      commit(path, next)
    } }, h('span', { class: 'switch-knob' }))
    return control
  }

  function number(path, sub, value, id, optional) {
    const input = h('input', { id, class: 'input input-number', type: 'number', inputmode: sub.type === 'integer' ? 'numeric' : 'decimal', min: sub.minimum, max: sub.maximum, step: sub.type === 'integer' ? 1 : 'any', value: value ?? '' })
    input.addEventListener('input', () => {
      if (input.value === '') return optional ? commit(path, undefined) : undefined
      const n = Number(input.value)
      if (Number.isFinite(n)) commit(path, n)
    })
    const bounds = sub.minimum !== undefined && sub.maximum !== undefined && sub.maximum < 1_000_000 ? `${sub.minimum} to ${sub.maximum}` : sub.minimum ? `${sub.minimum} or more` : ''
    return h('div', { class: 'control-row' }, input, bounds && h('span', { class: 'hint' }, bounds))
  }

  function text(path, value, id, optional) {
    const input = h('input', { id, class: 'input', type: 'text', value: value ?? '', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
    input.addEventListener('input', () => commit(path, input.value === '' && optional ? undefined : input.value))
    return input
  }

  function choice(path, sub, value, label) {
    const options = S.choices(sub)
    // What the picked option does, in a line under the control: from the schema, or from whoever drew the form.
    const notes = S.choiceNotes(sub)
    const noteOf = (option) => (option === undefined ? '' : (notes[String(option)] ?? explainChoice?.(path, option, sub) ?? ''))
    const note = h('p', { class: 'choice-note', 'aria-live': 'polite', hidden: !noteOf(value) }, noteOf(value))
    const picked = (option) => {
      note.textContent = noteOf(option)
      note.hidden = !note.textContent
      commit(path, option)
    }
    const explained = options.some((o) => noteOf(o))
    const wrap = (control) => (explained ? h('div', { class: 'control-stack' }, control, note) : control)
    // A few short options are buttons, one tap each; many or long ones are a list to pick from.
    if (options.length > 6 || options.map(String).join('').length > 40) {
      const select = h('select', { class: 'input', 'aria-label': label }, value === undefined && h('option', { value: '' }, 'Not set'), options.map((o) => h('option', { value: String(o), selected: o === value }, String(o))))
      select.addEventListener('change', () => picked(options.find((o) => String(o) === select.value)))
      return wrap(select)
    }
    const group = h('div', { class: 'seg', role: 'group', 'aria-label': label })
    for (const option of options) {
      group.append(h('button', { type: 'button', class: 'seg-item', 'aria-pressed': String(option === value), title: noteOf(option) || undefined, onclick: (e) => {
        for (const other of group.children) other.setAttribute('aria-pressed', String(other === e.currentTarget))
        picked(option)
      } }, String(option)))
    }
    return wrap(group)
  }

  function list(path, value, label) {
    const items = Array.isArray(value) ? value : []
    const input = h('input', { class: 'input', type: 'text', placeholder: 'Add one, then Enter', 'aria-label': `Add to ${label}`, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
    const add = () => {
      const entry = input.value.trim()
      if (!entry) return
      commit(path, [...items, entry], true)
      requestAnimationFrame(() => drawn.get(path.join('.'))?.el.querySelector('.list-add input')?.focus())
    }
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      add()
    })
    return h(
      'div',
      { class: 'list-edit' },
      items.length ? h('ul', { class: 'chips' }, items.map((item, at) => h('li', { class: 'chip chip-edit' }, explain(item) ? tip(h('button', { type: 'button', class: 'term term-code' }, String(item)), explain(item)) : h('span', { class: 'mono' }, String(item)), h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove ${item}`, onclick: () => commit(path, items.filter((_v, i) => i !== at), true) }, icon('close', 13))))) : h('p', { class: 'hint' }, 'Empty.'),
      h('div', { class: 'list-add' }, input, button('Add', add, { small: true })),
    )
  }

  function tuple(path, sub, value, label) {
    const current = Array.isArray(value) ? [...value] : sub.items.map(S.blank)
    return h('div', { class: 'control-row' }, sub.items.map((item, at) => {
      const input = h('input', { class: 'input input-short', type: item.type === 'string' ? 'text' : 'number', value: current[at] ?? '', 'aria-label': `${label}, part ${at + 1}`, spellcheck: 'false', autocomplete: 'off' })
      input.addEventListener('input', () => {
        current[at] = item.type === 'string' ? input.value : Number(input.value)
        commit(path, [...current])
      })
      return [at > 0 && h('span', { class: 'hint' }, 'to'), input]
    }))
  }

  // The switch in a nullable control writes "nothing" or a starting value, not true and false.
  function nullable(path, sub, value, label) {
    const box = h('div', { class: 'control-stack' })
    const set = value !== null && value !== undefined
    const fallback = () => {
      const standard = S.get(defaults, path)
      return standard !== null && standard !== undefined ? standard : S.blank(S.innerOfNullable(sub))
    }
    const flip = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(set), 'aria-label': `${label}: set`, onclick: () => commit(path, set ? null : fallback(), true) }, h('span', { class: 'switch-knob' }))
    box.append(h('div', { class: 'control-row' }, flip, h('span', { class: 'hint' }, set ? 'Set' : 'None')))
    if (set) box.append(control(path, S.innerOfNullable(sub), value, undefined, false, label))
    return box
  }

  function json(path, value, id, optional, label) {
    const area = h('textarea', { id, class: 'input input-code', rows: Math.min(12, Math.max(2, JSON.stringify(value ?? null, null, 2).split('\n').length)), spellcheck: 'false', 'aria-label': id ? undefined : label, value: value === undefined ? '' : JSON.stringify(value, null, 2) })
    const error = h('p', { class: 'field-error', hidden: true })
    area.addEventListener('input', () => {
      if (!area.value.trim() && optional) {
        error.hidden = true
        return commit(path, undefined)
      }
      try {
        const parsed = JSON.parse(area.value)
        error.hidden = true
        commit(path, parsed)
      } catch (e) {
        error.hidden = false
        error.textContent = `Not valid JSON yet, so not applied: ${e.message}`
      }
    })
    return h('div', { class: 'control-stack' }, area, error)
  }

  function control(path, sub, value, id, optional, label) {
    const kind = S.kindOf(sub)
    if (kind === 'boolean') return toggle(path, value, label)
    if (kind === 'number') return number(path, sub, value, id, optional)
    if (kind === 'string') return text(path, value, id, optional)
    if (kind === 'choice') return choice(path, sub, value, label)
    if (kind === 'list') return list(path, value, label)
    if (kind === 'tuple') return tuple(path, sub, value, label)
    if (kind === 'nullable') return nullable(path, sub, value, label)
    return json(path, value, id, optional, label)
  }

  // --- one setting ---

  function field(path, sub, optional, entryName) {
    const id = `f${++serial}`
    const key = path.at(-1)
    const label = entryName ?? humanise(key)
    const kind = S.kindOf(sub)
    const labelled = kind === 'number' || kind === 'string' || kind === 'json'
    const mark = h('div', { class: 'field-meta' })
    const problems = h('ul', { class: 'field-problems', hidden: true })
    const el = h(
      'div',
      { class: 'field', data: { path: whole(path) } },
      h('div', { class: 'field-label' }, h(labelled ? 'label' : 'span', { class: 'field-name', for: labelled ? id : undefined }, label), h('code', { class: 'field-key' }, whole(path)), (sub.description || explain(key)) && h('p', { class: 'field-desc' }, sub.description || explain(key))),
      h('div', { class: 'field-control' }, control(path, sub, valueAt(path), id, optional, label), mark, problems),
    )
    drawn.set(path.join('.'), { path, el, mark, problems })
    return el
  }

  function refreshMarks() {
    for (const { path, el, mark, problems } of drawn.values()) {
      const standard = S.get(defaults, path)
      // "Changed" means it differs from the default. A file that spells out a default is not a change.
      const changed = inFile(path) && !S.equal(S.get(file, path), standard)
      el.classList.toggle('is-changed', changed)
      const inForce = effective && saved && S.equal(S.get(file, path), S.get(saved, path)) ? S.get(effective, path) : undefined
      const overridden = inForce !== undefined && !S.equal(inForce, valueAt(path))
      mark.replaceChildren()
      if (changed) mark.append(h('span', { class: 'changed-dot', 'aria-hidden': 'true' }), h('span', {}, standard === undefined ? `Set in the ${what}.` : `Changed. Default: ${S.brief(standard)}.`), h('button', { type: 'button', class: 'link', onclick: () => reset(path) }, standard === undefined ? 'Remove' : 'Reset'))
      if (overridden) mark.append(h('span', { class: 'override', title: 'Another layer decides this value: a preset, a mode that is on, config.local.json, ASSISTANT_CONFIG, or a default the assistant fills in. "Make it yours" shows which.' }, `In force: ${S.brief(inForce)}`))
      const found = (byPath.get(path.join('.')) ?? []).map((message) => h('li', {}, message))
      problems.replaceChildren(...found)
      problems.hidden = !found.length
      el.classList.toggle('has-problem', found.length > 0)
    }
    for (const badge of root.querySelectorAll('[data-count]')) {
      const path = badge.dataset.count ? badge.dataset.count.split('\u0000') : []
      const count = S.problemsUnder(byPath, path).length
      badge.hidden = !count
      badge.textContent = `${count} ${count === 1 ? 'problem' : 'problems'}`
    }
    for (const badge of root.querySelectorAll('[data-changed]')) {
      const at = badge.dataset.changed.split('\u0000')
      const value = S.get(file, at)
      badge.hidden = value === undefined || S.equal(value, S.get(defaults, at))
    }
  }

  // --- groups, records and their entries ---

  const shown = (path, sub, force) => force || !query || S.flatten(sub, valueAt(path), path).some((f) => S.matches(query, f.path, `${f.description} ${f.more}`))

  function children(path, sub, force) {
    const out = []
    const required = new Set(sub.required ?? [])
    const here = force || (!!query && S.matches(query, path, sub.description))
    for (const [key, child] of Object.entries(sub.properties ?? {})) {
      if (key === '$schema') continue
      const at = [...path, key]
      if (!shown(at, child, here)) continue
      out.push(node(at, child, !required.has(key), here))
    }
    // Keys the schema does not name (a channel's or a source's own settings) are edited together as JSON.
    if (S.isOpen(sub)) {
      const value = valueAt(path) ?? {}
      const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !(key in (sub.properties ?? {}))))
      if (!query || here || Object.keys(extra).length) out.push(others(path, sub, extra))
    }
    return out
  }

  function others(path, sub, extra) {
    const area = h('textarea', { class: 'input input-code', rows: Math.max(2, JSON.stringify(extra, null, 2).split('\n').length), spellcheck: 'false', 'aria-label': `Other keys of ${path.join('.')}`, value: JSON.stringify(extra, null, 2) })
    const error = h('p', { class: 'field-error', hidden: true })
    area.addEventListener('input', () => {
      let parsed
      try {
        parsed = JSON.parse(area.value || '{}')
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('it must be an object: { "key": value }')
      } catch (e) {
        error.hidden = false
        error.textContent = `Not applied yet: ${e.message}`
        return
      }
      error.hidden = true
      for (const key of Object.keys(extra)) if (!(key in parsed)) S.unset(file, [...path, key])
      for (const [key, value] of Object.entries(parsed)) if (!(key in (sub.properties ?? {}))) S.change(file, defaults, [...path, key], value)
      extra = parsed
      onchange()
    })
    return h('div', { class: 'field' }, h('div', { class: 'field-label' }, h('span', { class: 'field-name' }, 'Other keys'), h('p', { class: 'field-desc' }, 'Keys this entry takes beyond the ones above, as JSON. Which ones depends on its kind.')), h('div', { class: 'field-control' }, area, error))
  }

  function record(path, sub, force) {
    const item = S.recordItem(sub)
    const value = valueAt(path) ?? {}
    const standard = S.get(defaults, path) ?? {}
    const here = force || (!!query && S.matches(query, path, sub.description))
    const entries = Object.keys(value)
      .filter((name) => shown([...path, name], item, here))
      .map((name) => {
        const at = [...path, name]
        const builtIn = name in standard
        const head = h(
          'div',
          { class: 'entry-head' },
          h('span', { class: 'entry-name mono' }, name),
          builtIn ? h('span', { class: 'tag' }, 'built in') : h('span', { class: 'tag tag-accent' }, 'added'),
          h('span', { class: 'tag tag-warn', hidden: true, data: { count: at.join('\u0000') } }),
          h('span', { class: 'grow' }),
          builtIn ? inFile(at) && button('Reset entry', () => reset(at), { small: true, kind: 'quiet', title: `Put ${name} back to its defaults` }) : button('Remove', () => reset(at), { small: true, kind: 'quiet', icon: 'trash', title: `Remove ${name} from the ${what}` }),
        )
        const body = S.kindOf(item) === 'object' ? children(at, item, here) : [field(at, item, false, 'Value')]
        // The entry carries its path, so a link from elsewhere (a routine, a hook) can land on it.
        return h('div', { class: 'entry', data: { group: whole(at) } }, head, h('div', { class: 'entry-body' }, body))
      })
    const input = h('input', { class: 'input', type: 'text', placeholder: 'Name of a new entry', 'aria-label': `Name of a new entry in ${path.join('.')}`, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
    const add = () => {
      const name = input.value.trim()
      if (!name || name in value) return input.focus()
      S.set(file, [...path, name], S.blank(item))
      onchange()
      render()
    }
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      add()
    })
    return [...entries, !entries.length && !query && h('p', { class: 'hint entry-none' }, 'None yet.'), !query && h('div', { class: 'list-add entry-add' }, input, button('Add', add, { small: true, icon: 'plus' }))]
  }

  function node(path, sub, optional, force) {
    const kind = S.kindOf(sub)
    if (kind !== 'object' && kind !== 'record') return field(path, sub, optional)
    const body = kind === 'object' ? children(path, sub, force) : record(path, sub, force)
    const nested = path.length > 1
    return h(
      'details',
      { class: nested ? 'group group-nested' : 'group', open: true, data: { group: whole(path) } },
      h('summary', { class: 'group-head' }, h('span', { class: 'group-caret' }, icon('right', 15)), h('span', { class: 'group-title' }, humanise(path.at(-1))), h('code', { class: 'field-key' }, whole(path)), h('span', { class: 'tag tag-accent', hidden: true, data: { changed: path.join('\u0000') } }, 'changed'), h('span', { class: 'tag tag-warn', hidden: true, data: { count: path.join('\u0000') } })),
      sub.description && h('p', { class: 'group-desc' }, sub.description),
      h('div', { class: 'group-body' }, body),
    )
  }

  function render() {
    // Keep which groups were closed, so adding an entry does not spring everything open.
    const closed = new Set([...root.querySelectorAll('details.group:not([open])')].map((d) => d.dataset.group))
    drawn.clear()
    const required = new Set(schema.required ?? [])
    const scalars = []
    const groups = []
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key === '$schema' || !shown([key], sub, false)) continue
      const kind = S.kindOf(sub)
      if (kind === 'object' || kind === 'record') groups.push(node([key], sub, !required.has(key), false))
      else scalars.push(field([key], sub, !required.has(key)))
    }
    const general = !scalars.length ? null : plain ? h('div', { class: 'group group-plain' }, h('div', { class: 'group-body' }, scalars)) : h('details', { class: 'group', open: true, data: { group: '' } }, h('summary', { class: 'group-head' }, h('span', { class: 'group-caret' }, icon('right', 15)), h('span', { class: 'group-title' }, 'General')), h('div', { class: 'group-body' }, scalars))
    root.replaceChildren(...[general, ...groups].filter(Boolean))
    if (!root.children.length) root.append(h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'No setting matches.'), h('p', { class: 'empty-hint' }, 'Search looks at names and descriptions. Try a shorter word.')))
    if (!query) for (const d of root.querySelectorAll('details.group')) if (closed.has(d.dataset.group)) d.open = false
    refreshMarks()
  }

  render()
  return {
    el: root,
    render,
    setQuery(next) {
      query = next.trim()
      render()
    },
    setProblems(list) {
      byPath = S.problemsByPath(list)
      refreshMarks()
    },
    /** Problems that belong to no field on screen, to show above the form. */
    loose() {
      const out = []
      for (const [where, messages] of byPath) if (!where || !drawn.has(where)) out.push(...messages.map((m) => (where ? `${where}: ${m}` : m)))
      return out
    },
    collapse(all) {
      for (const d of root.querySelectorAll('details.group')) d.open = !all
    },
  }
}
