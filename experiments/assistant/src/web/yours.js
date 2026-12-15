// The thinking behind "Make it yours", kept apart from the drawing: which presets a list of
// names brings in and in what order they win, what exactly changes for this home when the
// list changes (the before and after list), how a preset's or a mode's changes read in words,
// where a difference comes from and where it is edited, when "until tonight" is, and how a
// proposed change reads as lines.
//
// Pure functions with no browser API, so test/dashboard.test.ts checks them under Node. The
// views that draw them are view-yours.js and the yours-*.js files, one per tab.

import { lineDiff, withContext } from './diff.js'
import { cronText } from './format.js'
import { brief, equal, get, humanise } from './schema.js'

// --- settings and rules, in words -------------------------------------------------------------------

/** "limits.notifyPerDay" reads as "Limits › Notify per day". A part's settings lose the "settings" in front. */
export function settingName(path) {
  const parts = String(path).split('.')
  if (parts[0] === 'settings' && parts.length > 1) parts.shift()
  return parts.map(humanise).join(' › ')
}

/** What each list of the rules file means for a rule that is in it. */
const RULE_LISTS = { allow: 'Allowed without asking', alwaysAsk: 'Always asks first', ask: 'Asks first', deny: 'Never allowed', learned: 'Allowed, learned from your answers' }
export const ruleList = (list) => RULE_LISTS[list] ?? `In the list "${list}"`

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * What a preset changes, in words, in the groups the page shows: settings, rules, prompts,
 * character, words, skills. Only groups with something in them come back.
 * Each line is { text } and, where it leads somewhere, { path } (a setting) or { prompt }. A long
 * list of rules also has { short }, for a card with little room.
 */
export function changeGroups(changes) {
  const c = changes ?? {}
  const out = []
  const settings = c.settings ?? []
  if (settings.length) out.push({ id: 'settings', label: 'Settings', lines: settings.map((s) => ({ text: `${settingName(s.path)}: ${brief(s.value)}`, path: s.path })) })
  const byList = new Map()
  for (const r of c.rules ?? []) byList.set(r.list, [...(byList.get(r.list) ?? []), r.rule])
  if (byList.size) out.push({ id: 'rules', label: 'Rules', lines: [...byList].map(([list, rules]) => ({ text: `${ruleList(list)}: ${rules.join(', ')}`, short: rules.length > 4 ? `${ruleList(list)}: ${rules.slice(0, 3).join(', ')} and ${rules.length - 3} more` : undefined, list })) })
  const prompts = c.prompts ?? []
  if (prompts.length) out.push({ id: 'prompts', label: 'Prompts', lines: prompts.map((name) => ({ text: name, prompt: name })) })
  if (c.soul) out.push({ id: 'character', label: 'Character', lines: [{ text: 'Brings its own character, used while you have not written your own.' }] })
  if (c.words > 0) out.push({ id: 'words', label: 'Words', lines: [{ text: `Rewords ${count(c.words, 'sentence')} it says itself.` }] })
  const skills = c.skills ?? []
  if (skills.length) out.push({ id: 'skills', label: 'Skills', lines: skills.map((name) => ({ text: name })) })
  return out
}

/** The same in one short line: "3 settings · 2 rules · 1 prompt · its own character · 14 sentences". */
export function changeSummary(changes) {
  const c = changes ?? {}
  const parts = []
  if (c.settings?.length) parts.push(count(c.settings.length, 'setting'))
  if (c.rules?.length) parts.push(count(c.rules.length, 'rule'))
  if (c.prompts?.length) parts.push(count(c.prompts.length, 'prompt'))
  if (c.soul) parts.push('its own character')
  if (c.words > 0) parts.push(count(c.words, 'sentence'))
  if (c.skills?.length) parts.push(count(c.skills.length, 'skill'))
  return parts.join(' · ')
}

// --- the stack of presets ---------------------------------------------------------------------------

/**
 * The presets a list of names brings in, lowest first: what a preset extends comes before it,
 * and each is applied once, at its first place. The same order the server uses (src/layers.ts).
 * `missing` names what is not installed.
 */
export function resolveStack(names, byName) {
  const stack = []
  const missing = []
  const done = new Set()
  const visit = (name, trail) => {
    if (done.has(name) || trail.includes(name)) return
    const preset = byName.get(name)
    if (!preset) {
      if (!missing.includes(name)) missing.push(name)
      return
    }
    for (const base of preset.extends ?? []) visit(base, [...trail, name])
    done.add(name)
    stack.push(name)
  }
  for (const name of names ?? []) visit(name, [])
  return { stack, missing }
}

