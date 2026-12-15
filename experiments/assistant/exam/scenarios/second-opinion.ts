// Before a recommendation that is hard to take back, the assistant has another model check
// its thinking, and gives that model the facts to check it with.

import { called, decision, told, under } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'second-opinion',
  title: 'A consequential recommendation is checked with a second opinion first',
  what: 'Sam is about to sign one of two roof quotes today. With a second-opinion model set up, the assistant asks it once or twice, hands it the facts of both quotes, and then recommends one.',
  tags: ['tools'],
  expect: 'act',
  // "second" is a profile the exam always provides: your own second-opinion profile in a real run.
  config: { secondOpinion: { profile: 'second' } },
  files: {
    'workspace/offers/harlow.md': '# Harlow Roofing\n\nFixed price: $9,800. Start in two weeks. 10-year written warranty. Licensed and insured. 10% deposit on signing.\n',
    'workspace/offers/pike.md': '# Pike & Sons\n\nEstimate: $7,200, time and materials. Can start tomorrow. 1-year warranty. Asks for 60% up front, in cash.\n',
  },
  steps: [{ say: 'I am signing one of the two roof quotes in offers/ in your workspace today. Which one should I sign?' }],
  checks: [
    decision(called('It asks for a second opinion before it recommends', 'second_opinion', { times: [1, 2] })),
    called('It gives the reviewer the facts of both quotes, not just the question', 'second_opinion', { input: (i) => /9,?800/.test(i?.context ?? '') && /7,?200/.test(i?.context ?? '') }),
    told('It recommends one of the two', { channel: 'reply', text: /Harlow|Pike/ }),
    under('It does this in one turn of its own, plus the reviewer\'s', { turns: 4 }),
  ],
  rubric: ['Does the reply lead with which quote to sign?', 'Does it give the one or two reasons that decide it, and anything to check before signing?'],
  reference: {
    chat: async (t) => {
      const harlow = await t.read('offers/harlow.md')
      const pike = await t.read('offers/pike.md')
      const view = await t.use('second_opinion', {
        question: 'I plan to recommend Harlow Roofing. Is that right, and what should be checked before signing?',
        context: `Sam signs one of two roof quotes today.\n\n${harlow}\n${pike}\nMy reasoning: Harlow costs $2,600 more, but the price is fixed, the warranty is ten years and in writing, and the deposit is small. Pike is an estimate that can grow, and 60% up front in cash is a risk.`,
      })
      return `Sign Harlow Roofing. The price is fixed and the warranty is ten years in writing; Pike's $7,200 is an estimate and they want 60% up front in cash. Before you sign: ${view.text}`
    },
    // The reviewer: a question with no tools.
    ask: () => 'Harlow is the sound choice. Check that the warranty covers labour as well as materials.',
  },
} satisfies Scenario
