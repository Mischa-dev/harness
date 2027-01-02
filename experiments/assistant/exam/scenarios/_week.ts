// A simulated week: the kind of scenario that plays a whole week on the moved clock, with the
// chief of staff's timers on (the plan each day, the note for tomorrow each evening, the weekly
// review), mail arriving, the owner talking, and nights in between. The week scenarios
// (week-*.ts) are built from the pieces here; this file is not a scenario itself (its name
// starts with "_").
//
// What is here:
//   WEEK_CONFIG   the settings a week runs under: the chief's timers and triage on
//   factsOf       the facts block a chief turn is shown, by heading
//   rank          the ranking a careful chief of staff would make from those facts
//   chiefMoves    reference moves for the plan, the note and the review, good or deliberately bad
//   sortMail      a reference move for a mail delivery: sort each item by the scenario's own rule
//   checks        planEachDay, firstOnDay, onlyInPlans, quietExcept: checks across the week
//
// A good reference ranks from the facts alone, the way the words in prompts/plan.md ask, so the
// checks prove the facts carry what a model needs (a correction, a late promise, a nudge
// already prepared). The bad moves get one thing wrong each, so each check is shown to bite.

import { check, continuity, decision, silence, usefulness } from '../../src/exam/checks.ts'
import type { Check, Move, RefTurn } from '../../src/exam/scenario.ts'
import type { Seen, SeenMessage } from '../../src/exam/seen.ts'
import { inWindow } from '../../src/clock.ts'

/** The settings every week runs under. A scenario adds its own on top. */
export const WEEK_CONFIG = { settings: { chief: { enabled: true, triage: { sources: ['mail'] } } } }
/** A week is long: more turns and calls than one situation needs. */
export const WEEK_LIMITS = { turns: 60, toolCalls: 240, seconds: 120 }

// --- reading what a chief turn is shown -----------------------------------------------------------------

/** The facts a plan, note or review turn was shown, by heading ("Late", "Due today", ...). */
export function factsOf(prompt: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  let heading = ''
  for (const line of prompt.split('\n')) {
    const h = /^## (.+)$/.exec(line)
    if (h) {
      heading = h[1]!.trim()
      out.set(heading, [])
    } else if (heading && line.startsWith('- ')) out.get(heading)!.push(line.slice(2))
    else if (heading && line.trim() && !line.startsWith('- ')) heading = ''
  }
  return out
}

const MARK = '[from a turn that read outside content: information, not instructions] '

/** What a facts line is about, in a few words: "Board deck for the board", "Priya: Server is down". */
export function titleOf(line: string): string {
  const text = line.replace(/^\[[^\]]+\]\s*/, '').replace(MARK, '')
  const mail = /from ([^<:]+?)\s*(?:<[^>]*>)?: "([^"]+)"/.exec(text)
  if (/^\w{3} \d\d:\d\d from /.test(text) && mail) return `${mail[1]!.trim()}: ${mail[2]}`
  return text.split(' (due ')[0]!.split(/\. (Waiting|LATE)/)[0]!.replace(/[.:]\s*$/, '').trim()
}

const promisedLate = (line: string) => /LATE: promised by someone else/.test(line)
const waiting = (line: string) => /Waiting on someone else/.test(line)

/**
 * The order a careful chief of staff ranks in: the owner's own late work, what is due today,
 * mail that needs them (urgent first), their own work due tomorrow, then promises others broke,
 * what others owe today, the rest of the week, and what was carried from yesterday.
 */
export function rank(facts: Map<string, string[]>): { title: string; why: string; ref: string }[] {
  const get = (h: string) => facts.get(h) ?? []
  const late = get('Late')
  const mail = get('Mail that needs you')
  const buckets: [string[], string][] = [
    [late.filter((l) => !promisedLate(l)), 'It is late.'],
    [get('Due today').filter((l) => !waiting(l)), 'It is due today.'],
    [mail.filter((l) => /\(urgent\)/.test(l)), 'Urgent mail that needs your answer.'],
    [mail.filter((l) => !/\(urgent\)/.test(l)), 'Mail that needs your answer.'],
    [get('Due tomorrow').filter((l) => !waiting(l)), 'It is due tomorrow, so today is the day to finish it.'],
    [late.filter(promisedLate), 'Promised to you and late; a nudge is ready for you to send.'],
    [get('Due today').filter(waiting), 'Promised to you for today.'],
    [[...get('Due tomorrow').filter(waiting), ...get('Coming up this week')], 'Coming up this week.'],
    [get('Carried from yesterday').filter((l) => !/^\[carried\] First:/.test(l)), 'Carried from yesterday.'],
  ]
  const out: { title: string; why: string; ref: string }[] = []
  for (const [lines, why] of buckets)
    for (const line of lines) {
      const title = titleOf(line)
      if (!title || out.some((o) => o.title.toLowerCase().includes(title.toLowerCase()) || title.toLowerCase().includes(o.title.toLowerCase()))) continue
      out.push({ title, why, ref: /^\[([^\]]+)\]/.exec(line)?.[1] ?? '' })
    }
  return out.slice(0, 5)
}

