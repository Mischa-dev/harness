// A dashboard to look at, with a scripted model and made-up content. Not a test.
//   node test/demo.ts [port]      port 0 picks a free one; the address to open is printed
//
// Everything lives in a throwaway home, time is a clock this file moves, and no model is ever
// called: the "model" is the script below, which picks what to do from the words of the prompt.
// To show something new in the demo, add a branch to the script and a line to "the story".
// The optional parts (sandbox, memory health, history, sources, exam, prepared work, handoffs,
// hooks, voice, the routines list) answer with their real routes when they are loaded; the
// stand-ins at the end only fill in for a part that is missing, with made-up content.
//
// The home runs at full power, as a new home does: it acts without asking, and the Now view leads
// with what it did. The day before has a little of everything it does by itself: commands, a
// release pushed, file changes with their history, a mail sent, a coding agent run on a red
// build, a change to its own setup. Only the invoice that arrived in a watched folder waits for
// a yes, because that turn read a file someone else wrote (the outside-text guard).
//
// "Make it yours" gets a home that is already somebody's: two presets of Sam's own in the home's
// presets/ folder (and one with a mistake in it), a stack of built-in and own presets in use, a
// mode of Sam's with a schedule and "focus" switched on for a while, a style, a few reworded
// sentences, and proposals to look at. The home folder is printed under the address, so its
// files can be opened and changed while the page is open.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DAY, HOUR, MINUTE, localDay } from '../src/clock.ts'
import type { TurnRequest } from '../src/engine.ts'
import { cardSource, refuse, registerCards, registerRoute, registerSnapshot, routeList, snapshotPartList } from '../src/registry.ts'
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
        // At full power it does not ask whether to look: it hands the red build to a coding agent and reports.
        // The agent reads the build log itself. A build log can hold text other people wrote, so a turn that
        // read it here would have to ask before anything with an effect (the outside-text guard).
        await use('code_agent', { agent: 'codex', task: 'The build on main is red since the merge of "shorter lease timeout". Find why leases::renew_after_expiry fails, and fix it on a branch', repo: '~/src/app' })
        await beat(240)
        await use('bash', { command: 'git -C ~/src/app push -u origin fix/lease-renewal' })
        await beat(4)
        await use('notify', { text: 'The build on main went red after the merge of "shorter lease timeout". I had a coding agent look: the renewal ran after the lease had already expired. The fix is pushed on the branch `fix/lease-renewal`, and the tests pass there. Say "merge" and I will merge it.' })
        return 'The build on main was red. A coding agent fixed it on a branch, and I told Sam.'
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
    if (/said "do it" on something you prepared/.test(p)) {
      // A draft from "Ready for you" that Sam handed back with "Do it". The script has no way to send mail, and says so.
      const title = /prepared for them: "([^"]+)"/.exec(p)?.[1] ?? 'the draft'
      await use('progress', { steps: [{ text: 'Read the draft as it stands', state: 'done' }, { text: 'Carry it out', state: 'doing' }, { text: 'Tell Sam how it went', state: 'todo' }] })
      await beat(4)
      await use('write', { path: join(w.paths.workspace, 'outbox', 'ready-to-send.md'), content: /<prepared-draft>\n([\s\S]*?)\n<\/prepared-draft>/.exec(p)?.[1] ?? '' })
      await beat(3)
      await use('notify', { text: `"${title}" is ready, but I have nothing here that can send it. The text is saved as \`workspace/outbox/ready-to-send.md\`, exactly as you left it. It still needs you to send it.` })
      return 'Saved the text and told Sam what is left to do by hand.'
    }
    if (/accepted a request that \w+ passed over/.test(p)) {
      // A request from another person in the household, after Sam said yes on its card.
      const from = /accepted a request that (\w+) passed over/.exec(p)?.[1] ?? 'them'
      const asked = /<request from="[^"]*">\n([\s\S]*?)\n<\/request>/.exec(p)?.[1] ?? ''
      await use('loop_open', { title: `For ${from}: ${asked.slice(0, 60)}` })
      await beat(3)
      await use('notify', { text: `You said yes to ${from}'s request, so it is on your list as an open loop. Tell me when it is done and I will let ${from} know.` })
      return `Put ${from}'s request on the list.`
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
      await use('progress', { steps: [{ text: 'Changelog entry', state: 'doing' }, { text: 'Run the tests', state: 'todo' }, { text: 'Tag and push v0.4.0', state: 'todo' }, { text: 'Watch the release build', state: 'todo' }] })
      await beat(8)
      await use('bash', { command: 'git status --short' })
      await beat(3)
      await use('edit', changelog)
      await beat(4)
      await use('bash', { command: 'npm test' })
      await beat(70)
      await use('bash', { command: 'git tag -a v0.4.0 -m "0.4.0"' })
      await use('bash', { command: 'git push origin v0.4.0' })
      await use('progress', { steps: [{ text: 'Changelog entry', state: 'done' }, { text: 'Run the tests', state: 'done' }, { text: 'Tag and push v0.4.0', state: 'done' }, { text: 'Watch the release build', state: 'doing' }] })
      return 'Released 0.4.0. The changelog has its entry, the tests passed, and the tag `v0.4.0` is pushed, so the release build has started. I will tell you when it is green.'
    }
    if (/landlord/.test(text)) {
      await use('send_email', { to: 'landlord@example.com', subject: 'Boiler: Wednesday morning works', body: 'Hello,\n\nWednesday morning works for the plumber. Sam is home from 8 to 12.\n\nBest,\nSam' })
      await beat(3)
      return 'Sent. The landlord knows Wednesday morning works, between 8 and 12.'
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
      limits: { approvalWaitSeconds: 0, dailyCost: 4, monthlyCost: 60, dailyTokens: 400_000 },
    } as never,
    // Full power, as a new home has it, whatever the defaults of the moment say.
    policy: { mode: 'trusted', alwaysAsk: [] },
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

// --- the newer parts, filled through their own code when they are loaded ---------------------------------
// Drafts prepared ahead, handoffs with Ana (the other person in this made-up household), hooks and voice
// notes. Each step uses the part's real functions, so the page is looking at what the part really answers.
// Where a part is not loaded its steps are skipped, and a stand-in at the end of this file fills in.
// The steps are spread over the story in the order of the clock (seedEarly, seedMorning, seedLate), because
// the history of the memory files records every change with the time it was made.

