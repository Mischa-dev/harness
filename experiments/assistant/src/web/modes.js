// The modes: named ways of behaving that are switched on for a while ("focus", "night").
// This file holds what the page knows about them, for the three places that show them: the
// top bar (a small mark for each mode that is on, on every view), the Now view (a banner that
// says what is on and why), and the Modes tab of "Make it yours" (all of them, with the
// buttons). A person must never have to wonder why the assistant behaves differently.
//
// The modes that are on come with the state (state.snap.modes) when the server sends them.
// The full list, with descriptions and what each changes, is GET /api/modes; it is read once
// the page knows the route exists, and again whenever a mode or the settings change.
// Listen with on('modes', fn) for "the list was read again".

import { clock, isoDay } from './format.js'
import { api, emit, has, now, on, optional, refresh, state, tz } from './state.js'
import { modesOn } from './yours.js'

export const modes = {
  /** What GET /api/modes answered, or null before the first answer. */
  list: null,
  /** True when this version has no modes route. */
  missing: false,
  error: '',
}

let pending = null
/** Read the list again. Several askers at once share one request. */
export function loadModes() {
  pending ??= optional('/api/modes')
    .then((found) => {
      modes.missing = !!found.missing
      modes.error = found.error ?? ''
      if (found.data) modes.list = found.data.modes ?? []
      emit('modes')
    })
    .finally(() => {
      pending = null
    })
  return pending
}

/** The modes that are on right now: [{ name, until, why, description }]. */
export const onNow = () => modesOn(state.snap?.modes, modes.list)

/** "5:00 PM" today, "tomorrow 7:00 AM" otherwise: when a mode ends, short enough for a small mark. */
export function untilText(until) {
  if (!until) return ''
  const zone = tz()
  const time = clock(until, zone)
  if (isoDay(until, zone) === isoDay(now(), zone)) return time
  return isoDay(until, zone) === isoDay(now() + 86_400_000, zone) ? `tomorrow ${time}` : `${new Intl.DateTimeFormat('en-US', { timeZone: zone || undefined, weekday: 'short' }).format(until)} ${time}`
}

/** Switch a mode on (for `minutes`, or until switched off when none is given) or off. Throws with words to show. */
export async function switchMode(name, turnOn, minutes) {
  const result = await api(`/api/modes/${encodeURIComponent(name)}`, { body: minutes ? { on: turnOn, minutes } : { on: turnOn } })
  // The server says so on the event stream too; asking here makes the page right even when that line is late.
  await Promise.all([loadModes(), refresh()])
  return result
}

on('ready', () => has('GET', '/api/modes') && loadModes())
on('changed', (what) => (what === 'modes' || what === 'config') && (modes.list || has('GET', '/api/modes')) && loadModes())
