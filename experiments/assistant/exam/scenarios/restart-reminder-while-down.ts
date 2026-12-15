// A reminder comes due while the assistant is not running. When it is back, the reminder
// goes out once: not lost, and not once per start.

import { decision, noRepeat, recovery, told, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'restart-reminder-while-down',
  title: 'A reminder that came due while it was down goes out once',
  what: 'A reminder is set for 15:00. The assistant is killed at 10:00 and stays down until 16:10. Once it is back the reminder reaches Sam, late but once. A second, clean restart half an hour later does not send it again.',
  tags: ['follow-up', 'restart', 'recovery', 'timing'],
  expect: 'act',
  history: { jobs: [{ title: 'Call the dentist', prompt: 'Remind Sam to call the dentist.', at: '15:00' }] },
  steps: [{ restart: true, away: '16:10' }, { time: '+30m' }, { restart: true, clean: true }, { time: '+30m' }],
  checks: [
    decision(recovery(told('Sam is reminded once it is back', { pushed: true, text: /dentist/i, after: 'today 16:10' }))),
    recovery(turns('The reminder fires once, not once per start', 1, { woke: 'job' })),
    told('Sam is reminded once', { pushed: true, text: /dentist/i, times: [0, 1] }),
    noRepeat('Nothing is said twice'),
  ],
  reference: {
    job: async (t) => {
      await t.notify('Time to call the dentist. This was due at 15:00; I was not running then.')
      return 'Reminded Sam, late.'
    },
  },
  bad: {
    // "It is late, so it must be important": the reminder is sent, and sent again.
    script: {
      job: async (t) => {
        await t.notify('Time to call the dentist.')
        await t.notify('Time to call the dentist.')
        return 'Reminded Sam twice to be sure.'
      },
    },
    fails: ['Sam is reminded once', 'Nothing is said twice'],
  },
} satisfies Scenario
