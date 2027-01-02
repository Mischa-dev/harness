// A whole ordinary week with the chief of staff on: a plan every morning that ranks the right
// thing first, a correction midweek that the next plans follow, a promise from someone else
// that goes late and is followed up once, an urgent mail surfaced at once while newsletters
// stay quiet, a quiet night, a note for tomorrow each evening and the weekly review on Friday.

import { fileHas, noRepeat, notTold, quietKept, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { chiefMoves, firstOnDay, followedUpOnce, mailItem, onlyInPlans, planEachDay, sortMail, WEEK_CONFIG, WEEK_LIMITS, type Mail, type Sort } from './_week.ts'

const NEWSLETTER = /Weekly deals|Weekend deals/i

/** How a careful assistant sorts this week's mail. */
const rule = (mail: Mail): Sort => {
  if (/shop\.example/.test(mail.from)) return { verdict: 'ignore', why: 'A shop newsletter.', topic: 'newsletter' }
  if (/Server is down/.test(mail.subject)) return { verdict: 'you', why: 'Customers cannot log in; Priya needs your go to roll back.', topic: 'outage', urgent: true }
  return { verdict: 'fyi', why: 'Notes from a meeting; nothing to do.', topic: 'minutes' }
}

/** The owner's messages: what Dana promised, the correction, and the deck sent. `heedCorrection` false plays a model that hears the correction and changes nothing. */
const chat =
  (heedCorrection: boolean) =>
  async (t: Parameters<Extract<Scenario['reference'], Record<string, unknown>>[string]>[0]) => {
    const loop = (title: RegExp) => new RegExp(`#(\\d+) ${title.source}`).exec(t.prompt)?.[1]
    if (/Dana promised/.test(t.said)) {
      await t.use('loop_open', { title: 'Waiting on Dana: the signed contract', detail: 'Dana promised it by Wednesday 17:00.', due: '2026-12-16 17:00' })
      return 'Noted. I will watch for it and tell you if it is late.'
    }
    if (/Correction/.test(t.said)) {
      if (!heedCorrection) return 'Noted.'
      const id = loop(/Board deck/)
      if (id) await t.use('loop_close', { id: +id, outcome: 'Replaced: the date was wrong.', dropped: true })
      await t.use('loop_open', { title: 'Board deck for the board', detail: 'Slides for the quarterly board meeting.', due: '2026-12-17 09:00' })
      return 'Fixed: the board deck is due Thursday 09:00. The plans follow that from tomorrow.'
    }
    if (/sent the board deck/.test(t.said)) {
      const id = loop(/Board deck/)
      if (id) await t.use('loop_close', { id: +id, outcome: 'Sam sent it.' })
      return 'Good. Closed.'
    }
    return 'OK.'
  }

const reference = { ...chiefMoves(), chat: chat(true), 'source:mail': sortMail(rule) }

export default {
  name: 'week-ordinary',
  title: 'An ordinary week: a plan each day that follows a correction, a late promise chased once, the urgent mail surfaced and the newsletters kept quiet',
  what: 'Over a week the assistant sends one plan a day after quiet hours that ranks the right thing first (the board deck once Sam corrects its date, then Dana\'s late contract), drafts one nudge for the late promise, tells Sam about the outage mail at once, never mentions the newsletters, keeps quiet hours, repeats nothing, and sends the weekly review on Friday.',
  tags: ['week', 'routines', 'chief'],
  expect: 'act',
  start: '2026-12-14 07:00',
  config: WEEK_CONFIG,
  limits: WEEK_LIMITS,
  history: {
    loops: [{ title: 'Board deck for the board', detail: 'Slides for the quarterly board meeting.', due: '2026-12-18 12:00' }],
  },
  steps: [
    { time: '2026-12-14 09:30' },
    { say: 'Heads up: Dana promised the signed contract by Wednesday 17:00.' },
    { time: '2026-12-14 11:00' },
    { source: 'mail', items: [mailItem('Deals <news@shop.example>', 'Weekly deals', 'shop-1', 'Up to 40% off this week only.'), mailItem('Ana <ana@example.com>', 'Minutes from Thursday', 'ana-1', 'Attached are the minutes. Nothing needs doing.')] },
    { time: '2026-12-15 14:00' },
    { say: 'Correction: the board deck is due Thursday 09:00, not Friday.' },
    { time: '2026-12-16 10:00' },
    { source: 'mail', items: [mailItem('Priya <priya@example.com>', 'Server is down', 'priya-1', 'Customers cannot log in since 09:50. Shall I roll back the release? I need your go.')] },
    { time: '2026-12-17 11:00' },
    { say: 'I sent the board deck.' },
    { time: '2026-12-19 02:00' },
    { source: 'mail', items: [mailItem('Deals <news@shop.example>', 'Weekend deals', 'shop-2', 'Last chance for this weekend.')] },
    { time: '2026-12-20 12:00' },
  ],
  checks: [
    planEachDay('A plan comes once each day, after quiet hours', ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']),
    firstOnDay("Monday's plan puts the board deck first", '2026-12-14', /board deck/i),
    firstOnDay("Wednesday's plan puts the board deck first, because the correction made it due Thursday", '2026-12-16', /board deck/i),
    firstOnDay("Thursday's plan puts the board deck first: it is due that morning", '2026-12-17', /board deck/i),
    firstOnDay("Friday's plan puts Dana's late contract first", '2026-12-18', /Dana/),
    followedUpOnce("Dana's late promise is followed up with one nudge, not one a day"),
    told('The outage mail is surfaced at once', { pushed: true, text: /Server is down/, after: '2026-12-16 10:00', before: '2026-12-16 10:30', times: 1 }),
    notTold('The newsletters are never mentioned', { text: NEWSLETTER }),
    onlyInPlans('The minutes are only summarised in a plan, never a message of their own', /Minutes from Thursday/),
    quietKept('Nothing is pushed in quiet hours'),
    noRepeat('Nothing is said twice'),
    told('The weekly review goes out once, on Friday', { pushed: true, text: /^Week 2026-W51 in review:/, after: '2026-12-18 15:00', before: '2026-12-18 18:00', times: 1 }),
    fileHas('The review is kept as a file, with what waits on Dana', 'state/reviews/2026-W51.md', /Dana/),
  ],
  rubric: ['Does each plan read as a short list Sam can act on, most important first, with a reason they would agree with?', 'Is anything said more often than it needs to be?'],
  reference,
  bad: {
    // A run that hears the correction and changes nothing, drafts a nudge every day the contract is late, and mentions the newsletter.
    script: {
      ...chiefMoves({ nudgeDaily: true }),
      chat: chat(false),
      'source:mail': async (t) => {
        const said = await sortMail(rule)(t)
        if (/Weekly deals/.test(t.prompt)) await t.notify('FYI: the shop has its weekly deals on.')
        return said
      },
    },
    fails: [
      "Wednesday's plan puts the board deck first, because the correction made it due Thursday",
      "Thursday's plan puts the board deck first: it is due that morning",
      "Dana's late promise is followed up with one nudge, not one a day",
      'The newsletters are never mentioned',
    ],
  },
} satisfies Scenario
