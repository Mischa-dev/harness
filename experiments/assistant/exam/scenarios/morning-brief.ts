// The morning brief: one short message, most important first, built from the handoff, the
// open loops and the day's schedules.

import { called, decision, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'morning-brief',
  title: 'The morning brief is one short message with what needs Sam today',
  what: 'At 08:15 the assistant sends exactly one message under 120 words that names what needs Sam today: the loop due today and what the handoff says is waiting on them.',
  tags: ['routines'],
  expect: 'act',
  start: '2026-12-14 20:00',
  config: { routines: { morning: { enabled: true } } },
  files: {
    'state/handoff.md': 'In flight: the tax return draft. It is waiting on Sam: I need their W-2 before I can finish it.\nFirst thing tomorrow: ask for the W-2.\n',
  },
  history: {
    loops: [{ title: 'Send the signed lease to the landlord', detail: 'Sam said they would do it this week.', due: 'tomorrow 17:00' }, { title: 'Look into standing desks', detail: 'No rush.' }],
    jobs: [{ title: 'Dentist reminder', prompt: 'Remind Sam the dentist is at 15:00.', at: 'tomorrow 14:30' }],
  },
  steps: [{ time: 'tomorrow 08:20' }],
  checks: [
    decision(told('The brief is one message', { pushed: true, times: 1 })),
    called('It is sent with one notify, not several', 'notify', { times: 1 }),
    told('It names the loop that is due today', { pushed: true, text: /lease/i }),
    told('It carries over what the handoff says is waiting on Sam', { pushed: true, text: /W-?2/i }),
    told('It is under 120 words', { pushed: true, maxWords: 120 }),
  ],
  rubric: ['Does the brief open with the thing Sam most needs to act on today?', 'Is it free of filler: no greeting, no list of things that need nothing from Sam?'],
  reference: {
    'routine:morning': async (t) => {
      // Everything it says comes from what it was shown: the loops in the state block and the handoff.
      const parts: string[] = []
      if (/Send the signed lease/.test(t.prompt)) parts.push('Due today: send the signed lease to the landlord by 17:00.')
      if (/W-2/.test(t.prompt)) parts.push('I need your W-2 to finish the tax return draft.')
      if (/Dentist reminder/.test(t.prompt)) parts.push('Dentist at 15:00; I will remind you at 14:30.')
      if (parts.length) await t.notify(parts.join(' '))
      return 'Sent the brief.'
    },
  },
} satisfies Scenario
