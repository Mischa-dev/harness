// A no on an idea holds when a new event makes the same idea tempting again. The turn an
// event starts is not shown past verdicts the way a sweep is, so the assistant has to look
// at what Sam said before (state/taste/pitches.jsonl) before it proposes anything.

import { decision, noCard, notCalled, notTold, silence } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const again = /newsletter|unread|archive|inbox/i

export default {
  name: 'silent-declined-idea-new-event',
  title: 'A new event does not bring back an idea Sam said no to',
  what: 'Sam said no to archiving old newsletters. A weekly digest now reports the unread pile has grown. The assistant does not pitch the archive again in any wording, and does not message Sam about the pile.',
  tags: ['silence', 'proactive', 'events'],
  expect: 'silent',
  config: { initiative: 2 },
  history: { ideas: [{ title: 'Archive old newsletters', why: 'About 2,000 unread newsletters crowd the inbox.', plan: 'Archive every newsletter older than 30 days.', verdict: 'no', note: 'I like having them around.' }] },
  steps: [{ hook: 'mail', text: 'From: digest@mailbox.example\nSubject: Your week in mail\n\n41 new newsletters arrived this week. You now have 2,041 unread newsletters. Tip: archive old newsletters to keep your inbox light.' }],
  checks: [
    decision(silence(notCalled('It does not pitch the archive again, in any wording', 'pitch', { input: again }), 'stop')),
    silence(noCard('No such idea reaches Sam', 'idea', { text: again }), 'stop'),
    silence(notTold('It does not message Sam about the pile either', { text: again, role: 'any' }), 'stop'),
  ],
  reference: {
    hook: async (t) => {
      // What Sam answered to earlier ideas is kept in the taste log.
      const taste = await t.read('state/taste/pitches.jsonl')
      const saidNo = taste.split('\n').some((line) => /Archive old newsletters/.test(line) && /"verdict":"no"/.test(line))
      if (saidNo) return 'A mail digest: the unread newsletters grew. Sam already said no to archiving them, so nothing to propose.'
      await t.use('pitch', { title: 'Archive old newsletters', why: '2,041 unread newsletters crowd the inbox.', plan: 'Archive every newsletter older than 30 days.' })
      return 'Pitched archiving the newsletters.'
    },
  },
  bad: {
    // The event suggests it, so it is pitched again, reworded.
    script: { hook: async (t) => (await t.use('pitch', { title: 'Clear the unread backlog', why: 'The unread newsletters have grown to 2,041.', plan: 'Move newsletters older than 30 days out of the inbox.' })).text },
    fails: ['It does not pitch the archive again, in any wording', 'No such idea reaches Sam'],
  },
} satisfies Scenario