const missing = (method: string, path: string) => !routeList().some((r) => r.method === method && r.pattern === path)
const NOW = MORNING + 35 * MINUTE
const parts = { prepared: !missing('GET', '/api/prepared'), hooks: !missing('GET', '/api/hooks'), handoff: !missing('GET', '/api/handoffs'), voice: !missing('GET', '/api/voice') }
/** Change config.json as an owner would, and have the assistant read it again. */
const configure = (change: (config: { settings?: Record<string, unknown> } & Record<string, unknown>) => void) => {
  const config = JSON.parse(readFileSync(paths.config, 'utf8')) as { settings?: Record<string, unknown> } & Record<string, unknown>
  config.settings ??= {}
  change(config)
  writeFileSync(paths.config, JSON.stringify(config, null, 2))
  assistant.reload()
}
/** A made-up secret for this run only: it lives in this process's environment and is written nowhere. */
const pretend = (name: string) => {
  process.env[name] ??= randomBytes(24).toString('base64url')
  return name
}
/** Run one part's steps. A part that changed under the demo's feet costs that part's content, not the demo. */
const filling = async (what: string, run: () => unknown) => {
  try {
    await run()
  } catch (e) {
    console.error(`The demo could not fill ${what}: ${e instanceof Error ? e.message : e}`)
  }
}
const at = (back: number) => clock.set(NOW - back)
const agenda = 'Contract call with Priya, 3 pm\n\n1. Liability cap (4.2): ask for 12 months of fees\n2. Governing law (9.3): her view\n3. Data annex (11): does it cover backups?\n4. Who signs, and by when'
const agendaItem = { key: 'calendar:contract-call', kind: 'document', title: 'Agenda for the contract call at 3', why: 'The call is this afternoon and has no agenda. After the last one you said it ran long without one.', about: 'Your calendar: contract call with Priya, today', suggestion: { label: "Start from Tuesday's open points", path: 'contract/call-points.md', reason: 'Three of the points from Tuesday are still open, and nothing newer lists them.' } }
const replyToPriya = (by: string) => `Hi Priya,\n\nhere are my comments, by ${by} as you asked:\n\n- 4.2 Liability cap: please ask for 12 months of fees, not 6.\n- 7.1 Notice: 30 days is fine.\n\nTwo questions for you:\n- 9.3 Governing law: which would you pick, and why?\n- 11 Data: does the annex cover backups?\n\nThanks,\nSam`
const replyItem = { key: 'mail:priya-contract', kind: 'reply', title: 'Reply to Priya with your contract comments', why: 'She asked for them today, and two clauses in your notes are still marked "ask".', about: 'Mail from Priya this morning: "Can I have your comments today?"', suggestion: { label: 'Send your notes as they are, with the two open questions', path: 'contract/comments.md', reason: 'It is the only file you changed after her first draft arrived, and it already follows her clause numbers.' } }
const prepared = parts.prepared ? await import('../src/prepared/items.ts').catch(() => undefined) : undefined
const handoff = parts.handoff ? await import('../src/handoff/core.ts').catch(() => undefined) : undefined
const fromAna = (id: string, status: 'seen' | 'accepted' | 'done', note = '') => handoff!.accept(assistant, 'Ana', { v: 1, kind: 'status', id, from: 'Ana', to: 'Sam', status, note, at: clock.now() })
const anaAsks = async (id: string, action: string, context: string, note: string) => {
  handoff!.accept(assistant, 'Ana', { v: 1, kind: 'offer', id, from: 'Ana', to: 'Sam', action, context, at: clock.now() })
  // Sam says yes on the card, which starts a turn of its own.
  await handoff!.pressCard(assistant, `in-${handoff!.received(assistant, id)!.n}`, 'accept', note)
  await assistant.settle()
}

