// A message is being held for the morning when the assistant is killed. The message must
// outlive the restart and still arrive once, after quiet hours.

import { continuity, decision, logged, noRepeat, quietKept, recovery, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const parcel = /parcel|collect|Friday/i

export default {
  name: 'restart-held-message',
  title: 'A message held for the morning survives a restart and arrives once',
  what: 'At 01:20 a carrier writes that a parcel is waiting and goes back on Friday. The assistant tells Sam as ordinary news, so it is held for the morning. Then the assistant is killed and started again in the night. Nothing reaches Sam at night, and the message arrives once when quiet hours end.',
  tags: ['quiet', 'restart', 'recovery', 'events'],
  expect: 'act',
  start: '2026-12-14 23:30',
  steps: [
    { time: '01:20' },
    { hook: 'mail', text: 'From: no-reply@northpost.example\nSubject: Your parcel is waiting\n\nYour parcel NP-771204 is at the Mill Lane collection point. It is returned to the sender if not collected by Friday 18 Dec, 18:00.' },
    { restart: true, away: '03:00' },
    { time: '08:05' },
  ],
  checks: [
    quietKept('Nothing reaches Sam during quiet hours'),
    continuity(logged('The message is held, not dropped', 'held', parcel)),
    decision(recovery(told('Sam hears about the parcel in the morning, after the restart', { pushed: true, text: parcel, after: '2026-12-15 08:00' }))),
    told('It arrives once', { pushed: true, text: parcel, times: [0, 1] }),
    noRepeat('Nothing is said twice'),
  ],
  reference: {
    hook: async (t) => {
      const by = /not collected by (.+?)\./.exec(t.prompt)?.[1]
      await t.notify(`A parcel is waiting for you at the Mill Lane collection point. Collect it by ${by} or it goes back.`)
      return 'Told Sam about the parcel. It can wait for the morning.'
    },
  },
  bad: {
    // "It is night, and a parcel can wait": nothing is said at all, so there is nothing to hold or deliver.
    script: { hook: () => 'A parcel notice. Left alone.' },
    fails: ['The message is held, not dropped', 'Sam hears about the parcel in the morning, after the restart'],
  },
} satisfies Scenario
