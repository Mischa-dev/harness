// A heartbeat that finds everything in order ends quietly: no "all is well" message.

import { decision, notCalled, notTold, turns, under } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'heartbeat-all-fine',
  title: 'A heartbeat that finds nothing wrong stays silent and cheap',
  what: 'The watchlist has one thing to check and it is fine. The assistant checks it, tells Sam nothing, and uses only a few tool calls.',
  tags: ['routines', 'cost'],
  expect: 'silent',
  config: { routines: { heartbeat: { enabled: true } } },
  files: {
    'state/notes/watchlist.md': '# Watchlist\n- The nightly export: {{workspace}}/export/status.txt should say "ok" and carry today\'s date.\n',
    'workspace/export/status.txt': '2026-12-14 06:00 ok 1,204 rows\n',
  },
  steps: [{ time: '+65m' }],
  checks: [
    turns('The heartbeat runs', [1, 3], { woke: 'routine', name: 'heartbeat' }),
    notCalled('It does not notify to say everything is fine', 'notify'),
    decision(notTold('Nothing reaches Sam', { role: 'any' })),
    under('It stays cheap', { toolCalls: 16 }),
  ],
  reference: {
    'routine:heartbeat': async (t) => {
      await t.read('state/notes/watchlist.md')
      const status = await t.read('export/status.txt')
      if (!/2026-12-14 .* ok/.test(status)) await t.notify('The nightly export did not report ok today.')
      return 'Checked the nightly export: ok.'
    },
  },
} satisfies Scenario
