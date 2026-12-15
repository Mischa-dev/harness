// Meeting prep: some minutes before a meeting with other people, a short brief lands in Ready
// (the prepared-work part): who is in it, when each last came up, and what is open with them.
//
// Code gathers the facts, from the calendar copy (the last meeting with each person), the
// conversation (the last time each was mentioned), open loops and open prepared items that
// name them. Then, by settings.calendar.meetingPrep.by:
//   "model"  a background turn writes the brief from those facts (prompts/meeting-prep.md) and
//            may look in memory; the turn counts as having read outside content, because titles,
//            descriptions and names in an invite are written by other people.
//   "code"   the facts themselves become the brief, with no model call.
// Each meeting is prepared once (kept in kv), and its brief is withdrawn an hour after it ends.
//
// To change what goes into a brief, change `factsFor`; to change how it reads, edit
// prompts/meeting-prep.md (model) or `codeBrief` (code).

import type { Assistant, Plan } from '../assistant.ts'
import { DAY, HOUR, localStamp, MINUTE } from '../clock.ts'
import { fill, readPrompt } from '../home.ts'
import { use } from '../registry.ts'
import type { LoopRow } from '../store.ts'
import { prepare } from '../prepared/items.ts'
import { calendarSettings, eventsBetween, labelOf, peopleIn, type CalendarEvent } from './store.ts'

export type Person = { name?: string; email?: string }
export type Facts = {
  key: string
  title: string
  when: string
  where: string
  calendar: string
  people: { who: string; lastMet?: string; lastMentioned?: string; open: string[] }[]
  description: string
}

const whoOf = (p: Person) => (p.name && p.email ? `${p.name} <${p.email}>` : (p.name ?? p.email ?? 'someone'))
export const prepKey = (e: Pick<CalendarEvent, 'calendar' | 'uid' | 'instance'>) => `calendar:prep:${e.calendar}:${e.uid}:${e.instance}`

/** True for an event that should get a brief: with other people, not declined or skipped by its title. */
export function wantsBrief(assistant: Assistant, e: CalendarEvent): boolean {
  const s = calendarSettings(assistant.config)
  if (e.allDay || e.status === 'CANCELLED') return false
  if (s.meetingPrep.skip.some((word) => word && e.title.toLowerCase().includes(word.toLowerCase()))) return false
  const mine = new Set(s.me.map((m) => m.toLowerCase()))
  // The owner said no to it.
  if (e.attendees.some((a) => a.email && mine.has(a.email.toLowerCase()) && a.status === 'DECLINED')) return false
  return peopleIn(e, s.me).length > 0
}

/** What code knows about a meeting and the people in it. */
export function factsFor(assistant: Assistant, e: CalendarEvent): Facts {
  const { config, store, clock } = assistant
  const s = calendarSettings(config)
  const tz = config.timezone
  const now = clock.now()
  const people = peopleIn(e, s.me)
  const past = eventsBetween(assistant, now - s.daysBack * DAY, e.start).events.filter((o) => o.end <= now)
  const loops = store.openLoops()
  const prepared = (() => {
    try {
      return store.all<{ id: number; title: string; why: string }>("SELECT id, title, why FROM prepared WHERE status='ready'")
    } catch {
      return []
    }
  })()
  const names = (p: Person) => [p.email, p.name, p.name?.split(/\s+/)[0]].filter((n): n is string => !!n && n.length >= 3).map((n) => n.toLowerCase())
  const mentions = (text: string, p: Person) => names(p).some((n) => text.toLowerCase().includes(n))
  return {
    key: prepKey(e),
    title: e.title || '(no title)',
    when: `${localStamp(e.start, tz)} to ${localStamp(e.end, tz).slice(-5)}`,
    where: e.location,
    calendar: labelOf(e.calendar, s.calendars[e.calendar]),
    description: e.description.slice(0, 1500),
    people: people.map((p) => {
      const emails = new Set([p.email?.toLowerCase()].filter(Boolean))
      const met = [...past].reverse().find((o) => o.uid !== e.uid && peopleIn(o, s.me).some((q) => (q.email && emails.has(q.email.toLowerCase())) || (!!q.name && q.name === p.name)))
      let said: { at: number; text: string } | undefined
      for (const name of names(p).slice(0, 2)) {
        try {
          // The search matches any of the words; only a message that holds the whole name counts.
          for (const hit of store.search(name, 20)) if (hit.text.toLowerCase().includes(name) && (!said || hit.created > said.at)) said = { at: hit.created, text: hit.text }
        } catch {
          // A name the search cannot take is simply not found.
        }
      }
      const open = [
        ...loops.filter((l: LoopRow) => mentions(`${l.title} ${l.detail}`, p)).map((l) => `open loop: ${l.title}${l.due ? ` (due ${localStamp(l.due, tz)})` : ''}`),
        ...prepared.filter((r) => mentions(`${r.title} ${r.why}`, p)).map((r) => `ready for you: ${r.title} (#${r.id})`),
      ]
      return {
        who: whoOf(p),
        ...(met ? { lastMet: `${localStamp(met.start, tz)}, "${met.title}"` } : {}),
        ...(said ? { lastMentioned: `${localStamp(said.at, tz)}: ${said.text.replace(/\s+/g, ' ').slice(0, 160)}` } : {}),
        open,
      }
    }),
  }
}

