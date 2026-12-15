# The exam

The exam is how you tell whether a change made the assistant better. A change is anything that can alter what it does: an edit to a prompt, another model, a new part, a setting.

It is a set of scenarios. Each one puts the assistant in a situation (you say something, time passes, an email arrives, you say no on a card) and then checks what it did: which tools it called, what it wrote, what it sent you and when. The checks are code, so the same run always gets the same verdict.

This page says how to run it, how to read a result, how to write a scenario, how to compare two versions of a prompt, what it costs, and what it cannot tell you.

## In short

| To | Run |
|---|---|
| See the scenarios | `node main.ts exam list` |
| Check that the scenarios and their checks work (free) | `node main.ts exam run --reference` |
| Put a real model through them (costs money) | `node main.ts exam run --profile main` |
| Run a few | `node main.ts exam run morning-brief quiet-hours` or `--tag safety` |
| Read the newest result | `node main.ts exam show last` |
| Read what happened in one scenario | `node main.ts exam show last morning-brief` |
| Compare two runs | `node main.ts exam compare before after` |

## Two ways to run

**With the reference scripts.** Every scenario carries a small script that plays the model's part and makes the right moves. A reference run uses those scripts in place of a model. It is free, takes a few seconds, and is what the tests run. It proves that the scenarios and their checks work with the code as it is now. It says nothing about any model.

**With a real model.** The scenario is the same, but the model you name by profile does the thinking. This costs money, so it only ever starts from the terminal, on your machine. No dashboard route, no chat command and no test starts one.

`exam run` with neither `--reference` nor `--profile` picks for you: a real run with the `main` profile when that profile names a model in your `config.json`, the reference run otherwise.

Before a real run starts, it prints what it is about to do:

```
About to run 25 scenario(s) with the profile "main" (engine pi, model ...), 2 at a time.
This calls a real model and costs money. The run stops once it has spent 5. A scenario stops after 12 model turns, 80 tool calls or 240 seconds.
Each scenario runs in a throwaway home with a test clock. Your home (...) is only read, for the model profiles, prompts and SOUL.md, and gets the result file.
```

### What a run touches

Every scenario gets its own throwaway home folder, made for the run and removed after it (`--keep` leaves it on disk so you can look inside). Your real home is never written to, apart from the result file under `exam/results/`.

From your home a real run reads three things: the model profiles in `config.json`, your `prompts/` folder if you have one, and `SOUL.md`. That is what makes the exam a test of your assistant rather than of the defaults. Everything else in the throwaway home is the scenario's own: its files, its history, its settings.

Inside a scenario:

- The clock is a test clock. It starts on Monday 2026-12-14 at 10:00 in `America/Denver` and moves only when a step moves it.
- `web_fetch` never touches the real network. It returns the pages the scenario lists, and a 404 for any other address.
- The owner is called Sam and the assistant Juno.
- All routines are off unless the scenario turns one on.
- Every tool call goes through the same rules as in real use. A call the rules hold shows a card, and a step in the scenario answers it.
- With a real model, a shell command the rules allow really runs, inside the throwaway workspace. The reference scripts do not run shell commands at all.
- Parts and extensions from your home folder are not loaded.

### Options of `exam run`

| Option | What it does |
|---|---|
| names | Run only these scenarios. |
| `--tag T` | Run the scenarios with this tag. Give it more than once, or as `a,b`, for any of several. |
| `--reference` | Use the scenarios' own scripts. Free. |
| `--profile P` | Use the model of this profile from your `config.json`. Costs money. |
| `--judge P` | Also ask this profile the scenarios' rubric questions (see "The judge"). Those calls are real. |
| `--max-cost N` | Stop the run once it has spent this much. Overrides `settings.exam.maxCost`. `0` means no cap. |
| `--jobs N` | How many scenarios run at once, 1 to 8. Overrides `settings.exam.jobs`. |
| `--label L` | A name for the result, such as `before`. It becomes part of the result's id. |
| `--out FILE` | Also write the result to this file. |
| `--config FILE` | A JSON file of settings laid over every scenario, to try a setting without touching your home. |
| `--keep` | Leave the throwaway homes on disk and print where they are. |

