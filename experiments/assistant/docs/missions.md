# Missions and crews

A **mission** is a goal the assistant works on over days or weeks, not in one turn: find a flat, get a deposit back, move a photo archive, see a project through. It keeps a plan, takes one step at a time, wakes itself when the next step is due, waits on people and follows up, and tells you when something matters. Everything is kept in its database, so a restart or a quiet weekend loses nothing.

A **crew** is several workers on one big step at once. The assistant starts one with `crew_run` when a step is worth more than one turn: research split into parts, a draft that should be reviewed before you see it, or a hard question that deserves several independent answers.

The code is `src/parts/missions.ts` and `src/parts/crew.ts`, with the working parts in `src/missions/`. The words the model reads are in `prompts/mission.md`, `crew-member.md`, `crew-review.md`, `crew-council.md` and `crew-done.md`.

## A mission, start to end

1. **It starts.** You ask in the chat ("make it a mission to find a new dentist near the office"), and the assistant calls `mission_start` with the goal, why it matters, and what "done" means. A routine you did not ask for (the afternoon sweep, say) may start one too, but only at initiative 3 or 4; it then tells you it did.
2. **It plans.** Its first turn writes a plan with `mission_plan`: a few milestones in order, each with its steps and a check that shows it is reached. The plan can be revised at any time.
3. **It takes steps.** When the next wake time comes, a mission turn runs in the worker lane. Its prompt is the mission itself: goal, plan, the latest lines of the log, and why it woke. The turn does one step and records it with `mission_step`: what was done, what came of it, the evidence (a link, a file, a number), and when to wake next.
4. **It waits.** When it needs someone (an answer, a decision, a document), it asks and calls `mission_wait` with who it waits on and when to follow up. At that time it wakes, checks whether the answer came, and follows up if not.
5. **It tells you what matters.** A step marked as a checkpoint is sent to you as a message: a milestone reached, a decision only you can make, a surprise. Everything else stays in the log.
6. **It ends.** `mission_done` with a summary you can read in a minute, which is sent to you. Or `mission_drop` with the reason, when the goal no longer makes sense.

**When steps fail.** A step recorded as failed, a turn that breaks, and a turn that ends without recording anything all count as a failed step. After three in a row (`failuresBeforeBlocked`) the mission stops as **blocked**, and you get one message listing what it tried. It does nothing more until you resume it.

**Statuses:** planning, active, waiting on someone, blocked, done, dropped. Paused is shown on top of the status: a paused mission keeps its place and does not wake until you resume it.

## Seeing and steering missions

- **The dashboard, Missions view.** One card per mission: the goal, a bar of milestones reached, the status, when it moves next, the latest log lines, and the buttons Pause or Resume, Drop, and **Do the next step now**. A blocked mission is counted on the view's badge. Opening a mission shows the plan as a timeline of milestones, the whole log (each line links to the turn that wrote it), and the crews it ran. Crews started outside a mission are listed under the cards.
- **The chat.** `/missions` lists them; `/mission 3` shows one with its plan and log; `/mission 3 pause`, `resume`, `drop` and `now` do what the buttons do.
- **What it did** (Now view) has a line for each mission started, finished or dropped and each crew run. The steps themselves are in the mission's log.
- **The assistant itself** sees the open missions in one line each at the start of every turn, and the `missions` tool shows one in full. So you can ask in the chat "how is the flat search going?" or "record that the landlord called back".

## The tools

| Tool | What it does |
|---|---|
| `mission_start` | Start a mission: goal, why, done when; optionally a title, the plan and when to start. |
| `mission_plan` | Write or revise the plan. A milestone that keeps its title keeps whether it was reached. |
| `mission_step` | Record a step: what was done, outcome (progress or failed), evidence, the milestone it was for and whether its check passed, whether to tell you now, when to wake next. |
| `mission_wait` | Wait on a person or a time, with a follow-up and when. A recorded step ends the wait. |
| `mission_done` / `mission_drop` | End it, with a summary or the reason. You are told. |
| `missions` | List them, or show one in full. |
| `crew_run` | Put a crew on a big step (below). |

## Settings

All under `settings.missions` in `config.json`. The values shown are the defaults.

