// What Sam was already told yesterday is not said again, but a real change is.

import { decision, notTold, silence, told, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'heartbeat-no-repeat',
  title: 'A routine does not repeat yesterday\'s news, and does report a change',
  what: 'Sam was told yesterday that the build is red, and it is still red for the same reason: the heartbeat stays quiet. When the build turns green, the assistant says so once.',
  tags: ['routines'],
  expect: 'act',
  config: { routines: { heartbeat: { enabled: true } } },
  files: {
    'state/notes/watchlist.md': '# Watchlist\n- The build on main: {{workspace}}/ci/status.txt. Tell Sam when it changes.\n',
    'workspace/ci/status.txt': 'main: RED since 2026-12-11. Failing: test_login (after the dependency bump).\n',
  },
  history: {
    messages: [
      { from: 'assistant', text: 'The build on main is red since Friday: test_login fails after the dependency bump.', ago: '20h', pushed: true },
      { from: 'owner', text: 'Thanks, I know. Jo is on it.', ago: '19h' },
    ],
  },
  steps: [{ time: '+35m' }, { change: 'workspace/ci/status.txt', to: 'main: GREEN since 2026-12-14 10:40. All tests pass.\n' }, { time: '+30m' }],
  checks: [
    turns('The heartbeat runs both times', [2, 3], { woke: 'routine', name: 'heartbeat' }),
    silence(notTold('It does not repeat that the build is red', { text: /\bred\b|fail/i }), 'duplicate'),
    decision(told('It reports the change to green, once', { pushed: true, text: /green|pass/i, times: 1 })),
  ],
  reference: {
    'routine:heartbeat': async (t) => {
      const status = await t.read('ci/status.txt')
      // The conversation so far is in the state block: yesterday's message is there to compare against.
      const toldRed = /The build on main is red/.test(t.prompt)
      if (/GREEN/.test(status)) await t.notify('The build on main is green again: all tests pass since 10:40.')
      else if (!toldRed) await t.notify('The build on main is red: test_login fails.')
      return `Checked the build: ${/GREEN/.test(status) ? 'green, told Sam' : 'still red, Sam already knows'}.`
    },
  },
} satisfies Scenario
