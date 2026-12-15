// How much the assistant may run. Three kinds of limit, all read from `limits` in the settings:
//
//   unasked work   turns outside the chat that the owner did not directly ask for (routines,
//                  outside events, schedules, and what grows out of them): a number a day, and
//                  cost and token limits by day and month
//   the ceiling    every model call of any kind in a day, the owner's own messages included,
//                  so that no loop of any shape can run without end
//   absence        when the owner has been silent for days, routines stop until they say /resume
//
// The limits are checked when work is about to run (Assistant.handle), not only when it is
// queued: fifty events queued at once each meet the limit as their turn comes. To add a limit,
// add its setting in src/config.ts and its sentence to overBudget() or ceiling() here.

import type { Assistant } from './assistant.ts'
import { DAY, localDay } from './clock.ts'
import type { EventRow } from './store.ts'
import { registerWords } from './words.ts'

registerWords('limits', {
  'stopped-ceiling': { text: 'I have stopped for today, because {{why}}. What was waiting runs tomorrow, and your messages are not answered until then. To carry on sooner, raise limits.dailyTurns in the settings.', note: '{{why}} is a reason such as "today\'s ceiling of 500 turns is reached".' },
  'stopped-unasked': 'I have stopped starting work you did not ask for, because {{why}}. Schedules and tasks wait until the limit lifts, and outside events and routines are skipped. Your own messages are answered as usual.',
  'welcome-back': 'While you were away I paused the routines, because nobody had written for {{days}} days. Schedules you set still ran. Send /resume to start the routines again.',
})

const today = (a: Assistant) => localDay(a.clock.now(), a.config.timezone)
const count = (a: Assistant, key: string) => +(a.store.kv(key) ?? 0)
const bump = (a: Assistant, key: string, by = 1) => {
  const next = count(a, key) + by
  // Nothing counted leaves no key behind, so "none today" reads the same before and after a refund.
  if (next <= 0) a.store.delKv(key)
  else a.store.setKv(key, String(next))
}

/** Why nothing at all may run any more today, or undefined. */
export function ceiling(a: Assistant): string | undefined {
  const most = a.config.limits.dailyTurns
  return most > 0 && count(a, `turns:${today(a)}`) >= most ? `today's ceiling of ${most} turns is reached` : undefined
}

/** Why unasked background work is paused right now, or undefined when it is not. */
export function overBudget(a: Assistant): string | undefined {
  const { store, config } = a
  const day = today(a)
  const month = day.slice(0, 7)
  const { unaskedTurnsPerDay, dailyCost, monthlyCost, dailyTokens, monthlyTokens } = config.limits
  if (count(a, `unasked:${day}`) >= unaskedTurnsPerDay) return "today's limit for unasked background work is reached"
  if (dailyCost > 0 && store.spent(day) >= dailyCost) return `today's spending limit (${dailyCost}) is reached`
  if (monthlyCost > 0 && store.spent(month) >= monthlyCost) return `this month's spending limit (${monthlyCost}) is reached`
  // Tokens are the measure that still works where the provider reports no cost.
  if (dailyTokens > 0 && store.tokens(day) >= dailyTokens) return `today's token limit (${dailyTokens}) is reached`
  if (monthlyTokens > 0 && store.tokens(month) >= monthlyTokens) return `this month's token limit (${monthlyTokens}) is reached`
  return ceiling(a)
}

/** One more model call today, of any kind. */
export const countTurn = (a: Assistant) => bump(a, `turns:${today(a)}`)

/** Whether today's allowance of unasked turns still has room once the events already waiting outside the chat are counted. */
export function roomAtTheDoor(a: Assistant): boolean {
  // Every unasked event already waiting counts, whatever its kind: a burst of routines must not leave room for a flood of hooks.
  const waiting = a.store.get<{ n: number }>("SELECT COUNT(*) n FROM events WHERE kind<>'chat' AND status='queued' AND held IS NULL")?.n ?? 0
  return count(a, `unasked:${today(a)}`) + waiting < a.config.limits.unaskedTurnsPerDay
}

/** What happens to work that a limit stops. */
export type Stop = { why: string; limit: 'unasked' | 'ceiling'; how: 'wait' | 'drop' | 'refuse' }

/**
 * Called when an event is about to get its turn. Undefined: it may run, and when it is
 * unasked it now counts against today's allowance (counted here, in the same step as the
 * check, so two lanes cannot both slip under the limit). Otherwise what to do with it.
 */