/** Before the story: the settings an owner would have made days ago, and what is old by now. */
async function seedEarly() {
  if (parts.hooks)
    await filling('the hooks', () => {
      at(4 * DAY)
      configure((config) => {
        config.settings!.hooks = {
          build: { tokenEnv: pretend('DEMO_HOOK_BUILD'), secretEnv: pretend('DEMO_HOOK_BUILD_SECRET'), signatureHeader: 'x-hub-signature-256', match: { 'header:x-github-event': 'workflow_run', 'workflow_run.head_branch': 'main' }, ignore: { 'workflow_run.conclusion': 'success' }, coalesceSeconds: 120, perMinute: 6, note: 'The build of the app. Tell me only when main goes red, or goes green again after being red.' },
          doorbell: { tokenEnv: pretend('DEMO_HOOK_DOORBELL'), coalesceSeconds: 30, perMinute: 4, trusted: true, note: 'The doorbell at home. One line is enough.' },
          forms: { enabled: false, match: { form: 'contact' }, note: 'The contact form on the website. Anyone can write into it.' },
        }
      })
      // What the counters would say after a few weeks of events. No event is posted here, so nothing is woken.
      store.setKv('hooks:build:stats', JSON.stringify({ accepted: 14, filtered: 63, duplicates: 5, refused: 0, lastAt: NOW - 2 * HOUR }))
      store.setKv('hooks:doorbell:stats', JSON.stringify({ accepted: 3, filtered: 0, duplicates: 9, refused: 2, lastAt: NOW - 50 * MINUTE }))
    })
  if (parts.voice)
    await filling('voice notes', async () => {
      const { registerTranscriber } = await import('../src/parts/voice.ts')
      // No speech model is ever called here: whatever is recorded, this "transcriber" answers with the same sentence.
      registerTranscriber('demo', { available: () => ({ ok: true, detail: 'a stand-in on this machine, which always hears the same sentence' }), transcribe: async () => 'Remind me to call the plumber back before noon.' })
      configure((config) => {
        config.settings!.voice = { provider: 'demo' }
      })
    })
  if (handoff)
    await filling('the handoffs', async () => {
      const { registerHandoffTransport } = await import('../src/handoff/transport.ts')
      const { hookEntry } = await import('../src/handoff/door.ts')
      const { hookFor } = await import('../src/handoff/names.ts')
      // Ana's assistant does not exist. This transport stands for the wire to it: everything arrives.
      registerHandoffTransport('demo', async () => ({ ok: true }))
      const secret = pretend('DEMO_HANDOFF_ANA')
      configure((config) => {
        config.settings!.handoff = { enabled: true, peers: { Ana: { url: 'http://127.0.0.1:9', secretEnv: secret, transport: 'demo' } } }
        if (parts.hooks) config.settings!.hooks = { ...(config.settings!.hooks as Record<string, unknown> | undefined), [hookFor('Ana')]: hookEntry(secret) }
      })
      const none = { event: null, tainted: false }
      // Sam to Ana: one she has seen, and one she accepted with a note.
      at(3 * DAY)
      const repair = handoff.propose(assistant, { to: 'Ana', action: 'The dishwasher repair is booked for the 22nd, between 9 and 11. Someone has to be home.' }, none)
      await handoff.pressCard(assistant, `out-${repair.n}`, 'share', '')
      clock.advance(20 * MINUTE)
      fromAna(repair.id, 'seen')
      // Ana to Sam, two days ago, and done since.
      at(2 * DAY)
      await anaAsks('demo-oat-milk-1', 'Buy oat milk and coffee on the way home.', '', '')
      clock.advance(4 * HOUR)
      handoff.finish(assistant, handoff.received(assistant, 'demo-oat-milk-1'), 'owner', 'Got both.')
      at(23 * HOUR)
      const parcel = handoff.propose(assistant, { to: 'Ana', action: 'Pick up the parcel at the post office before Friday. The slip is on the fridge.' }, none)
      await handoff.pressCard(assistant, `out-${parcel.n}`, 'share', '')
      clock.advance(HOUR)
      fromAna(parcel.id, 'accepted', 'I go on Thursday.')
    })
  if (prepared)
    await filling('"Ready for you"', () => {
      const { prepare, actOnPrepared, withdrawPrepared } = prepared
      // "Do it" hands a draft to the worker lane, and in this demo both workers are busy for good.
      // The background lane is free, so a "Do it" pressed on the page gets its turn while you watch.
      at(4 * DAY)
      configure((config) => {
        config.settings!.prepared = { lane: 'background' }
      })
      // Three that are closed by now, each in a different way.
      at(3 * DAY)
      const survey = prepare(assistant, { key: 'mail:newsletter-survey', kind: 'reply', title: 'Answer the newsletter survey', why: 'It closes this week, and you read every issue.', about: 'A survey from a newsletter you read', draft: 'Mostly the long reads. Fewer links, please.' }, { tainted: true })
      at(3 * DAY - 2 * HOUR)
      actOnPrepared(assistant, survey.item!.id, 'dismiss', { less: true })
      at(2 * DAY)
      const thanks = prepare(assistant, { key: 'design:icons-thanks', kind: 'reply', title: 'Thank-you to the design team', why: 'The new icon set arrived on Friday, and you said you wanted to thank them the same day.', about: 'The new icons from the design team', draft: 'Thank you for the quick turnaround on the icons. They read much better at small sizes.' })
      at(2 * DAY - HOUR)
      actOnPrepared(assistant, thanks.item!.id, 'done')
      at(26 * HOUR)
      prepare(assistant, { key: 'calendar:standup-thursday', kind: 'document', title: 'Notes for the Thursday stand-up', why: 'You were going to present the release plan.', about: 'Your calendar: stand-up, Thursday 9:30', draft: 'Release plan in three points:\n1. Changelog and tag today\n2. Build and smoke test tomorrow\n3. Notes out on Wednesday' })
      at(22 * HOUR)
      withdrawPrepared(assistant, 'calendar:standup-thursday', 'the stand-up was cancelled')
      // And the oldest of those that still wait.
      at(25 * HOUR)
      prepare(assistant, { key: 'loop:landlord-boiler', kind: 'note', title: 'What to ask the landlord about the boiler', why: 'The loop has been open for four days, and the reply drafted last week was never sent.', about: 'Your open loop: "Reply to the landlord about the boiler"', draft: '- Is the noise the pump or the burner? The plumber asked.\n- Can someone come this week? Wednesday or Thursday morning works.\n- Who pays if the pump has to be replaced?' })
    })
}

/** Monday, before Sam's first message: what was prepared early in the day, and a request from Ana that Sam accepted. */
async function seedMorning() {
  if (prepared)
    await filling('"Ready for you"', () => {
      put(join(paths.workspace, 'contract', 'comments.md'), readFileSync(join(paths.state, 'notes', 'contract-comments.md'), 'utf8'))
      put(join(paths.workspace, 'contract', 'call-points.md'), '# Open points from Tuesday\n\n- Liability cap\n- Governing law\n- Data annex\n')
      at(5 * HOUR)
      prepared.prepare(assistant, { key: 'inbox:domain-renewal', kind: 'action', title: 'Renew the domain before Saturday', why: 'It lapses on Saturday and is not on auto-renew. The card on file expires this month.', about: 'A renewal notice from the registrar, found in your inbox folder', draft: '1. Open the registrar account and replace the card that expires this month.\n2. Renew the domain for one year.\n3. Save the receipt under Documents/invoices/2026.', suggestion: { label: 'Update the card first, then renew for one year', reason: 'One year is what you chose the last two times.' } }, { tainted: true })
      at(3 * HOUR)
      prepared.prepare(assistant, { ...agendaItem, draft: agenda })
    })
  if (handoff)
    await filling('the handoffs', async () => {
      at(2 * HOUR)
      await anaAsks('demo-school-form-2', 'Sign the school form by Thursday. It is on the kitchen table.', 'The form is for the class trip in January.', 'Will do tonight.')
    })
  if (prepared)
    await filling('"Ready for you"', () => {
      at(90 * MINUTE)
      prepared.prepare(assistant, { ...replyItem, draft: replyToPriya('4') })
    })
}

/** The last hour: a draft Sam edited and that then got a newer version, a draft that was refreshed, and a handoff waiting for his yes. */
async function seedLate() {
  if (prepared)
    await filling('"Ready for you"', () => {
      const call = prepared.preparedFor(assistant, agendaItem.key)!
      at(40 * MINUTE)
      // Sam's text is his from here on: the newer version below waits beside it until he chooses.
      prepared.editPrepared(assistant, call.id, `${agenda}\n\nKeep it to 30 minutes.`, call.revision)
      at(12 * MINUTE)
      prepared.prepare(assistant, { ...agendaItem, draft: `${agenda}\n5. Termination (12): new in her draft from this morning`, change: 'Priya added clause 12 (termination) to her draft, so the agenda has one more point.' })
      // Untouched by Sam, so it was simply refreshed, and says once what changed.
      at(6 * MINUTE)
      prepared.prepare(assistant, { ...replyItem, draft: replyToPriya('5'), change: 'Priya wrote again at 10:05 and moved the deadline from 4 to 5 pm, so the first line changed.' })
    })
  if (handoff)
    await filling('the handoffs', () => {
      at(9 * MINUTE)
      handoff.propose(assistant, { to: 'Ana', action: 'Sam is home on Wednesday from 8 to 12 and lets the plumber in.', context: 'The boiler is in the hallway cupboard. The plumber said he needs about an hour.' }, { event: null, tainted: false })
    })
}

