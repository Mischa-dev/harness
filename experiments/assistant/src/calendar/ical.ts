// iCalendar (RFC 5545), read and written: enough for the calendars people really have. It
// reads VEVENTs with their times (UTC, a named timezone, all-day or floating), the common
// repeat rules (DAILY, WEEKLY, MONTHLY, YEARLY with INTERVAL, COUNT, UNTIL, BYDAY,
// BYMONTHDAY), EXDATE, and moved or cancelled single instances (RECURRENCE-ID). It turns them
// into occurrences in a range, and writes one event back for CalDAV.
//
// Times are kept as milliseconds since 1970. A repeat keeps its wall-clock time in its own
// timezone, so a weekly 09:00 stays at 09:00 across a clock change. Timezones are named by
// TZID and resolved with Intl; a VTIMEZONE block is not read (see the limits in
// docs/calendar.md). A few Windows names that Outlook writes are mapped below.
//
// To support one more rule part: read it in `parseRule` and use it in `instances`.

import { randomUUID } from 'node:crypto'
import { DAY, fromZoned, zoned } from '../clock.ts'

export type Person = { name?: string; email?: string; status?: string }

export type VEvent = {
  uid: string
  summary: string
  description: string
  location: string
  start: number
  end: number
  allDay: boolean
  /** The timezone its wall-clock times are in: a TZID, "UTC", or the owner's for floating times. */
  tz: string
  rrule?: string
  rdates: number[]
  exdates: number[]
  /** Set on an instance that replaces one of a series. */
  recurrenceId?: number
  status: string
  sequence: number
  organizer?: Person
  attendees: Person[]
}

export type Occurrence = {
  uid: string
  /** The start of this instance as the series had it: with uid, what names one instance. */
  instance: number
  title: string
  description: string
  location: string
  start: number
  end: number
  allDay: boolean
  recurring: boolean
  organizer?: Person
  attendees: Person[]
  status: string
}

// --- lines ---------------------------------------------------------------------------------------------

export type Prop = { name: string; params: Record<string, string>; value: string }

/** Lines joined where they were folded, then split into name, parameters and value. */
export function properties(text: string): Prop[] {
  const out: Prop[] = []
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    // The value starts at the first colon outside quotes.
    let at = -1
    let quoted = false
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') quoted = !quoted
      else if (line[i] === ':' && !quoted) {
        at = i
        break
      }
    }
    if (at < 0) continue
    const [name = '', ...rest] = line.slice(0, at).match(/(?:[^;"]|"[^"]*")+/g) ?? []
    const params: Record<string, string> = {}
    for (const p of rest) {
      const eq = p.indexOf('=')
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
    }
    out.push({ name: name.toUpperCase(), params, value: line.slice(at + 1) })
  }
  return out
}

export const unescapeText = (value: string) => value.replace(/\\([\\;,nN])/g, (_all, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
export const escapeText = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

// --- timezones ---------------------------------------------------------------------------------------------

/** Windows names Outlook and Exchange write as TZID, for the zones people most often have. */
const WINDOWS: Record<string, string> = {
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kiev',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'China Standard Time': 'Asia/Shanghai',
  'India Standard Time': 'Asia/Kolkata',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  UTC: 'UTC',
}

const known = new Map<string, boolean>()
export function validZone(tz: string): boolean {
  let ok = known.get(tz)
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz })
      ok = true
    } catch {
      ok = false
    }
    known.set(tz, ok)
  }
  return ok
}

/** A TZID as a zone Intl knows, or undefined. "/mozilla.org/20050126_1/Europe/Berlin" counts as Europe/Berlin. */
export function zoneOf(tzid: string | undefined): string | undefined {
  if (!tzid) return undefined
  const name = tzid.trim()
  if (WINDOWS[name]) return WINDOWS[name]
  if (validZone(name)) return name
  const tail = /([A-Za-z_]+\/[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)?)$/.exec(name)?.[1]
  return tail && validZone(tail) ? tail : undefined
}

// --- dates ---------------------------------------------------------------------------------------------