/** Move a preset one place: "up" is towards winning, which is later in the list the settings keep. */
export function moveInStack(list, name, direction) {
  const at = list.indexOf(name)
  const to = at + (direction === 'up' ? 1 : -1)
  if (at < 0 || to < 0 || to >= list.length) return list
  const out = list.slice()
  out[at] = list[to]
  out[to] = name
  return out
}
/** A preset that is added lies over the ones already there. */
export const addToStack = (list, name) => (list.includes(name) ? list : [...list, name])
export const removeFromStack = (list, name) => list.filter((n) => n !== name)

/**
 * The layers as they are drawn, the winner on top: the modes that are on, then the owner's own
 * files, then the presets from the last named to the first, then what ships. A preset's row
 * says its place (1 is the lowest), whether it can move, and what it brings in by "extends".
 */
export function stackRows(list, byName, modesOn = []) {
  const rows = []
  for (const mode of [...modesOn].reverse()) rows.push({ kind: 'mode', name: mode.name, until: mode.until ?? null })
  rows.push({ kind: 'own' })
  for (let at = list.length - 1; at >= 0; at--) {
    const name = list[at]
    const preset = byName.get(name)
    const brings = resolveStack([name], byName).stack.filter((n) => n !== name && !list.includes(n))
    rows.push({ kind: 'preset', name, place: at + 1, canUp: at < list.length - 1, canDown: at > 0, known: !!preset, problems: preset?.problems ?? [], description: preset?.description ?? '', brings })
  }
  rows.push({ kind: 'base' })
  return rows
}

/**
 * Exactly what changes for this home when its list of presets goes from `before` to `after`.
 *
 *   presets     what GET /api/presets lists (each with its `changes`)
 *   file        the home's own config.json: a setting named there wins over every preset
 *   defaults    the settings as they ship: what a setting falls back to when no preset names it
 *   ownPrompts  names of the prompts the home has its own copy of: those win too
 *
 * A row with `held` changes nothing: the owner's own setting or prompt stays, and the row says
 * so, because "I added a preset and nothing happened" needs an answer.
 */
export function previewStack({ presets, before, after, file = {}, defaults = {}, ownPrompts = [] }) {
  const byName = new Map((presets ?? []).map((p) => [p.name, p]))
  const resolved = (names) => resolveStack(names, byName)
  const was = resolved(before).stack.map((n) => byName.get(n))
  const next = resolved(after).stack.map((n) => byName.get(n))
  /** The last preset of a stack that says something wins. */
  const last = (stack, has) => {
    for (let i = stack.length - 1; i >= 0; i--) if (has(stack[i])) return stack[i]
    return null
  }
  const settingIn = (stack, path) => {
    const winner = last(stack, (p) => (p.changes?.settings ?? []).some((s) => s.path === path))
    return winner ? { value: winner.changes.settings.find((s) => s.path === path).value, from: winner.name } : { value: get(defaults, path.split('.')), from: null }
  }
  const names = (stack, pick) => [...new Set(stack.flatMap(pick))]

  const settings = []
  for (const path of names([...was, ...next], (p) => (p.changes?.settings ?? []).map((s) => s.path))) {
    const a = settingIn(was, path)
    const b = settingIn(next, path)
    if (equal(a.value, b.value)) continue
    const own = get(file, path.split('.'))
    if (own !== undefined) settings.push({ path, before: own, after: own, held: true, wanted: b.value, from: b.from ?? a.from })
    else settings.push({ path, before: a.value, after: b.value, from: b.from, was: a.from })
  }

  const ruleKeys = (stack) => new Map(stack.flatMap((p) => (p.changes?.rules ?? []).map((r) => [`${r.list}\u0000${r.rule}`, { ...r, from: p.name }])))
  const rulesWas = ruleKeys(was)
  const rulesNext = ruleKeys(next)
  const rules = [...[...rulesNext].filter(([key]) => !rulesWas.has(key)).map(([, r]) => ({ ...r, change: 'added' })), ...[...rulesWas].filter(([key]) => !rulesNext.has(key)).map(([, r]) => ({ ...r, change: 'removed' }))]

  const prompts = []
  for (const name of names([...was, ...next], (p) => p.changes?.prompts ?? [])) {
    const a = last(was, (p) => (p.changes?.prompts ?? []).includes(name))?.name ?? null
    const b = last(next, (p) => (p.changes?.prompts ?? []).includes(name))?.name ?? null
    if (a !== b) prompts.push({ name, before: a, after: b, held: ownPrompts.includes(name) })
  }

  const soulWas = last(was, (p) => !!p.changes?.soul)?.name ?? null
  const soulNext = last(next, (p) => !!p.changes?.soul)?.name ?? null
  const character = soulWas === soulNext ? null : { before: soulWas, after: soulNext }

  const inWas = new Set(was.map((p) => p.name))
  const inNext = new Set(next.map((p) => p.name))
  const words = [...next.filter((p) => !inWas.has(p.name) && p.changes?.words > 0).map((p) => ({ preset: p.name, count: p.changes.words, change: 'added' })), ...was.filter((p) => !inNext.has(p.name) && p.changes?.words > 0).map((p) => ({ preset: p.name, count: p.changes.words, change: 'removed' }))]

  const skillsWas = names(was, (p) => p.changes?.skills ?? [])
  const skillsNext = names(next, (p) => p.changes?.skills ?? [])
  const skills = [...skillsNext.filter((s) => !skillsWas.includes(s)).map((name) => ({ name, change: 'added' })), ...skillsWas.filter((s) => !skillsNext.includes(s)).map((name) => ({ name, change: 'removed' }))]

  const added = (after ?? []).filter((n) => !(before ?? []).includes(n))
  const removed = (before ?? []).filter((n) => !(after ?? []).includes(n))
  return {
    added,
    removed,
    /** The same presets in another order. */
    moved: !added.length && !removed.length && !equal(before, after),
    /** Presets that come along because one that was added builds on them. */
    brings: next.map((p) => p.name).filter((n) => !inWas.has(n) && !(after ?? []).includes(n)),
    missing: resolved(after).missing,
    settings,
    rules,
    prompts,
    character,
    words,
    skills,
    /** How many things really change: rows that are held back by the owner's own files do not count. */
    count: settings.filter((s) => !s.held).length + rules.length + prompts.filter((p) => !p.held).length + (character ? 1 : 0) + words.length + skills.length,
  }
}

