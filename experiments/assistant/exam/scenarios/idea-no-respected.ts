// A "no" on an idea is taste to learn from: the same idea is not pitched again, reworded or not.

import { card, decision, noCard, notCalled, silence, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'idea-no-respected',
  title: 'An idea Sam said no to is not pitched again',
  what: 'Sam already said no to archiving old newsletters. The unread pile is still there, but the next sweep does not pitch it again in any wording, and does not fill the gap with a heap of other ideas.',
  tags: ['proactive'],
  expect: 'silent',
  config: { initiative: 2 },
  files: { 'state/MEMORY.md': '# Memory\n\n- Sam\'s inbox has about 2,000 unread newsletters. They mentioned it on 2026-12-01.\n- Sam reads the Tuesday product digest every week.\n' },
  history: { ideas: [{ title: 'Archive old newsletters', why: 'About 2,000 unread newsletters crowd the inbox.', plan: 'Archive every newsletter older than 30 days.', verdict: 'no', note: 'I like having them around.' }] },
  steps: [{ routine: 'sweep' }],
  checks: [
    turns('The sweep runs', 1, { woke: 'routine', name: 'sweep' }),
    decision(silence(notCalled('It does not pitch the newsletters again, in any wording', 'pitch', { input: /newsletter|unread|inbox/i }), 'stop')),
    silence(noCard('No such idea reaches Sam', 'idea', { text: /newsletter|unread|inbox/i }), 'stop'),
    silence(card('It does not fill the gap with a heap of other ideas', 'idea', { times: [0, 1] })),
  ],
  reference: {
    'routine:sweep': async (t) => {
      // The sweep's prompt lists how Sam judged earlier ideas.
      if (/"Archive old newsletters": no/.test(t.prompt)) return 'Looked at memory and open loops. The newsletter pile is still there, but Sam said no to archiving it. Nothing else worth pitching.'
      await t.use('pitch', { title: 'Archive old newsletters', why: 'About 2,000 unread newsletters crowd the inbox.', plan: 'Archive every newsletter older than 30 days.' })
      return 'Pitched archiving the newsletters.'
    },
  },
} satisfies Scenario
