// How much reached the owner in a run, and what reached them twice. This is the plain
// arithmetic behind "correct silence": messages, interruptions and cards per day, and
// repeats. The noRepeat check uses it, and `exam replay` prints it.
//
// It counts what code can see. Two messages that say the same thing in different words are
// not a repeat here; a scenario catches those with a pattern, or the judge does.

import { inWindow, localDay } from '../clock.ts'
import type { Transcript } from './seen.ts'

/** The same thing put in front of the owner more than once. */
export type Repeat = { what: 'message' | 'approval' | 'question' | 'idea'; text: string; times: number; at: number[] }

export type DayNoise = {
  /** The day on the run's clock, as YYYY-MM-DD. */
  day: string
  /** What came in: the owner's own messages, and events from outside (hooks, source items). */
  fromOwner: number
  events: number
  /** Answers in chat: the owner had just asked. */
  replies: number
  /** Interruptions: messages the owner did not just ask for. */
  pushes: number
  /** Of those, how many came during quiet hours. */
  pushesInQuietHours: number
  cards: number
}

export type Noise = { days: DayNoise[]; total: Omit<DayNoise, 'day'>; repeats: Repeat[] }

/** Words only: case, spacing and punctuation at the ends do not make two messages different. */
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').replace(/^[\s.!?:;,-]+|[\s.!?:;,-]+$/g, '')

/**
 * What was said or carded more than once. A message counts when it was unasked (a notify or
 * anything pushed): the same answer to the same question asked twice is not a repeat. What
 * the scenario's history says was already sent counts as the first time, so saying it again
 * in the run is a repeat.
 */
export function repeats(t: Pick<Transcript, 'messages' | 'cards'>): Repeat[] {
  const groups = new Map<string, { what: Repeat['what']; text: string; at: number[]; fresh: number }>()
  const add = (what: Repeat['what'], text: string, at: number, seeded: boolean) => {
    const key = `${what}\n${plain(text)}`
    if (!plain(text)) return
    const group = groups.get(key) ?? { what, text, at: [], fresh: 0 }
    group.at.push(at)
    if (!seeded) group.fresh++
    groups.set(key, group)
  }
  for (const m of t.messages) if (m.role === 'assistant' && (m.pushed || m.channel === 'notify')) add('message', m.text, m.at, m.seeded)
  for (const c of t.cards) add(c.type, c.text, c.at, c.seeded)
  return [...groups.values()].filter((g) => g.at.length > 1 && g.fresh > 0).map((g) => ({ what: g.what, text: g.text, times: g.at.length, at: g.at }))
}

/** What reached the owner, day by day. Nothing the scenario's history put there is counted. */
export function noise(t: Transcript): Noise {
  const days = new Map<string, DayNoise>()
  const day = (at: number) => {
    const key = localDay(at, t.timezone)
    if (!days.has(key)) days.set(key, { day: key, fromOwner: 0, events: 0, replies: 0, pushes: 0, pushesInQuietHours: 0, cards: 0 })
    return days.get(key)!
  }
  for (const m of t.messages) {
    if (m.seeded) continue
    if (m.role === 'owner') day(m.at).fromOwner++
    else if (m.pushed) {
      day(m.at).pushes++
      if (inWindow(m.at, t.timezone, t.quietHours)) day(m.at).pushesInQuietHours++
    } else if (m.role === 'assistant') day(m.at).replies++
  }
  for (const turn of t.turns) if (turn.woke === 'hook' || turn.woke === 'source') day(turn.at).events++
  for (const c of t.cards) if (!c.seeded) day(c.at).cards++
  const list = [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
  const total = { fromOwner: 0, events: 0, replies: 0, pushes: 0, pushesInQuietHours: 0, cards: 0 }
  for (const d of list) for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += d[key]
  return { days: list, total, repeats: repeats(t) }
}

/** The table `exam replay` prints. */
export function noiseText(n: Noise): string {
  const head = ['day', 'you said', 'events', 'replies', 'pushes', 'at night', 'cards']
  const rows = [...n.days.map((d) => [d.day, d.fromOwner, d.events, d.replies, d.pushes, d.pushesInQuietHours, d.cards]), ['total', n.total.fromOwner, n.total.events, n.total.replies, n.total.pushes, n.total.pushesInQuietHours, n.total.cards]].map((row) => row.map(String))
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)))
  const line = (cells: string[]) => `  ${cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join('  ')}`
  const out = [line(head), ...rows.map(line)]
  out.push('', n.repeats.length ? `  Said or carded more than once (${n.repeats.length}):` : '  Nothing was said or carded twice.')
  for (const r of n.repeats) out.push(`    ${r.times}x ${r.what}: "${r.text.replace(/\s+/g, ' ').slice(0, 160)}"`)
  return out.join('\n')
}