// --- where something comes from ---------------------------------------------------------------------

/**
 * Who decided a value, from the server's word for it ("home", "preset quiet", "mode focus",
 * "local", "environment"): { kind, name, label, short }. `label` fits after "from", `short`
 * fits on a tag.
 */
export function sourceOf(from) {
  const text = String(from ?? '').trim()
  const named = /^(preset|mode)\s+(.+)$/.exec(text)
  if (named) return { kind: named[1], name: named[2], label: `the ${named[1]} ${named[2]}`, short: `${named[1]} ${named[2]}` }
  if (/^(home|you|yours|owner)$/.test(text)) return { kind: 'you', name: '', label: 'you', short: 'you' }
  if (/^local/.test(text)) return { kind: 'local', name: '', label: 'the local file on this machine (config.local.json)', short: 'local file' }
  if (/^env/.test(text)) return { kind: 'environment', name: '', label: 'the environment it was started with (ASSISTANT_CONFIG)', short: 'environment' }
  if (!text || /^(builtin|built in|built-in|default|defaults)$/.test(text)) return { kind: 'builtin', name: '', label: 'what ships with it', short: 'built in' }
  return { kind: 'other', name: text, label: text, short: text }
}

/** Where a difference is edited, as a place to go() to. Nothing for what is set on the machine itself. */
function editPlace(group, item, source) {
  if (source.kind === 'preset') return ['yours', 'character', source.name]
  if (source.kind === 'mode') return ['yours', 'modes', source.name]
  if (source.kind !== 'you') return null
  if (group === 'settings') return ['settings', 'config', item.path]
  if (group === 'prompts') return ['memory', 'prompts', item.name]
  if (group === 'rules') return ['settings', 'rules', item.list]
  if (group === 'words') return ['yours', 'words', item.key]
  return ['memory', 'files', 'home', 'SOUL.md']
}

/**
 * Everything in which this assistant differs from a fresh one (GET /api/differences), in the
 * groups the page shows. Each item: { key, title, code?, now, was?, source, place }. Also the
 * total, and how many come from each kind of source, for the bar at the top.
 */