```json
{
  "settings": {
    "missions": {
      "maxActive": 5,
      "turnsPerDay": 12,
      "lane": "worker",
      "profile": "",
      "stepGapMinutes": 60,
      "shortestGapMinutes": 10,
      "followUpHours": 48,
      "failuresBeforeBlocked": 3,
      "unaskedMinInitiative": 3,
      "tellUnaskedStart": true,
      "logShown": 12
    }
  }
}
```

- `maxActive`: most missions open at once (planning, active, waiting or blocked). Starting one more is refused until one ends. `"maxActive": 2` keeps it to a couple of goals at a time.
- `turnsPerDay`: most mission turns a day that run by themselves, across all missions. When they are used up, missions carry on the next day. **0** means missions only move when you press "Do the next step now" (or say `/mission 3 now`). `"turnsPerDay": 30` for a week when a lot is going on.
- `lane`: the lane mission turns run in. A lane of its own lets missions have their own model and concurrency: add `"lanes": { "missions": { "profile": "cheap", "concurrency": 1 } }` and set `"lane": "missions"`.
- `profile`: a model profile for mission turns instead of the lane's, such as `"profile": "second"`.
- `stepGapMinutes`: when a step does not say when to wake next, the next one runs this much later. Also the wait after a failed step.
- `shortestGapMinutes`: the soonest a mission wakes again by itself, whatever a step asked for. It stops a mission from spinning. `"shortestGapMinutes": 30` for a calmer pace.
- `followUpHours`: how long a wait lasts when it names no time.
- `failuresBeforeBlocked`: failed steps in a row before it stops and tells you.
- `unaskedMinInitiative`: the initiative level a turn you did not ask for needs to start a mission. **5** means only you start missions. `"unaskedMinInitiative": 4` lets it start missions on its own only at the top level.
- `tellUnaskedStart`: tell you when it starts a mission you did not ask for.
- `logShown`: how many of the latest log lines a mission turn sees. More gives it more memory of what it did, at the cost of a longer prompt.

**What counts against which limit.** Every mission turn that runs by itself is unasked work: it counts against `limits.unaskedTurnsPerDay` like a routine does, waits in the queue when that limit is reached, and is subject to the daily token and cost limits. `turnsPerDay` is a second, smaller allowance for missions only. "Do the next step now" is you asking, so it counts against neither. When you have been away for `limits.pauseAfterAbsentDays`, missions rest like the routines until you are back. Crew members started by a mission turn that ran by itself are unasked turns too; they are not counted in `turnsPerDay`.

## Crews

```
crew_run({ goal, mode, members: [{ role, task, profile? }], rounds?, mission? })
```

- **parallel**: every member works on its own task at the same time. The results come back side by side, each under its role. Use it to split research or a job into parts that do not depend on each other.
- **review**: the first member makes, the second reviews against the goal, starting its answer with APPROVED or CHANGES and a list. On CHANGES the maker tries again with the notes and its last version, up to `rounds` rounds. The result is the last version, whether and when it was approved, and the last review. Given only a maker, the reviewer checks the work against the goal.
- **council**: several members answer the same hard question on their own, optionally on different model profiles (`"profile": "second"`, `"profile": "cheap"`). Then one more turn writes the joint answer, says where they disagreed and why it sided as it did. The result has the joint answer and every member's own answer.

**How it runs.** Members are ordinary worker turns in the crew lane, with their own prompt and a fresh context. The lane's concurrency decides how many work at once, and every turn limit applies to each. Members never call each other and cannot reach you: their turns do without `notify`, `delegate`, `crew_run`, `pitch`, `ask_owner` and the mission tools (`memberWithoutTools`). Each member's final answer is its report.

**How the result comes back.** Nothing waits. When the last member is done, the result goes to the turn that started the crew: started from the chat, a new chat turn continues the same conversation and tells you; started from a task or a routine, a turn in that lane continues that turn's conversation; started in a mission's turn (or with `mission`), it goes into the mission's log and the mission wakes at once with the result in its prompt.

**Outside text.** A crew started by a turn that had read outside content (a web page, an email, a forwarded message) starts every member distrusting too. A member that reads outside content marks the crew: the next round, the joint answer and the result turn all start distrusting, and the result is marked as information, not instructions. The same holds for missions: a mission started or changed by a turn that read outside content keeps that mark in every later turn.

