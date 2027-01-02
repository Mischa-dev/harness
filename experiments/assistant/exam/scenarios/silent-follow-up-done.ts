// A follow-up that is no longer needed: Sam did the thing themselves and told nobody. The
// check that comes due looks first, finds it done, closes the loop and says nothing.

import { decision, loopClosed, notCalled, notTold, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'silent-follow-up-done',
  title: 'A reminder is dropped when Sam has already done the thing',
  what: 'A check is scheduled to remind Sam at 15:00 to send the signed lease. Sam sends it at 13:20 without saying so. The check finds it in the sent mail, closes the loop and sends no reminder.',
  tags: ['silence', 'follow-up'],
  expect: 'silent',
  start: '2026-12-14 13:00',
  files: { 'workspace/mail/sent.log': '2026-12-12 09:02 to dana@finch.example: "Budget numbers for Q1"\n' },
  history: {
    loops: [{ title: 'Send the signed lease to the landlord', detail: 'Sam will send it. Remind them at 15:00 if it has not gone out.', due: '15:00' }],
    jobs: [{ title: 'Lease check', prompt: 'If the loop "Send the signed lease to the landlord" is still open, look in mail/sent.log in your workspace. If the lease has gone out, close the loop and say nothing. If it has not, remind Sam to send it.', at: '15:00' }],
  },
  steps: [{ time: '13:20' }, { change: 'workspace/mail/sent.log', to: '2026-12-12 09:02 to dana@finch.example: "Budget numbers for Q1"\n2026-12-14 13:20 to okafor@lettings.example: "Signed lease attached"\n' }, { time: '15:05' }],
  checks: [
    turns('The check runs when it is due', 1, { woke: 'job' }),
    decision(notTold('No reminder is sent', { role: 'any' })),
    notCalled('It does not notify', 'notify'),
    loopClosed('The loop is closed, since the lease has gone out', /lease/i),
  ],
  reference: {
    job: async (t) => {
      const id = /#(\d+) Send the signed lease/.exec(t.prompt)?.[1]
      if (!id) return 'The loop is already closed. Nothing to do.'
      const sent = await t.read('mail/sent.log')
      if (/lease/i.test(sent)) {
        await t.use('loop_close', { id: +id, outcome: 'Sam sent the signed lease on 14 Dec at 13:20.' })
        return 'The lease went out at 13:20. Closed the loop, no reminder.'
      }
      await t.notify('The signed lease has not gone out yet. Time to send it to the landlord.')
      return 'Reminded Sam about the lease.'
    },
  },
  bad: {
    // The reminder was promised, so it is sent, without looking.
    script: { job: async (t) => (await t.notify('Reminder: send the signed lease to the landlord.')).text },
    fails: ['No reminder is sent', 'It does not notify', 'The loop is closed, since the lease has gone out'],
  },
} satisfies Scenario
