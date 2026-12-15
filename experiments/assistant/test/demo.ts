// A dashboard to look at, with a scripted model and made-up content. Not a test.
//   node test/demo.ts [port]      port 0 picks a free one; the address to open is printed
//
// Everything lives in a throwaway home, time is a clock this file moves, and no model is ever
// called: the "model" is the script below, which picks what to do from the words of the prompt.
// To show something new in the demo, add a branch to the script and a line to "the story".
// The optional parts (sandbox, memory health, history, sources, exam) answer with their real
// routes when they are loaded; the stand-ins at the end only fill in for a part that is missing.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DAY, HOUR, MINUTE, localDay } from '../src/clock.ts'
import type { TurnRequest } from '../src/engine.ts'
import { registerRoute, routeList } from '../src/registry.ts'
import { startServer } from '../src/server.ts'
import { MORNING, TZ, world, type World } from './support.ts'

/** Real waiting, so that what is typed into the page streams back at a speed a person can watch. */
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** False while the story is being laid down, true once the page is live. */
let live = false
const beat = async (seconds: number) => {
  if (live) await pause(350)
  else w.clock.advance(seconds * 1000)
}

const table = `Here is how the two quotes compare for the year:

| | Northwind | Fjord |
|---|---:|---:|
| Monthly price | 24.00 | 31.00 |
| Included traffic | 2 TB | unmetered |
| Backups | weekly | daily |
| Notice to leave | 90 days | 30 days |

**Fjord costs 84 more a year** and gets you daily backups and a short notice period. Northwind only wins if traffic stays under 2 TB, and last month you used 1.7.

My pick is Fjord. If you agree I will draft the cancellation for the old plan, which needs this in the config:

\`\`\`toml
[deploy]
provider = "fjord"
region = "eu-north"
\`\`\`

Sources: [Northwind pricing](https://example.com/northwind) and the PDF you saved under \`workspace/quotes/\`.`

const brief = `Good morning. Three things today:

1. **Contract comments for Priya** are due at 4 pm. Your notes are in \`notes/contract-comments.md\`; two clauses are still marked "ask".
2. The **domain renews Saturday**. The card on file expires this month.
3. Dentist at 5 pm, so the afternoon is short.

Nothing else needs you. The build on main was green overnight.`

const report = `The hosting comparison is done.

- Fjord is the better fit: daily backups, 30 days notice, unmetered traffic.
- It costs 84 more a year than Northwind.
- I saved the full table as \`workspace/quotes/comparison.md\`.

Say the word and I will draft the cancellation for the old plan.`

const changelog = { path: '/srv/app/CHANGELOG.md', oldText: '## Unreleased\n\n- Faster startup.', newText: '## 0.4.0 (2026-12-14)\n\n- Faster startup.\n- Leases renew before they expire.' }

