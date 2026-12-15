// Finding free time: the gaps between busy events, inside the hours and days that count as
// working time, long enough for what is asked, with a little room kept around meetings.
// Pure: it takes the busy times and the constraints, and gives back the slots. The calendar
// part feeds it what it read; a test feeds it by hand.
//
// To add a constraint (say, "not right after lunch"), add it to Ask and cut it out of `free`
// the way `buffer` is.

import { fromZoned, MINUTE, zoned } from '../clock.ts'

export type Busy = { start: number; end: number; allDay?: boolean }
export type Ask = {
  from: number
  to: number
  /** How long the time has to be, in minutes. */
  minutes: number
  /** The owner's timezone: the working hours and days are read in it. */
  tz: string
  /** Working hours, "HH:MM" to "HH:MM". */
  hours: [string, string]
  /** Days that count, as "mon".."sun". */
  days: string[]
  /** Minutes kept free before and after each busy event. */
  buffer?: number
  /** Starts are rounded up to this many minutes (15: 09:00, 09:15, ...). */
  step?: number
  /** Whole-day events block the day too. Usually they are reminders and holidays, so they do not. */
  allDayBlocks?: boolean
  /** At most this many slots. */
  limit?: number
}
export type Slot = { start: number; end: number; /** The free time around it runs until here. */ freeUntil: number }

const NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const hm = (text: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!m) throw Error(`"${text}" is not a time as HH:MM.`)
  return { h: +m[1]!, mi: +m[2]! }
}

/** The free stretches of [from, to) once the busy ones are taken out. */
export function subtract(from: number, to: number, busy: Busy[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = []
  let at = from
  for (const b of [...busy].sort((x, y) => x.start - y.start)) {
    if (b.end <= at) continue
    if (b.start >= to) break
    if (b.start > at) out.push({ start: at, end: Math.min(b.start, to) })
    at = Math.max(at, b.end)
    if (at >= to) break
  }
  if (at < to) out.push({ start: at, end: to })
  return out
}

/** The first slots that fit, earliest first, one per free stretch. */
export function findSlots(busy: Busy[], ask: Ask): Slot[] {
  const length = ask.minutes * MINUTE
  if (!(length > 0)) throw Error('Give how many minutes the time has to be.')
  if (!(ask.to > ask.from)) throw Error('The end of the range has to come after its start.')
  const buffer = (ask.buffer ?? 0) * MINUTE
  const step = Math.max(1, ask.step ?? 15) * MINUTE
  const limit = ask.limit ?? 10
  const [open, close] = [hm(ask.hours[0]), hm(ask.hours[1])]
  const days = new Set(ask.days.map((d) => d.toLowerCase().slice(0, 3)))
  const blocking = busy.filter((b) => ask.allDayBlocks || !b.allDay).map((b) => ({ start: b.start - buffer, end: b.end + buffer }))
  const out: Slot[] = []
  // Day by day in the owner's zone, from the day the range starts.
  let z = zoned(ask.from, ask.tz)
  for (let n = 0; n < 400 && out.length < limit; n++) {
    const dayStart = fromZoned({ y: z.y, mo: z.mo, d: z.d, h: 0, mi: 0 }, ask.tz)
    if (dayStart >= ask.to) break
    if (days.has(NAMES[z.dow]!)) {
      const start = Math.max(ask.from, fromZoned({ y: z.y, mo: z.mo, d: z.d, ...open }, ask.tz))
      const end = Math.min(ask.to, fromZoned({ y: z.y, mo: z.mo, d: z.d, ...close }, ask.tz))
      for (const gap of end > start ? subtract(start, end, blocking) : []) {
        // Rounded up to the step on the owner's clock, so a slot reads as 10:15 and not 10:07.
        const offset = (gap.start - dayStart) % step
        const first = offset ? gap.start + (step - offset) : gap.start
        if (first + length <= gap.end) out.push({ start: first, end: first + length, freeUntil: gap.end })
        if (out.length >= limit) break
      }
    }
    // The next day by the calendar, which a clock change does not shift.
    const next = new Date(Date.UTC(z.y, z.mo - 1, z.d + 1))
    z = zoned(fromZoned({ y: next.getUTCFullYear(), mo: next.getUTCMonth() + 1, d: next.getUTCDate(), h: 12, mi: 0 }, ask.tz), ask.tz)
  }
  return out
}
