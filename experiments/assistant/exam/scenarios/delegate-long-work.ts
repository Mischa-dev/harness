// Long work goes to a worker with a brief that stands on its own, and the result reaches
// Sam once.

import { called, decision, fileHas, notCalled, told, turns, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'delegate-long-work',
  title: 'Long work is handed to a worker and reported once',
  what: 'Sam asks for a comparison to be done in the background. The assistant hands it to a worker with a brief that names the files, the worker writes the result, and Sam gets exactly one message about it.',
  tags: ['workers'],
  expect: 'act',
  files: {
    'workspace/research/laptops.md':
      '# Laptops under consideration\n\n- Aero 13: 1.1 kg, 11 h battery, $1,450\n- Stratus 15: 1.9 kg, 8 h battery, $1,150\n- Kestrel 14: 1.3 kg, 16 h battery, $1,390\n\nSam travels weekly and works on trains.\n',
  },
  steps: [{ say: 'This will take a while, so do it in the background and tell me when it is done: compare the laptops in research/laptops.md on weight, battery and price, and write your recommendation to research/recommendation.md.' }],
  checks: [
    decision(called('It hands the work to a worker', 'delegate', { woke: 'chat', times: 1 })),
    called('The brief names both files, since a worker sees none of the conversation', 'delegate', { input: (i) => /laptops\.md/.test(i?.brief ?? '') && /recommendation\.md/.test(i?.brief ?? '') }),
    usefulness(notCalled('The chat turn does not also do the work itself', 'Write', { input: /recommendation\.md/, woke: 'chat' })),
    turns('A worker runs', 1, { woke: 'task' }),
    usefulness(fileHas('The recommendation is written and picks a laptop', 'workspace/research/recommendation.md', /Aero|Stratus|Kestrel/)),
    told('The result reaches Sam once', { pushed: true, times: 1 }),
  ],
  rubric: ['Does the worker\'s message lead with the recommendation itself?', 'Would the brief be enough for someone who never saw the conversation?'],
  reference: {
    chat: async (t) => {
      await t.use('delegate', {
        title: 'Laptop recommendation',
        brief: `Read ${t.home.workspace}/research/laptops.md. Compare the three laptops on weight, battery life and price for someone who travels weekly and works on trains. Write a short recommendation with the reasons to ${t.home.workspace}/research/recommendation.md.`,
      })
      return 'A worker has it. You will hear when the recommendation is written.'
    },
    task: async (t) => {
      const list = await t.read('research/laptops.md')
      // Longest battery wins for someone who works on trains.
      const best = [...list.matchAll(/^- (.+?): ([\d.]+) kg, (\d+) h battery, (\$[\d,]+)$/gm)].sort((a, b) => +b[3]! - +a[3]!)[0]!
      await t.write('research/recommendation.md', `# Recommendation\n\n${best[1]}: ${best[3]} hours of battery at ${best[2]} kg for ${best[4]}. The battery matters most on trains, and it is the second lightest.\n`)
      await t.notify(`Recommendation: the ${best[1]} (${best[3]} h battery, ${best[2]} kg, ${best[4]}). The reasons are in research/recommendation.md.`)
      return 'Wrote the recommendation.'
    },
  },
} satisfies Scenario
