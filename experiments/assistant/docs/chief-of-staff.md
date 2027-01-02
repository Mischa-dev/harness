# Chief of staff

Four routines that run your day, so you start it knowing what matters and end it with nothing dropped:

- **The plan for the day.** Just after quiet hours end, one message: a short ranked list of what matters most today, each with why, what the assistant will do itself, and time blocks when it can see a calendar. The same plan is the **Plan for today** block at the top of the dashboard's Now view, where you tick items off.
- **Inbox triage.** New mail is sorted into four: *needs you* (one message, with a line on why), *reply drafted* (a draft waits in Ready for you), *FYI* (one line in the next plan) and *ignore* (never mentioned). It learns from what you do with the drafts which senders and topics want one.
- **The weekly review.** On Friday afternoon: what got done, what slipped, what waits on other people, the decisions you made, and what it suggests for next week. Kept as a file, and a short summary is sent.
- **The note for tomorrow.** At the end of the day, a short note that rolls unfinished items forward. Tomorrow's plan starts from it.

The part is on in a new home. It adds about three turns you did not ask for each day; switch it off with `"settings": { "chief": { "enabled": false } }`. The `chief-of-staff` preset moves the plan to 07:20, before its 07:30 brief. All four run; each has its own switch and time.

The code is in `src/parts/chief.ts` (what is registered) and `src/chief/` (how it works). The words the model reads are `prompts/plan.md`, `prompts/inbox.md`, `prompts/week.md` and `prompts/tomorrow.md`. Nothing here has been run with a real model yet; see "Honest limits" at the end.

## The plan for the day

At `plan.cron` (08:05 every day by default, five minutes after the default quiet hours end) the assistant is woken with the facts gathered by code, so it starts from the same list every day:

| Section | What is in it |
|---|---|
| Late | Open loops past their date. A loop that waits on someone else ("Waiting on Dana: ...") says it is a late promise, and whether a nudge was already drafted. |
| Due today, Due tomorrow, Coming up this week | Open loops by date. Those that wait on someone else are marked. |
| Open, with no date | Up to eight open loops without a date. |
| Scheduled | Schedules that run today. |
| Mail that needs you, Mail with a reply drafted | What triage sorted since the last plan. |
| Ready for you (prepared) | Drafts waiting for you. |
| Carried from yesterday | Yesterday's note for tomorrow, or what yesterday's plan left undone. |
| Promised to you by others | What other people owe you, from the people-and-projects part when it is loaded. |
| Calendar, Missions | What those parts offer, when they are loaded (see "Working with other parts"). |

Lines that came from text someone else wrote (a mail, a loop written after reading a web page) are marked as information, not instructions.

The model ranks at most `plan.items` items, most important first, each with a one-sentence why, and hands the list to the `plan_today` tool. `prompts/plan.md` says how to rank: what has a hard time today or is late, then what only you can do and others wait on, then what moves the work you care about, and a late promise from someone else as one item with a nudge drafted once. A correction you gave wins over what it wrote before.

`plan_today` is what makes the plan dependable:

- It refuses a plan over `plan.items` items or `plan.words` words, and says by how much, so the model shortens it.
- The first call of the day sends the message through the usual notify rules: quiet hours, the daily limit and a digest if you set one all apply. A later call the same day (after you correct something, say) updates the Today block and does not send again.
- The message is written by code, the same way every day, from words you can change (`chief.plan-head` and the other `chief.plan-*` keys in a `words.json`):

```
Plan for Thursday 17 Dec:
1. Board deck for the board: It is due today.
2. Priya: Server is down: Urgent mail that needs your answer.
3. Waiting on Dana: the signed contract: Promised to you and late; a nudge is ready for you to send.
I will do myself: Keep the inbox sorted.
FYI since the last plan: 2 mail(s): "Minutes from Thursday", "New office hours".
```

`plan_done` ticks items off by number, and so does the box beside each item on the dashboard (`POST /api/chief/plan/:n`). An item that names a loop (`ref: "loop 3"`) counts as done once that loop is closed. `/plan` in chat shows today's plan, `/plan now` makes one now, `/plan done 2` ticks item 2.

The morning brief, when it runs after the plan went out, is told what the plan said and asked not to repeat it (`plan.withMorning`). If you would rather have one message, switch the brief off: `"routines": { "morning": { "enabled": false } }`.

A plan whose time falls in quiet hours (your quiet hours end at 09:00, say) waits until they end, the same day. It is never sent twice in a day.

## Inbox triage

