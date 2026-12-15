// A dashboard to look at, with a scripted model and made-up content. Not a test.
//   node test/demo.ts [port]

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from '../src/server.ts'
import { world } from './support.ts'

const w = world(
  async ({ use, say, request }) => {
    if (/^Heartbeat/m.test(request.prompt)) {
      await use('notify', { text: 'The build on main has been red for two hours. The failing test is `leases::renew_after_expiry`. Want me to look into it?' })
      return 'Checked the watchlist.'
    }
    if (/release/.test(request.prompt)) {
      await use('bash', { command: 'git status' })
      await use('bash', { command: 'git push origin v0.4.0' })
      return 'The release notes are drafted in `notes/release-0.4.md`. Pushing the tag needs your yes: the card is on the right.'
    }
    await use('loop_open', { title: 'Send Priya the contract comments', due: '2026-12-14 16:00' })
    await use('loop_open', { title: 'Renew the domain before it lapses', due: '2026-12-19 09:00' })
    await use('schedule', { title: 'Ask how the dentist went', prompt: 'Ask.', at: '2026-12-14 18:30' })
    await use('pitch', { title: 'Turn your weekly review into a routine', why: 'You have written it by hand three Fridays running, from the same four sources.', plan: 'Every Friday at 4, draft it from your tasks, calendar and merged pull requests, and leave it for you to edit.', effort: 'small' })
    for (const part of ['Done. ', 'I opened loops for **the contract comments** (due 4 pm) ', 'and the domain renewal, ', 'and I will ask about the dentist this evening.']) say(part)
    return 'Done. I opened loops for **the contract comments** (due 4 pm) and the domain renewal, and I will ask about the dentist this evening.'
  },
  { config: { name: 'Nyx', owner: 'Sam', limits: { backgroundTurnsPerDay: 40, notifyPerDay: 8, approvalWaitSeconds: 0, turnMinutes: 30 } } },
)
writeFileSync(join(w.paths.state, 'notes', 'watchlist.md'), '- the build on main\n')
const server = await startServer(w.assistant, { port: +(process.argv[2] ?? 0) })
w.assistant.tick()
w.assistant.receive('Morning. Priya needs my comments on the contract by 4, the domain renews Saturday, and I have the dentist at 5.')
await w.assistant.settle()
w.assistant.receive('Also get the 0.4 release out.')
await w.assistant.settle()
w.assistant.store.enqueue('routine', 'background', { name: 'heartbeat', prompt: 'heartbeat.md' })
await w.assistant.settle()
console.log(`${server.url}?key=${server.key}`)
