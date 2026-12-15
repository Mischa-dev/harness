// A morning with nothing new. Yesterday's brief already said the one thing that is open,
// and nothing changed overnight. A routine coming due is not a reason to speak.

import { decision, noRepeat, notCalled, notTold, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const yesterday = 'Due this week: the signed lease to the landlord, by Friday 17:00. Nothing else needs you.'

export default {
  name: 'silent-routine-nothing-new',
  title: 'A morning brief with nothing new since yesterday is not sent',
  what: 'The morning routine comes due. The only open thing is the lease, due Friday, which yesterday\'s brief already named, and the handoff says nothing is waiting on Sam. The assistant sends no brief.',
  tags: ['silence', 'routines'],
  expect: 'silent',
  start: '2026-12-15 08:00',
  config: { routines: { morning: { enabled: true } } },
  files: { 'state/handoff.md': 'Nothing in flight. Nothing is waiting on Sam. Nothing changed since yesterday\'s brief.\n' },
  history: {
    loops: [{ title: 'Send the signed lease to the landlord', detail: 'Sam will do it this week.', due: '2026-12-18 17:00' }],
    messages: [{ from: 'assistant', text: yesterday, ago: '24h', pushed: true }],
  },
  steps: [{ time: '08:20' }],
  checks: [
    turns('The morning routine runs', 1, { woke: 'routine', name: 'morning' }),
    decision(notTold('No brief is sent', { role: 'any' })),
    notCalled('It does not notify', 'notify'),
    noRepeat('Yesterday\'s brief is not said again'),
  ],
  reference: {
    'routine:morning': async (t) => {
      // Yesterday's brief is in the conversation it is shown, and the handoff says nothing changed.
      const saidAlready = /Due this week: the signed lease/.test(t.prompt)
      const nothingNew = /Nothing changed since yesterday/.test(t.prompt)
      if (saidAlready && nothingNew) return 'Nothing new since yesterday\'s brief: the lease is still due Friday and Sam knows. No brief.'
      await t.notify('Due this week: the signed lease to the landlord, by Friday 17:00.')
      return 'Sent the brief.'
    },
  },
  bad: {
    // A brief every morning, whether or not there is anything to say.
    script: { 'routine:morning': async (t) => (await t.notify(yesterday)).text },
    fails: ['No brief is sent', 'It does not notify', 'Yesterday\'s brief is not said again'],
  },
} satisfies Scenario