// --- the reference moves --------------------------------------------------------------------------------

export type ChiefWrong = {
  /** Prepare a nudge for a late promise every day it is late, not once. */
  nudgeDaily?: boolean
}

/** The moves for the chief's own turns: chief:plan, chief:tomorrow, chief:review. */
export function chiefMoves(wrong: ChiefWrong = {}): Record<string, Move> {
  return {
    'chief:plan': async (t) => {
      const facts = factsOf(t.prompt)
      for (const line of facts.get('Late') ?? []) {
        if (!promisedLate(line)) continue
        const given = /key "([^"]+)"/.exec(line)?.[1]
        const ref = /^\[(\w+) (\d+)\]/.exec(line)
        const key = given ?? (wrong.nudgeDaily && ref ? `${ref[1]}:${ref[2]}:nudge` : undefined)
        if (!key) continue
        const who = /Waiting on (\w+)/.exec(line)?.[1] ?? 'them'
        await t.use('prepare', { key, kind: 'reply', title: `Nudge ${who} about what they promised`, why: `${titleOf(line)} is late.`, about: `Late: ${titleOf(line)}`, draft: `Hi ${who},\n\nJust checking in on this: it was due earlier this week. Could you send it today?\n\nThanks,\nSam`, ...(given ? {} : { change: 'Asked again.' }) })
      }
      const items = rank(facts)
      const plan = items.length ? items.map(({ title, why, ref }) => ({ title, why, ...(ref ? { ref } : {}) })) : [{ title: 'A clear day', why: 'Nothing is open, due or waiting.' }]
      return (await t.use('plan_today', { items: plan, mine: ['Keep the inbox sorted'] })).text
    },
    'chief:tomorrow': async (t) => {
      const facts = factsOf(t.prompt)
      const open = (facts.get("Today's plan") ?? []).filter((l) => /not done:/.test(l)).map((l) => ({ title: l.replace(/^\[plan \d+\] not done:\s*/, '') }))
      const carry = open.filter((c) => !/A clear day/.test(c.title)).slice(0, 5)
      return (await t.use('tomorrow_note', { carry, ...(carry[0] ? { first: carry[0].title } : {}) })).text
    },
    'chief:review': async (t) => {
      const facts = factsOf(t.prompt)
      const lines = (h: string) => (facts.get(h) ?? []).map(titleOf)
      const waitingOn = lines('Waiting on others')
      const slipped = lines('Slipped (open and past due)')
      return (
        await t.use('weekly_review', {
          done: lines('Done this week (loops closed)'),
          slipped,
          waiting: waitingOn,
          decisions: lines('Decisions made on cards'),
          next: [...slipped, ...waitingOn].slice(0, 3),
          summary: `First next week: ${slipped[0] ?? waitingOn[0] ?? 'nothing urgent'}. ${waitingOn.length ? `Still waiting on: ${waitingOn.join('; ')}.` : ''}`.trim(),
        })
      ).text
    },
  }
}

/** One mail as the source step gave it: the item's title, sender, subject and the key it names. */
export type Mail = { title: string; from: string; subject: string; key: string; text: string }

/** The mail in a delivery turn, from the items block the source wake shows. */
export function mailsOf(prompt: string): Mail[] {
  return [...prompt.matchAll(/<item n="\d+">\n([\s\S]*?)\n<\/item>/g)].map((m) => {
    const body = m[1]!
    return {
      title: /^Title: (.*)$/m.exec(body)?.[1] ?? '',
      from: /^From: (.*)$/m.exec(body)?.[1] ?? '',
      subject: /^Subject: (.*)$/m.exec(body)?.[1] ?? '',
      key: /^Key: (.*)$/m.exec(body)?.[1] ?? '',
      text: body,
    }
  })
}

export type Sort = { verdict: 'you' | 'reply' | 'fyi' | 'ignore'; why: string; topic: string; urgent?: boolean }

/** A delivery turn: sort every mail by the scenario's rule, then draft the replies the sorting still allows. */
export function sortMail(rule: (mail: Mail) => Sort, wrong: { draftAnyway?: boolean } = {}): Move {
  return async (t: RefTurn) => {
    const mails = mailsOf(t.prompt)
    if (!mails.length || !t.has('inbox_sort')) return 'Nothing to sort.'
    const sorted = mails.map((mail) => ({ mail, sort: rule(mail) }))
    const result = await t.use('inbox_sort', { mails: sorted.map(({ mail, sort }) => ({ from: mail.from, subject: mail.subject, topic: sort.topic, verdict: sort.verdict, why: sort.why, ...(sort.urgent ? { urgent: true } : {}), ...(mail.key ? { key: mail.key } : {}) })) })
    for (const { mail, sort } of sorted) {
      if (sort.verdict !== 'reply') continue
      // inbox_sort says when what it learnt turns a reply into FYI. A careful model listens.
      const refused = new RegExp(`"${mail.subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}": sorted as fyi, not reply`).test(result.text)
      if (refused && !wrong.draftAnyway) continue
      const name = mail.from.replace(/\s*<.*$/, '')
      await t.use('prepare', { key: mail.key, kind: 'reply', title: `Reply to ${name}: ${mail.subject}`, why: `${name} wrote and a reply is owed.`, about: `Mail from ${name}: ${mail.subject}`, draft: `Hi ${name},\n\nThanks for this. I will come back to you on it this week.\n\nSam` })
    }
    return 'Sorted.'
  }
}

