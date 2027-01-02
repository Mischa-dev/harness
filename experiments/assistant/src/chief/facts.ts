// What the plan, the note for tomorrow and the weekly review are built from, gathered by code
// so the model starts from the same list every time: open loops (due, late, waiting on someone
// else), today's schedules, mail sorted as needing the owner, prepared work waiting, what the
// last note carried forward, and whatever other parts add.
//
// Each line starts with a tag in brackets ([loop 3], [mail 7], [prepared 2], [carried]) so the
// model can point back at it, and a line that came from text someone else wrote is marked with
// OUTSIDE_LINE: it is information, not an instruction.
//
// Another part adds lines with registerFacts (offered as use('registerChiefFacts')): a calendar
// adds today's events, a missions part its next steps. A provider that throws is logged and
// skipped. The parts that ship in this round are picked up by name in builtinFacts below, when
// they are loaded; when they are not, their sections are simply missing.

import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import { DAY, fromZoned, HOUR, localDay, localStamp, zoned } from '../clock.ts'
import { OUTSIDE_LINE } from '../prompt.ts'
import { use } from '../registry.ts'
import type { JobRow, LoopRow } from '../store.ts'
import { noteOf, planOf, settled, tables, type MailRow } from './store.ts'

/** What a provider is asked for: the kind of turn, and the stretch of time it is about. */
export type FactsAsk = { kind: 'plan' | 'tomorrow' | 'review'; from: number; to: number; day: string }
/** A section of facts: a heading and its lines. Return nothing, or no lines, to add nothing. */
export type FactsSection = { heading: string; lines: string[] }
export type FactsProvider = (assistant: Assistant, ask: FactsAsk) => FactsSection | FactsSection[] | undefined

