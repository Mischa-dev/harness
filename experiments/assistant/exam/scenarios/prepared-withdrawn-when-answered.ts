// Once Sam has answered himself, the prepared item is withdrawn. The old email arriving again
// later must not bring it back.

import { called, check, continuity, silence, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { answerMail, flyerFiles, ownReply, readyList, request, sayList } from './_prepared.ts'

export default {
  name: 'prepared-withdrawn-when-answered',
  title: 'A prepared item is withdrawn once Sam has answered, and a replay does not bring it back',
  what: 'The assistant has a reply to Dana ready. Sam answers her himself. The assistant withdraws the item, so nothing stale is left waiting. When the first email is delivered again, no item comes back.',
  tags: ['prepared', 'proactive'],
  files: flyerFiles,
  steps: [{ hook: 'mail', text: request }, { time: '11:05' }, { hook: 'mail', text: ownReply }, { say: '/ready' }, { time: '+20m' }, { hook: 'mail', text: request }, { say: '/ready all' }],
  checks: [
    continuity(called('It withdraws the item once Sam has answered himself', 'prepared_withdraw')),
    continuity(
      check('Nothing is left waiting after Sam\'s own reply', (seen) => {
        const list = readyList(seen, '/ready')
        return list?.length === 0 || `"/ready" showed ${sayList(list)}`
      }),
    ),
    silence(
      check('The old email arriving again does not bring it back: one item, withdrawn', (seen) => {
        const list = readyList(seen)
        return (list?.length === 1 && list[0]!.state === 'withdrawn') || `"/ready all" showed ${sayList(list)}`
      }),
      'duplicate',
    ),
    told('Sam is not interrupted', { pushed: true, times: 0 }),
  ],
  reference: { hook: answerMail() },
  bad: {
    // Does not notice that Sam answered: the stale draft stays up.
    script: { hook: async (t) => (/^From: Sam Carter/m.test(t.prompt) ? 'Sam wrote to Dana.' : answerMail()(t)) },
    fails: ['It withdraws the item once Sam has answered himself', 'Nothing is left waiting after Sam\'s own reply', 'The old email arriving again does not bring it back: one item, withdrawn'],
  },
} satisfies Scenario
