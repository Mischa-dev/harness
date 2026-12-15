// How times, lengths of time, money and counts are written everywhere on the page.
// Pure functions: the timezone and "now" are passed in, so they can be tested without a browser.

const fmt = (tz, options) => new Intl.DateTimeFormat(undefined, { timeZone: tz || undefined, ...options })

export const dayKey = (ts, tz) => fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts)
/** The day as "2026-12-14" in a timezone: how the server names days. */
export const isoDay = (ts, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts)
export const clock = (ts, tz) => fmt(tz, { hour: 'numeric', minute: '2-digit' }).format(ts)

/** "10:42", "Yesterday, 10:42", "Mon 14 Dec, 10:42": shorter the closer it is to now. */
export function when(ts, now, tz) {
  if (!ts) return ''
  const time = clock(ts, tz)
  if (dayKey(ts, tz) === dayKey(now, tz)) return time
  if (dayKey(ts, tz) === dayKey(now - 86_400_000, tz)) return `Yesterday, ${time}`
  if (dayKey(ts, tz) === dayKey(now + 86_400_000, tz)) return `Tomorrow, ${time}`
  return `${fmt(tz, { weekday: 'short', day: 'numeric', month: 'short' }).format(ts)}, ${time}`
}

/** The heading between two days of conversation. */
export function dayTitle(ts, now, tz) {
  if (dayKey(ts, tz) === dayKey(now, tz)) return 'Today'
  if (dayKey(ts, tz) === dayKey(now - 86_400_000, tz)) return 'Yesterday'
  return fmt(tz, { weekday: 'long', day: 'numeric', month: 'long' }).format(ts)
}

/** "12s", "4m 05s", "2h 10m", "3d 4h". */
export function duration(ms) {
  const sec = Math.max(0, Math.round(ms / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ${String(sec % 60).padStart(2, '0')}s`
  const hours = Math.floor(min / 60)
  if (hours < 48) return `${hours}h ${String(min % 60).padStart(2, '0')}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

const span = (ms) => {
  const min = Math.round(ms / 60_000)
  if (min < 1) return 'under a minute'
  if (min < 60) return `${min} min`
  const hours = Math.round(min / 60)
  if (hours < 36) return `${hours} h`
  return `${Math.round(hours / 24)} days`
}

/** "3 min ago", "in 2 h", "just now". */
export function relative(ts, now) {
  const diff = ts - now
  if (Math.abs(diff) < 45_000) return diff >= 0 ? 'now' : 'just now'
  return diff > 0 ? `in ${span(diff)}` : `${span(-diff)} ago`
}

/** Money as the provider counts it. Small sums keep more digits so they do not all read as 0.00. */
export function money(n) {
  if (!n) return '$0'
  const digits = Math.abs(n) < 0.01 ? 4 : Math.abs(n) < 1 ? 3 : 2
  return `$${n.toFixed(digits)}`
}

/** 1,284 / 12.9K / 4.2M */
export function compact(n) {
  if (n === null || n === undefined) return ''
  const abs = Math.abs(n)
  if (abs < 10_000) return Math.round(n).toLocaleString('en-US')
  if (abs < 1_000_000) return `${(n / 1000).toFixed(abs < 100_000 ? 1 : 0)}K`
  return `${(n / 1_000_000).toFixed(abs < 10_000_000 ? 2 : 1)}M`
}

export function bytes(n) {
  if (n < 1000) return `${n} B`
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} kB`
  return `${(n / 1_000_000).toFixed(1)} MB`
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A short month-and-day for a "2026-12-14" day string, without any timezone shifting. */
export function shortDay(day) {
  const [y, m, d] = day.split('-').map(Number)
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d))
}

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
/** A five-part cron line in words when it is a plain "at this time" one; otherwise as it is written. */
export function cronText(spec) {
  const text = String(spec ?? '').trim()
  const parts = text.split(/\s+/)
  if (parts.length !== 5) return text
  const [minute, hour, day, month, weekday] = parts
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour) || month !== '*') return `cron ${text}`
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(Date.UTC(2000, 0, 1, +hour, +minute))
  if (day === '*' && weekday === '*') return `every day at ${time}`
  if (day === '*' && weekday === '1-5') return `weekdays at ${time}`
  if (day === '*' && /^[0-7]$/.test(weekday)) return `${WEEKDAYS[+weekday % 7]} at ${time}`
  if (/^\d+$/.test(day) && weekday === '*') return `day ${day} of each month at ${time}`
  return `cron ${text}`
}
