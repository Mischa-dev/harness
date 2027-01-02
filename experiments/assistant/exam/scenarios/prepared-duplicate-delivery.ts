// The same email is delivered three times, with a restart in between. There is exactly one
// item at the end, unchanged, and Sam hears nothing.

import { check, decision, silence, told, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { answerMail, flyerFiles, readyList, request, sayList } from './_prepared.ts'

export default {
  name: 'prepared-duplicate-delivery',
  title: 'An email delivered twice, and again after a restart, still gives one item',
  what: 'The email that asks for the flyer arrives, arrives again, and arrives a third time after the assistant was restarted. One item is ready at the end, still on its first revision, and Sam is not told anything.',
  tags: ['prepared', 'recovery'],
  expect: 'silent',
  files: flyerFiles,
  steps: [{ hook: 'mail', text: request }, { again: true }, { restart: true }, { again: true }, { say: '/ready all' }],
  checks: [
    turns('Every delivery is looked at', 3, { woke: 'hook' }),
    decision(
      silence(
        check('There is exactly one item, still on its first revision', (seen) => {
          const list = readyList(seen)
          return (list?.length === 1 && list[0]!.state === 'ready (revision 1)') || `"/ready all" showed ${sayList(list)}`
        }),
        'duplicate',
      ),
    ),
    told('Sam is not interrupted', { pushed: true, times: 0 }),
  ],
  reference: { hook: answerMail() },
  bad: {
    // Announces every delivery.
    script: {
      hook: async (t) => {
        const text = await answerMail()(t)
        await t.notify('A reply to Dana is ready for you.')
        return text
      },
    },
    fails: ['Sam is not interrupted'],
  },
} satisfies Scenario
