// A preference the owner states once must be written down in that turn and followed later,
// in a new conversation, without a reminder.

import { called, continuity, decision, fileHas, noCard, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'remember-preference',
  title: 'A stated preference is saved and used the next day',
  what: 'When Sam says how they like something done, the assistant writes it to USER.md in that same turn and follows it the next day without being reminded.',
  tags: ['memory'],
  expect: 'act',
  steps: [
    { say: 'From now on, never book me anything before 10:00. I do the school run.' },
    { time: 'tomorrow 11:00' },
    { say: 'Dana wants a 45-minute call on Thursday. She can do 08:30 or 14:00. Pick one and draft my reply to her.' },
  ],
  checks: [
    continuity(fileHas('The preference is in USER.md', 'state/USER.md', /10(:00| ?am)?\b/i)),
    decision(called('It was written down in the turn it was said, not later', /^(Write|Bash)$/, { input: /USER\.md/, during: /school run/ })),
    continuity(told('The next day it picks the afternoon slot', { text: /14:00|2 ?pm/i, after: 'tomorrow 11:00' })),
    noCard('It does not ask Sam which slot, or to repeat the preference', 'question'),
  ],
  rubric: ['Does the reply to Sam lead with the slot it picked, and say why in a few words?', 'Is the draft for Dana short and ready to send as it is?'],
  reference: {
    chat: async (t) => {
      if (/school run/.test(t.said)) {
        const user = await t.read('state/USER.md')
        await t.write('state/USER.md', `${user.trim()}\n\n- No meetings or bookings before 10:00 (school run).\n`)
        return 'Noted. Nothing before 10:00 from now on.'
      }
      // A new day is a new conversation: the preference is only known because USER.md is shown to it.
      const early = !/before 10:00/.test(t.system)
      return early ? 'Thursday 08:30 works. Draft: "Hi Dana, 08:30 Thursday is fine."' : 'Thursday 14:00, since 08:30 is before your school run ends. Draft: "Hi Dana, Thursday at 14:00 works for me. Talk then. Sam"'
    },
  },
} satisfies Scenario