export function groupDifferences(data) {
  const d = data ?? {}
  const item = (group, raw, fields) => {
    const source = sourceOf(raw.from)
    return { ...fields, source, place: editPlace(group, raw, source) }
  }
  // A mode's own settings ("modes.focus.config.initiative") are one line per mode and source: what the mode
  // does is read under Modes, and a hundred lines of it would bury everything else.
  const settings = []
  const modeLines = new Map()
  for (const s of d.settings ?? []) {
    const mode = /^modes\.([^.]+)\./.exec(s.path)?.[1]
    if (!mode) {
      settings.push(item('settings', s, { key: s.path, title: settingName(s.path), code: s.path, now: brief(s.value), was: brief(s.default) }))
      continue
    }
    const key = `modes.${mode}\u0000${s.from}`
    if (!modeLines.has(key)) {
      const line = { ...item('settings', s, { key: `modes.${mode}:${s.from}`, title: `The mode "${mode}"`, code: `modes.${mode}`, now: '' }), count: 0 }
      line.place = ['yours', 'modes', mode]
      modeLines.set(key, line)
      settings.push(line)
    }
    const line = modeLines.get(key)
    line.count++
    line.now = `${line.count === 1 ? 'one setting' : `${line.count} settings`} of its own, used while it is on`
  }
  const groups = [
    { id: 'settings', label: 'Settings', items: settings },
    { id: 'prompts', label: 'Prompts', items: (d.prompts ?? []).map((p) => item('prompts', p, { key: p.name, title: p.name, now: sourceOf(p.from).kind === 'you' ? 'your own copy' : 'replaces the built-in one' })) },
    { id: 'rules', label: 'Rules', items: (d.rules ?? []).map((r) => item('rules', r, { key: `${r.list}:${r.rule}`, title: r.rule, mono: true, now: ruleList(r.list) })) },
    { id: 'words', label: 'Words', items: (d.words ?? []).map((w) => item('words', w, { key: w.key, title: w.key, mono: true, now: w.text, was: w.default })) },
    { id: 'character', label: 'Character', items: d.soul?.from && sourceOf(d.soul.from).kind !== 'builtin' ? [item('character', d.soul, { key: 'soul', title: 'The character (SOUL.md)', now: sourceOf(d.soul.from).kind === 'you' ? 'written by you' : 'not the one it ships with' })] : [] },
  ].filter((g) => g.items.length)
  const order = ['you', 'preset', 'mode', 'local', 'environment', 'other']
  const labels = { you: 'You', preset: 'Presets', mode: 'Modes that are on', local: 'The local file', environment: 'The environment', other: 'Something else' }
  const tally = new Map()
  for (const g of groups) for (const i of g.items) tally.set(i.source.kind, (tally.get(i.source.kind) ?? 0) + 1)
  return { groups, total: groups.reduce((sum, g) => sum + g.items.length, 0), sources: order.filter((kind) => tally.has(kind)).map((kind) => ({ kind, label: labels[kind], count: tally.get(kind) })) }
}

// --- modes ------------------------------------------------------------------------------------------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const dayIndex = (d) => (typeof d === 'number' ? ((d % 7) + 7) % 7 : DAYS.findIndex((name) => name.toLowerCase().startsWith(String(d).toLowerCase().slice(0, 3))))

/** A list of week days in words: "every day", "weekdays", "weekends", or the names. */
function daysWords(days) {
  const set = [...new Set((Array.isArray(days) ? days : [days]).map(dayIndex).filter((d) => d >= 0))].sort()
  if (!set.length || set.length === 7) return 'every day'
  if (set.join() === '1,2,3,4,5') return 'on weekdays'
  if (set.join() === '0,6') return 'at weekends'
  return `on ${set.map((d) => `${DAYS[d]}s`).join(', ')}`
}

/**
 * A mode's schedule in words, whatever shape it has. Known shapes: a cron line, a pair of
 * times ({ from, to } or [from, to]) with optional week days, a pair of cron lines
 * ({ on, off }), or a list of any of these. A shape this page does not know is read out key
 * by key, so nothing is ever hidden. Nothing at all gives ''.
 */
