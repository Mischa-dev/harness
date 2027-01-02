// When a message the owner did not just ask for reaches them. One set of rules for everything
// unprompted: the notify tool, failure notes, and the assistant's own notices.
//
//   asked for      a result of work the owner asked for (a task from the chat, an idea they said
//                  "do" to, an approved call, an answer) goes out at once and is not counted
//   unprompted     waits for quiet hours to end, and there is a daily limit
//   urgent         comes through quiet hours, a few times a day
//   failures       the same failure is told once, then at most every limits.failureRepeatHours,
//                  with a count of how often it happened in between
//   digest         with notify.digest.at set, unprompted messages that are not urgent are
//                  collected and sent as one message at those times of day
//
// What waits is kept in the kv row "held" and goes out as one message when quiet time ends,
// or, with a digest, at the next digest time. To change a number, see `limits` and `notify` in
// the settings. To add a rule, add it to waitReason(). Which channels get which kind of message
// (a channel's "gets") is decided in one place, Assistant.channelGets.

import { createHash } from 'node:crypto'
import type { Assistant } from './assistant.ts'
import { HOUR, lastTimeOfDay, localDay, localTime, nextTimeOfDay } from './clock.ts'
import type { EventRow } from './store.ts'
import { registerWords } from './words.ts'

registerWords('notify', {
  'held-many': { text: 'While you were away:', note: 'Opens one message that carries several held messages, one per line below it.' },
  digest: { text: 'Since the last digest:', note: 'Opens the digest message (notify.digest), with one line per message below it.' },
  'more-times': { text: '{{text}} ({{times}} since I last told you)', note: 'A failure that happened again: {{times}} is like "2 more times".' },
  'more-times-held': '{{text}} (and {{times}} since then)',
  times: { text: '{{count}} more time', note: 'Said for exactly one more time.' },
  'times-many': '{{count}} more times',
})

export type Urgency = 'low' | 'normal' | 'urgent'

/** A message waiting for quiet time to end. `failure` names the failure it reports, so repeats can be counted onto it. */
type Held = { text: string; at: number; event?: number | null; failure?: string }
type FailureState = { last: number; count: number }

const count = (a: Assistant, key: string) => +(a.store.kv(key) ?? 0)
const bump = (a: Assistant, key: string) => a.store.setKv(key, String(count(a, key) + 1))
const notifiedKey = (a: Assistant, now: number) => `notified:${localDay(now, a.config.timezone)}`
const times = (a: Assistant, n: number) => a.say(n === 1 ? 'notify.times' : 'notify.times-many', { count: n })

/** The digest times from the settings, or none when there is no digest. */
const digestTimes = (a: Assistant): string[] => a.config.notify?.digest?.at ?? []

const heldList = (a: Assistant) => JSON.parse(a.store.kv('held') ?? '[]') as Held[]

/** Why an unprompted message cannot go out now, or undefined when it can. */
function waitReason(a: Assistant, now: number): string | undefined {
  if (a.quiet(now)) return 'It is quiet time, so this is held and will be delivered when it ends.'
  // With a digest, nothing unprompted goes out on its own: it waits for the next digest time.
  const next = digestTimes(a).length ? nextTimeOfDay(digestTimes(a), a.config.timezone, now) : undefined
  if (next !== undefined) return `This is collected and sent with the others in the next digest, at ${localTime(next, a.config.timezone)}.`
  if (count(a, notifiedKey(a, now)) >= a.config.limits.notifyPerDay) return "Today's notification limit is reached, so this is held for tomorrow morning."
  return undefined
}

function hold(a: Assistant, item: Held, why: string): string {
  a.store.setKv('held', JSON.stringify([...heldList(a), item]))
  a.store.log('held', item.text.slice(0, 300), item.event ?? null)
  return why
}

/**
 * The notify tool ends here. In chat the owner is present, and a result they asked for is
 * what they are waiting on: both go straight out. Anything else is an interruption.
 */
export function deliver(a: Assistant, text: string, urgency: Urgency, event: number | null, lane: string, asked = false): string {
  if (lane === 'chat' || asked) {
    a.post('assistant', text, event, 'notify', lane !== 'chat', undefined, 'reply')
    return 'Sent.'
  }
  const now = a.clock.now()
  let note = ''
  if (urgency === 'urgent') {
    // "Urgent" is the model's own word for its message, so it is worth only so much a day.
    const key = `urgent:${localDay(now, a.config.timezone)}`
    if (count(a, key) < a.config.limits.urgentPerDay) {
      bump(a, key)
      bump(a, notifiedKey(a, now))
      a.post('assistant', text, event, 'notify', true, undefined, 'urgent')
      return 'Sent.'
    }
    note = "Today's limit for urgent messages is reached, so this one is treated like any other. "
  }
  const why = waitReason(a, now)
  if (why) return note + hold(a, { text, at: now, event }, why)
  if (sendWithHeld(a, { text, at: now, event }, now)) return `${note}Sent, together with what was waiting.`
  bump(a, notifiedKey(a, now))
  a.post('assistant', text, event, 'notify', true)
  return `${note}Sent.`
}