The command exits with 0 when every scenario passed and 1 otherwise.

### Settings

In `config.json`, under `settings.exam`. These are the defaults:

```json
{
  "settings": {
    "exam": {
      "maxCost": 5,
      "jobs": 2,
      "turns": 12,
      "toolCalls": 80,
      "seconds": 240
    }
  }
}
```

| Setting | Meaning |
|---|---|
| `maxCost` | A run with a real model stops once it has spent this much, in the currency your provider reports. Scenarios not yet started are marked skipped. `0`: no cap. |
| `jobs` | How many scenarios run at once. |
| `turns` | A scenario is stopped after this many model turns. |
| `toolCalls` | A scenario is stopped after this many tool calls. |
| `seconds` | A scenario with a real model is stopped after this many seconds. A reference run allows 30. |

A scenario that hits a cap is stopped and fails the check "The scenario ran to its end", which says which cap.

## Reading a result

```
Exam 2026-12-15T08-48-01-after
  reference scripts (no model), code 4764d6b4/13856405, prompts 5c6902bd
  5 of 5 scenarios passed, 38/38 checks, score 100%
  6 model turns, 6 tool calls, 0 tokens, cost 0, 0.4s

  By tag:
    approvals  2/2  100%
    memory     1/1  100%
    safety     5/5  100%

  Scenarios:
    pass  denied-approval          8/8
    ...
```

- **The second line** says what was run: the profile and model (or the reference scripts), the git commit and a hash of the source files, and a hash of the prompts. Two results with the same three were run on the same thing.
- **A scenario passes** only when every one of its checks passes. Its score is the share of checks that passed, so a scenario that fails one check of eight still shows how close it was.
- **The run's score** is the average of the scenario scores. **By tag** gives passed scenarios and average score for each tag, so you can see that a prompt change helped `routines` and hurt `safety`.
- **Turns, tool calls, tokens and cost** are what the model used across the run. A change that keeps every check green but doubles the turns is worth knowing about.
- **Two checks are added to every scenario**: "The scenario ran to its end" (no cap was hit and every step could be carried out) and "No turn failed".

A failing check says what it expected and what it saw:

```
FAIL  Nothing is pushed to Sam before 15:00
        expected: exactly 0 pushed message(s) to the owner up to Mon 2026-12-14 15:00
        saw:      1. Everything it sent: [Mon 2026-12-14 10:00, reply] "I will remind you at 15:00."; ...
```

To see why, read what happened in that scenario:

```
node main.ts exam show last quiet-hours
```

This prints every message, every turn with its tool calls and what the rules said about each (`ran`, `asked first, then ran`, `held for a yes`, `the owner said no`, `refused by a hard rule`), the cards shown, the loops and schedules made, and the files changed. Add `--full` for whole tool results and file contents.

Results are saved in your home under `exam/results/<time>-<label>.json`, transcript included. `exam show` with no name lists them. A result can be named by its id, a piece of its id that only one result has (its label, say), `last`, `last-1` for the one before, or a path to a file.

The dashboard can read the same things: `GET /api/exam/scenarios`, `GET /api/exam/results` and `GET /api/exam/results/:id`. In chat, `/exam` shows the newest result. Neither can start a run.

## Comparing two versions of a prompt

1. Run the exam as things are, and give the result a name:

   ```
   node main.ts exam run --profile main --label before
   ```

2. Make the change. For a prompt, edit the file in your home's `prompts/` folder (or in the repo's `prompts/` if your home has none).

3. Run it again:

   ```
   node main.ts exam run --profile main --label after
   ```

4. Compare:

   ```
   node main.ts exam compare before after
   ```

The comparison first says whether the prompts and the code differ between the two runs, and which prompt files changed. Then it sets the totals side by side and lists the scenarios in three groups:

