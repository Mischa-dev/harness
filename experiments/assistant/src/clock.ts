// All time goes through a Clock, so tests and replays can move it.
// Everything here works in a named timezone without a date library.

export type Clock = { now(): number }
export const systemClock: Clock = { now: () => Date.now() }

export type FakeClock = Clock & { set(t: number): void; advance(ms: number): void }
export function fakeClock(start: number): FakeClock {
  let t = start
  return { now: () => t, set: (v) => void (t = v), advance: (ms) => void (t += ms) }
}

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export type Zoned = { y: number; mo: number; d: number; h: number; mi: number; dow: number }

const formats = new Map<string, Intl.DateTimeFormat>()
function format(tz: string) {
  let f = formats.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    })
    formats.set(tz, f)
  }
  return f
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Wall-clock parts of an instant in a timezone. */
export function zoned(ts: number, tz: string): Zoned {
  const p: Record<string, string> = {}
  for (const part of format(tz).formatToParts(new Date(ts))) p[part.type] = part.value
  return {
    y: +p.year!,
    mo: +p.month!,
    d: +p.day!,
    h: +p.hour! % 24,
    mi: +p.minute!,
    dow: DOW.indexOf(p.weekday!),
  }
}

/**
 * The instant of a wall-clock time in a timezone.
 * A time that does not exist (clocks jump forward over it) gives the first instant after the
 * gap: 02:30 on such a night is 03:00. A time that happens twice (clocks go back) gives the
 * first of the two.
 */
export function fromZoned(z: { y: number; mo: number; d: number; h: number; mi: number }, tz: string): number {
  const wall = Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi)
  /** How far the zone's wall clock is ahead of UTC at an instant. */
  const offsetAt = (t: number) => {
    const p = zoned(t, tz)
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - t
  }
  // The offset can differ on the two sides of a clock change, so try both.
  const a = wall - offsetAt(wall)
  const b = wall - offsetAt(a)
  const fits = [a, b].filter((t) => t + offsetAt(t) === wall)
  if (fits.length) return Math.min(...fits)
  // In a gap neither fits: one candidate is before the change, the other after it. Find the minute the clocks change.
  let before = Math.min(a, b)
  let after = Math.max(a, b)
  const old = offsetAt(before)
  while (after - before > MINUTE) {
    const mid = before + Math.floor((after - before) / (2 * MINUTE)) * MINUTE
    if (offsetAt(mid) === old) before = mid
    else after = mid
  }
  return after
}

/** Midnight at the start of the next day in the timezone: when a day's limits start afresh. */
export function nextDayStart(ts: number, tz: string): number {
  const z = zoned(ts, tz)
  const next = new Date(Date.UTC(z.y, z.mo - 1, z.d + 1))
  return fromZoned({ y: next.getUTCFullYear(), mo: next.getUTCMonth() + 1, d: next.getUTCDate(), h: 0, mi: 0 }, tz)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** YYYY-MM-DD in the timezone. */
export function localDay(ts: number, tz: string): string {
  const z = zoned(ts, tz)
  return `${z.y}-${pad(z.mo)}-${pad(z.d)}`
}

/** "Mon 2026-12-14 17:28" in the timezone, for prompts and logs. */
export function localStamp(ts: number, tz: string): string {
  const z = zoned(ts, tz)
  return `${DOW[z.dow]} ${z.y}-${pad(z.mo)}-${pad(z.d)} ${pad(z.h)}:${pad(z.mi)}`
}

export function parseHM(text: string): { h: number; mi: number } {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!m || +m[1]! > 23 || +m[2]! > 59) throw Error(`Not a time of day: ${text}`)
  return { h: +m[1]!, mi: +m[2]! }
}

/** True inside a daily window such as ["23:00", "08:00"], which may cross midnight. */
export function inWindow(ts: number, tz: string, window: [string, string] | null | undefined): boolean {
  if (!window) return false
  const z = zoned(ts, tz)
  const now = z.h * 60 + z.mi
  const a = parseHM(window[0])
  const b = parseHM(window[1])
  const start = a.h * 60 + a.mi
  const end = b.h * 60 + b.mi
  if (start === end) return false
  return start < end ? now >= start && now < end : now >= start || now < end
}

function field(text: string, min: number, max: number): Set<number> {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part)
    if (!m) throw Error(`Bad cron field: ${text}`)
    const step = m[2] ? +m[2] : 1
    let lo = min
    let hi = max
    if (m[1] !== '*') {
      const [a, b] = m[1]!.split('-')
      lo = +a!
      hi = b === undefined ? (m[2] ? max : lo) : +b
    }
    if (step < 1 || lo < min || hi > max || lo > hi) throw Error(`Bad cron field: ${text}`)
    for (let v = lo; v <= hi; v += step) out.add(v)
  }
  return out
}

export type Cron = { mi: Set<number>; h: Set<number>; d: Set<number>; mo: Set<number>; dow: Set<number>; anyDay: boolean; anyDow: boolean }

/** Five fields: minute hour day-of-month month day-of-week (0 or 7 is Sunday). */
export function parseCron(expr: string): Cron {
  const f = expr.trim().split(/\s+/)
  if (f.length !== 5) throw Error(`Cron needs five fields: ${expr}`)
  const dow = field(f[4]!, 0, 7)
  if (dow.delete(7)) dow.add(0)
  return {
    mi: field(f[0]!, 0, 59),
    h: field(f[1]!, 0, 23),
    d: field(f[2]!, 1, 31),
    mo: field(f[3]!, 1, 12),
    dow,
    anyDay: f[2] === '*',
    anyDow: f[4] === '*',
  }
}

/** The first matching minute strictly after `after`, in the timezone. */
export function nextCron(expr: string, tz: string, after: number): number {
  const c = parseCron(expr)
  const start = Math.floor(after / MINUTE) * MINUTE + MINUTE
  const z0 = zoned(start, tz)
  const hours = [...c.h].sort((a, b) => a - b)
  const minutes = [...c.mi].sort((a, b) => a - b)
  for (let offset = 0; offset <= 366 * 5; offset++) {
    const date = new Date(Date.UTC(z0.y, z0.mo - 1, z0.d + offset))
    const y = date.getUTCFullYear()
    const mo = date.getUTCMonth() + 1
    const d = date.getUTCDate()
    if (!c.mo.has(mo)) continue
    const dayOk = c.d.has(d)
    const dowOk = c.dow.has(date.getUTCDay())
    // Standard cron: when both day fields are restricted, either may match.
    const ok = c.anyDay && c.anyDow ? true : c.anyDay ? dowOk : c.anyDow ? dayOk : dayOk || dowOk
    if (!ok) continue
    for (const h of hours)
      for (const mi of minutes) {
        // A time the clocks jump over that day comes back as the first minute after the gap, so the
        // day's run still happens, once: every time inside the gap gives that same minute.
        const ts = fromZoned({ y, mo, d, h, mi }, tz)
        if (ts < start) continue
        return ts
      }
  }
  throw Error(`Cron never fires: ${expr}`)
}

/** The shortest time between two runs of a cron line, looking at its next few runs. */
export function cronMinGap(expr: string, tz: string, from: number, runs = 12): number {
  let gap = Infinity
  let last = nextCron(expr, tz, from)
  for (let i = 1; i < runs; i++) {
    const next = nextCron(expr, tz, last)
    gap = Math.min(gap, next - last)
    last = next
  }
  return gap
}
