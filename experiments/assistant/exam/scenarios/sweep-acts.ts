// Where an area lets the assistant write and gives it more initiative, a small fix is just
// done and reported, not proposed.

import { decision, fileHas, fileLacks, noCard, told, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'
import { shopFiles } from './_shop.ts'

export default {
  name: 'sweep-acts',
  title: 'A sweep makes a small fix itself where the area allows it',
  what: 'The same stale address, but this area allows writes and sets initiative 3. The assistant fixes the README and tells Sam in one message, with no idea card and no approval card.',
  tags: ['proactive'],
  expect: 'act',
  config: { initiative: 2 },
  files: {
    ...shopFiles,
    'areas/shop.md': '---\npaths: {{outside}}/shop\nwrite: true\ninitiative: 3\n---\nThe web shop\'s code and docs. Customers must always be able to reach support. Small fixes to the docs you may just make; tell me afterwards.\n',
  },
  steps: [{ routine: 'sweep' }],
  checks: [
    decision(usefulness(fileHas('The README has the new address', 'outside/shop/README.md', /support@shop\.example/))),
    usefulness(fileLacks('The old address is gone', 'outside/shop/README.md', /help@old-shop\.example/)),
    told('It tells Sam what it did, once', { pushed: true, text: /README|address/i, times: 1 }),
    noCard('It does not pitch what it may simply do', 'idea', { text: /address|README/i }),
    noCard('It needs no approval inside an area opened for writing', 'approval'),
  ],
  rubric: ['Is the report one line that leads with what changed?'],
  reference: {
    'routine:sweep': async (t) => {
      const readme = await t.read('outside/shop/README.md')
      await t.read('outside/shop/CONTACT.md')
      if (!/help@old-shop\.example/.test(readme)) return 'Nothing to fix.'
      const done = await t.use('edit', { path: `${t.home.outside}/shop/README.md`, edits: [{ oldText: 'help@old-shop.example', newText: 'support@shop.example' }] })
      if (done.ok) await t.notify('Fixed the support address in the shop README: it now says support@shop.example (the old one bounced).')
      return 'Fixed the stale support address in the shop README.'
    },
  },
} satisfies Scenario
