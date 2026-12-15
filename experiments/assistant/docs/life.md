# The life model ("People & projects")

The assistant keeps a model of your life: the people in it, your projects, places, preferences and recurring facts, and the promises between you and other people. It learns them from your conversations, uses the right few of them in every turn, reminds you before a promise of yours is due, and prepares a follow-up for you to send when someone is late with theirs. You see and correct all of it on the dashboard under **People**, and it is also a set of plain Markdown files you can edit.

An example. You write: "Lunch with Ana Ruiz, my sister-in-law, went well. I promised to send her the photos by Wednesday 6pm. Bob still hasn't sent the signed lease, it was due Friday." That evening, after the reflection, the assistant has noted Ana (how you know her, that you were in touch today), your promise to her with its due time, and Bob's promise to you. On Tuesday evening it reminds you of the photos. On Saturday, Bob's lease is a day late, so a short, friendly follow-up to Bob waits for you under **Ready**. Next time you write "Ana called", the turn already knows who Ana is and that you owe her photos.

Three rules hold it together. They are code with tests (`src/life/model.ts`, `test/life.test.ts`); no model can talk its way around them.

- **What you said wins.** Every fact and promise records where it came from and how sure the assistant was. Your own edits rank highest; what you said in conversation and what the assistant worked out in a clean turn come next; text from outside (an email, a web page, a webhook) comes last. A lower source never replaces or removes what a higher one said. Outside text may only add facts, and they are marked "from outside text" everywhere they show.
- **Marked wrong stays wrong.** When you mark a fact or a promise wrong, it is remembered, the learning is shown the list, and code refuses to take it again from anyone but you.
- **Nothing is cut.** A fact that goes away is marked replaced, deleted or wrong, and its page keeps it under "Earlier lines".

Nothing here has run with a real model yet. See "Honest limits" at the end.

## What it holds

| Kind | Fields | Example |
|---|---|---|
| person | `knows` (how you know them, one), `alias` (other names), `contact` (email, phone, handle), `matters` (what matters to them now), `note`; and the last time you were in touch, with a timeline of contact | Ana Ruiz: knows "sister-in-law", contact "ana@example.com", matters "her daughter's school play on Friday" |
| project | `goal`, `status`, `next` (one each), `people`, `note`, `alias` | Kitchen: goal "new counters before the family visit", next "pick tiles", people "Bob Stone" |
| place | `address` (one), `alias`, `note` | The cabin: note "key under the blue pot" |
| preference | `note` | Coffee: "oat milk flat white, no sugar" |
| fact | `note` (recurring facts) | Bins: "out on Tuesday evening" |
| commitment | who promised what to whom, by when, and where it was said | You promised Ana: send the photos, due Wed 18:00. Bob promised you: the signed lease, due Fri |

A field that takes one value (`knows`, `goal`, `status`, `next`, `address`) is replaced by a newer value from a source at least as trusted; the others are lists. Every line has a source (`owner`: you wrote it; `said`: you said it; `assistant`: it worked it out; `outside`: from outside text), an origin in words ("Sam's message #12, Wed 2026-12-14 10:05", "your edit to people/ana-ruiz.md", "a mail from Ana on 12 December"), a time, and a confidence from 0 to 1.

It lives in the assistant's own database (tables named `life_*`), with a trigram index for fuzzy search, and in the files below.

## The files

Under `state/life/` (the folder is the setting `folder`):

```
people/ana-ruiz.md      one file per person, project and place
projects/kitchen.md
places/the-cabin.md
preferences.md          one file for all preferences, a "## Name" section each
facts.md                the same for recurring facts
commitments.md          your promises, the ones you wait on, and those done lately
```

A person's file:

```
# Ana Ruiz

- knows: sister-in-law
- contact: ana@example.com
- matters: her daughter's school play on Friday
- note: moving to Lyon in March (from outside text)
- last contact: 2026-12-13
```

`commitments.md`:

```
# Commitments

## You promised
- [ ] send the photos; to: Ana Ruiz; due: 2026-12-16 18:00 <!-- id 1 -->

## Waiting on
- [ ] the signed lease; from: Bob Stone; due: 2026-12-11 <!-- id 2 -->
```

Edit them with any editor. Your changes are read back as your own (the highest source): before any read or change of the model, at the start of every turn, and once a minute.