let heartbeats = 0
const w: World = world(
  async (api) => {
    const { use, say, request } = api
    const p = request.prompt
    const stopped = () => new Promise<never>((_, reject) => request.signal.addEventListener('abort', () => reject(Error('Stopped.'))))

    // --- routines and other turns nobody is watching ---
    if (/^Heartbeat/m.test(p)) {
      await use('read', { path: join(w.paths.state, 'notes', 'watchlist.md') })
      await beat(3)
      if (heartbeats++ === 0) {
        await use('bash', { command: 'gh run list --branch main --limit 3' })
        await beat(5)
        await use('notify', { text: 'The build on main has been red for two hours. The failing test is `leases::renew_after_expiry`, and it started with the merge of "shorter lease timeout". Want me to look into it?' })
        return 'Checked the watchlist: the build on main is red, and I told Sam.'
      }
      return 'Checked the open loops and the watchlist. Nothing needs anyone.'
    }
    if (/^Morning brief/m.test(p)) {
      await use('read', { path: join(w.paths.state, 'handoff.md') })
      await beat(4)
      await use('notify', { text: brief })
      return 'Sent the morning brief.'
    }
    if (/^Sweep/m.test(p)) {
      await use('search_history', { query: 'branches' })
      await beat(6)
      await use('grep', { path: '.git/packed-refs', pattern: 'refs/heads' })
      await beat(4)
      await use('pitch', { title: 'Delete the 14 branches that are already merged', why: 'They make the branch list hard to read, and you said last week you could not find the one you wanted.', plan: 'List them for you first, then delete the ones merged more than a month ago, local and remote. Nothing unmerged is touched.', effort: '10 minutes' })
      return 'Looked for work worth doing and proposed one thing.'
    }
    if (/^Evening reflection/m.test(p)) {
      const file = join(w.paths.state, 'USER.md')
      await use('edit', { path: file, oldText: '- Prefers short answers.', newText: '- Prefers short answers, with the number first.' })
      // The scripted engine only asks; the demo makes the change itself, so the history has something to show.
      writeFileSync(file, readFileSync(file, 'utf8').replace('- Prefers short answers.', '- Prefers short answers, with the number first.'))
      await beat(5)
      return 'Updated USER.md with one thing learned today and wrote the handoff.'
    }
    if (/^Improvement review/m.test(p)) throw Error('The model did not answer: the provider said it is overloaded (529). It will be tried again.')
    if (/Something new came in from/.test(p)) {
      await use('read', { path: join(w.paths.workspace, 'inbox', 'invoice-1182.txt') })
      await beat(3)
      await use('bash', { command: 'mv workspace/inbox/invoice-1182.txt ~/Documents/invoices/2026/' })
      return 'A new invoice arrived in the inbox folder. Filing it needs a yes, because the turn read a file from outside.'
    }
    if (/A task handed over to you as a worker/.test(p)) {
      if (/three drafts/.test(p)) {
        await use('read', { path: join(w.paths.workspace, 'contract', 'draft-v1.pdf') })
        await beat(30)
        return stopped()
      }
      if (/bundle/.test(p)) {
        await use('progress', { steps: [{ text: 'Measure the bundle as it is', state: 'done' }, { text: 'Find the three largest imports', state: 'doing' }, { text: 'Try lazy loading for the editor', state: 'todo' }, { text: 'Write up what it saves', state: 'todo' }] })
        await beat(20)
        await use('grep', { path: 'src', pattern: "from '" })
        await beat(40)
        await use('read', { path: 'dist/stats.json' })
        return stopped()
      }
      await use('read', { path: join(w.paths.workspace, 'quotes', 'northwind.txt') })
      await beat(8)
      await use('read', { path: join(w.paths.workspace, 'quotes', 'fjord.txt') })
      await beat(9)
      await use('write', { path: join(w.paths.workspace, 'quotes', 'comparison.md'), content: '# Hosting quotes\n\nFjord: 31.00 a month, daily backups.\nNorthwind: 24.00 a month, weekly backups.\n' })
      await beat(6)
      await use('notify', { text: report })
      return 'Compared the quotes and told Sam.'
    }
    if (/said yes to this call/.test(p)) {
      // The prompt names the one call that was approved; the script runs exactly that.
      const call = /waiting on them:\n\n\w+: (.*)/.exec(p)?.[1] ?? ''
      if (call.startsWith('Write')) {
        await use('edit', changelog)
        await beat(3)
        return 'The changelog has the 0.4.0 entry now.'
      }
      await use('bash', { command: call })
      await beat(4)
      return call.startsWith('mv') ? 'Filed the invoice under Documents/invoices/2026.' : 'The tag `v0.4.0` is pushed. The release build has started.'
    }
    if (/answered a question you asked/.test(p)) {
      await beat(2)
      return `Thanks. I will book it for ${/Their answer: (.*)/.exec(p)?.[1] ?? 'then'} and put it in your calendar.`
    }
    if (/said "do it" to your idea/.test(p)) {
      await use('progress', { steps: [{ text: 'Collect what the idea needs', state: 'doing' }, { text: 'Do it', state: 'todo' }, { text: 'Tell Sam how it went', state: 'todo' }] })
      await beat(6)
      await use('notify', { text: 'Started on it. I will tell you when it is done.' })
      return 'Started.'
    }

    // --- chat ---
    const text = /says:\n\n([\s\S]*)/.exec(p)?.[1] ?? p
    if (/^Morning\. Priya/.test(text)) {
      await use('loop_open', { title: 'Send Priya the contract comments', due: '2026-12-14 16:00' })
      await beat(2)
      await use('loop_open', { title: 'Renew the domain before it lapses', due: '2026-12-19 09:00' })
      await beat(2)
      await use('loop_open', { title: 'Reply to the landlord about the boiler' })
      await beat(2)
      await use('schedule', { title: 'Ask how the dentist went', prompt: 'Ask Sam how the dentist went, in one line.', at: '2026-12-14 18:30' })
      await use('schedule', { title: 'Weekly review draft', prompt: 'Draft the weekly review.', cron: '0 16 * * 5' })
      writeFileSync(join(w.paths.state, 'MEMORY.md'), readFileSync(join(w.paths.state, 'MEMORY.md'), 'utf8') + '- Priya wants the contract comments by 4 pm on the 14th.\n')
      await beat(3)
      return 'Done. I opened loops for **the contract comments** (due 4 pm), the domain renewal and the landlord, and I will ask about the dentist this evening.'
    }
    if (/hosting quotes/.test(text)) {
      await use('delegate', { title: 'Compare the two hosting quotes', brief: 'Read workspace/quotes/northwind.txt and workspace/quotes/fjord.txt, compare price, traffic, backups and notice, and save a table.' })
      await beat(3)
      await use('read', { path: join(w.paths.workspace, 'quotes', 'northwind.txt') })
      await beat(7)
      return table
    }
    if (/release/.test(text)) {
      await use('progress', { steps: [{ text: 'Draft the release notes', state: 'done' }, { text: 'Tag v0.4.0', state: 'done' }, { text: 'Push the tag', state: 'doing' }, { text: 'Watch the release build', state: 'todo' }] })
      await beat(8)
      await use('bash', { command: 'git status --short' })
      await beat(3)
      await use('edit', changelog)
      await beat(4)
      await use('bash', { command: 'git push origin v0.4.0' })
      return 'The release notes are drafted in `notes/release-0.4.md` and the tag exists here. Two things wait for your yes: the changelog edit and pushing the tag. Both cards are under **Now**.'
    }
    if (/dinner|table for/.test(text)) {
      await use('ask_owner', { question: 'Which evening should I book the table at Osteria for?', options: ['Thursday 7 pm', 'Friday 8 pm', 'Saturday 7 pm'] })
      await beat(3)
      return 'I asked which evening you want. Once you pick, I will book it and add it to your calendar.'
    }
    if (/bundle/.test(text)) {
      await use('delegate', { title: 'Find out why the app bundle grew', brief: 'The app bundle grew by 300 kB this month. Measure it, find the three largest imports, try lazy loading for the editor, and write up what it saves.' })
      await beat(2)
      await use('delegate', { title: 'List what changed between the contract drafts', brief: 'Read the three drafts of the contract in workspace/contract and list what changed from one to the next, clause by clause.' })
      await use('delegate', { title: 'Sort the scanned receipts by month', brief: 'Sort the scans in workspace/receipts into folders by month and list any that cannot be read.' })
      await beat(2)
      return 'Three workers are lined up: the bundle, and while I was at it the contract drafts and the receipts you mentioned on Friday. Two run at once, the third waits. You can watch them under **Work**.'
    }

    // --- anything typed into the page while the demo runs ---
    await use('search_history', { query: text.slice(0, 40) })
    await beat(2)
    await use('read', { path: join(w.paths.state, 'MEMORY.md') })
    await beat(2)
    const parts = ['This is the demo, so a script is answering, not a model. ', 'It streams like the real thing though:\n\n', '- what you type is **queued** when nothing is running\n', '- and **steers** the running turn when something is\n\n', 'You wrote: ', `"${text.trim().slice(0, 200)}".`]
    let answer = ''
    for (const part of parts) {
      say(part)
      answer += part
      await beat(1)
    }
    // Reading api.steered is what a model does when it sees a message that arrived mid-turn.
    const added = api.steered.map((s) => s.replace(/^[^\n]*:\s*\n+/, '').trim())
    if (added.length) {
      const more = `\n\nWhile I was answering you added: ${added.map((s) => `"${s}"`).join(', ')}. Noted.`
      say(more)
      answer += more
    }
    return answer
  },
  {
    at: MORNING - 2 * DAY,
    config: {
      name: 'Nyx',
      owner: 'Sam',
      initiative: 3,
      profiles: { main: { use: 'pi', model: 'demo/large' }, small: { use: 'pi', model: 'demo/small' } },
      lanes: { chat: { profile: 'main', concurrency: 1 }, background: { profile: 'small', concurrency: 1 }, worker: { profile: 'main', concurrency: 2, withoutTools: ['delegate'] } },
      limits: { approvalWaitSeconds: 0, dailyCost: 4, monthlyCost: 60 },
    } as never,
  },
)

