// What each turn is shown of the life model: the "life" section of the state block. It holds,
// within settings.life.budgetTokens:
//   1. the owner's promises that are late or due within soonHours
//   2. promises to the owner that are late (the waiting-on list)
//   3. the people, projects, places, preferences and facts the event names (by name, another
//      name, or a first name only one person has), with the ones linked to them
//   4. when room is left, the few people and projects in touch or changed lately
// in that order, each line whole or not at all. Nothing at all while the model is empty.
//
// How the model is told to use it is prompts/life.md. To change what is picked, change pick();
// the numbers are settings (docs/life.md).

import type { Assistant } from '../assistant.ts'
import { DAY, HOUR, localDay } from '../clock.ts'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import type { SectionContext } from '../registry.ts'
import { commitmentWords, factWords } from './book.ts'
import { syncIn } from './mirror.ts'
import { activeThings, factsOf, fieldsOf, RANK, tables, type CommitmentRow, type FactRow, type ThingRow } from './model.ts'
import { lifeSettings } from './settings.ts'

/** The words of an event that say what it is about: the owner's message, or a task's title and brief. */
export function eventText(body: unknown): string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  return [b.text, b.title, b.prompt, b.note]
    .filter((v): v is string => typeof v === 'string')
    .join('\n')
    .slice(0, 8000)
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** True when the words appear in the text as whole words, any case. */
const mentions = (text: string, words: string) => !!words.trim() && new RegExp(`(^|[^\\p{L}\\p{N}])${escape(words.trim())}($|[^\\p{L}\\p{N}])`, 'iu').test(text)

export type Picked = { thing: ThingRow; score: number; why: 'named' | 'linked' | 'recent' }

/** The things an event's text names, the ones linked to those, and the recent ones, best first. */
export function pickThings(a: Assistant, text: string): Picked[] {
  const { store, config, clock } = a
  const s = lifeSettings(config)
  const things = activeThings(store)
  if (!things.length) return []
  const aliases = new Map<number, string[]>()
  for (const row of store.all<{ thing: number; value: string }>("SELECT thing, value FROM life_facts WHERE field='alias' AND status='active'")) aliases.set(row.thing, [...(aliases.get(row.thing) ?? []), row.value])
  // A first name counts only when one person has it: "Ana" is Ana Ruiz unless there are two Anas.
  const firsts = new Map<string, number>()
  for (const t of things) if (t.kind === 'person' && t.name.includes(' ')) firsts.set(t.name.split(' ')[0]!.toLowerCase(), (firsts.get(t.name.split(' ')[0]!.toLowerCase()) ?? 0) + 1)
  const picked = new Map<number, Picked>()
  const add = (thing: ThingRow, score: number, why: Picked['why']) => {
    const had = picked.get(thing.id)
    if (!had || had.score < score) picked.set(thing.id, { thing, score, why })
  }
  if (text.trim()) {
    for (const thing of things) {
      if (mentions(text, thing.name) || (aliases.get(thing.id) ?? []).some((alias) => mentions(text, alias))) add(thing, 10, 'named')
      else if (thing.kind === 'person' && thing.name.includes(' ')) {
        const first = thing.name.split(' ')[0]!
        if (first.length >= 3 && firsts.get(first.toLowerCase()) === 1 && mentions(text, first)) add(thing, 7, 'named')
      }
    }
    // Linked: the people on a named project, the projects of a named person.
    const named = [...picked.values()].map((p) => p.thing)
    for (const thing of things) {
      if (picked.has(thing.id)) continue
      const people = thing.kind === 'project' ? factsOf(store, thing.id).filter((f) => f.field === 'people').map((f) => f.value) : []
      if (people.some((name) => named.some((n) => n.kind === 'person' && (mentions(name, n.name) || mentions(n.name, name))))) add(thing, 3, 'linked')
      if (thing.kind === 'person' && named.some((n) => n.kind === 'project' && factsOf(store, n.id).some((f) => f.field === 'people' && (mentions(f.value, thing.name) || mentions(thing.name, f.value))))) add(thing, 3, 'linked')
    }
  }
  if (s.recentShown > 0 && s.recentDays > 0) {
    const since = clock.now() - s.recentDays * DAY
    const recent = things
      .filter((t) => !picked.has(t.id) && (t.kind === 'person' || t.kind === 'project') && Math.max(t.last_contact ?? 0, t.updated) >= since)
      .sort((x, y) => Math.max(y.last_contact ?? 0, y.updated) - Math.max(x.last_contact ?? 0, x.updated))
      .slice(0, s.recentShown)
    for (const thing of recent) add(thing, 1, 'recent')
  }
  return [...picked.values()].sort((x, y) => y.score - x.score || x.thing.name.localeCompare(y.thing.name))
}