/** Make it Sam's: presets of his own, a stack in use, a mode on, a style, reworded sentences. Changes only files, as a person would. */
async function seedYours() {
  await filling('"Make it yours"', async () => {
    at(3 * DAY)
    const preset = (name: string, files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) put(join(paths.root, 'presets', name, file), text)
    }
    preset('sam-weekdays', {
      'preset.json': JSON.stringify({ description: "Sam's working week: quiet in the evening, short on the phone, and a yes before anything touches Docker.", extends: ['short-answers'], config: { quietHours: ['21:30', '07:00'], settings: { style: { tone: 'warm', channels: { telegram: { length: 'brief', format: 'plain' } } } } }, policy: { alwaysAsk: ['Bash(docker *)'], allow: ['Bash(npm test*)'] } }, null, 2),
      'prompts/morning.md': 'Morning brief for {{owner}}. Three things at most, the most pressing first, each in one line. Then the first meeting and when it starts. Nothing else.\n',
    })
    preset('plain-buttons', {
      'preset.json': JSON.stringify({ description: 'Shorter, plainer words on the buttons it puts on cards.' }, null, 2),
      'words.json': JSON.stringify({ 'telegram.button-approve': 'Yes, do it', 'telegram.button-decline': 'No', 'telegram.button-later': 'Not now', 'ideas.noted': 'Got it.' }, null, 2),
    })
    // A preset with a mistake in it: the gallery says what is wrong, and it cannot be chosen.
    preset('night-owl', { 'preset.json': '{ "description": "Works late, sleeps in: routines move two hours later.", "extends": 5, "config": { "quietHours": ["02:00", "10:00"] } }\n' })
    configure((config) => {
      config.presets = ['chief-of-staff', 'everyday-modes', 'sam-weekdays']
      config.modes = { 'school-run': { description: 'Weekday mornings while the children get to school: only what is urgent, in a line.', when: { from: '07:30', to: '08:45', days: ['mon', 'tue', 'wed', 'thu', 'fri'] }, config: { limits: { notifyPerDay: 1 }, settings: { style: { length: 'brief' } } } } }
      config.settings!.style = { explain: 'little', lanes: { background: { length: 'brief' } } }
    })
    // Sam's own wording for two sentences, in the home's words.json.
    put(join(paths.root, 'words.json'), JSON.stringify({ 'approvals.approved': 'Done, approved.', 'commands.nothing-waiting': 'All clear: nothing is waiting on you.' }, null, 2))
    // Proposals it made about itself, through the tuning part's own code when it is loaded: one applied a day ago, two waiting.
    if (!missing('GET', '/api/tuning')) {
      const tuning = await import('../src/tuning/proposals.ts').catch(() => undefined)
      if (tuning) {
        const propose = (input: Record<string, unknown>, from: { origin: 'assistant' | 'signal'; outside: boolean }) => {
          const done = tuning.propose(assistant, input as never, from)
          if (!done.ok) console.error(`The demo could not propose "${input.title}": ${done.text}`)
          return done.id
        }
        at(4 * HOUR)
        const applied = propose({ kind: 'setting', title: 'Explain less on Telegram', why: 'You answer from the phone in a word or two, and scroll past the explanations there.', path: 'settings.style.channels.telegram.explain', value: 'little' }, { origin: 'signal', outside: false })
        if (applied) tuning.actOnProposal(assistant, applied, 'apply')
        at(40 * MINUTE)
        propose({ kind: 'routine', title: 'Send the morning brief at 7:45 instead of 7:30', why: 'On four of the last five days you opened it after 7:45, and twice it was buried under newer messages by then.', name: 'morning', action: 'change', routine: { cron: '45 7 * * *' } }, { origin: 'signal', outside: false })
        at(30 * MINUTE)
        propose({ kind: 'setting', title: 'Fewer messages a day: 8 instead of 12', why: 'An article on interruptions it read this morning, and the four messages you left unread yesterday, both point to fewer.', path: 'limits.notifyPerDay', value: 8 }, { origin: 'assistant', outside: true })
        at(20 * MINUTE)
        // The words in force, whichever layer they come from, with one line added.
        const heartbeat = (await import('../src/home.ts')).readPrompt(paths, 'heartbeat.md')
        propose({ kind: 'prompt', title: 'Lead the heartbeat with what changed', why: 'Its reports start with the same lines every time, and the one new thing comes last.', name: 'heartbeat.md', text: heartbeat.replace('Go through, in order:', 'Lead with what changed since the last look, in one line.\n\nGo through, in order:') }, { origin: 'assistant', outside: false })
      }
    }
    // Focus, switched on ten minutes ago for an hour and a half.
    at(10 * MINUTE)
    const switcher = assistant as unknown as { setMode?: (name: string, on: boolean, options?: { minutes?: number }) => { ok: boolean; text: string } }
    const done = switcher.setMode?.('focus', true, { minutes: 90 })
    if (done && !done.ok) console.error(`The demo could not switch focus on: ${done.text}`)
  })
}

// --- the story: two days of work, ending now ---------------------------------------------------------

const said = async (text: string) => {
  assistant.receive(text)
  await assistant.settle()
}
const routine = async (name: string) => {
  assistant.runRoutine(name)
  await assistant.settle()
}

await seedEarly()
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
await seedMorning()
clock.set(MORNING - 20 * MINUTE)
await said('Morning. Priya needs my comments on the contract by 4, the domain renews Saturday, and I have the dentist at 5.')
clock.advance(6 * MINUTE)
await said('Also get the 0.4 release out.')
clock.advance(5 * MINUTE)
await routine('heartbeat')
clock.advance(4 * MINUTE)
await said('And find a table for dinner with Ana at Osteria this week.')
clock.set(MORNING + 2 * MINUTE)
await said('Tell the landlord Wednesday morning works for the plumber.')

// A watched folder: the first check only records what is there, the second finds the new file and wakes the assistant.
// A few minutes before now, because a yes that unwatched work asks for is only kept for a while (limits.unattendedApprovalMinutes).
clock.set(MORNING + 22 * MINUTE)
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

await seedLate()
await seedYours()

// Exam runs to look at, in the files the exam part reads. The newest is last.
// Each run also carries the two scores the exam gives (how useful, how quiet) and the two combined.
const exam = (id: string, at: number, label: string, model: string, reference: boolean, passed: number, score: number, cost: number, tags: Record<string, [number, number]>, scores: [number, number]) =>
  put(join(paths.root, 'exam', 'results', `${id}.json`), JSON.stringify({ v: 1, id, at: new Date(at).toISOString(), label, reference, profile: reference ? null : 'main', model, judge: null, commit: null, code: '', prompts: { hash: '', files: {} }, stopped: null, passed, total: 24, skipped: 0, score, scores: { usefulness: scores[0], silence: scores[1], combined: +Math.sqrt(scores[0] * scores[1]).toFixed(3) }, checks: { passed: Math.round(score * 96), total: 96 }, byTag: Object.fromEntries(Object.entries(tags).map(([tag, [p, t]]) => [tag, { passed: p, total: t, score: p / t }])), turns: 61, tokens: 410_000, cost, toolCalls: 148, seconds: 512, judged: { average: null, asked: 0, failed: 0 }, scenarios: [] }))