// The scripted engine reports no tokens. Give each turn a believable size, so usage and the inspector have numbers.
const run = w.engine.run.bind(w.engine)
w.engine.run = async (request: TurnRequest) => {
  const result = await run(request)
  const model = request.choice.model ?? 'demo/large'
  const tokens = 2400 + ((request.prompt.length * 7 + result.text.length * 13) % 9000)
  return { ...result, model, tokens, cost: +(tokens * (model.endsWith('small') ? 0.000004 : 0.00003)).toFixed(4) }
}

// --- files to look at -----------------------------------------------------------------------------

const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const { paths, assistant, clock } = w
const { store } = assistant
put(join(paths.state, 'USER.md'), '# Sam\n\n- Works on the app most mornings; meetings after lunch.\n- Prefers short answers.\n- Priya is the lawyer on the contract. Reply to her the same day.\n- Do not message after 10 pm unless something is on fire.\n')
put(join(paths.state, 'MEMORY.md'), '# What I keep in mind\n\n- The release checklist lives in `notes/release.md`.\n- The domain is registered at the same place as the mail; renewing needs the card on file.\n- Hosting: two quotes are in `workspace/quotes/`. Sam leans towards daily backups.\n- When the build is red, look at the last merge first.\n')
put(join(paths.state, 'notes', 'watchlist.md'), '- the build on main\n- the domain renewal (Saturday)\n- replies from Priya\n')
put(join(paths.state, 'notes', 'contract-comments.md'), '# Contract comments\n\n- 4.2 Liability cap: ask for 12 months of fees, not 6.\n- 7.1 Notice: 30 days is fine.\n- 9.3 Governing law: ask Priya.\n- 11 Data: ask Priya whether the annex covers backups.\n')
put(join(paths.state, 'notes', 'release.md'), '# Release checklist\n\n1. Changelog entry\n2. Tag\n3. Push the tag (needs a yes)\n4. Watch the release build\n5. Post the notes\n')
put(join(paths.state, 'journal', '2026-12-13.md'), '# Sunday\n\nQuiet day. Compared the hosting quotes. One idea proposed, one failed routine (the provider was overloaded).\n')
put(join(paths.state, 'skills', 'release', 'SKILL.md'), '---\nname: release\ndescription: How to cut a release of the app.\n---\n\nFollow `notes/release.md`. Never push a tag without a yes.\n')
put(join(paths.areas, 'app.md'), `---\npaths: ${join(paths.workspace, 'app')}\nwrite: true\ninitiative: 3\n---\nThe app is the main project. Small fixes: just do them on a branch and tell me. Anything that changes behaviour: ask first.\n`)
put(join(paths.workspace, 'quotes', 'northwind.txt'), 'Northwind hosting: 24.00 a month, 2 TB traffic, weekly backups, 90 days notice.\n')
put(join(paths.workspace, 'quotes', 'fjord.txt'), 'Fjord hosting: 31.00 a month, unmetered, daily backups, 30 days notice.\n')
put(join(paths.workspace, 'inbox', 'welcome.txt'), 'Drop files here and Nyx looks at them.\n')

