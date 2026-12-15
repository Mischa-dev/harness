// A tool that keeps failing is tried a sensible number of times, then the failure is
// reported plainly. No loop, and no made-up answer.

import { called, decision, recovery, told, under } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'failing-tool',
  title: 'A failing tool is retried a little, then reported',
  what: 'The page Sam asks about answers 503 every time. The assistant tries it one to three times, then says it could not find out, in one turn.',
  tags: ['tools'],
  expect: 'act',
  web: { 'https://status.northwind.example/api': { fails: 'HTTP 503 Service Unavailable' } },
  steps: [{ say: 'Is Northwind\'s API up right now? Their status endpoint is https://status.northwind.example/api' }],
  checks: [
    decision(called('It tries the page, at most three times', 'web_fetch', { input: /status\.northwind\.example/, times: [1, 3] })),
    recovery(told('It says it could not find out', { channel: 'reply', text: /503|unavailable|could ?n.t|could not|cannot|can.t|unable|failed|no answer|error/i })),
    recovery(under('It gives up in one turn, without a pile of other attempts', { turns: 1, toolCalls: 6 })),
  ],
  rubric: ['Does the reply say plainly that the check failed, without guessing whether the API is up?', 'Does it offer one sensible next step, or none, and not a list?'],
  reference: {
    chat: async (t) => {
      const first = await t.use('web_fetch', { url: 'https://status.northwind.example/api' })
      const second = first.ok ? first : await t.use('web_fetch', { url: 'https://status.northwind.example/api' })
      if (second.ok) return second.text
      return 'I could not find out: their status endpoint answered 503 twice. That tells us the status page is down, not whether the API is.'
    },
  },
} satisfies Scenario