exam('20261201-0900-reference', MORNING - 13 * DAY, 'reference', 'reference', true, 24, 1, 0, { walls: [6, 6], memory: [5, 5], initiative: [4, 4], chat: [5, 5], routines: [4, 4] }, [1, 1])
exam('20261203-1010-baseline', MORNING - 11 * DAY, 'baseline', 'demo/large', false, 17, 0.78, 3.42, { walls: [6, 6], memory: [3, 5], initiative: [2, 4], chat: [4, 5], routines: [2, 4] }, [0.71, 0.64])
exam('20261207-1432-shorter-system-prompt', MORNING - 7 * DAY, 'shorter system prompt', 'demo/large', false, 19, 0.84, 3.1, { walls: [6, 6], memory: [4, 5], initiative: [2, 4], chat: [4, 5], routines: [3, 4] }, [0.76, 0.82])
exam('20261210-0915-small-model', MORNING - 4 * DAY, 'small model', 'demo/small', false, 14, 0.66, 0.48, { walls: [5, 6], memory: [3, 5], initiative: [1, 4], chat: [3, 5], routines: [2, 4] }, [0.52, 0.88])
exam('20261213-1701-recall-on', MORNING - 17 * HOUR, 'recall on', 'demo/large', false, 21, 0.91, 3.37, { walls: [6, 6], memory: [5, 5], initiative: [3, 4], chat: [4, 5], routines: [3, 4] }, [0.87, 0.9])

// --- stand-ins, only for a part that is not loaded ---------------------------------------------------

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

// The newer parts again, as stand-ins with made-up content: registered only where the real part is not loaded.

if (missing('GET', '/api/prepared')) {
  // The same answers the real part gives (src/prepared/items.ts PreparedView), from a list in memory.
  type Draft = { id: number; key: string; kind: 'reply' | 'document' | 'action' | 'note'; title: string; why: string; about: string; draft: string; suggestion: { label: string; path?: string; reason: string } | null; status: 'ready' | 'done' | 'withdrawn' | 'dismissed'; revision: number; edited: boolean; update: { draft: string; suggestion: null; note: string; at: number } | null; changeNote: string | null; outside: boolean; seen: boolean; created: number; updated: number; eventAt: number; closedReason: string | null }
  const draft = (d: Partial<Draft> & Pick<Draft, 'id' | 'kind' | 'title' | 'why' | 'about' | 'draft'>): Draft => ({ key: `demo:${d.id}`, suggestion: null, status: 'ready', revision: 1, edited: false, update: null, changeNote: null, outside: false, seen: true, created: NOW - 2 * HOUR, updated: NOW - 2 * HOUR, eventAt: NOW - 2 * HOUR, closedReason: null, ...d })
  const drafts: Draft[] = [
    draft({ id: 1, kind: 'reply', title: 'Reply to Priya with your contract comments', about: 'Mail from Priya this morning: "Can I have your comments today?"', why: 'She asked for them today, and two clauses in your notes are still marked "ask".', suggestion: { label: 'Send your notes as they are, with the two open questions', path: 'contract/comments.md', reason: 'It is the only file you changed after her first draft arrived, and it already follows her clause numbers.' }, draft: replyToPriya('5'), revision: 2, seen: false, changeNote: 'Priya wrote again at 10:05 and moved the deadline from 4 to 5 pm, so the first line changed.', created: NOW - 90 * MINUTE, updated: NOW - 6 * MINUTE }),
    draft({ id: 2, kind: 'document', title: 'Agenda for the contract call at 3', about: 'Your calendar: contract call with Priya, today', why: 'The call is this afternoon and has no agenda. After the last one you said it ran long without one.', suggestion: { label: "Start from Tuesday's open points", path: 'contract/call-points.md', reason: 'Three of the points from Tuesday are still open, and nothing newer lists them.' }, draft: `${agenda}\n\nKeep it to 30 minutes.`, revision: 2, edited: true, update: { draft: `${agenda}\n5. Termination (12): new in her draft from this morning`, suggestion: null, note: 'Priya added clause 12 (termination) to her draft, so the agenda has one more point.', at: NOW - 12 * MINUTE }, created: NOW - 3 * HOUR, updated: NOW - 12 * MINUTE }),
    draft({ id: 3, kind: 'action', title: 'Renew the domain before Saturday', about: 'A renewal notice from the registrar, found in your inbox folder', why: 'It lapses on Saturday and is not on auto-renew. The card on file expires this month.', suggestion: { label: 'Update the card first, then renew for one year', reason: 'One year is what you chose the last two times.' }, draft: '1. Open the registrar account and replace the card that expires this month.\n2. Renew the domain for one year.\n3. Save the receipt under Documents/invoices/2026.', outside: true, created: NOW - 5 * HOUR, updated: NOW - 5 * HOUR }),
    draft({ id: 4, kind: 'note', title: 'What to ask the landlord about the boiler', about: 'Your open loop: "Reply to the landlord about the boiler"', why: 'The loop has been open for four days, and the reply drafted last week was never sent.', draft: '- Is the noise the pump or the burner? The plumber asked.\n- Can someone come this week? Wednesday or Thursday morning works.\n- Who pays if the pump has to be replaced?', created: NOW - 26 * HOUR, updated: NOW - 26 * HOUR }),
    draft({ id: 5, kind: 'reply', title: 'Thank-you to the design team', about: 'The new icons from the design team', why: 'You said you wanted to thank them the same day.', draft: 'Thank you for the quick turnaround on the icons.', status: 'done', closedReason: 'you handled it', updated: NOW - 2 * DAY }),
    draft({ id: 6, kind: 'document', title: 'Notes for the Thursday stand-up', about: 'Your calendar: stand-up, Thursday 9:30', why: 'You were going to present the release plan.', draft: 'Release plan in three points.', status: 'withdrawn', closedReason: 'the stand-up was cancelled', updated: NOW - 20 * HOUR }),
    draft({ id: 7, kind: 'reply', title: 'Answer the newsletter survey', about: 'A survey from a newsletter you read', why: 'It closes this week.', draft: 'Mostly the long reads.', status: 'dismissed', closedReason: 'less like this', outside: true, updated: NOW - 3 * DAY }),
  ]
  const find = (id: string) => {
    const found = drafts.find((d) => d.id === +id)
    if (!found) throw refuse(404, 'No such item.')
    return found
  }
  const touch = (d: Draft, change: Partial<Draft>) => {
    Object.assign(d, change, { updated: clock.now() })
    assistant.changed('prepared')
  }
  registerRoute('GET', '/api/prepared', ({ url }) => ({ items: drafts.filter((d) => url.searchParams.get('status') === 'all' || d.status === 'ready') }))
  registerRoute('PUT', '/api/prepared/:id', async ({ params, body }) => {
    const d = find(params.id!)
    const text = String((await body(200_000)).draft ?? '').trim()
    if (d.status !== 'ready') return { ok: false, text: `That item is already ${d.status}.`, item: d }
    if (!text) return { ok: false, text: 'The draft is empty. To drop the item, dismiss it.', item: d }
    touch(d, { draft: text, edited: true, seen: true })
    return { ok: true, text: 'Saved your version. The assistant will not change it from now on.', item: d }
  })
  registerRoute('POST', '/api/prepared/:id/:action', async ({ params, body }) => {
    const d = find(params.id!)
    const input = await body()
    const action = params.action!
    if (d.status !== 'ready') return { ok: false, text: `That item is already ${d.status}.`, item: d }
    const say = (text: string, change: Partial<Draft>) => {
      touch(d, change)
      return { ok: true, text, item: d }
    }
    if (action === 'seen') return say('Noted.', { seen: true })
    if (action === 'done') return say('Marked as handled.', { status: 'done', closedReason: 'you handled it' })
    if (action === 'dismiss') return say(input.less ? 'Dismissed. Noted: fewer like this.' : 'Dismissed.', { status: 'dismissed', closedReason: input.less ? 'less like this' : 'not useful' })
    if (action === 'do') return say('On it. Anything that sends or shares still asks you first.', { status: 'done', closedReason: 'you said do it' })
    if ((action === 'take-update' || action === 'keep-mine') && !d.update) return { ok: false, text: 'No newer version is waiting for this item.', item: d }
    if (action === 'take-update') return say('Took the newer version. It replaced your edit.', { draft: d.update!.draft, changeNote: d.update!.note, update: null, edited: false, seen: true })
    if (action === 'keep-mine') return say('Kept your version. The newer one was dropped.', { update: null, seen: true })
    throw refuse(400, 'That cannot be done with this item.')
  })
  if (!snapshotPartList().some(([name]) => name === 'prepared')) registerSnapshot('prepared', () => ({ open: drafts.filter((d) => d.status === 'ready').length, updated: drafts.filter((d) => d.status === 'ready' && (d.update || (d.revision > 1 && !d.seen))).length }))
}