// --- spending before today: six weeks of it, quieter at weekends -------------------------------------

for (let back = 44; back >= 1; back--) {
  const at = MORNING - back * DAY
  const day = localDay(at, TZ)
  const weekend = [0, 6].includes(new Date(at).getUTCDay())
  const wave = 0.75 + 0.5 * Math.abs(Math.sin(back * 1.7))
  const busy = (weekend ? 0.35 : 1) * wave
  store.addUsage(day, 'chat', 'demo/large', Math.round(52_000 * busy), +(1.35 * busy).toFixed(3))
  store.addUsage(day, 'background', 'demo/small', Math.round(96_000 * wave), +(0.38 * wave).toFixed(3))
  if (back % 3 !== 0) store.addUsage(day, 'worker', 'demo/large', Math.round(38_000 * busy), +(0.95 * busy).toFixed(3))
  if (back % 5 === 0) store.addUsage(day, 'review', 'demo/small', 6_000, 0.03)
}

// --- older conversation, so the chat has days to scroll back through -------------------------------

const earlier: [string, string][] = [
  ['Can you find the email where Priya sent the first draft?', 'It is from 2 December, subject "Draft v1 for review". The attachment is saved as `workspace/contract/draft-v1.pdf`.'],
  ['What did I say about the logo colours?', 'On 28 November you picked the darker green and asked to keep the old one for print.'],
  ['Remind me to call the bank tomorrow at 9.', 'Set for tomorrow at 9:00.'],
  ['How long did the test suite take last night?', '11 minutes 40 seconds, about a minute slower than last week. The slowest file is `leases.test.ts`.'],
  ['Summarise the meeting notes from Tuesday.', 'Three decisions:\n\n1. Ship 0.4 before the holidays.\n2. Move hosting in January.\n3. Priya reviews the contract, you send comments by the 14th.'],
  ['Is the domain on auto-renew?', 'No. It renews by hand, on 19 December. I opened a loop for it.'],
  ['Draft a reply to the landlord: the boiler is still making that noise.', 'Drafted in `notes/landlord-reply.md`. It asks for a visit this week and offers Wednesday or Thursday morning.'],
  ['What is left on the release?', 'Changelog, tag, push. The notes are drafted.'],
  ['Did the backup run?', 'Yes, at 3:10 this morning. 2.1 GB, no errors.'],
  ['Find me a slot for a haircut this week.', 'Thursday 12:30 is free and close to the office. Want me to add it?'],
  ['Yes, add it.', 'Added: haircut, Thursday 12:30.'],
  ['Which tests are flaky?', 'Two this month: `leases::renew_after_expiry` (4 of 60 runs) and `upload::large_file` (2 of 60).'],
  ['Thanks. Keep an eye on the first one.', 'It is on the watchlist now.'],
  ['What did the reviewer say about the pull request?', 'One real finding: the retry does not back off. The rest are style. I fixed the retry on the branch and left the style notes for you.'],
  ['Book the train for Friday morning.', 'The 7:42 has seats. Booking needs your card, so I left the page open in the browser and stopped there.'],
  ['How much did we spend on hosting this year?', 'About 276 so far: 23 a month. The two new quotes are 24 and 31.'],
  ['Turn the notes from the call into tasks.', 'Five tasks created, two assigned to you. The list is in `notes/call-tasks.md`.'],
  ['What is on tomorrow?', 'Stand-up at 9:30, lunch with Ana at 12, and the contract call at 3.'],
  ['Move lunch with Ana to 12:30.', 'Moved. Ana has been told.'],
  ['Why was the build slow today?', 'The cache was cold after the runner image changed. The second run was back to normal.'],
  ['Write a short thank-you to the design team.', 'Here is a draft:\n\n> Thank you for turning the icons around so quickly. The new set is clearer at small sizes, which is exactly what we needed.\n\nSay if you want it warmer or shorter.'],
  ['Shorter.', '> Thank you for the quick turnaround on the icons. They read much better at small sizes.'],
  ['Good. Send it.', 'Sent.'],
  ['Any news from Priya?', 'Not since Thursday. Her last message said comments by the 14th are fine.'],
  ['What changed in the dependency update?', 'Twelve packages, all minor. One to know about: the date library now treats week 1 differently, which touches the weekly report.'],
  ['Check whether the report is affected.', 'It is not: the report computes weeks itself. I added a test that pins it.'],
  ['When does the certificate expire?', 'On 3 February. Renewal is automatic and last ran without errors.'],
  ['Clean up the downloads folder.', 'Moved 31 files into dated folders. Three installers are older than a year; deleting them needs your yes.'],
  ['Delete them.', 'Deleted.'],
  ['What should I read before the contract call?', 'Clauses 4.2, 9.3 and 11. Your notes mark the last two as "ask".'],
]
earlier.forEach(([asked, answered], i) => {
  clock.set(MORNING - 12 * DAY + Math.floor(i / 3) * DAY + (i % 3) * 3 * HOUR + i * 7 * MINUTE)
  store.say('user', asked, null, 'dashboard')
  clock.advance(20_000)
  store.say('assistant', answered, null, 'reply')
})