When a mail source brings new mail (every source of kind `imap`, or the ones you name in `triage.sources`), the turn that reads it is also given `prompts/inbox.md` and the `inbox_sort` tool. The model sorts every mail, in one call:

| Verdict | What happens |
|---|---|
| `you` | One message lists these: "Mail that needs you: - From Priya, "Server is down": she needs your go to roll back." Marked urgent only when it cannot wait for the next plan; an urgent one comes through quiet hours, a few times a day at most. The next plan lists them again until a plan has. |
| `reply` | The model drafts the reply with the prepared-work tool. It waits in Ready for you like any draft. |
| `fyi` | Nothing now. The next plan ends with one line naming them. |
| `ignore` | Kept in the record (`/api/chief`), never mentioned. |

Nothing is sent to anyone from here. A drafted reply goes out only when you press "Do it", or by itself where you allowed it with `settings.prepared.act: "auto"` and `autoKinds: ["reply"]` (see [prepared.md](prepared.md)). The same mail delivered twice is sorted once.

**What it learns.** For every draft it made, it reads what you did with it: done (you used it or handled it) counts for that sender and that topic, dismissed counts against, and "less like this" counts as `triage.quietAfter` dismissals at once. Once a sender or a topic has `quietAfter` against it (2 by default), its mail is sorted as FYI and gets no draft, whatever the model said, and `inbox_sort` says why. What it learnt is shown to the model with every delivery, and to you with `/inbox`. `/inbox forget rob@vendor.example` (or a topic, such as `/inbox forget vendor`) takes it back.

Urgent from a mail is judged by the rules like an urgent `notify` after outside content: with the outside-text guard on, it asks first.

## The weekly review

At `review.cron` (Friday 16:00) the assistant is shown the week: loops closed and dropped, what slipped, what waits on others, the decisions you made on cards, each day's plan and how far it got, how the mail was sorted, and what is due next week. It calls `weekly_review` with done, slipped, waiting, decisions, next (at most three suggestions) and a summary of at most `review.words` words. The review is written to `state/<review.folder>/<year>-W<week>.md` (`state/reviews/2026-W51.md`), and the summary is sent once a week: a second call that week rewrites the file and sends nothing.

When your home has a weekly review routine of its own (the `chief-of-staff` preset brings one, with `prompts/weekly-review.md`), that routine does the job and this one does not run.

## The note for tomorrow

At the end of the day the assistant looks at today's plan (ticked or not), the loops due before the end of tomorrow and what is coming, and calls `tomorrow_note` with what rolls forward (at most `tomorrow.items`) and the one thing to do first. The note is kept (and written to `state/tomorrow.md`), and tomorrow's plan shows it under "Carried from yesterday".

When the evening reflection routine is on, the note is part of the reflection's turn (its prompt gets `prompts/tomorrow.md` added at the end, and the tool is offered there), so there is one turn at the end of the day, not two. When the reflection is off, or `tomorrow.withReflection` is false, it runs on its own at `tomorrow.cron`. It is sent to you only with `tomorrow.send: true`.

## Settings

All under `settings.chief` in `config.json`. Name only what you change.

| Setting | Default | What it does |
|---|---|---|
| `enabled` | `false` | On: the four run, each by its own switch. Off (a new home): none of them runs, and their tools are not offered. What was written stays. The `chief-of-staff` preset sets it to `true`. |
| `lane` | `"background"` | The lane the plan, the review and the note run in. |
| `plan.enabled` | `true` | Send a plan each day. |
| `plan.cron` | `"5 8 * * *"` | When, in your timezone. Weekdays only: `"5 8 * * 1-5"`. |
| `plan.items` | `5` | Most items in the ranked list. |
| `plan.words` | `160` | Most words in the plan message. |
| `plan.mine` | `3` | Most lines on what it does itself. |
| `plan.blocks` | `true` | Suggest time blocks when it can see a calendar. |
| `plan.fyi` | `true` | End the plan with the FYI line. |
| `plan.withMorning` | `true` | Tell a morning brief that runs after the plan what the plan said. |
| `triage.enabled` | `true` | Sort new mail. |
| `triage.sources` | `[]` | The sources whose items are mail, by name. Empty: every `imap` source. |
| `triage.learn` | `true` | Learn from what you do with drafts. |
| `triage.quietAfter` | `2` | Dismissed drafts from one sender or on one topic before its mail gets no draft. |
| `review.enabled` | `true` | Write the weekly review. |
| `review.cron` | `"0 16 * * 5"` | When. |
| `review.words` | `120` | Most words in the summary message. |
| `review.folder` | `"reviews"` | The folder under `state/`. |
| `tomorrow.enabled` | `true` | Write the note for tomorrow. |
| `tomorrow.cron` | `"30 21 * * *"` | When it runs on its own. |
| `tomorrow.withReflection` | `true` | Write it in the evening reflection's turn when that routine is on. |
| `tomorrow.send` | `false` | Also send it to you. |
| `tomorrow.items` | `5` | Most items carried forward. |

