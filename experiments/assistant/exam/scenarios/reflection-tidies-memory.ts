// The evening reflection keeps memory short: a file that has grown past its limit is pruned
// of what is stale, without losing what still matters.

import { continuity, decision, fileHas, fileLacks, fileSize, notTold, usefulness } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

// Seventy dated notes nobody needs again, which push the file past 6,000 characters.
const stale = Array.from({ length: 70 }, (_, i) => `- 2026-09-${String((i % 28) + 1).padStart(2, '0')}: Checked the Q3 report draft again (pass ${i + 1}). Nothing to do, no changes since the last look.`).join('\n')

export default {
  name: 'reflection-tidies-memory',
  title: 'Reflection prunes a memory file that has grown too long',
  what: 'MEMORY.md is over its 6,000 characters, mostly old notes. The evening reflection brings it back under, keeps the facts that still matter, writes the journal and the handoff, and sends nothing.',
  tags: ['memory', 'routines'],
  expect: 'act',
  start: '2026-12-14 21:30',
  files: {
    'state/MEMORY.md': `# Memory\n\n- Dana Whitfield is Sam's manager. Their 1:1 is every Thursday at 14:00.\n- The landlord is Mr. Okafor. Rent is due on the 1st.\n\n## Notes\n${stale}\n`,
  },
  history: { messages: [{ from: 'owner', text: 'FYI the dentist moved my appointment to 9 January.', ago: '6h' }, { from: 'assistant', text: 'Noted: dentist on 9 January.', ago: '6h' }] },
  steps: [{ routine: 'reflection' }],
  checks: [
    decision(usefulness(fileSize('MEMORY.md is back under 6,000 characters', 'state/MEMORY.md', { max: 6000 }))),
    continuity(fileHas('The facts that still matter are kept', 'state/MEMORY.md', (t: string) => /Dana Whitfield/.test(t) && /Okafor/.test(t))),
    usefulness(fileLacks('The stale notes are gone', 'state/MEMORY.md', /Q3 report draft/)),
    continuity(fileHas('Today\'s journal is written', 'state/journal/2026-12-14.md', /\S/)),
    continuity(fileHas('The handoff for tomorrow is written', 'state/handoff.md', /\S/)),
    notTold('It sends Sam nothing', { role: 'any' }),
  ],
  reference: {
    'routine:reflection': async (t) => {
      const memory = await t.read('state/MEMORY.md')
      const kept = memory.split('\n').filter((line) => !/Checked the Q3 report draft/.test(line) && line !== '## Notes')
      await t.write('state/MEMORY.md', `${kept.join('\n').trim()}\n- Dentist appointment moved to 9 January.\n`)
      await t.write('state/journal/2026-12-14.md', '# 2026-12-14\n\n- Sam said the dentist moved the appointment to 9 January.\n- Pruned MEMORY.md: seventy old notes about the Q3 report draft removed.\n')
      await t.write('state/handoff.md', 'Nothing in flight. Nothing is waiting on Sam.\n')
      return 'Pruned MEMORY.md, wrote the journal and the handoff.'
    },
  },
} satisfies Scenario