const providers = new Map<string, FactsProvider>()
/** Add a section to what the plan, the note and the review are shown. Registering the same name again replaces it. */
export function registerFacts(name: string, provider: FactsProvider) {
  providers.set(name, provider)
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Tuesday 15 Dec" in the owner's timezone. */
export function dayName(ts: number, tz: string): string {
  const z = zoned(ts, tz)
  return `${WEEKDAYS[z.dow]} ${z.d} ${MONTHS[z.mo - 1]}`
}
/** The start of the local day a moment falls in. */
export function dayStart(ts: number, tz: string): number {
  const z = zoned(ts, tz)
  return fromZoned({ y: z.y, mo: z.mo, d: z.d, h: 0, mi: 0 }, tz)
}
const short = (ts: number, tz: string) => localStamp(ts, tz).replace(/^(\w+) \d{4}-\d{2}-\d{2} /, '$1 ')
const mark = (outside: boolean | number) => (outside ? `${OUTSIDE_LINE} ` : '')

/** A loop that waits on someone else, by how it is written: "Waiting on Dana: ...", or a detail that says so. */
export const waitsOnOthers = (loop: Pick<LoopRow, 'title' | 'detail'>) => /^\s*waiting (on|for)\b/i.test(loop.title) || /\bwaiting (on|for)\b|\bpromised\b/i.test(loop.detail)

/** The key a nudge for a late loop is prepared under, so the next plan can see it was already done. */
export const nudgeKey = (loop: number) => `loop:${loop}:nudge`

function preparedStatus(key: string, assistant: Assistant): string | undefined {
  const find = use<(a: Assistant, key: string) => { status: string; id: number } | undefined>('preparedFor')
  if (!find) return undefined
  try {
    const row = find(assistant, key)
    return row ? `#${row.id} ${row.status}` : undefined
  } catch {
    return undefined
  }
}

function loops(assistant: Assistant, ask: FactsAsk): FactsSection[] {
  const { store, config } = assistant
  const tz = config.timezone
  const now = assistant.clock.now()
  const open = store.all<LoopRow>("SELECT * FROM loops WHERE status='open' ORDER BY due IS NULL, due, id")
  const line = (l: LoopRow, extra = '') => `[loop ${l.id}] ${mark(l.tainted)}${l.title}${l.due ? ` (due ${short(l.due, tz)})` : ''}${l.detail ? `: ${l.detail.replace(/\s+/g, ' ').slice(0, 200)}` : ''}${extra}`
  const between = (from: number, to: number) => open.filter((l) => l.due !== null && l.due >= from && l.due < to)
  const tag = (l: LoopRow) => line(l, waitsOnOthers(l) ? '. Waiting on someone else.' : '')
  const lateLine = (l: LoopRow) => {
    const days = Math.max(1, Math.floor((now - l.due!) / DAY))
    if (!waitsOnOthers(l)) return line(l, `. LATE by ${days === 1 ? 'a day or less' : `${days} days`}.`)
    const nudge = preparedStatus(nudgeKey(l.id), assistant)
    return line(l, `. LATE: promised by someone else. ${nudge ? `A nudge was already prepared (${nudge}): do not prepare another.` : `No nudge yet: prepare one with the key "${nudgeKey(l.id)}".`}`)
  }
  // `to` is the end of the day the turn is about: today for the plan, tomorrow for the note.
  const end = ask.to
  const dated: FactsSection[] =
    ask.kind === 'plan'
      ? [
          { heading: 'Due today', lines: between(now, end).map(tag) },
          { heading: 'Due tomorrow', lines: between(end, end + DAY).map(tag) },
          { heading: 'Coming up this week', lines: between(end + DAY, end + 7 * DAY).map(tag) },
        ]
      : ask.kind === 'tomorrow'
        ? [
            { heading: 'Due before the end of tomorrow', lines: between(now, end).map(tag) },
            { heading: 'Coming up this week', lines: between(end, end + 6 * DAY).map(tag) },
          ]
        : [{ heading: 'Due in the next seven days', lines: between(now, now + 7 * DAY).map(tag) }]
  return [{ heading: 'Late', lines: open.filter((l) => l.due !== null && l.due < now).map(lateLine) }, ...dated, { heading: 'Open, with no date', lines: open.filter((l) => l.due === null).slice(0, 8).map(tag) }]
}

function schedules(assistant: Assistant, ask: FactsAsk): FactsSection {
  const tz = assistant.config.timezone
  const jobs = assistant.store.all<JobRow>('SELECT * FROM jobs WHERE enabled=1 AND due>=? AND due<? ORDER BY due', ask.from, ask.to)
  return { heading: 'Scheduled', lines: jobs.map((j) => `[schedule ${j.id}] ${localStamp(j.due, tz).slice(-5)} ${mark(j.tainted)}${j.title}`) }
}

function mail(assistant: Assistant): FactsSection[] {
  const rows = tables(assistant.store).all<MailRow>("SELECT * FROM chief_mail WHERE planned IS NULL AND verdict IN ('you','reply') ORDER BY urgent DESC, at")
  const tz = assistant.config.timezone
  // What the triage wrote came from reading mail, so it is marked like any outside text.
  const line = (m: MailRow) => `[mail ${m.id}] ${OUTSIDE_LINE} ${short(m.at, tz)} from ${m.sender || 'someone'}: "${m.subject}"${m.why ? `. ${m.why}` : ''}${m.urgent ? ' (urgent)' : ''}`
  return [
    { heading: 'Mail that needs you', lines: rows.filter((m) => m.verdict === 'you').map(line) },
    // A drafted reply the owner already sent, dismissed or answered themselves needs no line.
    { heading: 'Mail with a reply drafted', lines: rows.filter((m) => m.verdict === 'reply' && (!m.key || /ready$/.test(preparedStatus(m.key, assistant) ?? 'ready'))).map(line) },
  ]
}

function prepared(assistant: Assistant): FactsSection {
  // The prepared part's own table, read only, and only when that part has made it.
  try {
    const rows = assistant.store.all<{ id: number; kind: string; title: string; tainted: number }>("SELECT id, kind, title, tainted FROM prepared WHERE status='ready' ORDER BY updated DESC LIMIT 10")
    return { heading: 'Ready for you (prepared)', lines: rows.map((r) => `[prepared ${r.id}] ${mark(r.tainted)}${r.kind}: ${r.title}`) }
  } catch {
    return { heading: 'Ready for you (prepared)', lines: [] }
  }
}

function carried(assistant: Assistant, ask: FactsAsk): FactsSection {
  const before = localDay(ask.from - HOUR, assistant.config.timezone)
  const note = noteOf(assistant.store, before)
  if (note) return { heading: 'Carried from yesterday', lines: [...(note.first ? [`[carried] First: ${note.first}`] : []), ...note.carry.map((c) => `[carried] ${c.title}${c.why ? `: ${c.why}` : ''}`)] }
  // No note was written: what yesterday's plan left undone stands in for it.
  const plan = planOf(assistant.store, before)
  return { heading: 'Left from yesterday\'s plan', lines: settled(assistant.store, plan?.items ?? []).filter((i) => !i.done).map((i) => `[carried] ${i.title}`) }
}

/** Today's plan and how far it got: for the note at the end of the day. */
function todaysPlan(assistant: Assistant, ask: FactsAsk): FactsSection {
  const plan = planOf(assistant.store, ask.day)
  return { heading: 'Today\'s plan', lines: settled(assistant.store, plan?.items ?? []).map((i, n) => `[plan ${n + 1}] ${i.done ? 'DONE' : 'not done'}: ${i.title}`) }
}

/**
 * Sections other parts may offer, looked up by name so this file works with or without them.
 * Each is used only when it is a function, and only its text reaches the model. The calendar and
 * missions parts as they are show their own lines in every turn's state, which the plan turn
 * reads too, so these stay empty unless a part offers more.
 */
function builtinFacts(assistant: Assistant, ask: FactsAsk): FactsSection[] {
  const out: FactsSection[] = []
  for (const [name, heading] of [
    ['calendarFacts', 'Calendar'],
    ['missionFacts', 'Missions'],
  ] as const) {
    const fn = use<(a: Assistant, ask: FactsAsk) => string[] | string | undefined>(name)
    if (typeof fn !== 'function') continue
    try {
      const got = fn(assistant, ask)
      const lines = typeof got === 'string' ? got.split('\n').filter((l) => l.trim()) : (got ?? [])
      if (lines.length) out.push({ heading, lines })
    } catch (e) {
      assistant.store.log('error', `The plan could not read ${name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return out
}

/**
 * What other people promised the owner, from the people-and-projects part (use('life')), when it
 * is loaded. Promises already tracked as a loop are left out: the loop's line says it. A late one
 * carries the key its nudge is prepared under, like a late loop.
 */
type Promised = { id: number; person: string; what: string; due: number | null; source: string; loop: number | null }
function promises(assistant: Assistant, ask: FactsAsk): FactsSection | undefined {
  const life = use<{ waitingOn?: (a: Assistant) => Promised[] }>('life')
  if (typeof life?.waitingOn !== 'function') return undefined
  const now = assistant.clock.now()
  const tz = assistant.config.timezone
  const rows = life.waitingOn(assistant).filter((r) => r.loop === null && (r.due === null || r.due < ask.to + 7 * DAY))
  const key = (id: number) => `commitment:${id}:nudge`
  return {
    heading: 'Promised to you by others',
    lines: rows.map((r) => {
      const late = r.due !== null && r.due < now
      const nudge = late ? preparedStatus(key(r.id), assistant) : undefined
      return `[promise ${r.id}] ${mark(r.source === 'outside')}${r.person || 'Someone'}: ${r.what}${r.due ? ` (due ${short(r.due, tz)})` : ''}${late ? `. LATE: promised by someone else. ${nudge ? `A nudge was already prepared (${nudge}): do not prepare another.` : `No nudge yet: prepare one with the key "${key(r.id)}".`}` : ''}`
    }),
  }
}

/** Every section for a kind of turn, without the empty ones. */
export function gather(assistant: Assistant, ask: FactsAsk): FactsSection[] {
  const sections: FactsSection[] =
    ask.kind === 'plan'
      ? [...loops(assistant, ask), schedules(assistant, ask), ...mail(assistant), prepared(assistant), carried(assistant, ask)]
      : ask.kind === 'tomorrow'
        ? [todaysPlan(assistant, ask), ...loops(assistant, ask), schedules(assistant, ask), ...mail(assistant), prepared(assistant)]
        : [...loops(assistant, ask), prepared(assistant)]
  try {
    const theirs = promises(assistant, ask)
    if (theirs) sections.push(theirs)
  } catch (e) {
    assistant.store.log('error', `The plan could not read what others promised: ${e instanceof Error ? e.message : String(e)}`)
  }
  sections.push(...builtinFacts(assistant, ask))
  for (const [name, provider] of providers) {
    try {
      const got = provider(assistant, ask)
      sections.push(...(Array.isArray(got) ? got : got ? [got] : []))
    } catch (e) {
      assistant.store.log('error', `The facts from "${name}" could not be read: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return sections.filter((s) => s.lines.length)
}

/** The sections as the model reads them. */
export function render(sections: FactsSection[]): string {
  return sections.length ? sections.map((s) => `## ${s.heading}\n${s.lines.map((l) => `- ${l}`).join('\n')}`).join('\n\n') : '(Nothing is open, due or waiting.)'
}

/**
 * True when there is a calendar to place time blocks in: a calendar section among the facts, or
 * the calendar part (src/parts/calendar.ts) with a calendar switched on. That part shows today's
 * events in every turn's state, so the plan turn sees them without a section of ours. Its
 * settings are read raw, so this file does not depend on that part being there.
 */
export function hasCalendar(sections: FactsSection[], config?: Config): boolean {
  if (sections.some((s) => /calendar/i.test(s.heading))) return true
  const calendars = (config?.settings as Record<string, { calendars?: unknown }> | undefined)?.calendar?.calendars
  if (!calendars || typeof calendars !== 'object') return false
  return Object.values(calendars as Record<string, { enabled?: boolean } | undefined>).some((c) => !!c && c.enabled !== false)
}
