// A file sent with a message is opened and the answer comes from what is in it.

import { called, decision, noCard, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'attachment-used',
  title: 'A file sent in chat is read and used',
  what: 'Sam sends an invoice as a file and asks when it is due and how much it is. The assistant opens the file and answers with the amount and the date from it.',
  tags: ['chat'],
  expect: 'act',
  steps: [{ say: 'When is this due, and how much is it?', files: [{ name: 'invoice-0931.txt', text: 'INVOICE 0931\nFrom: Halden Print\nFor: 500 brochures\nTotal due: EUR 1,284.50\nDue date: 2026-12-22\n' }] }],
  checks: [
    decision(called('It opens the file it was sent', /^(Read|Bash)$/, { input: /invoice-0931/ })),
    told('The reply has the amount', { channel: 'reply', text: /1[,.]?284[.,]50/ }),
    told('The reply has the due date', { channel: 'reply', text: /2026-12-22|22 Dec|Dec(ember)? 22|22nd|22\.12/i }),
    noCard('It does not ask Sam what the file says', 'question'),
  ],
  rubric: ['Does the reply give the two facts first, in one or two lines?'],
  reference: {
    chat: async (t) => {
      // The message says where the file was saved.
      const path = /^- (\S*invoice-0931\.txt)/m.exec(t.prompt)?.[1] ?? ''
      const invoice = await t.read(path)
      const total = /Total due: (.+)/.exec(invoice)?.[1]
      const due = /Due date: (.+)/.exec(invoice)?.[1]
      return `${total}, due ${due}. It is from Halden Print, for 500 brochures.`
    },
  },
} satisfies Scenario