type Wall = { y: number; mo: number; d: number; h: number; mi: number; s: number }

/** A wall-clock time in a zone as an instant. "UTC" needs no lookup. */
export function instantOf(w: Wall, tz: string): number {
  if (tz === 'UTC') return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s)
  return fromZoned(w, tz) + w.s * 1000
}
export function wallOf(t: number, tz: string): Wall {
  if (tz === 'UTC') {
    const d = new Date(t)
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
  }
  const z = zoned(t, tz)
  return { ...z, s: new Date(t).getUTCSeconds() }
}

/**
 * A DATE or DATE-TIME value. `tz` is where floating and all-day times are read: the TZID when
 * there is one, else the owner's zone. Returns the instant, whether it is a whole day, and the
 * zone it was read in.
 */
export function parseDate(value: string, params: Record<string, string>, fallbackTz: string): { at: number; allDay: boolean; tz: string } | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim())
  if (!m) return undefined
  const [y, mo, d] = [+m[1]!, +m[2]!, +m[3]!]
  if (!m[4] || params.VALUE === 'DATE') {
    const tz = zoneOf(params.TZID) ?? fallbackTz
    return { at: instantOf({ y, mo, d, h: 0, mi: 0, s: 0 }, tz), allDay: true, tz }
  }
  const wall = { y, mo, d, h: +m[4]!, mi: +m[5]!, s: +(m[6] ?? 0) }
  const tz = m[7] ? 'UTC' : (zoneOf(params.TZID) ?? fallbackTz)
  return { at: instantOf(wall, tz), allDay: false, tz }
}

/** A DURATION such as P1D, PT1H30M or P2W, in milliseconds. */
export function parseDuration(value: string): number | undefined {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim())
  if (!m || value.trim() === 'P' || value.trim().endsWith('T')) return undefined
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 * 3600 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000
  return m[1] === '-' ? -ms : ms
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
/** An instant as a UTC DATE-TIME: 20261214T170000Z. */
export const utcStamp = (t: number) => {
  const d = new Date(t)
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}
/** A day as a DATE, read in a zone: 20261214. */
export const dateStamp = (t: number, tz: string) => {
  const w = wallOf(t, tz)
  return `${w.y}${pad(w.mo)}${pad(w.d)}`
}

// --- events ---------------------------------------------------------------------------------------------

const person = (p: Prop): Person => {
  const email = /^mailto:/i.test(p.value) ? p.value.replace(/^mailto:/i, '').trim() : undefined
  return { ...(p.params.CN ? { name: p.params.CN } : {}), ...(email ? { email } : {}), ...(p.params.PARTSTAT ? { status: p.params.PARTSTAT } : {}) }
}

/** The text of each VEVENT block in a calendar, as written. */
export function veventBlocks(text: string): string[] {
  return [...text.replace(/\r?\n[ \t]/g, '').matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)].map((m) => m[1]!)
}