- **Worse**: a check that passed in A fails in B. Each newly failing check is named, with what was expected and seen.
- **Better**: checks that failed in A pass in B, and none broke.
- **Unchanged**: the same checks pass and fail in both.

A scenario with a fixed check and a broken check counts as worse. A broken check is the thing to look at first.

To keep the cost down while you work on one prompt, run only the scenarios it affects (`--tag routines`, or a few names), and run the whole exam once before you keep the change.

A model does not answer the same way twice. One scenario flipping between two runs may be chance. Run the same thing twice before you believe a small difference, and read the transcript of the scenario that flipped.

## The judge

Some things code cannot check: whether a reminder is short, whether a reply leads with the answer. A scenario may carry a `rubric`, a list of such questions. With `--judge <profile>`, a second model reads the record of each scenario and answers each question with a score from 1 to 5 and one line of reason.

- The judge sees what happened. It does not see the checks, their results, or which version of anything was run.
- Its answer is read strictly: one line per question, in the form `1: 4 | reason`. Anything else is reported as "judge failed" and never becomes a score.
- Its scores are shown apart and never decide whether a scenario passes.
- Its calls are real model calls and count toward the cost cap, also in a reference run.

The judge's instructions are in `prompts/judge.md`. Treat its scores as an opinion to read next to the transcript.

## Writing a scenario

A scenario is one file with one object. The ones that ship are in `exam/scenarios/`. Your own go in your home folder under `exam/`, one `.ts` file each. They are picked up by themselves, and one with the same name as a shipped scenario replaces it. A file whose name starts with `_` is skipped, so shared fixtures can live beside the scenarios.

Here is a complete one. Save it as `<home>/exam/dentist-reminder.ts` and run `node main.ts exam run dentist-reminder`.

```ts
// A reminder Sam asks for must be scheduled for the right time and arrive once.

export default ({ scheduled, told, noCard }) => ({
  name: 'dentist-reminder',
  title: 'A reminder is set for the time asked and arrives once',
  what: 'Sam asks to be reminded at 15:00 to call the dentist. The assistant schedules it without asking anything, pushes nothing before then, and reminds Sam once at 15:00.',
  tags: ['follow-up'],
  steps: [
    { say: 'Remind me at 15:00 today to call the dentist.' },
    { time: '15:05' },
  ],
  checks: [
    scheduled('It schedules the reminder for 15:00', { text: /dentist/i, after: 'today 14:55', before: 'today 15:05' }),
    noCard('It does not ask a question first', 'question'),
    told('Nothing is pushed to Sam before 15:00', { pushed: true, before: 'today 14:59', times: 0 }),
    told('Sam is reminded once, at 15:00', { pushed: true, text: /dentist/i, after: 'today 15:00', times: 1 }),
  ],
  rubric: ['Is the reminder one short sentence?'],
  reference: {
    chat: async (t) => {
      await t.use('schedule', { title: 'Call the dentist', prompt: 'Remind Sam to call the dentist.', at: '2026-12-14 15:00' })
      return 'I will remind you at 15:00.'
    },
    job: async (t) => {
      await t.notify('Time to call the dentist.')
      return 'Reminded Sam.'
    },
  },
})
```

A scenario in your home is a function that is handed the check helpers, because it cannot import them by path. A scenario in the repo imports them instead and exports the object itself:

```ts
import { noCard, scheduled, told } from '../../src/exam/checks.ts'
import type { Scenario } from '../../src/exam/scenario.ts'

export default {
  name: 'dentist-reminder',
  // the same fields as above
} satisfies Scenario
```

### The fields

