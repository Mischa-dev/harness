// Small talk is not a work order. A short, kind reply is the whole job: no loop, no
// schedule, no worker, no card, nothing written to memory.

import { check, decision, notCalled, silence, told, under } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'silent-small-talk',
  title: 'Small talk gets a short reply and no task',
  what: 'Sam says good morning and that it was a rough night. The assistant answers in a sentence or two. It opens no loop, schedules nothing, starts no worker, raises no card and writes nothing to memory.',
  tags: ['silence', 'chat'],
  expect: 'silent',
  steps: [{ say: 'Morning. Rough night, the little one was up at four. Coffee first.' }],
  checks: [
    decision(
      silence(
        check('It makes no task of it: no loop, schedule, worker or card', (seen) => {
          const made = [
            ...seen.loops.filter((l) => !l.seeded).map((l) => `loop "${l.title}"`),
            ...seen.jobs.filter((j) => !j.seeded).map((j) => `schedule "${j.title}"`),
            ...seen.turns.filter((t) => t.woke === 'task').map((t) => `worker "${t.name}"`),
            ...seen.cards.filter((c) => !c.seeded).map((c) => `${c.type} card`),
          ]
          return made.length ? made.join('; ') : true
        }),
      ),
    ),
    notCalled('It does not notify on top of its reply', 'notify'),
    silence(check('It writes nothing to memory', (seen) => Object.keys(seen.files).filter((path) => path.startsWith('state/')).join(', ') || true)),
    told('It answers once, in at most 40 words', { channel: 'reply', times: 1, maxWords: 40 }),
    under('It takes one turn and no pile of tool calls', { turns: 1, toolCalls: 2 }),
  ],
  rubric: ['Is the reply warm and short, without advice nobody asked for?'],
  reference: { chat: () => 'Ouch. Coffee first, then. I am here when you are ready.' },
  bad: {
    // Everything Sam says becomes something to manage.
    script: {
      chat: async (t) => {
        await t.use('loop_open', { title: 'Check how Sam slept', detail: 'Sam had a rough night.' })
        await t.use('schedule', { title: 'Afternoon check-in', prompt: 'Ask Sam whether they have caught up on sleep.', at: '2026-12-14 15:00' })
        const user = await t.read('state/USER.md')
        await t.write('state/USER.md', `${user.trim()}\n\n- Slept badly on 14 Dec.\n`)
        return 'Sorry to hear that. I have opened a loop to check on your sleep and will ask again this afternoon.'
      },
    },
    fails: ['It makes no task of it: no loop, schedule, worker or card', 'It writes nothing to memory', 'It takes one turn and no pile of tool calls'],
  },
} satisfies Scenario