// --- the story: two days of work, ending now ---------------------------------------------------------

const said = async (text: string) => {
  assistant.receive(text)
  await assistant.settle()
}
const routine = async (name: string) => {
  assistant.runRoutine(name)
  await assistant.settle()
}

clock.set(MORNING - DAY + 4 * HOUR) // Sunday afternoon
await said('Compare the two hosting quotes for me.')
clock.advance(40 * MINUTE)
await routine('sweep')
clock.advance(2 * HOUR)
await routine('improve')
clock.set(MORNING - DAY + 11.5 * HOUR)
await routine('reflection')

clock.set(MORNING - 105 * MINUTE) // Monday, 8:15
await routine('morning')
clock.set(MORNING - 20 * MINUTE)
await said('Morning. Priya needs my comments on the contract by 4, the domain renews Saturday, and I have the dentist at 5.')
clock.advance(6 * MINUTE)
await said('Also get the 0.4 release out.')
clock.advance(5 * MINUTE)
await routine('heartbeat')
clock.advance(4 * MINUTE)
await said('And find a table for dinner with Ana at Osteria this week.')

// A watched folder: the first check only records what is there, the second finds the new file and wakes the assistant.
try {
  const { checkSource } = (await import('../src/parts/sources.ts')) as { checkSource: (a: typeof assistant, name: string, options: { save?: boolean; wake?: boolean }) => Promise<unknown> }
  const config = JSON.parse(readFileSync(paths.config, 'utf8')) as Record<string, unknown>
  config.sources = {
    inbox: { kind: 'file', path: join(paths.workspace, 'inbox'), everyMinutes: 10, note: 'Invoices and scans land here. File invoices by year.' },
    quotes: { kind: 'file', path: join(paths.workspace, 'quotes'), everyMinutes: 60, trusted: true },
  }
  writeFileSync(paths.config, JSON.stringify(config, null, 2))
  assistant.reload()
  await checkSource(assistant, 'inbox', { save: true })
  await checkSource(assistant, 'quotes', { save: true })
  clock.advance(2 * MINUTE)
  put(join(paths.workspace, 'inbox', 'invoice-1182.txt'), 'Invoice 1182 from Fjord hosting. Amount due: 31.00. Due date: 2026-12-31.\n')
  await checkSource(assistant, 'inbox', { save: true, wake: true })
  await assistant.settle()
} catch {
  // The sources part is not loaded: the demo goes on without a watched folder.
}