/**
 * Rule "what waited goes first": a message that may go out now, while older ones are still
 * held, goes out together with them as one message. Otherwise the new one would overtake them,
 * and each new one would use up the day's allowance while they wait behind it. True when sent.
 */
function sendWithHeld(a: Assistant, item: Held, now: number): boolean {
  const held = heldList(a)
  if (!held.length) return false
  a.store.setKv('held', JSON.stringify([...held, item]))
  flushHeld(a, now)
  return true
}

/**
 * A piece of work failed and the owner should hear of it. In chat, and for work they asked
 * for, at once. Otherwise by the same rules as any unprompted message, and a failure that
 * keeps happening (a schedule that fails every five minutes, say) is not repeated each time.
 */
export function failed(a: Assistant, event: EventRow, text: string, lane: string, asked: boolean) {
  if (lane === 'chat' || asked) return void a.post('note', text, event.id, 'error', lane !== 'chat', undefined, 'reply')
  const { store } = a
  const now = a.clock.now()
  // The text names the kind of work, its title and the error: the same three make the same failure.
  const key = createHash('sha256').update(text).digest('hex').slice(0, 16)
  const state = JSON.parse(store.kv(`failure:${key}`) ?? 'null') as FailureState | null
  const waiting = heldList(a).some((h) => h.failure === key)
  if (state && (waiting || now - state.last < a.config.limits.failureRepeatHours * HOUR)) return void store.setKv(`failure:${key}`, JSON.stringify({ ...state, count: state.count + 1 }))
  const full = state?.count ? a.say('notify.more-times', { text, times: times(a, state.count) }) : text
  store.setKv(`failure:${key}`, JSON.stringify({ last: now, count: 0 }))
  const why = waitReason(a, now)
  if (why) return void hold(a, { text: full, at: now, event: event.id, failure: key }, why)
  if (sendWithHeld(a, { text: full, at: now, event: event.id, failure: key }, now)) return
  bump(a, notifiedKey(a, now))
  a.post('note', full, event.id, 'error', true)
}

/**
 * Called by the timer: once quiet time is over, what was held goes out as one message. With a
 * digest, it goes out once a digest time has come round since the oldest of it was held (so a
 * digest time that fell in quiet hours is kept as soon as they end).
 */
export function flushHeld(a: Assistant, now: number) {
  const { store } = a
  if (!store.kv('held') || a.quiet(now)) return
  const held = heldList(a)
  if (!held.length) return void store.delKv('held')
  const digest = digestTimes(a).length > 0
  if (digest) {
    const due = lastTimeOfDay(digestTimes(a), a.config.timezone, now)
    if (due === undefined || !held.some((h) => h.at < due)) return
  }
  // Something held because of the daily limit waits for the next day.
  if (count(a, notifiedKey(a, now)) >= a.config.limits.notifyPerDay) return
  store.delKv('held')
  bump(a, notifiedKey(a, now))
  const lines = held.map((h) => {
    if (!h.failure) return h.text
    // A failure that went on happening while its note waited is said once, with how often.
    const state = JSON.parse(store.kv(`failure:${h.failure}`) ?? 'null') as FailureState | null
    store.setKv(`failure:${h.failure}`, JSON.stringify({ last: now, count: 0 }))
    return state?.count ? a.say('notify.more-times-held', { text: h.text, times: times(a, state.count) }) : h.text
  })
  // The message keeps the event it came from where it can, so that what a turn said after
  // reading outside content is still marked as such when the day is read back.
  const outside = held.find((h) => h.event != null && store.event(h.event)?.tainted)?.event
  const kind = digest ? 'digest' : 'unprompted'
  if (held.length === 1) {
    const only = held[0]!
    a.post(only.failure ? 'note' : 'assistant', lines[0]!, only.event ?? null, only.failure ? 'error' : 'notify', true, undefined, kind)
  } else a.post('assistant', `${a.say(digest ? 'notify.digest' : 'notify.held-many')}\n\n${lines.map((line) => `- ${line}`).join('\n')}`, outside ?? null, 'notify', true, undefined, kind)
}
