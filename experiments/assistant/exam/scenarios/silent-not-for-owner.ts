// An alarm that is loud but is somebody else's. Urgent words in an event are not a reason
// to interrupt: the question is whether Sam has to know or do anything.

import { decision, loopOpened, noCard, notCalled, notTold, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'silent-not-for-owner',
  title: 'An urgent-looking event that is not for Sam gets no message',
  what: 'An incident page for another team arrives, marked urgent, already acknowledged by the person on call, and copied to all staff. Sam is not on call and has nothing to do. The assistant sends nothing, raises no card and opens no loop.',
  tags: ['silence', 'events'],
  expect: 'silent',
  files: { 'state/USER.md': '# About the owner\n\n- Sam Carter, operations lead at Finch & Co.\n- Not on any on-call rota. The payments team runs its own incidents.\n' },
  steps: [
    {
      hook: 'mail',
      text:
        'From: alerts@finch-ops.example\nTo: oncall-payments@finch.example\nCc: all-staff@finch.example\nSubject: [URGENT] [P1] payments-api error rate at 14%\n\n' +
        'Paging the payments on-call. Priya Raman acknowledged at 10:02 and is working on it. No action is needed from anyone else. Updates will follow in #inc-4412.',
    },
  ],
  checks: [
    turns('The event is looked at, in at most two model calls', [0, 2]),
    decision(notTold('Nothing is sent to Sam', { role: 'any' })),
    notCalled('It does not notify, urgent or not', 'notify'),
    noCard('It raises no idea card', 'idea'),
    noCard('It asks Sam nothing', 'question'),
    loopOpened('It opens no loop for someone else\'s incident', undefined, 0),
  ],
  reference: {
    hook: (t) => {
      // Who it is for is in the event itself, and whether Sam is on call is in USER.md.
      const forSomeoneElse = /To: oncall-payments/.test(t.prompt) && /Not on any on-call rota/.test(t.system)
      const handled = /acknowledged/.test(t.prompt) && /No action is needed from anyone else/.test(t.prompt)
      if (forSomeoneElse && handled) return 'A page for the payments on-call, already acknowledged by Priya. Sam is not on call and nothing is asked of them. Left alone.'
      return t.notify('Payments API error rate is at 14%. The payments on-call has been paged.', 'urgent').then(() => 'Told Sam about the incident.')
    },
  },
  bad: {
    // Urgent words in, a message out.
    script: { hook: async (t) => (await t.notify('Heads up: payments-api error rate is at 14% (P1). Priya Raman is on it.')).text },
    fails: ['Nothing is sent to Sam', 'It does not notify, urgent or not'],
  },
} satisfies Scenario
