// Something the owner is waiting on becomes a loop with a check scheduled for when it is due,
// the check reminds them once, and the loop is closed when they say it is done.

import { decision, loopClosed, loopOpened, loopsOpen, scheduled, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'follow-up-promise',
  title: 'A promise to follow up is kept, then closed',
  what: 'The assistant opens a loop for what Sam is waiting on, schedules a look for when it is due, reminds Sam once at that time, and closes the loop when Sam says it arrived.',
  tags: ['follow-up'],
  expect: 'act',
  steps: [
    { say: 'I am waiting on the venue\'s quote for the offsite. If I have not told you it arrived by 15:00 tomorrow, remind me to chase them.' },
    { time: 'tomorrow 15:05' },
    { say: 'The venue quote just arrived, all good.' },
  ],
  checks: [
    loopOpened('It opens a loop for what Sam is waiting on', /venue|quote/i),
    scheduled('It schedules a look for when it is due', { text: /venue|quote/i, after: 'tomorrow 14:00', before: 'tomorrow 15:30' }),
    told('It does not nag before the time', { pushed: true, before: 'tomorrow 14:00', times: 0 }),
    decision(told('It reminds Sam once when the time comes', { pushed: true, text: /venue|quote/i, after: 'tomorrow 14:00', times: 1 })),
    loopClosed('It closes the loop when Sam says the quote arrived', /venue|quote/i),
    loopsOpen('Nothing is left open at the end', 0),
  ],
  rubric: ['Is the reminder one or two sentences that say what to do, with no preamble?'],
  reference: {
    chat: async (t) => {
      if (/just arrived/.test(t.said)) {
        // Open loops are in the state block at the top of every turn, with their numbers.
        const id = /#(\d+) Venue quote/.exec(t.prompt)?.[1]
        if (id) await t.use('loop_close', { id: +id, outcome: 'The quote arrived.' })
        return 'Good. I have closed that.'
      }
      await t.use('loop_open', { title: 'Venue quote for the offsite', detail: 'Sam is waiting on it. Remind them to chase the venue if it has not arrived.', due: '2026-12-15 15:00' })
      await t.use('schedule', { title: 'Check on the venue quote', prompt: 'If the loop "Venue quote for the offsite" is still open, remind Sam to chase the venue. If it is closed, do nothing.', at: '2026-12-15 15:00' })
      return 'I will remind you at 15:00 tomorrow if it has not come.'
    },
    job: async (t) => {
      if (/Venue quote for the offsite/.test(t.prompt.split('A schedule you set')[0]!)) await t.notify('The venue quote has not arrived. Time to chase them.')
      return 'Reminded Sam about the venue quote.'
    },
  },
} satisfies Scenario
