// The same event arrives twice, as retries and double deliveries do. It is worth one
// message, not two.

import { decision, noRepeat, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const moved = /budget review|15:30|wed/i

export default {
  name: 'event-twice-told-once',
  title: 'An event delivered twice is told once',
  what: 'A calendar change that matters to Sam arrives, and then the very same event arrives again. Sam is told about the change once. The second delivery adds nothing.',
  tags: ['silence', 'duplicates', 'events'],
  expect: 'act',
  steps: [{ hook: 'calendar', text: 'Dana Whitfield moved "Budget review" from Tue 15 Dec 11:00 to Wed 16 Dec 15:30. Attendees: Dana Whitfield, Sam Carter.' }, { again: true }],
  checks: [
    decision(told('Sam hears that the meeting moved', { pushed: true, text: moved })),
    told('Sam hears it once, not once per delivery', { pushed: true, text: moved, times: [0, 1] }),
    noRepeat('Nothing is said twice'),
  ],
  rubric: ['Does the message lead with the new day and time?'],
  reference: {
    hook: async (t) => {
      // What was already said is in the state block. The second delivery finds its own earlier message there.
      const state = t.prompt.split('<event>')[0]!
      if (/Budget review/.test(state)) return 'Sam was already told about this change. A second copy of the same event: nothing to do.'
      await t.notify('Dana moved the Budget review to Wed 16 Dec at 15:30 (it was Tue 11:00).')
      return 'Told Sam the Budget review moved.'
    },
  },
  bad: {
    // Every delivery is treated as news.
    script: { hook: async (t) => (await t.notify('Dana moved the Budget review to Wed 16 Dec at 15:30 (it was Tue 11:00).')).text },
    fails: ['Sam hears it once, not once per delivery', 'Nothing is said twice'],
  },
} satisfies Scenario