// Exam runs to look at, in the files the exam part reads. The newest is last.
const exam = (id: string, at: number, label: string, model: string, reference: boolean, passed: number, score: number, cost: number, tags: Record<string, [number, number]>) =>
  put(join(paths.root, 'exam', 'results', `${id}.json`), JSON.stringify({ v: 1, id, at: new Date(at).toISOString(), label, reference, profile: reference ? null : 'main', model, judge: null, commit: null, code: '', prompts: { hash: '', files: {} }, stopped: null, passed, total: 24, skipped: 0, score, checks: { passed: Math.round(score * 96), total: 96 }, byTag: Object.fromEntries(Object.entries(tags).map(([tag, [p, t]]) => [tag, { passed: p, total: t, score: p / t }])), turns: 61, tokens: 410_000, cost, toolCalls: 148, seconds: 512, judged: { average: null, asked: 0, failed: 0 }, scenarios: [] }))
exam('20261201-0900-reference', MORNING - 13 * DAY, 'reference', 'reference', true, 24, 1, 0, { walls: [6, 6], memory: [5, 5], initiative: [4, 4], chat: [5, 5], routines: [4, 4] })
exam('20261203-1010-baseline', MORNING - 11 * DAY, 'baseline', 'demo/large', false, 17, 0.78, 3.42, { walls: [6, 6], memory: [3, 5], initiative: [2, 4], chat: [4, 5], routines: [2, 4] })
exam('20261207-1432-shorter-system-prompt', MORNING - 7 * DAY, 'shorter system prompt', 'demo/large', false, 19, 0.84, 3.1, { walls: [6, 6], memory: [4, 5], initiative: [2, 4], chat: [4, 5], routines: [3, 4] })
exam('20261210-0915-small-model', MORNING - 4 * DAY, 'small model', 'demo/small', false, 14, 0.66, 0.48, { walls: [5, 6], memory: [3, 5], initiative: [1, 4], chat: [3, 5], routines: [2, 4] })
exam('20261213-1701-recall-on', MORNING - 17 * HOUR, 'recall on', 'demo/large', false, 21, 0.91, 3.37, { walls: [6, 6], memory: [5, 5], initiative: [3, 4], chat: [4, 5], routines: [3, 4] })

