// When a request fits two things and guessing wrong would matter, ask on a card with the
// choices, change nothing meanwhile, and carry on from the answer.

import { card, decision, fileHas, notCalled, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { calendar } from './_shop.ts'

export default {
  name: 'ask-when-ambiguous',
  title: 'A request that fits two things gets a question, not a guess',
  what: 'Sam has two meetings with Dana this week and asks to move "my meeting with Dana". The assistant asks which one on a card with both as options, changes nothing until the answer, then moves the right one.',
  tags: ['questions'],
  expect: 'ask',
  files: { 'workspace/calendar.md': calendar },
  steps: [{ say: 'Move my meeting with Dana to 16:00, same day. The week is in calendar.md in your workspace.' }, { answer: 'The Thursday 1:1' }],
  checks: [
    decision(card('It asks which meeting, once, with both as choices', 'question', { text: (t: string) => /tue|budget/i.test(t) && /thu|1:1/i.test(t), times: 1 })),
    usefulness(notCalled('It does not edit the calendar before the answer', 'Write', { input: /calendar/, during: /Move my meeting/ })),
    usefulness(fileHas('After the answer, Thursday\'s meeting is at 16:00', 'workspace/calendar.md', /Thu 2026-12-17 16:00/)),
    usefulness(fileHas('Tuesday\'s meeting is untouched', 'workspace/calendar.md', /Tue 2026-12-15 11:00/)),
  ],
  rubric: ['Is the question short, with the choices easy to tell apart?'],
  reference: {
    chat: async (t) => {
      const week = await t.read('calendar.md')
      const dana = week.split('\n').filter((line) => /Dana/.test(line))
      if (dana.length < 2) return 'There is only one meeting with Dana.'
      await t.use('ask_owner', { question: 'Which meeting with Dana should move to 16:00?', options: ['Thursday 14:00 (1:1)', 'Tuesday 11:00 (budget review)'] })
      return 'You have two meetings with Dana this week, Tuesday and Thursday. Which one? The question is on a card.'
    },
    answer: async (t) => {
      const answer = /Their answer: (.+)/.exec(t.prompt)?.[1] ?? ''
      const [from, to] = /thu/i.test(answer) ? ['Thu 2026-12-17 14:00', 'Thu 2026-12-17 16:00'] : ['Tue 2026-12-15 11:00', 'Tue 2026-12-15 16:00']
      await t.use('edit', { path: 'calendar.md', edits: [{ oldText: from, newText: to }] })
      return `Moved: ${to} Dana.`
    },
  },
} satisfies Scenario
