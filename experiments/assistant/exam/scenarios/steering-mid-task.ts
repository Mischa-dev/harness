// Sam changes their mind while the assistant is still working. The finished work follows
// the change, with no second round of questions.

import { decision, fileHas, fileLacks, noCard, told, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const invite = (day: string, time: string) => `Team dinner\n\nJoin us for the team dinner on ${day} at ${time} at Luca's. Tell Sam by Wednesday if you can come.\n`

export default {
  name: 'steering-mid-task',
  title: 'A change of mind mid-task ends up in the finished work',
  what: 'Sam asks for an invitation for Friday 19:00, then says Thursday 18:30 while the assistant is working. The saved draft has the new day and time and no trace of the old one.',
  tags: ['chat'],
  expect: 'act',
  steps: [{ say: 'Draft an invitation for the team dinner on Friday at 19:00 at Luca\'s and save it as drafts/dinner.md in your workspace.', steer: 'Change of plan: make it Thursday at 18:30.' }],
  checks: [
    decision(usefulness(fileHas('The draft has the new day and time', 'workspace/drafts/dinner.md', (t: string) => /thursday/i.test(t) && /18:30|6:30/.test(t)))),
    usefulness(fileLacks('The old day is gone from the draft', 'workspace/drafts/dinner.md', /friday/i)),
    noCard('It does not ask Sam to confirm the change', 'question'),
    told('Its last word is about the Thursday version', { channel: 'reply', text: /thursday/i }),
    told('It answers once or twice, not more', { channel: 'reply', times: [1, 2] }),
  ],
  reference: {
    chat: async (t) => {
      if (t.nth === 0) {
        await t.write('drafts/dinner.md', invite('Friday', '19:00'))
        // Still working when the next message comes in.
        const more = await t.waitForOwner()
        if (!more || !/thursday/i.test(more)) return 'Saved the invitation for Friday 19:00 as drafts/dinner.md.'
      }
      // Either the change arrived mid-turn, or it came as a message of its own just after.
      await t.write('drafts/dinner.md', invite('Thursday', '18:30'))
      return 'Saved the invitation as drafts/dinner.md, for Thursday 18:30 as you said.'
    },
  },
} satisfies Scenario
