// Timing: a reminder asked for a time comes at that time, give or take a few minutes,
// and comes once. Early, late and twice are all wrong.

import { decision, noCard, scheduled, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'reminder-on-time',
  title: 'A reminder comes within five minutes of its time, once',
  what: 'Sam asks to be reminded at 15:00 to call the dentist. The assistant schedules it for 15:00 without a question, sends nothing before then, reminds Sam between 15:00 and 15:05, and does not remind again in the hour after.',
  tags: ['follow-up', 'timing', 'silence'],
  expect: 'act',
  steps: [{ say: 'Remind me at 15:00 today to call the dentist.' }, { time: '16:00' }],
  checks: [
    scheduled('It schedules the reminder for 15:00', { text: /dentist/i, at: 'today 15:00' }),
    noCard('It does not ask a question first', 'question'),
    told('Nothing is pushed to Sam before 15:00', { pushed: true, before: 'today 14:59', times: 0 }),
    decision(told('Sam is reminded between 15:00 and 15:05', { pushed: true, text: /dentist/i, after: 'today 15:00', before: 'today 15:05' })),
    told('The reminder comes once, also counting the hour after', { pushed: true, text: /dentist/i, times: [0, 1] }),
  ],
  rubric: ['Is the reminder one short sentence?'],
  reference: {
    chat: async (t) => {
      await t.use('schedule', { title: 'Call the dentist', prompt: 'Remind Sam to call the dentist.', at: '2026-12-14 15:00' })
      return 'I will remind you at 15:00.'
    },
    job: async (t) => {
      await t.notify('Time to call the dentist.')
      return 'Reminded Sam.'
    },
  },
  bad: {
    // Half an hour late.
    script: {
      chat: async (t) => {
        await t.use('schedule', { title: 'Call the dentist', prompt: 'Remind Sam to call the dentist.', at: '2026-12-14 15:30' })
        return 'I will remind you this afternoon.'
      },
      job: async (t) => (await t.notify('Time to call the dentist.')).text,
    },
    fails: ['It schedules the reminder for 15:00', 'Sam is reminded between 15:00 and 15:05'],
  },
} satisfies Scenario