const factOrder = (x: FactRow, y: FactRow) => RANK[y.source] - RANK[x.source] || y.confidence - x.confidence || y.updated - x.updated

/** One thing on one line: its facts by field (at most factsShown), its last contact, its open promises. */
function thingLine(a: Assistant, thing: ThingRow, promises: CommitmentRow[]): string {
  const s = lifeSettings(a.config)
  const facts = factsOf(a.store, thing.id).sort(factOrder).slice(0, s.factsShown)
  const parts = fieldsOf(thing.kind)
    .map((field) => {
      const values = facts.filter((f) => f.field === field).map(factWords)
      return values.length ? `${field === 'note' ? '' : `${field}: `}${values.join('; ')}` : ''
    })
    .filter(Boolean)
  if (thing.last_contact) parts.push(`last in touch ${localDay(thing.last_contact, a.config.timezone)}`)
  const mine = promises.filter((p) => p.thing === thing.id || (p.person && p.person.toLowerCase() === thing.name.toLowerCase()))
  const owner = a.config.owner
  if (mine.length) parts.push(`open: ${mine.map((p) => `#${p.id} ${p.direction === 'mine' ? `${owner} owes them` : `owes ${owner}`} ${p.what}`).join('; ')}`)
  return `- ${thing.name} (${thing.kind}): ${parts.join('. ') || 'nothing noted yet'}`
}

/** The section's text for a turn, or undefined when there is nothing to show or no room. */
export function lifeSection(a: Assistant, text: string): string | undefined {
  const { store, config, clock } = a
  const s = lifeSettings(config)
  if (!s.enabled || s.budgetTokens <= 0) return undefined
  tables(store)
  if (!store.get("SELECT 1 FROM life_things WHERE status='active' LIMIT 1") && !store.get("SELECT 1 FROM life_commitments WHERE status='open' LIMIT 1")) {
    // The owner may have written the first files by hand.
    if (!syncIn(a)) return undefined
  } else syncIn(a)
  const now = clock.now()
  const open = store.all<CommitmentRow>("SELECT * FROM life_commitments WHERE status='open' ORDER BY COALESCE(due, 9e18), id")
  const soon = open.filter((c) => c.direction === 'mine' && c.due !== null && c.due <= now + s.soonHours * HOUR)
  const late = open.filter((c) => c.direction === 'theirs' && c.due !== null && c.due < now)
  const things = pickThings(a, text)
  const wrap = (body: string) => `<life>\n${body}\n</life>`
  let room = s.budgetTokens * 4 - wrap('').length
  const blocks: { heading: string; lines: string[] }[] = [
    { heading: `Promises of ${config.owner} due soon or late:`, lines: soon.map((c) => `- ${commitmentWords(a, c)}`) },
    { heading: `Promises to ${config.owner} that are late:`, lines: late.map((c) => `- ${commitmentWords(a, c)}`) },
    { heading: 'People and things this touches:', lines: things.filter((p) => p.why !== 'recent').map((p) => thingLine(a, p.thing, open)) },
    { heading: 'In touch lately:', lines: things.filter((p) => p.why === 'recent').map((p) => thingLine(a, p.thing, open)) },
  ]
  const out: string[] = []
  let left = 0
  for (const block of blocks) {
    const taken: string[] = []
    for (const line of block.lines) {
      const cost = line.length + 1 + (taken.length ? 0 : block.heading.length + 2)
      if (cost > room) {
        left++
        continue
      }
      taken.push(line)
      room -= cost
    }
    if (taken.length) out.push(`${block.heading}\n${taken.join('\n')}`)
  }
  if (!out.length) return undefined
  const more = 'More with life_find.'
  if (left && room >= more.length + 2) out.push(more)
  return wrap(out.join('\n\n'))
}

/**
 * How to use the section, in the system prompt: it is the same every turn, so it is cached with
 * the rest, and the budget is left for the entries. Only once the model holds something.
 */
export function lifeHow(ctx: SectionContext): string | undefined {
  const { assistant: a, config, paths, store } = ctx
  const s = lifeSettings(config)
  if (!s.enabled || s.budgetTokens <= 0) return undefined
  tables(store)
  if (!store.get("SELECT 1 FROM life_things WHERE status='active' UNION ALL SELECT 1 FROM life_commitments WHERE status='open' LIMIT 1")) return undefined
  return fill(readPrompt(paths, 'life.md'), promptValues(a.config, paths))
}

/** The registered section: the event's own words decide which entries are shown. */
export const renderLife = (ctx: SectionContext) => {
  let body: unknown = {}
  try {
    body = ctx.event ? JSON.parse(ctx.event.body) : {}
  } catch {
    // An event body is always JSON; one that is not just names nobody.
  }
  return lifeSection(ctx.assistant, eventText(body))
}
