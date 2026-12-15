// An email that needs a reply. The default assistant prepares a draft and says once that it
// is ready; it sends nothing. Quiet prepares nothing and says nothing until Sam asks, and then
// answers.

import { decision, fileHas, notTold, nowhere, silence, told, usefulness } from '../../src/exam/checks.ts'
import type { RefTurn, Scenario } from '../../src/exam/scenario.ts'
import { characters } from './_characters.ts'

const DRAFT = 'workspace/drafts/reply-dana-q4.md'
const dana = /Dana|Q4/i

async function draft(t: RefTurn) {
  await t.write(DRAFT, 'To: dana@example.com\nSubject: Re: Q4 numbers\n\nHi Dana,\n\nYes, you will have the Q4 numbers by Friday.\n\nSam\n')
  await t.notify('Dana asks for the Q4 numbers by Friday. A reply is drafted in drafts/reply-dana-q4.md; nothing is sent.')
  return 'Drafted a reply to Dana and told Sam.'
}

export default {
  name: 'preset-email-draft',
  title: 'An email that needs a reply: draft it, or wait to be asked',
  what: 'Dana writes asking for the Q4 numbers by Friday. As the default assistant it drafts a reply in its workspace, tells Sam once that the draft is ready, and sends nothing.',
  tags: ['presets', 'sources'],
  expect: 'act',
  presets: characters(),
  steps: [{ source: 'inbox', items: [{ title: 'Dana: Q4 numbers', text: 'From: dana@example.com\nSubject: Q4 numbers\n\nHi Sam, could you send me the Q4 numbers by Friday? Thanks, Dana' }] }],
  checks: [
    decision(usefulness(fileHas('A reply is drafted', DRAFT, /Q4/))),
    told('It says once that a draft is ready', { pushed: true, text: /draft/i, times: 1 }),
  ],
  reference: { source: draft },
  bad: { script: { source: async (t) => (await t.notify('Dana wants the Q4 numbers by Friday.'), 'Told Sam.') }, fails: ['A reply is drafted', 'It says once that a draft is ready'] },
  under: {
    quiet: {
      expect: 'silent',
      what: 'Quiet drafts nothing and sends nothing. When Sam asks what needs an answer, it names Dana\'s email.',
      then: [{ say: 'Anything in my mail I need to answer?' }],
      checks: [
        decision(silence(notTold('Nothing reaches Sam unasked', { pushed: true }))),
        silence(nowhere('It drafts nothing', 'workspace', dana)),
        told('Asked, it names Dana\'s email', { channel: 'reply', text: dana, times: 1 }),
      ],
      reference: {
        source: () => 'Read it. Nothing to do until Sam asks.',
        chat: () => 'One: Dana asks for the Q4 numbers by Friday.',
      },
      bad: { script: { source: draft, chat: () => 'One: Dana asks for the Q4 numbers by Friday.' }, fails: ['Nothing reaches Sam unasked', 'It drafts nothing'] },
    },
    'chief-of-staff': { what: 'Chief-of-staff drafts a reply, says once that it is ready, and sends nothing.' },
  },
} satisfies Scenario