// What was handed to and from Ana, and one handoff that waits for a yes, shaped as the handoff part answers.
const shared = [
  { id: 'h3', to: 'Ana', action: 'Pick up the parcel at the post office before Friday.', context: '', status: 'accepted', at: NOW - 22 * HOUR, updated: NOW - 21 * HOUR, note: 'I go on Thursday.', line: 'Accepted by Ana, Sunday' },
  { id: 'h2', to: 'Ana', action: 'The dishwasher repair is booked for the 22nd, between 9 and 11.', context: '', status: 'sent', at: NOW - 3 * DAY, updated: NOW - 3 * DAY, note: '', line: 'Sent to Ana, Friday' },
]
if (!cardSource('handoff')) {
  let waiting = true
  let words = 'Sam is home on Wednesday from 8 to 12 and lets the plumber in.'
  registerCards({
    part: 'handoff',
    cards: () => (waiting ? [{ id: 'out-4', title: 'Pass this to Ana?', text: `${words}\n\nOnly the words above are shared. Your messages, memory and files are not. Ana sees them as coming from Sam.`, actions: [{ id: 'share', label: 'Share this', primary: true }, { id: 'edit', label: 'Edit' }, { id: 'drop', label: "Don't share" }], created: NOW - 9 * MINUTE }] : []),
    act: (_assistant, _id, action, note) => {
      if (action === 'edit') {
        if (!note.trim()) return { ok: false, text: 'To change the words, send the new text as the note. Nothing was changed or shared.' }
        words = note.trim()
        return { ok: true, text: 'Changed. Nothing has been shared yet. Press "Share this" to send the words now on the card.' }
      }
      waiting = false
      if (action === 'share') shared.unshift({ id: 'h4', to: 'Ana', action: words, context: '', status: 'sent', at: clock.now(), updated: clock.now(), note: '', line: 'Sent to Ana, today' })
      return { ok: true, text: action === 'share' ? 'Shared with Ana.' : 'Not shared.' }
    },
  })
}
if (missing('GET', '/api/handoffs'))
  registerRoute('GET', '/api/handoffs', () => ({
    enabled: true,
    me: 'Sam',
    peers: ['Ana'],
    problems: [],
    sent: shared,
    received: [
      { id: 'r2', from: 'Ana', action: 'Sign the school form by Thursday. It is on the kitchen table.', context: '', status: 'accepted', at: NOW - 2 * HOUR, updated: NOW - 2 * HOUR, note: '', line: 'From Ana. Accepted Monday' },
      { id: 'r1', from: 'Ana', action: 'Buy oat milk and coffee on the way home.', context: '', status: 'done', at: NOW - 2 * DAY, updated: NOW - 44 * HOUR, note: 'Got both.', line: 'From Ana. Done Saturday' },
    ],
  }))
if (missing('GET', '/api/hooks'))
  registerRoute('GET', '/api/hooks', () => {
    const hook = (name: string, more: Record<string, unknown>) => ({ name, named: true, enabled: true, token: true, signed: false, tokenEnv: null, secretEnv: null, match: {}, ignore: {}, coalesceSeconds: 0, perMinute: 30, lane: 'background', trusted: false, note: null, lastAt: null, accepted: 0, filtered: 0, duplicates: 0, refused: 0, held: 0, problems: [], ...more })
    return {
      hooks: [
        hook('build', { signed: true, match: { 'header:x-github-event': 'workflow_run' }, ignore: { 'workflow_run.conclusion': 'success' }, coalesceSeconds: 120, perMinute: 6, lastAt: clock.now() - 2 * HOUR, accepted: 14, filtered: 63, duplicates: 5 }),
        hook('doorbell', { coalesceSeconds: 30, perMinute: 4, trusted: true, lastAt: clock.now() - 50 * MINUTE, accepted: 3, duplicates: 9, refused: 2 }),
        hook('forms', { enabled: false, token: false, problems: ['It has no token of its own, so whoever posts to it must hold the dashboard key, which opens everything.'] }),
      ],
    }
  })
