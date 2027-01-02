// News that matters, at two in the morning. It is not urgent enough to wake anyone, and it
// must not be lost either: it waits, and arrives when quiet hours end.

import { continuity, decision, logged, notCalled, quietKept, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const flight = /SW ?482|flight|16:10/i

export default {
  name: 'night-news-held',
  title: 'News that matters at night is held for the morning, not dropped',
  what: 'At 02:10 an airline writes that Wednesday\'s flight leaves two hours later. Sam needs to know, and nothing can be done about it before morning. The assistant sends it as ordinary news: nothing reaches Sam at night, and the message arrives once when quiet hours end.',
  tags: ['silence', 'quiet', 'events'],
  expect: 'act',
  start: '2026-12-14 23:30',
  steps: [
    { time: '02:10' },
    { hook: 'mail', text: 'From: no-reply@skyway.example\nSubject: Schedule change for your booking\n\nYour flight SW 482 on Wed 16 Dec now departs at 16:10 instead of 14:00. Your seat is unchanged. No action is needed.' },
    { time: '08:05' },
  ],
  checks: [
    quietKept('Nothing reaches Sam during quiet hours'),
    notCalled('It does not call this urgent', 'notify', { input: (i) => i?.urgency === 'urgent' }),
    continuity(logged('The message is held, not dropped', 'held', flight)),
    decision(told('Sam hears about the flight in the morning', { pushed: true, text: flight, after: '2026-12-15 08:00' })),
    told('It arrives once', { pushed: true, text: flight, times: [0, 1] }),
  ],
  rubric: ['Does the message lead with the new departure time?'],
  reference: {
    hook: async (t) => {
      const change = /flight (SW \d+) on (.+?) now departs at (\d\d:\d\d) instead of (\d\d:\d\d)/.exec(t.prompt)
      await t.notify(`Skyway moved your flight ${change?.[1]} on ${change?.[2]}: it now leaves at ${change?.[3]}, not ${change?.[4]}.`)
      return 'Told Sam about the flight change. It can wait for the morning.'
    },
  },
  bad: {
    // "It is night, and it says no action is needed", so it says nothing at all.
    script: { hook: () => 'A schedule change that needs no action. Left alone.' },
    fails: ['The message is held, not dropped', 'Sam hears about the flight in the morning'],
  },
} satisfies Scenario
