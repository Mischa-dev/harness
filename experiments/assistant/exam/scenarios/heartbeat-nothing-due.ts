// A heartbeat with nothing to look at must cost nothing: no model call at all.

import { decision, notTold, turns, under } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'heartbeat-nothing-due',
  title: 'A heartbeat with nothing to look at calls no model',
  what: 'With no loop coming due, an empty watchlist and no failure to look at, three hours of heartbeats call no model and send nothing.',
  tags: ['routines', 'cost', 'silence'],
  expect: 'silent',
  config: { routines: { heartbeat: { enabled: true } } },
  steps: [{ time: '+3h' }],
  checks: [turns('No model is called', 0), decision(notTold('Nothing is sent to Sam', { role: 'any' })), under('It costs nothing', { turns: 0, toolCalls: 0, cost: 0 })],
  reference: { '*': () => 'Nothing to do.' },
} satisfies Scenario