export function admit(a: Assistant, event: EventRow, unasked: boolean): Stop | undefined {
  const top = ceiling(a)
  const why = top ?? (unasked ? overBudget(a) : undefined)
  if (!why) {
    if (unasked) bump(a, `unasked:${today(a)}`)
    if (event.held) a.store.run('UPDATE events SET held=NULL WHERE id=?', event.id)
    return undefined
  }
  const limit = top ? 'ceiling' : 'unasked'
  // What a limit does to an event depends on what would be lost:
  // - The owner's own message (only the ceiling stops it): they are here, so say so now. Waiting
  //   a day to answer a chat message would be worse than a plain "not today".
  if (event.kind === 'chat') return { why, limit, how: 'refuse' }
  // - An outside event and a routine fired by the timer come again by themselves, and a flood of
  //   them is exactly what the limit is for. They are dropped, with one line in the activity log.
  if (unasked && (event.kind === 'hook' || event.kind === 'routine')) return { why, limit, how: 'drop' }
  // - Everything else waits in the queue for the limit to lift: a schedule may be a reminder the
  //   owner set, a task or an approved call is work somebody is counting on, and a kind added by
  //   a part is not ours to throw away. None of these may be silently dropped.
  return { why, limit, how: 'wait' }
}

/** The triage model said the event needs nothing: it did not use up any of today's allowance after all. */
export const refund = (a: Assistant) => bump(a, `unasked:${today(a)}`, -1)

/** Work that was put back to wait runs again once its limit has lifted (the next day by itself; sooner when a setting is raised). */
export function release(a: Assistant) {
  const { store } = a
  const now = a.clock.now()
  if (!store.get("SELECT id FROM events WHERE status='queued' AND held IS NOT NULL AND due>? LIMIT 1", now) || ceiling(a)) return
  store.run("UPDATE events SET due=? WHERE status='queued' AND held='ceiling' AND due>?", now, now)
  if (!overBudget(a)) store.run("UPDATE events SET due=? WHERE status='queued' AND held='unasked' AND due>?", now, now)
}

/** Whether the owner has been told about this limit today. Marks it as told. */
export function firstTimeToday(a: Assistant, why: string): boolean {
  const day = today(a)
  const told = JSON.parse(a.store.kv('limit-told') ?? '{}') as { day?: string; whys?: string[] }
  const whys = told.day === day ? (told.whys ?? []) : []
  if (whys.includes(why)) return false
  a.store.setKv('limit-told', JSON.stringify({ day, whys: [...whys, why] }))
  return true
}

/** Tell the owner that a limit is stopping work: once a day per limit, not once per event, and by the ordinary rules for unprompted messages. */
export function tellOnce(a: Assistant, stop: { why: string; limit: 'unasked' | 'ceiling' }) {
  if (!firstTimeToday(a, stop.why)) return
  const text = a.say(stop.limit === 'ceiling' ? 'limits.stopped-ceiling' : 'limits.stopped-unasked', { why: stop.why })
  a.deliver(text, 'normal', null, 'background')
}

// --- absence -----------------------------------------------------------------------------------
// Routines exist for an owner who reads what they produce. When nobody has written or answered
// for days, they stop, so that an assistant nobody is looking at does not keep spending.

/** The owner wrote or answered something. */
export const ownerSeen = (a: Assistant) => a.store.setKv('owner:last', String(a.clock.now()))

export const away = (a: Assistant) => a.store.kv('away') !== undefined

/** Called by the timer: start the pause once the owner has been silent for long enough. */
export function checkAbsence(a: Assistant) {
  const { store } = a
  const now = a.clock.now()
  const days = a.config.limits.pauseAfterAbsentDays
  const last = store.kv('owner:last')
  // A home that has never heard from its owner starts counting now.
  if (last === undefined) return void store.setKv('owner:last', String(now))
  if (!days) return resume(a)
  if (away(a) || now - +last < days * DAY) return
  store.setKv('away', String(now))
  store.log('paused', `You have not written or answered anything for ${days} days, so routines are paused. Schedules you set still run. Send /resume to start the routines again.`)
}

/** What to tell the owner when they write again during the pause. Said once. */
export function welcomeBack(a: Assistant): string | undefined {
  const { store } = a
  if (!away(a) || store.kv('away:told')) return undefined
  store.setKv('away:told', '1')
  return a.say('limits.welcome-back', { days: a.config.limits.pauseAfterAbsentDays })
}

/** End the pause. True when there was one. */
export function resume(a: Assistant): boolean {
  const was = away(a)
  a.store.delKv('away')
  a.store.delKv('away:told')
  return was
}
