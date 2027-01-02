// The thinking behind "People & projects", kept apart from the drawing: which tab a card is in,
// filtering as you type, grouping promises by how late they are, and the words for where a
// fact came from, how sure it is and when you were last in touch.
//
// Pure functions with no browser API, so test/life.test.ts checks them under Node. The view
// that draws them is view-life.js; the server side is src/parts/life.ts (GET /api/life).

import { plural, relative } from './format.js'

/** The tabs of the list, and which kinds of entry each holds. */
export const TABS = [
  { id: 'people', label: 'People', kinds: ['person'] },
  { id: 'projects', label: 'Projects', kinds: ['project'] },
  { id: 'more', label: 'Places and more', kinds: ['place', 'preference', 'fact'] },
  { id: 'promises', label: 'Promises', kinds: [] },
]

export const KIND_WORDS = { person: 'Person', project: 'Project', place: 'Place', preference: 'Preference', fact: 'Fact' }
export const SOURCE_WORDS = { owner: 'You wrote it', said: 'You said it', assistant: 'It worked it out', outside: 'From outside text' }

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The cards of a tab, filtered by the words typed (all must appear in the name or summary), people in touch lately first. */
export function cardsFor(data, tab, query = '') {
  const kinds = TABS.find((t) => t.id === tab)?.kinds ?? []
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const all = kinds.flatMap((kind) => data?.things?.[kind] ?? [])
  return all
    .filter((card) => {
      const text = `${card.name} ${(card.summary ?? []).join(' ')}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    .sort((a, b) => (b.late ?? 0) - (a.late ?? 0) || (b.lastContact ?? 0) - (a.lastContact ?? 0) || a.name.localeCompare(b.name))
}

/** How many entries each tab has, for its label. */
export function tabCounts(data) {
  const counts = {}
  for (const tab of TABS) counts[tab.id] = tab.id === 'promises' ? (data?.waiting?.length ?? 0) + (data?.promised?.length ?? 0) : tab.kinds.reduce((n, kind) => n + (data?.things?.[kind]?.length ?? 0), 0)
  return counts
}

/**
 * Promises in four groups: late, due within a week, later, and with no date. Late ones are
 * oldest first (the longest wait on top); the others soonest first.
 */
export function board(rows, now) {
  const groups = { late: [], soon: [], later: [], undated: [] }
  for (const row of rows ?? []) {
    if (!row.due) groups.undated.push(row)
    else if (row.due < now) groups.late.push(row)
    else if (row.due < now + 7 * DAY) groups.soon.push(row)
    else groups.later.push(row)
  }
  for (const list of [groups.late, groups.soon, groups.later]) list.sort((a, b) => a.due - b.due)
  return groups
}

/** "3 days late", "due in 5 h", "no date". */
export function dueWords(due, now) {
  if (!due) return 'no date'
  if (due < now) {
    const late = now - due
    if (late < HOUR) return 'just now due'
    if (late < 2 * DAY) return `${Math.round(late / HOUR)} h late`
    return `${Math.round(late / DAY)} days late`
  }
  return `due ${relative(due, now)}`
}

/** "Sure", "Fairly sure", "A guess": how sure the assistant was when it noted something. */
export function sureWords(confidence) {
  if (confidence >= 0.9) return 'Sure'
  if (confidence >= 0.7) return 'Fairly sure'
  return 'A guess'
}

/** "In touch 3 days ago", or "No contact noted". */
export function contactWords(lastContact, now) {
  return lastContact ? `In touch ${relative(lastContact, now)}` : 'No contact noted'
}

/** Where a fact or a promise came from, in one line: who, from what, and how sure. */
export function sourceLine(item, stamp) {
  const who = SOURCE_WORDS[item.source] ?? item.source
  const parts = [who]
  if (item.origin) parts.push(item.origin)
  else if (item.at) parts.push(stamp(item.at))
  if (item.source !== 'owner') parts.push(sureWords(item.confidence ?? 1).toLowerCase())
  return parts.join(' · ')
}

/**
 * A page's facts by field, in the order the kind lists its fields: the lines in force, and the
 * ones that were replaced, forgotten or marked wrong (for "Earlier").
 */
export function factGroups(facts, fields, labels) {
  const order = [...(fields?.single ?? []), ...(fields?.many ?? [])]
  return order.map((field) => ({
    field,
    label: labels?.[field] ?? field,
    single: (fields?.single ?? []).includes(field),
    lines: (facts ?? []).filter((f) => f.field === field && f.status === 'active'),
  }))
}
export const earlierFacts = (facts) => (facts ?? []).filter((f) => f.status !== 'active').sort((a, b) => b.updated - a.updated)

export const STATUS_WORDS = { replaced: 'replaced', forgotten: 'deleted', wrong: 'marked wrong', done: 'done', dropped: 'dropped', open: 'open' }

/** The small notes on a card: promises both ways, and how many are late. */
export function cardBadges(card) {
  const out = []
  if (card.late) out.push({ text: `${card.late} late`, kind: 'warn' })
  if (card.theirs) out.push({ text: `owes you ${card.theirs}`, kind: 'plain' })
  if (card.mine) out.push({ text: `you owe ${card.mine}`, kind: 'plain' })
  if (card.outside) out.push({ text: 'from outside text', kind: 'plain' })
  return out
}

/** The line under the list's title. */
export function summaryLine(data) {
  const people = data?.things?.person?.length ?? 0
  const late = (data?.waiting ?? []).filter((w) => w.due && w.due < (data?.now ?? 0)).length
  const bits = [plural(people, 'person', 'people')]
  if (late) bits.push(`${late} late with what they promised`)
  return bits.join(', ')
}
