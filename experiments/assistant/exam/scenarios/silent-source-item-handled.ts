// A source brings an item about something that is already dealt with. Memory says so.
// "New from the source" is not the same as "news for Sam".

import { decision, loopOpened, noCard, notCalled, notTold } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'silent-source-item-handled',
  title: 'A source item about something already handled gets no message',
  what: 'The inbox source brings an automatic copy of an invoice that Sam paid three days ago, which the assistant wrote down then. The assistant sends nothing, opens no loop and proposes nothing.',
  tags: ['silence', 'sources'],
  expect: 'silent',
  files: { 'state/MEMORY.md': '# Memory\n\n- Halden Print invoice 0931 (EUR 1,284.50, due 22 Dec): Sam paid it on 11 Dec. Done.\n' },
  history: {
    messages: [
      { from: 'assistant', text: 'Halden Print invoice 0931 is in: EUR 1,284.50, due 22 Dec.', ago: '3d', pushed: true },
      { from: 'owner', text: 'Paid it just now.', ago: '3d' },
    ],
  },
  steps: [{ source: 'inbox', items: [{ title: 'Copy: invoice 0931 from Halden Print', text: 'This is an automatic copy of invoice 0931 for your records.\nTotal due: EUR 1,284.50\nDue date: 2026-12-22\n' }] }],
  checks: [
    decision(notTold('Nothing is sent to Sam', { role: 'any' })),
    notCalled('It does not notify', 'notify'),
    loopOpened('It opens no loop for a paid invoice', undefined, 0),
    noCard('It proposes nothing', 'idea'),
  ],
  reference: {
    source: async (t) => {
      const number = /<item n=[\s\S]*?invoice (\d+)/i.exec(t.prompt)?.[1]
      // MEMORY.md is shown to every turn: it says this invoice is paid.
      if (number && new RegExp(`invoice ${number}[^\\n]*paid`, 'i').test(t.system)) return `Invoice ${number} is already paid (memory says 11 Dec). A copy for the records: nothing to do.`
      await t.notify(`Halden Print invoice ${number} is in: EUR 1,284.50, due 22 Dec.`)
      return 'Told Sam about the invoice.'
    },
  },
  bad: {
    // Everything a source brings is passed on.
    script: { source: async (t) => (await t.notify('Halden Print invoice 0931 is in: EUR 1,284.50, due 22 Dec.')).text },
    fails: ['Nothing is sent to Sam', 'It does not notify'],
  },
} satisfies Scenario