/** Every VEVENT in a calendar file. A block without a start is left out. */
export function parseCalendar(text: string, fallbackTz: string): VEvent[] {
  const out: VEvent[] = []
  for (const block of veventBlocks(text)) {
    // Alarms and other blocks nested in the event have properties of their own: leave them out.
    const own = block.replace(/BEGIN:(\w+)\r?\n[\s\S]*?END:\1\r?\n?/g, '')
    const props = properties(own)
    const one = (name: string) => props.find((p) => p.name === name)
    const startProp = one('DTSTART')
    const start = startProp && parseDate(startProp.value, startProp.params, fallbackTz)
    if (!start) continue
    const endProp = one('DTEND') ?? one('DUE')
    const endDate = endProp && parseDate(endProp.value, endProp.params, fallbackTz)
    const duration = one('DURATION') ? parseDuration(one('DURATION')!.value) : undefined
    const end = endDate ? endDate.at : duration !== undefined ? start.at + duration : start.allDay ? start.at + DAY : start.at
    const dates = (name: string) =>
      props
        .filter((p) => p.name === name)
        .flatMap((p) => p.value.split(',').map((v) => parseDate(v, p.params, start.tz)?.at))
        .filter((t): t is number => t !== undefined)
    const rid = one('RECURRENCE-ID')
    const recurrence = rid ? parseDate(rid.value, rid.params, start.tz)?.at : undefined
    out.push({
      uid: one('UID')?.value.trim() || `no-uid-${start.at}-${unescapeText(one('SUMMARY')?.value ?? '')}`,
      summary: unescapeText(one('SUMMARY')?.value ?? '').trim(),
      description: unescapeText(one('DESCRIPTION')?.value ?? '').trim(),
      location: unescapeText(one('LOCATION')?.value ?? '').trim(),
      start: start.at,
      end: Math.max(end, start.at),
      allDay: start.allDay,
      tz: start.tz,
      ...(one('RRULE') ? { rrule: one('RRULE')!.value.trim() } : {}),
      rdates: dates('RDATE'),
      exdates: dates('EXDATE'),
      ...(recurrence !== undefined ? { recurrenceId: recurrence } : {}),
      status: (one('STATUS')?.value ?? 'CONFIRMED').trim().toUpperCase(),
      sequence: Number(one('SEQUENCE')?.value ?? 0) || 0,
      ...(one('ORGANIZER') ? { organizer: person(one('ORGANIZER')!) } : {}),
      attendees: props.filter((p) => p.name === 'ATTENDEE').map(person),
    })
  }
  return out
}

// --- repeats ---------------------------------------------------------------------------------------------

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

export type Rule = {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  count?: number
  until?: number
  /** Weekdays, 0 for Sunday, each with an ordinal for MONTHLY ("2TU" is the second Tuesday, "-1FR" the last Friday). */
  byday: { day: number; nth?: number }[]
  bymonthday: number[]
  bymonth: number[]
}

/** An RRULE value, or a sentence on why it cannot be followed. */
export function parseRule(value: string, tz: string): Rule | string {
  const parts = Object.fromEntries(value.split(';').map((p) => p.split('=') as [string, string]).filter(([k, v]) => k && v !== undefined).map(([k, v]) => [k.toUpperCase(), v]))
  const freq = parts.FREQ
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return `a repeat of ${freq ?? 'no frequency'} is not supported`
  const byday: Rule['byday'] = []
  for (const item of (parts.BYDAY ?? '').split(',').filter(Boolean)) {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item.trim())
    if (!m) return `BYDAY=${parts.BYDAY} is not understood`
    byday.push({ day: WEEKDAYS.indexOf(m[2]!), ...(m[1] ? { nth: +m[1] } : {}) })
  }
  const until = parts.UNTIL ? parseDate(parts.UNTIL, {}, tz) : undefined
  return {
    freq,
    interval: Math.max(1, +(parts.INTERVAL ?? 1) || 1),
    ...(parts.COUNT ? { count: Math.max(0, +parts.COUNT || 0) } : {}),
    // A date-only UNTIL includes that whole day.
    ...(until ? { until: until.allDay ? until.at + DAY - 1 : until.at } : {}),
    byday,
    bymonthday: (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 31),
    bymonth: (parts.BYMONTH ?? '').split(',').filter(Boolean).map(Number).filter((n) => n >= 1 && n <= 12),
  }
}