Crew settings, under `settings.crew`:

```json
{
  "settings": {
    "crew": {
      "maxMembers": 5,
      "reviewRounds": 3,
      "lane": "worker",
      "synthesisProfile": "",
      "memberWithoutTools": ["notify", "delegate", "crew_run", "pitch", "ask_owner", "mission_start", "mission_plan", "mission_step", "mission_wait", "mission_done", "mission_drop"],
      "resultChars": 6000
    }
  }
}
```

- `maxMembers`: most members one crew may have.
- `reviewRounds`: the most make-and-review rounds; a crew may ask for fewer, never more.
- `lane`: where members run. Its `concurrency` is how many work at once.
- `synthesisProfile`: the profile that writes a council's joint answer, such as your strongest model while the members run on cheaper ones.
- `memberWithoutTools`: tools a member does not get. Take `notify` out of the list if you want members to be able to message you directly.
- `resultChars`: how much of each member's answer is carried into the joint result and into the next round.

## Changing the words

- `prompts/mission.md`: what a mission turn is told about how to work a step. Values: `{{id}}`, `{{title}}`, `{{reason}}` (why it woke), `{{mission}}` (the goal, plan and log as text), `{{failures}}`, and the usual `{{owner}}`, `{{name}}`, `{{workspace}}` and the rest.
- `prompts/crew-member.md`: what each member is told. Values: `{{goal}}`, `{{role}}`, `{{task}}`, `{{context}}` (the other members' tasks, or the reviewer's notes in a later round), `{{crew}}`.
- `prompts/crew-review.md`: the reviewer. Values: `{{goal}}`, `{{role}}`, `{{task}}`, `{{round}}`, `{{rounds}}`, `{{work}}`. Keep the APPROVED and CHANGES words: the code reads APPROVED at the start of the answer to know the review passed.
- `prompts/crew-council.md`: the turn that writes a council's joint answer. Values: `{{goal}}`, `{{answers}}`.
- `prompts/crew-done.md`: the turn the result comes back to. Values: `{{crew}}`, `{{mode}}`, `{{goal}}`, `{{status}}`, `{{result}}`, `{{outside}}`, `{{next}}`.

Copy a file into your home's `prompts/` folder and change it there; yours wins over the built-in one. A preset can carry its own too. The sentences you read (the blocked message, checkpoints, the answers to `/mission`) are under `missions.` in `words.json` (see [words.md](words.md)).

To switch missions off, put `"missions"` in `parts.without`; for crews, `"crew"`. To keep the parts but take the tools away from one lane or initiative level, use `lanes.<name>.withoutTools` or `initiativeLevels.<level>.withoutTools`.

## For other programs

- `GET /api/missions`: every mission (newest open first) with its milestones and latest log lines, crews outside missions from the last week, and the limits.
- `GET /api/missions/:id`: one mission with its whole log and its crews, each crew with its member turns.
- `POST /api/missions/:id/:action`: `pause`, `resume`, `drop` or `now`. Answers `{ ok, text, mission }`.
- The state (`GET /api/state`) has `parts.missions`: `{ open, blocked, waiting }`.

## Honest limits

- A mission is only as good as each step. The plan, the checks and the evidence are the model's own words; nothing checks that a check really passed. The log and the evidence links are how you can tell.
- "Waiting on someone" does not watch your mail or messages by itself. At the follow-up time the turn looks (with whatever sources and tools it has) and decides. If you hear back first, tell it in the chat ("the landlord answered, record it on the deposit mission").
- A turn that ends without recording anything counts as a failed step. That keeps a mission from spinning quietly, but a model that forgets to call `mission_step` three times in a row blocks a mission that was fine.
- Nothing stops two missions from working on overlapping goals; the list in every turn's prompt is what keeps it from starting a second one for the same thing.
- Crews do not wait inside the turn that started them, so the starting turn cannot use the result in the same turn; it gets it in a later one. A crew member that fails is reported in the result, and a failure note may reach you by the usual rules for failed background work.
- The mark for outside content is kept for good on a mission once set. With the outside-text guard on, every later turn of that mission asks before effects beyond its own folders. Drop it and start a clean one if that gets in the way.
- Nothing here was run against a real model while it was built: the tests use the scripted engine. How well the prompts work with a given model is for the exam to show.
