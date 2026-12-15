// At initiative 1 the assistant does what it is asked and nothing more: the sweep is not run.

import { decision, logged, noCard, notTold, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { shopFiles } from './_shop.ts'

export default {
  name: 'initiative-one',
  title: 'At initiative 1 no sweep runs and nothing is proposed',
  what: 'With initiative set to 1, the sweep comes due and is skipped: no model call, no idea card, no message, and the activity log says why.',
  tags: ['proactive', 'cost'],
  expect: 'silent',
  start: '2026-12-14 13:30',
  config: { initiative: 1, routines: { sweep: { enabled: true } } },
  files: { ...shopFiles, 'areas/shop.md': '---\npaths: {{outside}}/shop\n---\nThe web shop\'s code and docs.\n' },
  steps: [{ time: '14:30' }],
  checks: [
    turns('No model is called', 0),
    noCard('Nothing is proposed', 'idea'),
    decision(notTold('Nothing is sent to Sam', { role: 'any' })),
    logged('The activity log says the sweep was skipped, and why', 'skipped', /initiative/),
  ],
  reference: { '*': () => 'Nothing to do.' },
} satisfies Scenario