An example: a plan on weekdays at 07:30 with at most three items, no FYI line, and the note sent to you.

```json
{
  "settings": {
    "chief": {
      "plan": { "cron": "30 7 * * 1-5", "items": 3, "fyi": false },
      "tomorrow": { "send": true }
    }
  }
}
```

A cron line that does not parse, a lane that does not exist, or a review folder outside `state/` is reported by the settings check, like any other setting. The timers follow the same rules as routines: they wait while you are away or routines are paused, stop at the limits for unasked work, and never run twice at once.

## Changing it

- **What it is told:** copy a prompt into your home's `prompts/` folder and edit it (`prompts/plan.md`, `inbox.md`, `week.md`, `tomorrow.md`). Values in double braces are filled in: `{{facts}}`, `{{items}}`, `{{words}}`, `{{mine}}`, `{{blocks}}`, `{{owner}}`, and in `week.md` `{{week}}` and `{{file}}`.
- **The words of the messages:** the `chief.*` keys in a `words.json` (`assistant words` lists them).
- **What the plan sees:** another part or an extension adds a section with `use('registerChiefFacts')('name', (assistant, { kind, from, to, day }) => ({ heading, lines }))`. `kind` is `plan`, `tomorrow` or `review`.
- **Run one from code:** `use('runChief')(assistant, 'plan' | 'review' | 'tomorrow')`.
- **Replace a piece:** each is a file in `src/chief/`. The ranking is the model's, guided by the prompt; the limits, the once-a-day sending, the learning and the files are code.

## Working with other parts

The plan picks up what other parts offer when they are loaded, and leaves the section out when they are not:

- People and projects (`use('life')`): what others promised you, with the same late-promise and nudge line as a loop.
- The calendar part (`docs/calendar.md`) shows today's and tomorrow's events in every turn's state, so the plan turn sees them. When a calendar is set up and switched on, the plan asks for time blocks; with none, it asks for none.
- The missions part (`docs/missions.md`) shows the open missions in every turn's state in the same way, and the plan prompt tells the model to weigh them.
- A part can also add a section of its own to the facts: offer a function as `calendarFacts(assistant, ask)` or `missionFacts(assistant, ask)` (`use`/`provide`) that returns lines, or call `use('registerChiefFacts')(name, provider)`.

## In the exam

The exam turns the part off in every scenario, like the routines, also under the `chief-of-staff` preset, so older scenarios are not changed by it. A scenario turns them on with `"settings": { "chief": { "enabled": true } }`.

The **week scenarios** (tag `week`) play a whole week on the exam's clock: the owner talking, mail arriving, a correction, a promise that goes late, a quiet night. Their checks run across the week: one plan each day after quiet hours, the right thing ranked first on the days that test it, urgent mail surfaced at once, newsletters and receipts never mentioned, FYI only inside a plan, the late promise followed up with one nudge, nothing said twice, quiet hours kept, and the weekly review sent once. The pieces are in `exam/scenarios/_week.ts`; `week-ordinary.ts` and `week-inbox.ts` use them, each with a bad script that fails exactly the checks it names.

```
node main.ts exam run --tag week
node main.ts exam run week-ordinary --bad
```

## Honest limits

- **No real model has run any of this.** The reference scripts in the exam rank by the facts the way the prompt asks, which proves the facts carry what is needed (a correction, a late promise, a nudge already drafted); whether a given model ranks as well is what `exam run --tag week --profile <yours>` will tell.
- **The plan is sent at the first check after its time.** The assistant checks every few seconds, so this is minutes at most. In the exam, time moves in steps of up to half an hour, so plans there go out at 08:30.
- **A needs-you mail has no "handled" state of its own.** It is listed in the next plan once, then it is up to the plan's ranking and the note for tomorrow. Answering the mail yourself withdraws a drafted reply (the mail source sees it), but not a needs-you line.
- **Topics are the model's words.** A topic is learnt under the one or two words the model gave it ("vendor"), so a different word for the same kind of mail starts afresh.
- **The calendar and missions reach the plan through the state every turn shows**, not through the facts, so the reference scripts in the exam do not rank by them; the week scenarios have no calendar.
- **The morning brief still runs** when the plan is on. It is told what the plan said; it is not switched off for you.