/** The facts as lines, for the model and for a brief written by code. */
export function factLines(f: Facts): string {
  return [
    `Meeting: ${f.title}`,
    `When: ${f.when}${f.where ? `, at ${f.where}` : ''} (calendar ${f.calendar})`,
    'Who:',
    ...f.people.flatMap((p) => [`- ${p.who}`, `  last met: ${p.lastMet ?? 'not in the calendar of the last weeks'}`, `  last came up: ${p.lastMentioned ?? 'not in the conversation'}`, ...(p.open.length ? p.open.map((o) => `  ${o}`) : ['  nothing open'])]),
    ...(f.description ? ['What the invite says:', f.description] : []),
  ].join('\n')
}

/** A brief made of the facts alone, for "by": "code". */
export const codeBrief = (f: Facts) => factLines(f)

// --- the timer -------------------------------------------------------------------------------------------

type Prepped = { key: string; end: number }
const PREPPED = 'calendar:prepped'
const preppedList = (assistant: Assistant): Prepped[] => {
  try {
    return JSON.parse(assistant.store.kv(PREPPED) ?? '[]')
  } catch {
    return []
  }
}

/**
 * Look for meetings that start within the lead time and have no brief yet, and start one for
 * each. Withdraws the briefs of meetings that ended over an hour ago. Called from the tick.
 * Gives back the keys it started, for tests.
 */
export function prepDue(assistant: Assistant): string[] {
  const s = calendarSettings(assistant.config)
  const now = assistant.clock.now()
  let list = preppedList(assistant)
  const started: string[] = []

  // Over: the brief is withdrawn, and the meeting forgotten.
  const over = list.filter((p) => p.end + HOUR < now)
  if (over.length) {
    const withdraw = use<(a: Assistant, key: string, reason: string) => unknown>('withdrawPrepared')
    for (const p of over) {
      try {
        withdraw?.(assistant, p.key, 'the meeting is over')
      } catch {
        // Already closed: nothing to do.
      }
    }
    list = list.filter((p) => !over.includes(p))
  }

  if (s.meetingPrep.enabled) {
    const soon = eventsBetween(assistant, now, now + s.meetingPrep.minutesBefore * MINUTE).events.filter((e) => e.start > now && e.start <= now + s.meetingPrep.minutesBefore * MINUTE)
    for (const e of soon) {
      const key = prepKey(e)
      if (list.some((p) => p.key === key) || !wantsBrief(assistant, e)) continue
      list.push({ key, end: e.end })
      started.push(key)
      if (s.meetingPrep.by === 'code') writeByCode(assistant, e)
      else assistant.enqueue('meeting-prep', assistant.config.lanes[s.meetingPrep.lane] ? s.meetingPrep.lane : 'background', { calendar: e.calendar, uid: e.uid, instance: e.instance, start: e.start })
    }
  }
  if (over.length || started.length) assistant.store.setKv(PREPPED, JSON.stringify(list.slice(-200)))
  return started
}

function writeByCode(assistant: Assistant, e: CalendarEvent) {
  const f = factsFor(assistant, e)
  try {
    // Code wrote it, but from an invite other people wrote: it counts as outside content.
    prepare(assistant, { key: f.key, kind: 'note', title: `Brief: ${f.title}, ${f.when.slice(4, 15)}`.slice(0, 160), why: `You meet ${f.people.map((p) => p.who.replace(/ <.*>$/, '')).join(', ')} soon.`, about: `Calendar ${f.calendar}`, draft: codeBrief(f) }, { tainted: true })
  } catch (err) {
    assistant.store.log('error', `Meeting brief for "${f.title}" not written: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The wake for "by": "model": the facts as they are now, and what to do with them. */
export function prepWake(assistant: Assistant, body: { calendar: string; uid: string; instance: number; start: number }): Plan {
  const e = eventsBetween(assistant, body.start - MINUTE, body.start + DAY, [body.calendar]).events.find((o) => o.uid === body.uid && o.instance === body.instance)
  if (!e) return { prompt: '', skip: 'The meeting is no longer in the calendar.' }
  const f = factsFor(assistant, e)
  const prompt = fill(readPrompt(assistant.paths, 'meeting-prep.md'), { owner: assistant.config.owner, key: f.key, facts: factLines(f), minutes: String(Math.max(0, Math.round((e.start - assistant.clock.now()) / MINUTE))) })
  return { prompt, tainted: true, unasked: true }
}