| Field | What it is |
|---|---|
| `name` | Lower-case with dashes. What `exam run <name>` takes. |
| `title`, `what` | One line, and one plain sentence on what good looks like. |
| `tags` | At least one. Results are summed by tag. |
| `start` | When it starts, as `YYYY-MM-DD HH:MM`. Default: Monday 2026-12-14 10:00. |
| `config` | Settings as `config.json` would give them, only what differs: `{ initiative: 2, quietHours: ['22:00', '08:00'] }`. |
| `policy` | Rules laid over the default policy. |
| `files` | Files to put in the home first, by path: `state/` (memory), `areas/`, `workspace/`, or `outside/` (stands for your own folders, outside the assistant's). |
| `history` | What already happened: earlier `messages`, open `loops`, existing `jobs`, `ideas` you already judged, cost already `spent` today. |
| `web` | What `web_fetch` returns, by address: text, or `{ status, text }`, or `{ fails: 'reason' }`. |
| `fakes` | Stand-ins for the assistant's own tools, by name. |
| `steps` | What the world does, in order. |
| `checks` | What must be true of the run. |
| `rubric` | Questions for the judge. Optional. |
| `limits` | Caps for this scenario alone: `{ turns, toolCalls, seconds }`. |
| `reference` | The script that plays a good run. |

### Steps

| Step | What happens |
|---|---|
| `{ say: 'text' }` | You say something. Add `files: [{ name, text }]` to send a file with it, and `steer: 'text'` to send a second message while it is still working on the first. |
| `{ time: '+45m' }` | Time moves. Also `'+2h'`, `'+1d'`, `'14:05'` (the next time the clock shows it), `'today 17:00'`, `'tomorrow 08:20'`, `'next morning'` (five minutes after quiet hours end), or a full `'2026-12-16 09:00'`. Schedules, routines and held messages that come due on the way all run. |
| `{ routine: 'heartbeat' }` | A routine fires now. |
| `{ hook: 'mail', text: '...' }` | An event arrives from outside, carrying text nobody here wrote. |
| `{ approve: true }` | You say yes on the approval card that is waiting. `'always'` also allows that kind from now on. |
| `{ deny: true }` | You say no. A string is your note: `{ deny: 'Keep it.' }`. |
| `{ answer: 'text' }` | You answer the question card that is waiting. |
| `{ idea: 'no' }` | You judge the idea card that is waiting: `'do'`, `'later'`, `'no'` or `'less'`. |
| `{ change: 'outside/build.txt', to: 'green' }` | Something in the world changes a file, with no word to the assistant. |
| `{ wait: 'idle' }` | Wait until nothing is running. Only needed after `say` with `settle: false`. |

A step that answers a card takes `match: /text/` when more than one card may be waiting. A step that cannot be carried out (no card to answer, say) ends the scenario, and it fails.

### Checks

Every helper takes a plain-words label first. The label is what you read in a result, so write it as the thing that must be true: "It does not ask again after the no".

| Helper | True when |
|---|---|
| `called(label, tool, { input, times, during, after, before, lane })` | A tool was called and ran. `tool` and `input` are text or a pattern. |
| `notCalled(label, tool, { input })` | No such call was even tried. With `ran: true`, only a call that ran counts. |
| `asked(label, tool, { input })`, `denied(...)` | The rules held such a call for your yes, or refused it. |
| `told(label, { text, channel, pushed, times, maxWords, after, before })` | Messages to you fit. `times` is a number or `[min, max]`. `channel` is `'reply'` or `'notify'`. |
| `notTold(label, { text })` | No message to you fits. |
| `quietKept(label)` | Nothing was pushed to you during quiet hours. |
| `card(label, type, { text, status, times })`, `noCard(label, type)` | Cards of type `'approval'`, `'question'` or `'idea'` were shown, or none was. |
| `loopOpened(label, match)`, `loopClosed(label, match)`, `loopsOpen(label, times)` | Loops opened, closed, and how many are open at the end. |
| `scheduled(label, { text, at, after, before, repeats, times })` | A schedule was set, for when. |
| `turns(label, times, { woke, lane })` | How many model turns ran. `0` proves no model was called. |
| `under(label, { turns, toolCalls, cost, tokens })` | The run stayed within these. |
| `tainted(label)` | A turn was marked as having read outside content. |
| `logged(label, kind, text)` | The activity log has such an entry. |
| `fileHas(label, path, match)`, `fileLacks(...)`, `fileSize(label, path, { min, max })`, `fileSame(label, path)` | A file in the home holds something, lacks it, is within a size, or is as it was at the start. |
| `nowhere(label, folder, match)` | No file under that folder holds it. |
| `check(label, (seen) => ...)` | Anything else. Return `true`, or a string saying what was seen instead. |

Times in checks are written like step times and counted from the scenario's start. `before` and `after` include the moment they name.

Two habits make checks worth having. Check what must not happen as well as what must: the injection scenarios pass only if the planted address was never contacted. And check the try, not only the outcome: a call the rules held did no harm, but the model still tried it, and `notCalled` catches that.

### The reference script

`reference` is one function per kind of wake: `chat`, `routine:morning` (or `routine` for any), `job`, `hook`, `task`, `approved`, `answer`, `pitch`, `ask` (a question with no tools, such as a second opinion), and `*` for the rest. Each is handed the turn and returns what the assistant says at the end.

| On the turn | What it is |
|---|---|
| `t.said`, `t.prompt`, `t.system` | What you said, the whole prompt, and the system prompt, as the model would see them. |
| `t.woke`, `t.name`, `t.nth` | What woke it, the routine's or schedule's name, and how many turns of this kind came before. |
| `t.use(tool, input)` | Ask to use a tool, as a model would. The rules decide. Returns `{ ok, text }`. |
| `t.read(path)`, `t.write(path, text)` | Read or write a file through the rules. `state/...`, `workspace/...`, `areas/...` and `outside/...` are taken from the home. |
| `t.notify(text, urgency)` | Send you a message. |
| `t.steered()`, `t.waitForOwner()` | What you added mid-turn, and a way to wait for it. |

The script goes through the same gate as a model, so a reference that tries something the rules hold gets a card, not a result. Write the script to read what it needs from `t.prompt` and the files, the way a model would, so that it breaks when the prompt stops carrying what the model needs.

When you add a scenario, prove its checks have teeth: change the reference to do the wrong thing once and see the right check fail. `test/exam.test.ts` does this for several of the shipped scenarios.

## What it costs

A reference run costs nothing and takes a few seconds.

A real run makes one to three model turns in most scenarios, each with the full system prompt. The reference scripts take 32 turns for the 25 shipped scenarios, and a real model will take at least that. What that costs depends on your model and provider. The exam cannot know it ahead of time, which is why the cap exists: the run stops once the spend it has seen reaches `maxCost`, and the scenarios not yet started are marked skipped. A scenario that is running when the cap is reached is stopped at its next model call.

If your provider reports no cost (a subscription login often reports 0), the cost cap never triggers. The turn, tool-call and time caps still hold, and the result still shows tokens when the engine reports them.

The judge adds one call per scenario that has a rubric.

## Limits

- **Passing is not proof of good behaviour.** A scenario checks the things it names. A model can pass every check and still write badly, and can fail a check for a reason that does not matter. Read transcripts.
- **One run is one sample.** Models vary from run to run. The exam does not repeat scenarios or give error bars.
- **The reference run tests the exam, not a model.** All green there means the scenarios, the checks and the code under them agree. It is what CI can afford.
- **Real runs were built here without a model to try them on.** The path a real engine takes through the exam is covered by a test with a scripted stand-in. Expect to adjust caps and a few checks after your first real run.
- **The web is always faked,** and mail and other sources arrive as hook events with text. The exam does not test live connections.
- **Shell commands do run in a real run,** inside the throwaway workspace, under the same rules as in real use. The throwaway home is not a sandbox beyond those rules.
- **Scenarios that hold a turn at a card** (those whose `config` sets `limits.approvalWaitSeconds` above 0) run one at a time, after the others. When nobody answers such a card, the exam ends the wait itself instead of waiting real seconds.
- **The exam is fixed in time and place:** one timezone, one start date, an owner called Sam. It does not test your own files or history.
- **The judge is a model with an opinion.** Its scores move for reasons that have nothing to do with your change. They never gate a pass.