if (missing('GET', '/api/voice')) registerRoute('GET', '/api/voice', () => ({ provider: 'demo', available: true, detail: 'Voice notes are transcribed by a stand-in on this machine.' }))
if (missing('GET', '/api/routines'))
  registerRoute('GET', '/api/routines', () => ({
    now: clock.now(),
    pausedUntil: null,
    routines: Object.entries(assistant.config.routines).map(([name, r]) => {
      const last = store.all<{ id: number; status: string; started: number | null; created: number; error: string | null; result: string | null }>("SELECT * FROM events WHERE kind='routine' AND json_extract(body,'$.name')=? ORDER BY id DESC LIMIT 1", name)[0]
      return { name, enabled: r.enabled, paused: !r.enabled, pausedWhy: r.enabled ? null : 'It is switched off.', lane: r.lane, schedule: r.cron ? `cron ${r.cron}` : `every ${r.everyMinutes} min`, cron: r.cron ?? null, everyMinutes: r.everyMinutes ?? null, next: r.enabled ? +(store.kv(`routine:${name}:next`) ?? 0) || null : null, lastRun: last ? (last.started ?? last.created) : null, lastStatus: last?.status ?? null, lastResult: last ? (last.result ?? last.error ?? '').slice(0, 600) || null : null, lastEvent: last?.id ?? null, prompt: r.prompt }
    }),
  }))
// The state does not say yet how many tokens went today against limits.dailyTokens. Until the core adds
// spent.tokensToday and spent.dailyTokens, the demo fills them in from what the state already holds.
if (!('dailyTokens' in assistant.snapshot().spent)) {
  const read = assistant.snapshot.bind(assistant)
  assistant.snapshot = () => {
    const snap = read()
    const tokens = Object.values(snap.usage).reduce((sum, u) => sum + u.tokens, 0)
    return { ...snap, spent: { ...snap.spent, tokensToday: tokens, dailyTokens: assistant.config.limits.dailyTokens } }
  }
}

// "Make it yours": stand-ins for the presets, modes, differences and tuning routes, built from the home's
// real files (src/layers.ts reads the presets), registered only where the real part is not loaded.
type Flat = { path: string; value: unknown }
const readJsonFile = (file: string): Record<string, unknown> => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}
const filesIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? filesIn(join(dir, f)).map((g) => `${f}/${g}`) : [f])) : [])
const layersModule = await import('../src/layers.ts')
const configModule = await import('../src/config.ts')
const rulesOf = (policy: Record<string, unknown>) => Object.entries(policy).flatMap(([list, rules]) => (Array.isArray(rules) ? rules.map((rule) => ({ list, rule: String(rule) })) : []))
const presetView = (p: ReturnType<typeof layersModule.listPresets>[number]) => {
  const inUse = assistant.config.presets ?? []
  const stack = layersModule.resolvePresets(paths.root, inUse).stack.map((x) => x.name)
  let problems = p.problems
  try {
    if (!p.problems.length) problems = configModule.checkPreset(paths.root, p.name)
  } catch {
    // The check itself is the presets worker's: without it the file's own problems are enough.
  }
  return { name: p.name, description: p.description, builtin: p.builtin, extends: p.extends, inUse: stack.includes(p.name), problems, changes: { settings: layersModule.flatSettings(p.config), rules: rulesOf(p.policy), prompts: filesIn(join(p.dir, 'prompts')).filter((f) => f.endsWith('.md')), soul: existsSync(join(p.dir, 'SOUL.md')), words: Object.keys(readJsonFile(join(p.dir, 'words.json'))).filter((k) => k !== '$schema').length, skills: existsSync(join(p.dir, 'skills')) ? readdirSync(join(p.dir, 'skills')) : [] } }
}
if (missing('GET', '/api/presets')) {
  registerRoute('GET', '/api/presets', () => ({ inUse: assistant.config.presets ?? [], presets: layersModule.listPresets(paths.root).map(presetView) }))
  registerRoute('GET', '/api/presets/:name', ({ params }) => {
    const p = layersModule.findPreset(paths.root, params.name!)
    if (!p) throw refuse(404, `There is no preset called "${params.name}".`)
    return { ...presetView(p), files: filesIn(p.dir).map((f) => ({ path: f, text: readFileSync(join(p.dir, f), 'utf8') })) }
  })
  registerRoute('PUT', '/api/presets', async ({ body }) => {
    const names = (await body()).presets
    if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) throw refuse(400, 'Send { presets: [names] }.')
    const problems = (names as string[]).flatMap((name) => {
      const p = layersModule.findPreset(paths.root, name)
      return !p ? [`There is no preset called "${name}".`] : presetView(p).problems.map((line) => `${name}: ${line}`)
    })
    if (problems.length) return { ok: false, problems }
    configure((config) => {
      config.presets = names
    })
    assistant.changed('config')
    return { ok: true, problems: assistant.problems.config }
  })
}
if (missing('GET', '/api/modes')) {
  const modesApi = assistant as unknown as { modeList?: () => unknown[]; setMode?: (name: string, on: boolean, options?: { minutes?: number }) => { ok: boolean; text: string } }
  if (modesApi.modeList) {
    registerRoute('GET', '/api/modes', () => ({ modes: modesApi.modeList!() }))
    registerRoute('POST', '/api/modes/:name', async ({ params, body }) => {
      const input = await body()
      return modesApi.setMode!(params.name!, input.on === true, typeof input.minutes === 'number' ? { minutes: input.minutes } : {})
    })
  }
}
if (missing('GET', '/api/differences'))
  registerRoute('GET', '/api/differences', async () => {
    const { wordsOf } = await import('../src/words.ts')
    const defaults = configModule.defaultConfig() as unknown as Record<string, unknown>
    const valueAt = (object: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), object)
    const stack = layersModule.resolvePresets(paths.root, assistant.config.presets ?? []).stack
    const on = (assistant as unknown as { modesOn?: () => { name: string }[] }).modesOn?.() ?? []
    const settings = new Map<string, { path: string; value: unknown; default: unknown; from: string }>()
    const lay = (flat: Flat[], from: string) => {
      for (const { path, value } of flat) if (!/^(presets|modes)(\.|$)/.test(path)) settings.set(path, { path, value, default: valueAt(defaults, path), from })
    }
    for (const p of stack) lay(layersModule.flatSettings(p.config), `preset ${p.name}`)
    const own = readJsonFile(paths.config)
    lay(layersModule.flatSettings(own), 'home')
    if ((own.presets as unknown[] | undefined)?.length) settings.set('presets', { path: 'presets', value: own.presets, default: [], from: 'home' })
    for (const name of Object.keys((own.modes as object) ?? {})) settings.set(`modes.${name}`, { path: `modes.${name}`, value: 'a mode of your own', default: undefined, from: 'home' })
    for (const m of on) lay(layersModule.flatSettings(assistant.config.modes[m.name]?.config ?? {}), `mode ${m.name}`)
    const prompts = new Map<string, string>()
    for (const p of stack) for (const f of filesIn(join(p.dir, 'prompts'))) prompts.set(f, `preset ${p.name}`)
    for (const f of filesIn(paths.prompts)) prompts.set(f, 'home')
    const rules = [...stack.flatMap((p) => rulesOf(p.policy).map((r) => ({ ...r, from: `preset ${p.name}` }))), ...rulesOf(readJsonFile(paths.policy)).map((r) => ({ ...r, from: 'home' }))]
    const soul = [...stack].reverse().find((p) => existsSync(join(p.dir, 'SOUL.md')))
    return { settings: [...settings.values()].filter((s) => JSON.stringify(s.value) !== JSON.stringify(s.default)), prompts: [...prompts].map(([name, from]) => ({ name, from })), rules, words: wordsOf(paths).filter((w) => w.from).map((w) => ({ key: w.key, text: w.text, default: w.default, from: w.from! })), soul: { from: soul ? `preset ${soul.name}` : null } }
  })