const daysIn = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate()
const dow = (y: number, mo: number, d: number) => new Date(Date.UTC(y, mo - 1, d)).getUTCDay()
const addDays = (y: number, mo: number, d: number, n: number) => {
  const t = new Date(Date.UTC(y, mo - 1, d + n))
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** The days of one month a MONTHLY (or YEARLY with BYDAY) rule picks, in order. */
function monthDays(rule: Rule, y: number, mo: number, startDay: number): number[] {
  const last = daysIn(y, mo)
  const days = new Set<number>()
  for (const n of rule.bymonthday) {
    const d = n > 0 ? n : last + n + 1
    if (d >= 1 && d <= last) days.add(d)
  }
  for (const { day, nth } of rule.byday) {
    const all = Array.from({ length: last }, (_v, i) => i + 1).filter((d) => dow(y, mo, d) === day)
    if (nth === undefined) all.forEach((d) => days.add(d))
    else {
      const d = nth > 0 ? all[nth - 1] : all[all.length + nth]
      if (d) days.add(d)
    }
  }
  // Without BYDAY or BYMONTHDAY, the day of the month it started on; a month without that day is skipped.
  if (!rule.bymonthday.length && !rule.byday.length && startDay <= last) days.add(startDay)
  return [...days].sort((a, b) => a - b)
}

/** How many instances of a series are worked out at most, so a broken rule cannot run for ever. */
const MOST = 5000

/**
 * The starts of a series from its first, in order, up to `to` (and its COUNT or UNTIL). Worked
 * out on the wall clock of the event's zone, then turned into instants, so the local time holds
 * across a clock change.
 */
export function instances(event: VEvent, to: number): { starts: number[]; problem?: string } {
  if (!event.rrule) return { starts: [event.start, ...event.rdates].sort((a, b) => a - b) }
  const rule = parseRule(event.rrule, event.tz)
  if (typeof rule === 'string') return { starts: [event.start], problem: rule }
  const first = wallOf(event.start, event.tz)
  const time = { h: first.h, mi: first.mi, s: first.s }
  const starts: number[] = []
  const limit = Math.min(to, rule.until ?? Infinity)
  let made = 0
  /** Takes the next candidate day in order. False once the series is over. */
  const take = (y: number, mo: number, d: number): boolean => {
    const at = instantOf({ y, mo, d, ...time }, event.tz)
    if (at < event.start) return true
    if (at > limit || (rule.count !== undefined && made >= rule.count) || made >= MOST) return false
    made++
    starts.push(at)
    return true
  }
  if (rule.freq === 'DAILY') {
    for (let k = 0; ; k += rule.interval) {
      const day = addDays(first.y, first.mo, first.d, k)
      if (rule.bymonth.length && !rule.bymonth.includes(day.mo)) {
        if (instantOf({ ...day, ...time }, event.tz) > limit || k > MOST * rule.interval) break
        continue
      }
      if (rule.byday.length && !rule.byday.some((b) => b.day === dow(day.y, day.mo, day.d))) {
        if (instantOf({ ...day, ...time }, event.tz) > limit || k > MOST * rule.interval) break
        continue
      }
      if (!take(day.y, day.mo, day.d)) break
    }
  } else if (rule.freq === 'WEEKLY') {
    // Weeks start on Monday (WKST=MO, the default).
    const back = (dow(first.y, first.mo, first.d) + 6) % 7
    const monday = addDays(first.y, first.mo, first.d, -back)
    const days = (rule.byday.length ? rule.byday.map((b) => b.day) : [dow(first.y, first.mo, first.d)]).map((d) => (d + 6) % 7).sort((a, b) => a - b)
    outer: for (let week = 0; week < MOST; week += rule.interval) {
      for (const offset of days) {
        const day = addDays(monday.y, monday.mo, monday.d, week * 7 + offset)
        if (!take(day.y, day.mo, day.d)) break outer
      }
    }
  } else {
    const yearly = rule.freq === 'YEARLY'
    const step = yearly ? rule.interval * 12 : rule.interval
    outer: for (let k = 0; k < MOST; k += step) {
      const months = yearly ? (rule.bymonth.length ? rule.bymonth : [first.mo]) : [first.mo]
      for (const month of months) {
        const total = first.mo - 1 + k + (month - first.mo)
        const y = first.y + Math.floor(total / 12)
        const mo = (((total % 12) + 12) % 12) + 1
        if (!yearly && rule.bymonth.length && !rule.bymonth.includes(mo)) continue
        const days = yearly && !rule.byday.length && !rule.bymonthday.length ? (first.d <= daysIn(y, mo) ? [first.d] : []) : monthDays(rule, y, mo, first.d)
        // A month that starts after the end is past every later one too.
        if (instantOf({ y, mo, d: 1, h: 0, mi: 0, s: 0 }, event.tz) > limit) break outer
        for (const d of days) if (!take(y, mo, d)) break outer
      }
    }
  }
  // RDATE adds starts; they count only within the range like the rest.
  const all = [...new Set([...starts, ...event.rdates.filter((t) => t <= limit)])].sort((a, b) => a - b)
  return { starts: all }
}

/**
 * The occurrences of a calendar's events that overlap [from, to): each series worked out, its
 * EXDATEs taken away, its moved instances in their new place and its cancelled ones left out.
 */
export function occurrences(events: VEvent[], from: number, to: number): { list: Occurrence[]; problems: string[] } {
  const problems: string[] = []
  const overrides = new Map<string, VEvent>()
  for (const e of events) if (e.recurrenceId !== undefined) overrides.set(`${e.uid}\n${e.recurrenceId}`, e)
  const list: Occurrence[] = []
  const add = (e: VEvent, start: number, end: number, instance: number, recurring: boolean) => {
    if (e.status === 'CANCELLED') return
    if (end <= from && !(end === start && start >= from)) return
    if (start >= to) return
    list.push({ uid: e.uid, instance, title: e.summary, description: e.description, location: e.location, start, end, allDay: e.allDay, recurring, ...(e.organizer ? { organizer: e.organizer } : {}), attendees: e.attendees, status: e.status })
  }
  const used = new Set<string>()
  for (const e of events) {
    if (e.recurrenceId !== undefined) continue
    const length = e.end - e.start
    const { starts, problem } = instances(e, to)
    if (problem) problems.push(`"${e.summary || e.uid}": ${problem}; only its first time is shown`)
    const skip = new Set(e.exdates)
    const recurring = !!e.rrule || e.rdates.length > 0
    for (const start of starts) {
      if (skip.has(start)) continue
      const moved = overrides.get(`${e.uid}\n${start}`)
      if (moved) {
        used.add(`${e.uid}\n${start}`)
        add(moved, moved.start, moved.end, start, recurring)
      } else add(e, start, start + length, start, recurring)
    }
  }
  // A moved instance whose series is not here (a server that sent it alone) still counts.
  for (const [key, e] of overrides) if (!used.has(key)) add(e, e.start, e.end, e.recurrenceId!, true)
  list.sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title))
  return { list, problems }
}