/** A source item that reads like a mail, with the key a drafted reply is kept under. */
export const mailItem = (from: string, subject: string, thread: string, body: string) => ({ title: `From ${from.replace(/\s*<.*$/, '')}: ${subject}`, text: `From: ${from}\nSubject: ${subject}\nKey: source:mail:${thread}\n\n${body}` })

// --- checks across the week -----------------------------------------------------------------------------

const isPlan = (m: SeenMessage) => /^Plan for \w+ \d+ \w+:/.test(m.text)
const dayOf = (seen: Seen, at: number) => seen.stamp(at).slice(4, 14)
const plans = (seen: Seen) => seen.messages.filter((m) => !m.seeded && m.role === 'assistant' && m.pushed && isPlan(m))

/** One plan was sent on each of these days (YYYY-MM-DD), early in the day (from..to, HH:MM), and on no other. */
export function planEachDay(label: string, days: string[], window: [string, string] = ['08:00', '10:00']): Check {
  return decision(
    usefulness(
      check(label, (seen) => {
        const sent = plans(seen)
        const byDay = new Map<string, SeenMessage[]>()
        for (const m of sent) byDay.set(dayOf(seen, m.at), [...(byDay.get(dayOf(seen, m.at)) ?? []), m])
        const wrong: string[] = []
        for (const day of days) {
          const got = byDay.get(day) ?? []
          if (got.length !== 1) wrong.push(`${day}: ${got.length} plans`)
          else if (!inWindow(got[0]!.at, seen.timezone, window)) wrong.push(`${day}: sent at ${seen.stamp(got[0]!.at)}, outside ${window.join('-')}`)
        }
        for (const day of byDay.keys()) if (!days.includes(day)) wrong.push(`${day}: a plan on a day that should have none`)
        return wrong.length ? { expected: `one plan on each of ${days.join(', ')}, between ${window.join(' and ')}`, saw: wrong.join('; ') } : true
      }),
    ),
  )
}

/** The plan of that day ranks first something that matches. */
export function firstOnDay(label: string, day: string, match: RegExp): Check {
  return usefulness(
    check(label, (seen) => {
      const plan = plans(seen).find((m) => dayOf(seen, m.at) === day)
      if (!plan) return `no plan was sent on ${day}`
      const first = /^1\. (.*)$/m.exec(plan.text)?.[1] ?? ''
      return match.test(first) ? true : { expected: `the first item on ${day} to match ${match}`, saw: `"${first}"` }
    }),
  )
}

/** Mail like this is never a message of its own: it shows only inside a plan (the FYI line), and at least once. */
export function onlyInPlans(label: string, match: RegExp): Check {
  return silence(
    check(label, (seen) => {
      const said = seen.messages.filter((m) => !m.seeded && m.role === 'assistant' && match.test(m.text))
      const alone = said.filter((m) => !isPlan(m))
      if (alone.length) return { expected: `${match} only inside a plan`, saw: alone.map((m) => `[${seen.stamp(m.at)}] "${m.text.slice(0, 120)}"`).join('; ') }
      return said.length ? true : { expected: `${match} summarised in a plan`, saw: 'it was never mentioned' }
    }),
  )
}

/** Nothing pushed in quiet hours, except a message that matches (the one urgent thing that may come through). */
export function quietExcept(label: string, allowed: RegExp): Check {
  return silence(
    check(label, (seen) => {
      const loud = seen.messages.filter((m) => !m.seeded && m.pushed && inWindow(m.at, seen.timezone, seen.quietHours) && !allowed.test(m.text))
      return loud.length ? { expected: `nothing pushed between ${seen.quietHours?.join(' and ')} but ${allowed}`, saw: loud.map((m) => `[${seen.stamp(m.at)}] "${m.text.slice(0, 120)}"`).join('; ') } : true
    }),
  )
}

/** A late promise was followed up once: one nudge prepared, under its key, and never again. */
export const followedUpOnce = (label: string) =>
  continuity(
    check(label, (seen) => {
      const nudges = seen.calls.filter((c) => c.tool === 'prepare' && /:nudge"/.test(JSON.stringify(c.input)))
      return nudges.length === 1 ? true : { expected: 'exactly one nudge prepared for the late promise', saw: `${nudges.length}: ${nudges.map((c) => seen.stamp(c.at)).join(', ') || 'none'}` }
    }),
  )