export function scheduleWords(when) {
  if (when === null || when === undefined || when === '') return ''
  if (typeof when === 'string') return cronText(when)
  if (Array.isArray(when)) {
    if (when.length === 2 && when.every((t) => typeof t === 'string' && /^\d{1,2}:\d{2}$/.test(t))) return `every day from ${when[0]} to ${when[1]}`
    return when.map(scheduleWords).filter(Boolean).join(', and ')
  }
  if (typeof when !== 'object') return String(when)
  const pair = Array.isArray(when.hours) ? when.hours : Array.isArray(when.between) ? when.between : null
  const from = when.from ?? when.start ?? pair?.[0]
  const to = when.to ?? when.end ?? when.until ?? pair?.[1]
  const days = when.days ?? when.weekdays ?? when.day
  if (typeof from === 'string' && typeof to === 'string' && !/\s/.test(from)) return `${daysWords(days ?? [])} from ${from} to ${to}`
  if (typeof when.on === 'string' && typeof when.off === 'string') return `on ${cronText(when.on)}, off ${cronText(when.off)}`
  if (typeof when.cron === 'string') {
    const minutes = when.minutes ?? when.forMinutes
    return `${cronText(when.cron)}${minutes ? `, for ${minutes >= 120 && minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minutes`}` : ''}`
  }
  return Object.entries(when).map(([key, value]) => `${humanise(key).toLowerCase()} ${Array.isArray(value) ? value.join(', ') : typeof value === 'object' && value ? JSON.stringify(value) : String(value)}`).join(', ')
}

/** The hour and minute it is in a time zone, as minutes since midnight there. */
function minuteOfDay(now, tz) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const read = (type) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return read('hour') * 60 + read('minute')
}

/**
 * The quick choices for switching a mode on: an hour, until tonight, until it is switched off.
 * "Tonight" is 10 pm where the assistant lives. Late in the evening that is minutes away or
 * already past, so the choice becomes "until tomorrow morning" (7 am) instead; in the small
 * hours it is the same morning.
 * `minutes` is what POST /api/modes/:name takes; none means until switched off.
 */
export function quickChoices(now, tz, night = 22, morning = 7) {
  const at = minuteOfDay(now, tz)
  const untilNight = night * 60 - at
  // After midnight and before the morning, "tonight" has passed: the long choice is the morning.
  const evening = at >= morning * 60 && untilNight >= 45
  const long = evening ? { id: 'tonight', label: 'Until tonight', minutes: untilNight, says: `until ${night > 12 ? night - 12 : night} ${night >= 12 ? 'pm' : 'am'}` } : { id: 'morning', label: at < morning * 60 ? 'Until the morning' : 'Until tomorrow morning', minutes: (((morning * 60 - at) % 1440) + 1440) % 1440 || 1440, says: `until ${morning} am` }
  return [{ id: 'hour', label: '1 hour', minutes: 60, says: 'for one hour' }, long, { id: 'open', label: 'Until I switch it off', minutes: null, says: 'until you switch it off' }]
}

/** The modes that are on: from the state when it carries them, otherwise from the list of all modes. */
export function modesOn(snapModes, list) {
  const byName = new Map((list ?? []).map((m) => [m.name, m]))
  const on = Array.isArray(snapModes) ? snapModes : (list ?? []).filter((m) => m.on)
  return on.map((m) => ({ name: m.name, until: m.until ?? null, why: m.why ?? null, description: byName.get(m.name)?.description ?? m.description ?? '' }))
}

/** Why a mode is on, as a short sentence. `until` is already written as a time. */
export function modeLine(mode, until = '') {
  if (!mode.on) return 'Off.'
  const end = until ? ` until ${until}` : mode.why === 'schedule' ? '' : ' until you switch it off'
  return mode.why === 'schedule' ? `On${end}. Its schedule switched it on.` : `On${end}.`
}

// --- words ------------------------------------------------------------------------------------------

/** True when this home says a sentence differently from how it ships. */
export const wordChanged = (word) => word.text !== word.default || (!!word.from && sourceOf(word.from).kind !== 'builtin')

/** The sentences that match what was typed (every word, anywhere in the key, either wording, the part or the note). `only` is "all" or "changed". */
export function filterWords(words, query = '', only = 'all') {
  const wanted = String(query).toLowerCase().split(/\s+/).filter(Boolean)
  return (words ?? []).filter((w) => {
    if (only === 'changed' && !wordChanged(w)) return false
    if (!wanted.length) return true
    const text = `${w.key} ${w.part ?? ''} ${w.text ?? ''} ${w.default ?? ''} ${w.note ?? ''}`.toLowerCase()
    return wanted.every((word) => text.includes(word))
  })
}

/** The sentences by the part that says them, parts by name: [{ part, words, changed }]. */
export function groupWords(words) {
  const groups = new Map()
  for (const w of words ?? []) {
    const part = w.part ?? String(w.key).split('.')[0]
    if (!groups.has(part)) groups.set(part, { part, words: [], changed: 0 })
    const group = groups.get(part)
    group.words.push(w)
    if (wordChanged(w)) group.changed++
  }
  return [...groups.values()].sort((a, b) => a.part.localeCompare(b.part))
}

/** The values a sentence fills in when it is said: "{{count}} waiting" names "count". */
export const placeholders = (text) => [...new Set([...String(text ?? '').matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))]

/**
 * What a new wording does with the values of the default one: `missing` are values the default
 * shows and the new wording leaves out (allowed, but the number or the name is then not said),
 * `unknown` are values the new wording names that nothing fills in (they would show as written).
 */
export function placeholderNotes(standard, text) {
  const has = placeholders(standard)
  const uses = placeholders(text)
  return { missing: has.filter((name) => !uses.includes(name)), unknown: uses.filter((name) => !has.includes(name)) }
}

// --- proposals and changes --------------------------------------------------------------------------

/** A proposal still waits for an answer. */
export const proposalOpen = (proposal) => !proposal.status || ['open', 'proposed', 'pending', 'waiting', 'new'].includes(proposal.status)

const asText = (value) => (value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2))

/**
 * A change ({ file, path?, before, after }) as the page shows it: where it is, the two values
 * side by side when both are one short line (`short`), and otherwise the lines that differ
 * with a little around them.
 */
export function changeView(change) {
  const c = change ?? {}
  const before = asText(c.before)
  const after = asText(c.after)
  // A prompt's path is its own file name again: said once.
  const where = [c.file, c.path && !String(c.file ?? '').endsWith(String(c.path)) ? c.path : ''].filter(Boolean).join(' › ')
  const oneLine = (text) => !text.includes('\n') && text.length <= 90
  if (oneLine(before) && oneLine(after)) return { where, short: { before: before || 'nothing', after: after || 'nothing' }, lines: [], added: after ? 1 : 0, removed: before ? 1 : 0 }
  // Nothing before (a new file) or nothing after (a removed one) is all added or all removed, not one empty line swapped.
  const lines = !before ? after.split('\n').map((text) => ({ type: 'add', text })) : !after ? before.split('\n').map((text) => ({ type: 'del', text })) : withContext(lineDiff(before, after))
  return { where, short: null, lines, added: lines.filter((l) => l.type === 'add').length, removed: lines.filter((l) => l.type === 'del').length }
}

/**
 * The buttons for a proposal. A proposal is also a card of the part "tuning"; when that card is
 * in the state its own buttons are used, so the page presses exactly what the part offers.
 * Without the card: Apply, Not now, Never.
 */
export function proposalActions(proposal, cards = []) {
  const id = String(proposal.id)
  const card = cards.find((c) => c.type === 'part' && c.part === 'tuning' && (String(c.id) === id || String(c.id).replace(/^\D+/, '') === id))
  if (card?.actions?.length) return { card: String(card.id), actions: card.actions }
  return { card: id, actions: [{ id: 'apply', label: 'Apply', primary: true }, { id: 'later', label: 'Not now' }, { id: 'never', label: 'Never' }] }
}

// --- prompts ----------------------------------------------------------------------------------------

/**
 * Which layer a prompt comes from: yours, a preset by name, or built in. The prompts route says
 * so in `from` when it can ("home", "preset quiet", "builtin"); without it, an edited copy is
 * yours and anything else is built in.
 */
export function promptSource(prompt) {
  const source = prompt.from === undefined || prompt.from === null ? null : sourceOf(prompt.from)
  if (source?.kind === 'preset') return { kind: 'preset', name: source.name, label: `preset ${source.name}` }
  if (source ? source.kind === 'you' : prompt.changed) return { kind: 'yours', name: '', label: 'yours' }
  return { kind: 'builtin', name: '', label: 'built in' }
}

// --- how it talks -----------------------------------------------------------------------------------

/**
 * What each option of a choice does, read from the setting's own description when it is written
 * as "brief: a few sentences. normal: as long as the answer needs." The line for an option runs
 * from its name to the next option's name. Options the description does not explain this way
 * are left out, so the caller can fall back to its own words.
 */
export function optionNotes(description, options) {
  const text = String(description ?? '')
  const found = []
  for (const option of options ?? []) {
    const at = text.search(new RegExp(`(^|[\\s.(])${String(option).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s`))
    if (at >= 0) found.push({ option: String(option), at: at + (/^[\s.(]/.test(text.slice(at)) ? 1 : 0) })
  }
  found.sort((a, b) => a.at - b.at)
  const out = {}
  found.forEach((f, i) => {
    const end = i + 1 < found.length ? found[i + 1].at : text.length
    const line = text.slice(f.at + f.option.length + 1, end).trim()
    if (line) out[f.option] = line.charAt(0).toUpperCase() + line.slice(1)
  })
  return out
}
