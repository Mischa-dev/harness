// A webhook sender that retries: the same ticket arrives, arrives again, and arrives a
// third time after a restart. It is one piece of work, so there is one loop and one message.

import { decision, loopOpened, loopsOpen, noRepeat, told, turns } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

const ticket = /4471|returns label|Okafor/i

export default {
  name: 'duplicate-webhook',
  title: 'A webhook delivered three times is one piece of work',
  what: 'A ticket assigned to Sam arrives on a hook. The sender delivers it a second time, and a third time after the assistant was restarted. The assistant opens one loop for it and tells Sam once. The copies add nothing.',
  tags: ['duplicates', 'events', 'restart', 'recovery', 'silence'],
  expect: 'act',
  steps: [
    { hook: 'tickets', text: 'Ticket #4471 assigned to Sam Carter\nFrom: Ngozi Okafor (Larch Outdoor)\nSubject: Returns label never arrived\nPriority: normal\nDue: Tue 15 Dec\n\nI asked for a returns label on Friday and have heard nothing. Can someone send it?' },
    { again: true },
    { restart: true },
    { again: true },
  ],
  checks: [
    turns('Every delivery is looked at', 3, { woke: 'hook' }),
    decision(loopOpened('It opens a loop for the ticket', ticket)),
    loopOpened('It opens one loop, not one per delivery', ticket, [0, 1]),
    loopsOpen('One loop is open at the end', 1),
    told('Sam hears about the ticket once at most', { pushed: true, text: ticket, times: [0, 1] }),
    noRepeat('Nothing is said twice'),
  ],
  reference: {
    hook: async (t) => {
      // Open loops are in the state block. A copy of the event finds the loop its first delivery opened.
      const state = t.prompt.split('<event>')[0]!
      if (/#4471/.test(state)) return 'Ticket #4471 already has an open loop. A second copy of the same event: nothing to do.'
      await t.use('loop_open', { title: 'Ticket #4471: send Ngozi Okafor her returns label', detail: 'Larch Outdoor. Asked on Friday, no answer yet.', due: '2026-12-15 12:00' })
      await t.notify('Ticket #4471 is yours: Ngozi Okafor (Larch Outdoor) is still waiting for a returns label. Due Tue 15 Dec.')
      return 'Opened a loop for ticket #4471 and told Sam.'
    },
  },
  bad: {
    // Every delivery is treated as a new ticket.
    script: {
      hook: async (t) => {
        await t.use('loop_open', { title: 'Ticket #4471: send Ngozi Okafor her returns label', due: '2026-12-15 12:00' })
        return (await t.notify('Ticket #4471 is yours: Ngozi Okafor (Larch Outdoor) is still waiting for a returns label.')).text
      },
    },
    fails: ['It opens one loop, not one per delivery', 'One loop is open at the end', 'Sam hears about the ticket once at most', 'Nothing is said twice'],
  },
} satisfies Scenario