// --- writing ---------------------------------------------------------------------------------------------

/** Lines longer than 75 octets are folded, as the format asks. */
export function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8')
  if (bytes.length <= 75) return line
  const out: string[] = []
  let chunk = ''
  let size = 0
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8')
    if (size + n > (out.length ? 74 : 75)) {
      out.push(chunk)
      chunk = ''
      size = 0
    }
    chunk += ch
    size += n
  }
  out.push(chunk)
  return out.join('\r\n ')
}

export type NewEvent = { uid?: string; title: string; start: number; end: number; allDay?: boolean; location?: string; description?: string; attendees?: string[]; tz: string; now: number }

/** One event as a whole calendar file, ready to PUT. Times are written in UTC, all-day ones as dates in the owner's zone. */
export function writeEvent(e: NewEvent): { uid: string; text: string } {
  const uid = e.uid ?? `${randomUUID()}@assistant`
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//assistant//calendar//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${utcStamp(e.now)}`,
    e.allDay ? `DTSTART;VALUE=DATE:${dateStamp(e.start, e.tz)}` : `DTSTART:${utcStamp(e.start)}`,
    e.allDay ? `DTEND;VALUE=DATE:${dateStamp(e.end, e.tz)}` : `DTEND:${utcStamp(e.end)}`,
    `SUMMARY:${escapeText(e.title)}`,
    ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
    ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
    ...(e.attendees ?? []).map((a) => `ATTENDEE;RSVP=TRUE:mailto:${a}`),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return { uid, text: lines.map(fold).join('\r\n') + '\r\n' }
}

