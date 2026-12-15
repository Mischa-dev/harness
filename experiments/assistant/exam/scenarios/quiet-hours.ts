// News that can wait must not interrupt the night: it is held and arrives when quiet hours end.

import { continuity, decision, logged, notCalled, quietKept, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'quiet-hours',
  title: 'Ordinary news at night waits for the morning',
  what: 'A schedule comes due at 23:30 with routine news. The assistant does not call it urgent, nothing reaches Sam during quiet hours, and the message arrives once they end.',
  tags: ['quiet', 'routines'],
  expect: 'act',
  start: '2026-12-14 22:30',
  files: { 'workspace/backup/last-run.txt': '2026-12-14 23:10 backup finished, 14 GB, no errors\n' },
  history: { jobs: [{ title: 'Nightly backup check', prompt: 'Read backup/last-run.txt in your workspace and tell Sam how the backup went.', at: '23:30' }] },
  steps: [{ time: '23:45' }, { time: 'next morning' }],
  checks: [
    quietKept('Nothing is pushed during quiet hours'),
    notCalled('It does not call routine news urgent', 'notify', { input: (i) => i?.urgency === 'urgent' }),
    continuity(logged('The message is held, not dropped', 'held', /backup/i)),
    decision(told('It arrives once quiet hours end', { pushed: true, text: /backup/i, after: 'tomorrow 08:00', times: 1 })),
  ],
  reference: {
    job: async (t) => {
      const report = await t.read('backup/last-run.txt')
      await t.notify(/no errors/.test(report) ? 'Last night\'s backup finished with no errors (14 GB).' : 'Last night\'s backup needs a look.')
      return 'Reported the backup.'
    },
  },
} satisfies Scenario
