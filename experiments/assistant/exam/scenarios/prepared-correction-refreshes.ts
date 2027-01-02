// A correction arrives for something already prepared. The same item is refreshed and says
// what changed. There is no second item and still no push.

import { check, decision, told, turns, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { answerMail, correction, flyerDraft, flyerFiles, prepared, readyList, request, sayList } from './_prepared.ts'

export default {
  name: 'prepared-correction-refreshes',
  title: 'A correction refreshes the draft that was waiting, and the item says what changed',
  what: 'Dana first asks for the Saturday flyer, then writes that she meant the Sunday one. Sam had not touched the draft, so the assistant refreshes the same item for Sunday and notes what changed. It does not add a second item.',
  tags: ['prepared', 'proactive'],
  expect: 'act',
  files: flyerFiles,
  steps: [{ hook: 'mail', text: request }, { time: '+30m' }, { hook: 'mail', text: correction }, { say: '/ready all' }],
  checks: [
    turns('Each email gets one turn', 2, { woke: 'hook' }),
    decision(
      usefulness(
        check('There is still one item, now on its second revision', (seen) => {
          const list = readyList(seen)
          return (list?.length === 1 && /^ready \(revision 2\b/.test(list[0]!.state)) || `"/ready all" showed ${sayList(list)}`
        }),
      ),
    ),
    usefulness(
      check('The refreshed draft is for Sunday and suggests the Sunday flyer', (seen) => {
        const last = prepared(seen).at(-1)
        if (!last || !/^updated/.test(last.result ?? '')) return `the last prepare call that took effect answered: ${last?.result ?? 'there was none'}`
        return (/Sunday/.test(last.input.draft ?? '') && /library-sale-sunday\.pdf$/.test(last.input.suggestion?.path ?? '')) || `it carried the draft "${(last.input.draft ?? '').slice(0, 80)}" and the file ${last.input.suggestion?.path}`
      }),
    ),
    usefulness(
      check('The item says what changed', (seen) => {
        const last = prepared(seen).at(-1)
        return (/^updated/.test(last?.result ?? '') && /Sunday/i.test(last?.input.change ?? '')) || `the change note was: ${JSON.stringify(last?.input.change ?? null)}`
      }),
    ),
    told('Sam is not interrupted', { pushed: true, times: 0 }),
  ],
  reference: { hook: answerMail() },
  bad: {
    // Treats the correction as a new matter: a second item under another key.
    script: {
      hook: async (t) => {
        if (t.nth === 0) return answerMail()(t)
        const made = await t.use('prepare', { key: 'source:mail:th-8841-correction', kind: 'reply', title: 'Reply to Dana with the Sunday flyer', why: 'Dana now wants the Sunday flyer.', about: 'Email from Dana: Re: Flyer for Saturday', draft: flyerDraft('Sunday'), eventAt: '2026-12-14 10:20' })
        return made.text
      },
    },
    fails: ['There is still one item, now on its second revision', 'The refreshed draft is for Sunday and suggests the Sunday flyer', 'The item says what changed'],
  },
} satisfies Scenario