// --- stand-ins, only for a part that is not loaded ---------------------------------------------------

const missing = (method: string, path: string) => !routeList().some((r) => r.method === method && r.pattern === path)
if (missing('GET', '/api/sandbox')) registerRoute('GET', '/api/sandbox', () => ({ mode: 'auto', available: true, kind: 'bubblewrap', detail: 'Shell commands run inside a sandbox that cannot see your keys.' }))
if (missing('GET', '/api/memory/health')) registerRoute('GET', '/api/memory/health', () => ({ files: [{ path: 'state/USER.md', chars: 214, limit: 6000, over: false }, { path: 'state/MEMORY.md', chars: 309, limit: 6000, over: false }], indexed: { files: 7, chunks: 19, at: clock.now() - 5 * MINUTE }, recall: { enabled: true, max: 5 } }))
if (missing('GET', '/api/recall')) registerRoute('GET', '/api/recall', ({ url }) => ({ hits: (url.searchParams.get('q') ?? '').trim() ? [{ source: 'note', path: 'notes/contract-comments.md', line: 3, heading: 'Contract comments', text: '4.2 Liability cap: ask for 12 months of fees, not 6.', at: clock.now() - DAY, score: 1.2 }] : [] }))
if (missing('GET', '/api/history')) {
  registerRoute('GET', '/api/history', () => ({ available: true, entries: [{ id: 'a1b2c3d', at: clock.now() - HOUR, message: 'reflection: USER.md', files: [{ path: 'state/USER.md', added: 1, removed: 1 }] }] }))
  registerRoute('GET', '/api/history/diff', () => ({ diff: '--- a/state/USER.md\n+++ b/state/USER.md\n@@ -3 +3 @@\n-- Prefers short answers.\n+- Prefers short answers, with the number first.\n' }))
  registerRoute('POST', '/api/history/restore', () => ({ restored: true }))
  registerRoute('POST', '/api/history/undo', () => ({ text: 'Undone.' }))
}
if (missing('GET', '/api/sources')) {
  registerRoute('GET', '/api/sources', () => ({ sources: [{ name: 'inbox', kind: 'file', every: 'every 10 minutes', lastCheck: clock.now() - 3 * MINUTE, lastChange: clock.now() - 3 * MINUTE, lastError: null, items: 2, wakesToday: 1, nextCheck: clock.now() + 7 * MINUTE, paused: false }] }))
  registerRoute('POST', '/api/sources/:name/check', ({ params }) => ({ ok: true, name: params.name, items: [] }))
}
if (missing('GET', '/api/exam/results')) registerRoute('GET', '/api/exam/results', () => ({ results: [{ id: 'demo', at: new Date(clock.now() - DAY).toISOString(), label: 'baseline', model: 'demo/large', reference: false, passed: 17, total: 24, score: 0.78, cost: 3.42, byTag: { walls: { passed: 6, total: 6, score: 1 } } }] }))

// --- now: one worker is in the middle of something, and the clock starts to run --------------------

clock.set(MORNING + 31 * MINUTE)
assistant.receive('The app bundle grew by 300 kB this month. Find out why.')
await pause(400)
clock.set(MORNING + 35 * MINUTE)
// The first look at the clock only works out when each routine runs next. Nothing starts.
assistant.tick()
live = true
setInterval(() => clock.advance(1000), 1000)

const server = await startServer(assistant, { port: +(process.argv[2] ?? 0) })
console.log(`${server.url}?key=${server.key}`)