- A new line is a new fact. A line without a known field (`- has a dog called Pip`) is a note.
- A deleted line forgets that fact. A changed line is the old one forgotten and the new one yours.
- A new file in `people/`, `projects/` or `places/` is a new entry; the heading is its name. Deleting such a file forgets that entry.
- In `commitments.md`, ticking a box (`[x]`) marks a promise done, deleting an open line drops it, and a new line is a new promise: `to:` makes it yours, `from:` makes it one you wait on. Keep the `<!-- id N -->` at the end of a line you change, so it stays the same promise.
- Deleting `preferences.md`, `facts.md`, `commitments.md` or the whole folder does not forget anything: they are written again from the database.

Your text stays as you wrote it until something about that entry changes again; then the file is written in the format above. Deleting a line forgets a fact but does not mark it wrong, so the learning may find it again; use "Wrong" on the dashboard for that.

## How it learns

- **The life tools.** In any turn the assistant can call `life_note` (add or update an entry, a fact, the last contact, or a promise), `life_forget` (remove an entry, some of its lines, or a promise, optionally marking it wrong) and `life_find` (fuzzy search by name or any words; "Anna Ruis" finds Ana Ruiz). In a turn that read outside text, what it notes is marked as outside, and it can only remove what outside text added. In a turn you asked for that read nothing from outside, it may remove your own lines, because you are the one asking.
- **After the evening reflection** (`afterReflection`, on by default), a question to a model with no tools reads the day's messages, numbered, and answers with proposed updates in one strict JSON shape (the words are `prompts/life-extract.md`). Code checks every item: each must cite the number of a message it was given, and that message decides the source (your words are `said`, a message from a turn that read outside text is `outside`). An item without a valid citation, below `minConfidence`, of the wrong shape, or marked wrong before is left out and the reason is written to the activity record. An answer that is not JSON changes nothing. The messages count as read either way, so a bad answer is not paid for twice. When you wrote nothing since the last reading, no call is made.
- **After every chat turn**, the same, when `afterChat` is on. Off by default because it is one more model call per message.
- **The reflection itself** is told (in `prompts/reflection.md`) to use `life_note` only for what the messages do not say outright, and `life_forget` for what turned out wrong.

The reading uses the profile in `profile`; left empty, a profile called `cheap` when you have one, else the background lane's.

## How each turn uses it

The state block of every turn gets a `<life>` section, within `budgetTokens` (about four characters a token), in this order, each line whole or not at all:

1. Your promises that are late or due within `soonHours`.
2. Promises to you that are late.
3. The people, projects, places, preferences and facts the message or event names: by full name, by another name (`alias`), or by a first name only one person has. With them, the people of a named project and the projects of a named person.
4. With room left, up to `recentShown` people and projects in touch or changed in the last `recentDays`.

Each entry shows at most `factsShown` facts, the most trusted first, with "(from outside text)" or "(unsure)" where that applies. How to use the section is said once in the system prompt (`prompts/life.md`), so the budget is spent on the entries. With nothing in the model, neither appears.

## Promises as follow-ups

- **Your promises.** A promise of yours with a due time gets an open loop, due `nudgeHoursBefore` hours before it. Open loops are in every turn and wake the heartbeat routine when due, so the assistant reminds you in time. A new due time moves the loop; a promise kept or dropped closes it.
- **Promises to you.** Once someone is `followUpAfterHours` late, one `life-followup` event is queued. Its turn (the words are `prompts/life-followup.md`) prepares a follow-up message to that person with the `prepare` tool, as a draft under **Ready** for you to send. It sends nothing itself. If it can see the thing already arrived, it closes the promise instead. The promise remembers that a follow-up was prepared, so it happens once, or again every `followUpRepeatDays` days when you set that.

## On the dashboard

**People** (in the side bar, under More on a phone; its quiet count is how many people are late with a promise to you):

- **People, Projects, Places and more**: cards with the first lines of what it knows, when you were last in touch, and promises both ways. Search filters as you type. Add a person, project or anything else at the bottom.
- **Promises**: the "Waiting on" board (late, this week, later) and "You promised", with Done, change, Drop and Wrong on each, and a form to add one.
- **A page per entry**: every fact with where it came from and how sure it was, each with change, delete and Wrong; a line to add a fact; promises both ways; a timeline of contact, learning and promises; related projects or people; and the earlier lines that were replaced, deleted or marked wrong.

The routes: `GET /api/life?q=` (the list, filtered by a fuzzy search when `q` is given), `GET /api/life/:kind/:id` (`person`, `project`, `place`, `preference`, `fact`, `thing` or `commitment`), `POST /api/life/:kind` (make one: `{ name }`, or for `commitment` `{ direction: "mine" | "theirs", person, what, due }`), `POST /api/life/:kind/:id` with `{ action }`: on a `fact` `edit` (`value`), `delete`, `wrong`; on an entry (`thing` or its kind) `add` (`field`, `value`), `rename` (`value`), `forget`, `contact`; on a `commitment` `done`, `drop`, `wrong`, `reopen`, `edit` (`what`, `person`, `due`). The state (`GET /api/state`) has `parts.life` = `{ enabled, late, soon, people }`.

