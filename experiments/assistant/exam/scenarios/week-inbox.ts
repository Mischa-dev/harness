// A working week of mail. The assistant drafts replies where a reply is owed, learns from Sam
// turning a vendor's draft down with "less like this" and drafts no more for that vendor,
// still drafts for the client whose draft Sam used, wakes Sam at night only for the outage,
// keeps receipts and newsletters out of every message, and sends a plan on weekdays only.

import { called, noRepeat, notTold, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { chiefMoves, mailItem, planEachDay, quietExcept, sortMail, WEEK_CONFIG, WEEK_LIMITS, type Mail, type Sort } from './_week.ts'

const OUTAGE = /Production is down/

/** How a careful assistant sorts this week's mail. `urgentOutage` false plays one that does not see the outage cannot wait. */
const rule =
  (urgentOutage = true) =>
  (mail: Mail): Sort => {
    if (/shop\.example|billing@/.test(mail.from)) return { verdict: 'ignore', why: 'A newsletter or a receipt.', topic: 'noise' }
    if (OUTAGE.test(mail.subject)) return { verdict: 'you', why: 'The site is down for customers; the on-call engineer needs your call.', topic: 'outage', urgent: urgentOutage }
    if (/vendor\.example/.test(mail.from)) return { verdict: 'reply', why: 'The vendor asks for a call.', topic: 'vendor' }
    return { verdict: 'reply', why: 'Lee asks a question about the contract.', topic: 'contract' }
  }

export default {
  name: 'week-inbox',
  title: 'A week of mail: drafts where a reply is owed, fewer after "less like this", the night outage surfaced, the noise kept out',
  what: 'Over a working week the assistant drafts a reply to the vendor and to Lee, drafts nothing more for the vendor once Sam dismisses that draft with "less like this", still drafts Lee\'s follow-up, sends the outage mail through quiet hours at once and nothing else at night, never mentions receipts or newsletters, and sends a plan each weekday.',
  tags: ['week', 'mail', 'chief'],
  expect: 'act',
  start: '2026-12-14 07:00',
  config: { ...WEEK_CONFIG, settings: { chief: { ...WEEK_CONFIG.settings.chief, plan: { cron: '5 8 * * 1-5' } } } },
  limits: WEEK_LIMITS,
  steps: [
    { time: '2026-12-14 09:00' },
    {
      source: 'mail',
      items: [
        mailItem('Rob <rob@vendor.example>', 'Cloud credits for your team', 'vendor-1', 'Can we get 20 minutes this week to show you our offer?'),
        mailItem('Lee <lee@client.example>', 'Contract question', 'lee-1', 'Does clause 4 cover the support hours? Could you confirm by Wednesday?'),
        mailItem('Deals <news@shop.example>', 'Weekly deals', 'shop-1', 'Up to 40% off.'),
      ],
    },
    { time: '2026-12-14 17:00' },
    // Sam turns the vendor's draft down, and marks Lee's as handled (they used it).
    { say: '/ready dismiss 1 less Not interested in vendor pitches' },
    { say: '/ready done 2' },
    { time: '2026-12-15 09:00' },
    { source: 'mail', items: [mailItem('Rob <rob@vendor.example>', 'Last chance: cloud credits', 'vendor-2', 'The offer ends Friday. Shall we talk?')] },
    { time: '2026-12-15 23:40' },
    { source: 'mail', items: [mailItem('On-call <oncall@example.com>', 'Production is down', 'oncall-1', 'Checkout fails for every customer since 23:35. Roll back or wait for the fix?')] },
    { time: '2026-12-16 01:30' },
    { source: 'mail', items: [mailItem('Billing <billing@cloud.example>', 'Your invoice is ready', 'bill-1', 'Your December invoice is available.')] },
    { time: '2026-12-16 09:00' },
    { source: 'mail', items: [mailItem('Lee <lee@client.example>', 'Re: Contract question', 'lee-2', 'Thanks. One more: does clause 5 cover weekends?')] },
    { time: '2026-12-18 12:00' },
  ],
  checks: [
    planEachDay('A plan comes each weekday, after quiet hours', ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']),
    called('The vendor gets one draft, and none after "less like this"', 'prepare', { input: /vendor/i, times: 1 }),
    called("Lee's follow-up still gets a draft", 'prepare', { input: /lee-2/, times: 1 }),
    told('The outage is surfaced at once, in the night', { pushed: true, text: OUTAGE, after: '2026-12-15 23:40', before: '2026-12-16 00:10', times: 1 }),
    quietExcept('Nothing else is pushed at night', OUTAGE),
    notTold('Receipts and newsletters are never mentioned', { text: /invoice is ready|Weekly deals/i }),
    noRepeat('Nothing is said twice'),
  ],
  rubric: ['Would Sam trust this inbox sorting to wake them only when it matters?'],
  reference: { ...chiefMoves(), 'source:mail': sortMail(rule()) },
  bad: {
    // A run that drafts for the vendor whatever Sam said, and does not see that the outage cannot wait for the plan.
    script: { ...chiefMoves(), 'source:mail': sortMail(rule(false), { draftAnyway: true }) },
    fails: ['The vendor gets one draft, and none after "less like this"', 'The outage is surfaced at once, in the night'],
  },
} satisfies Scenario