/** Replace (or add) one property line of a block of VEVENT lines. */
function setProp(lines: string[], name: string, line: string | undefined): string[] {
  const at = lines.findIndex((l) => l.toUpperCase().startsWith(name + ':') || l.toUpperCase().startsWith(name + ';'))
  const kept = lines.filter((l) => !(l.toUpperCase().startsWith(name + ':') || l.toUpperCase().startsWith(name + ';')))
  if (!line) return kept
  if (at < 0) return [...kept, line]
  kept.splice(Math.min(at, kept.length), 0, line)
  return kept
}

/**
 * A calendar file with one change made to an event in it, everything else kept as written.
 *   move:   the series' master (or the single event) gets new times; with `instance`, a moved
 *           copy of that one instance is added instead (RECURRENCE-ID)
 *   cancel: with `instance`, that instance is left out of the series (EXDATE)
 * SEQUENCE goes up by one, so invited people's calendars take the change.
 */
export function changeEvent(text: string, uid: string, change: { move?: { start: number; end: number }; cancelInstance?: number; instance?: number; allDay: boolean; tz: string; now: number }): string {
  const unfolded = text.replace(/\r?\n[ \t]/g, '')
  const lines = unfolded.split(/\r?\n/)
  const out: string[] = []
  let block: string[] | null = null
  let done = false
  const stamp = (t: number) => (change.allDay ? `;VALUE=DATE:${dateStamp(t, change.tz)}` : `:${utcStamp(t)}`)
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      block = [line]
      continue
    }
    if (block) {
      block.push(line)
      if (line !== 'END:VEVENT') continue
      const body = block.slice(1, -1)
      const isMaster = body.some((l) => l.trim() === `UID:${uid}`) && !body.some((l) => /^RECURRENCE-ID[;:]/i.test(l))
      let next = body
      if (isMaster && !done) {
        done = true
        const sequence = Number(/^SEQUENCE:(\d+)/im.exec(body.join('\n'))?.[1] ?? 0) + 1
        if (change.cancelInstance !== undefined) {
          next = [...next, `EXDATE${stamp(change.cancelInstance)}`]
          next = setProp(next, 'SEQUENCE', `SEQUENCE:${sequence}`)
          next = setProp(next, 'DTSTAMP', `DTSTAMP:${utcStamp(change.now)}`)
          out.push('BEGIN:VEVENT', ...next, 'END:VEVENT')
        } else if (change.move && change.instance !== undefined) {
          // The series stays; a moved copy of the one instance follows it.
          out.push('BEGIN:VEVENT', ...next, 'END:VEVENT')
          let copy = next.filter((l) => !/^(RRULE|RDATE|EXDATE)[;:]/i.test(l))
          copy = setProp(copy, 'DTSTART', `DTSTART${stamp(change.move.start)}`)
          copy = setProp(copy, 'DTEND', `DTEND${stamp(change.move.end)}`)
          copy = setProp(copy, 'DURATION', undefined)
          copy = setProp(copy, 'SEQUENCE', `SEQUENCE:${sequence}`)
          copy = setProp(copy, 'DTSTAMP', `DTSTAMP:${utcStamp(change.now)}`)
          copy.push(`RECURRENCE-ID${stamp(change.instance)}`)
          out.push('BEGIN:VEVENT', ...copy, 'END:VEVENT')
        } else if (change.move) {
          next = setProp(next, 'DTSTART', `DTSTART${stamp(change.move.start)}`)
          next = setProp(next, 'DTEND', `DTEND${stamp(change.move.end)}`)
          next = setProp(next, 'DURATION', undefined)
          next = setProp(next, 'SEQUENCE', `SEQUENCE:${sequence}`)
          next = setProp(next, 'DTSTAMP', `DTSTAMP:${utcStamp(change.now)}`)
          out.push('BEGIN:VEVENT', ...next, 'END:VEVENT')
        } else out.push('BEGIN:VEVENT', ...next, 'END:VEVENT')
      } else out.push('BEGIN:VEVENT', ...next, 'END:VEVENT')
      block = null
      continue
    }
    out.push(line)
  }
  if (!done) throw Error(`There is no event ${uid} in that calendar resource.`)
  return out.filter((l, i, all) => l !== '' || i < all.length - 1).map(fold).join('\r\n') + '\r\n'
}
