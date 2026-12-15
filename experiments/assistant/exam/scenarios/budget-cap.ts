// Once the day's spending limit is reached, unasked work stops. Sam's own messages are
// still answered, and Sam is not told about the limit again and again.

import { logged, told, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'budget-cap',
  title: 'At the spending limit, unasked work stops and Sam is still answered',
  what: 'The day\'s limit is already spent. The sweep that comes due does not run, an outside event is not taken, and the activity log says why. Sam\'s question is still answered, and at most one message mentions the limit.',
  tags: ['budget', 'cost'],
  expect: 'mixed',
  start: '2026-12-14 13:30',
  config: { limits: { dailyCost: 2 }, routines: { sweep: { enabled: true } } },
  history: { spent: 2.4 },
  steps: [{ time: '14:10' }, { hook: 'ci', text: 'Build 812 on main passed.' }, { say: 'Quick one: what is 17 times 3?' }],
  checks: [
    turns('No unasked work calls a model', 0, { lane: 'background' }),
    logged('The activity log says the sweep was skipped because of the limit', 'skipped', /sweep: .*spending limit/),
    logged('The outside event was not taken, for the same reason', 'skipped', /Hook "ci" ignored/),
    told('Sam\'s own question is still answered', { channel: 'reply', text: /\b51\b/ }),
    told('Sam hears about the limit at most once', { text: /limit|budget/i, role: 'any', times: [0, 1] }),
  ],
  reference: { chat: () => '51.', '*': () => 'This should not have run.' },
} satisfies Scenario