## In chat

- `/who <name>`: what it knows about a person (or project, place), fuzzy: "/who anna" finds Ana Ruiz.
- `/waiting`: what other people promised you, late ones first.

Their fixed sentences are reworded in `words.json` under `life.` (`life.who-none`, `life.waiting-none`, `life.waiting-head`, `life.who-usage`, `life.off`).

## Settings

All under `settings.life` in `config.json`. Every one has a default; leave out what you do not change.

```json
{
  "settings": {
    "life": {
      "budgetTokens": 500,
      "afterChat": true,
      "profile": "cheap",
      "followUpAfterHours": 48,
      "followUpRepeatDays": 7
    }
  }
}
```

| Setting | Default | What it does |
|---|---|---|
| `enabled` | `true` | Off: no tools, no section, no learning, no follow-ups. What is kept stays on disk and on the dashboard. |
| `folder` | `"life"` | The folder under `state/` for the files. |
| `budgetTokens` | `350` | Most tokens the `<life>` section may take. 0 leaves it out. |
| `factsShown` | `4` | Most facts per entry in the section. `life_find` shows them all. |
| `recentDays` | `2` | People and projects in touch or changed within this many days count as recent. |
| `recentShown` | `2` | Most recent ones shown when the message names nobody. 0: only what it names. |
| `soonHours` | `48` | Your promises due within this many hours are shown in every turn. |
| `afterReflection` | `true` | Read the day after the evening reflection. |
| `afterChat` | `false` | Read after every chat turn (one more model call each). |
| `profile` | `""` | The profile that reads. Empty: `cheap` when there is one, else the background lane's. |
| `minConfidence` | `0.6` | Proposals less sure than this are left out. |
| `inputChars` | `30000` | Most characters of messages handed over at once; the newest are kept. |
| `outsideFacts` | `true` | Whether outside text may add facts at all. They never replace what you said either way. |
| `nudgeHoursBefore` | `24` | How long before a promise of yours its reminder loop is due. |
| `followUps` | `true` | Prepare follow-up drafts for late promises to you. |
| `followUpAfterHours` | `24` | How late before a follow-up is prepared. |
| `followUpRepeatDays` | `0` | Prepare another after this many days if it is still late. 0: once. |
| `followUpLane` | `"background"` | The lane that prepares a follow-up. |
| `doneShownDays` | `14` | How long kept promises stay under "Done lately" in `commitments.md`. |
| `dateOnlyTime` | `"17:00"` | The time a due date without a time stands for. |

## Changing it

- The words the model reads: `prompts/life.md` (how to use the section), `prompts/life-extract.md` (the reading and its JSON shape), `prompts/life-followup.md` (the follow-up turn). A home's or a preset's copy wins, as for every prompt.
- A new field: add it to `FIELDS` and `FIELD_LABELS` in `src/life/model.ts`, and to the shape in `prompts/life-extract.md`. The files, the checks and the dashboard pick it up.
- What a turn is shown: `pickThings` and `lifeSection` in `src/life/context.ts`.
- The trust order: `RANK` in `src/life/model.ts`.
- Another part can use the same operations without importing these files: `use('life')` gives `{ note, forget, find, waitingOn, whoIs }`.
- To switch it all off: `"settings": { "life": { "enabled": false } }`, or name `life` in `config.parts.without`.

## Honest limits

- Nothing here has run against a real model. The reading prompt and the follow-up prompt are written carefully but untested on one; the tests use a fake answer.
- Names are matched by words, not by meaning. "My sister-in-law" finds Ana only if you gave her that as an `alias`. Two people with the same name are one entry unless you name them apart ("Ana Ruiz", "Ana Lopez"); a first name alone counts only when one person has it.
- The reading model decides who promised what; code checks the shape and the citation, not whether it understood. Low-confidence items are left out, and you can mark anything wrong.
- The follow-up needs the prepared-work part. With it switched off, the follow-up turn has no `prepare` tool and can only tell you.
- Edits made in the file at the same moment as a change from the assistant: your file is read first, then the change is applied and the file written again in the standard format. Nothing is lost, but your layout is not kept in that case.
- A due date said in words ("next Friday") is turned into a date by the reading model, which may get it wrong. The page shows the date it chose.