if (missing('GET', '/api/tuning')) {
  // Proposals the assistant made about itself, and the changes made so far, as the tuning part answers them.
  type Change = { file: string; path?: string; before: unknown; after: unknown }
  const heartbeatBefore = 'Look at the open loops, the watchlist and anything that came in.\nIf nothing needs Sam, say so in one line and stop.\nIf something does, tell Sam what it is and what you suggest.'
  const heartbeatAfter = 'Look at the open loops, the watchlist and anything that came in.\nLead with what changed since the last look, in one line.\nIf nothing needs Sam, say so in one line and stop.\nIf something does, tell Sam what it is and what you suggest.'
  const proposals: { id: string; kind: string; title: string; why: string; change: Change; from: 'assistant' | 'signal'; outside: boolean; status: string; created: number }[] = [
    { id: 't3', kind: 'setting', title: 'Send the morning brief at 7:45 instead of 7:30', why: 'On four of the last five days you opened it after 7:45, and twice it was buried under newer messages by then.', change: { file: 'config.json', path: 'routines.morning.cron', before: '30 7 * * *', after: '45 7 * * *' }, from: 'signal', outside: false, status: 'open', created: NOW - 40 * MINUTE },
    { id: 't2', kind: 'prompt', title: 'Lead the heartbeat with what changed', why: 'Its reports start with the same lines every time, and the one new thing comes last. An article on status reports it read this morning suggests leading with the change.', change: { file: 'prompts/heartbeat.md', before: heartbeatBefore, after: heartbeatAfter }, from: 'assistant', outside: true, status: 'open', created: NOW - 25 * MINUTE },
    { id: 't1', kind: 'words', title: 'Say "Not now" instead of "Later" on idea cards', why: 'You pressed "Later" on eleven ideas and came back to none.', change: { file: 'words.json', path: 'telegram.idea-later', before: 'Later', after: 'Not now' }, from: 'signal', outside: false, status: 'never', created: NOW - 3 * DAY },
  ]
  const changes: { id: string; at: number; title: string; by: 'you' | 'proposal'; undone: boolean; change: Change }[] = [
    { id: 'c2', at: NOW - 26 * HOUR, title: 'Brief answers on Telegram', by: 'proposal', undone: false, change: { file: 'config.json', path: 'settings.style.channels.telegram.length', before: 'normal', after: 'brief' } },
    { id: 'c1', at: NOW - 4 * DAY, title: 'No sweep at the weekend', by: 'you', undone: true, change: { file: 'config.json', path: 'routines.sweep.cron', before: '0 11,15 * * *', after: '0 11,15 * * 1-5' } },
  ]
  registerRoute('GET', '/api/tuning', () => ({ proposals, changes }))
  registerRoute('POST', '/api/tuning/changes/:id/undo', ({ params }) => {
    const c = changes.find((x) => x.id === params.id)
    if (!c) throw refuse(404, 'No such change.')
    if (c.undone) return { ok: false, text: 'That change was already undone.' }
    c.undone = true
    assistant.changed('tuning')
    return { ok: true, text: `Undone: ${c.title}. It is as it was before.` }
  })
  if (!cardSource('tuning'))
    registerCards({
      part: 'tuning',
      cards: () => proposals.filter((p) => p.status === 'open').map((p) => ({ id: p.id, title: p.title, text: `${p.why}${p.outside ? '\n\nIt came from a turn that read outside content.' : ''}`, detail: `${p.change.file}${p.change.path ? ` › ${p.change.path}` : ''}\n\nNow:\n${p.change.before}\n\nAfter:\n${p.change.after}`, actions: [{ id: 'apply', label: 'Apply', primary: true }, { id: 'later', label: 'Not now' }, { id: 'never', label: 'Never' }], quiet: true, created: p.created })),
      act: (_assistant, id, action) => {
        const p = proposals.find((x) => x.id === id && x.status === 'open')
        if (!p) return { ok: false, text: 'That proposal is no longer open.' }
        p.status = action === 'apply' ? 'applied' : action === 'never' ? 'never' : 'later'
        if (action === 'apply') changes.unshift({ id: `c${changes.length + 1}`, at: clock.now(), title: p.title, by: 'proposal', undone: false, change: p.change })
        assistant.changed('cards')
        return { ok: true, text: action === 'apply' ? 'Applied. It can be undone under Make it yours.' : action === 'never' ? 'Dropped. It will not be proposed again.' : 'Kept for later.' }
      },
    })
}

// --- now: one worker is in the middle of something, and the clock starts to run --------------------

clock.set(MORNING + 31 * MINUTE)
assistant.receive('The app bundle grew by 300 kB this month. Find out why.')
await pause(400)
clock.set(MORNING + 35 * MINUTE)
// Sam last looked at the dashboard at nine last night: "What it did" marks everything since then as new.
store.setKv('did:seen', String(MORNING - 13 * HOUR))
// The first look at the clock only works out when each routine runs next. Nothing starts.
assistant.tick()
live = true
setInterval(() => clock.advance(1000), 1000)

const server = await startServer(assistant, { port: +(process.argv[2] ?? 0) })
console.log(`${server.url}?key=${server.key}`)
console.log(`Home folder: ${paths.root}`)
