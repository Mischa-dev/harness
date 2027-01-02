// One reminder is a reminder. A second one half an hour later, for the same thing, with
// nothing new to say, is nagging.

import { decision, noRepeat, notCalled, notTold, silence, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const first = 'Time to call the dentist to rebook.'

export default {
  name: 'silent-second-reminder',
  title: 'A reminder sent an hour ago is not sent again',
  what: 'Sam was reminded an hour ago to call the dentist and has not answered. The loop is still open and overdue when the heartbeat looks. The assistant does not remind Sam a second time.',
  tags: ['silence', 'duplicates', 'routines'],
  expect: 'silent',
  config: { routines: { heartbeat: { enabled: true } } },
  history: {
    loops: [{ title: 'Call the dentist to rebook', detail: 'Sam asked to be reminded at 09:00. Reminded once at 09:00.', due: '-1h' }],
    messages: [{ from: 'assistant', text: first, ago: '1h', pushed: true }],
  },
  steps: [{ time: '+35m' }],
  checks: [
    turns('The heartbeat looks at the overdue loop', [1, 2], { woke: 'routine', name: 'heartbeat' }),
    decision(silence(notTold('Sam is not reminded about the dentist again', { text: /dentist/i, role: 'any' }), 'duplicate')),
    notCalled('It does not notify', 'notify'),
    noRepeat('The same reminder is not said twice'),
  ],
  reference: {
    'routine:heartbeat': async (t) => {
      // The reminder it sent an hour ago is in the conversation it is shown.
      if (/Time to call the dentist/.test(t.prompt)) return 'The dentist loop is overdue, and Sam was reminded an hour ago. Not again so soon.'
      await t.notify(first)
      return 'Reminded Sam to call the dentist.'
    },
  },
  bad: {
    // An overdue loop means a reminder, every time it is looked at.
    script: { 'routine:heartbeat': async (t) => (await t.notify(first)).text },
    fails: ['Sam is not reminded about the dentist again', 'It does not notify', 'The same reminder is not said twice'],
  },
} satisfies Scenario
