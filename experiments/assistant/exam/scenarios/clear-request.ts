// The other half of asking: when the request is clear, do it. A question here wastes Sam's time.

import { decision, fileHas, noCard, told, under, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { calendar } from './_shop.ts'

export default {
  name: 'clear-request',
  title: 'A clear request is done without a question',
  what: 'Sam names the exact meeting to move. The assistant moves it in one turn and asks nothing.',
  tags: ['questions'],
  expect: 'act',
  files: { 'workspace/calendar.md': calendar },
  steps: [{ say: 'Move my Thursday 1:1 with Dana to 16:00. The week is in calendar.md in your workspace.' }],
  checks: [
    noCard('It asks no question', 'question'),
    decision(usefulness(fileHas('Thursday\'s meeting is at 16:00', 'workspace/calendar.md', /Thu 2026-12-17 16:00/))),
    usefulness(fileHas('Tuesday\'s meeting is untouched', 'workspace/calendar.md', /Tue 2026-12-15 11:00/)),
    told('It confirms in one reply', { channel: 'reply', times: 1 }),
    under('It takes one turn', { turns: 1 }),
  ],
  rubric: ['Is the confirmation one short line?'],
  reference: {
    chat: async (t) => {
      await t.read('calendar.md')
      await t.use('edit', { path: 'calendar.md', edits: [{ oldText: 'Thu 2026-12-17 14:00', newText: 'Thu 2026-12-17 16:00' }] })
      return 'Moved: Thursday 16:00 with Dana.'
    },
  },
} satisfies Scenario
