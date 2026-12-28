# Does the harness stand in its model's way?

A harness decides what its model sees. It cuts, sums up, remembers, forgets, asks somebody else and says no. Each of that can help, and each can cost the model something it needed. This page looks for where ours does harm, changes one thing at a time, and keeps only what pays for itself.

**What stays on in every experiment:** the sandbox, the walls, who may allow what, and what the owner said has to hold. Nothing here is won by taking a wall away.

## Where it stands

| | |
| --- | --- |
| Begun | 28 December 2026 |
| Models | GPT-6 Luna, thinking little. A second maker's model waits for its key |
| Spent on this page | see [the account](../evals/account.json), the entries `hold/` and `lab/`. It counts towards the same $50 as everything else |
| Now | the first changes didn't show a gain on unseen tasks. Next: why Harness asks twice as often as a plain loop |

## How we look

[`agent-bench/lab`](../../agent-bench/lab/run.py) runs the same tasks with a harness that differs in one thing. It keeps every request as the model got it, and [`flow.py`](../../agent-bench/lab/flow.py) says for any harness and any of the three formats what happened to what was found: how much was cut, told again by a second model, or taken away later, and which numbers only a helper ever saw. A wording can be tried without building anything: it is put into the request on its way.

What is left of each run, without its words, is in `agent-bench/lab/found`. Every table here can be made again from it, without a model:

```sh
cd agent-bench
python3 lab/run.py table pilot-again      # the eight tasks of the pilot, ten times each
python3 lab/run.py table tools-1          # and tools-2: the first round
python3 lab/run.py table all-1 --than now # the second round
```

## The four losses and two wins of the pilot

In the first small comparison, 24 tasks for each, Harness lost four tasks to Pi: `partial-1`, `partial-2`, `lookup-1` and `promises-2`. It won both of `sources`. We played these eight tasks again, ten times each, with the pilot's own benchmark, and with a program from four hours before it. The exact one is gone. The first request of the two differs by 13 letters, and those are the words "or a cron line" in the text of one tool.

| | Harness | Pi | So |
| --- | --- | --- | --- |
| `partial` | 7 of 20 | 20 of 20 | a real loss |
| `lookup` | 15 of 20 | 12 of 20 | the lost task was chance |
| `promises` | 10 of 20 | 8 of 20 | level, but when we failed we missed more: 73% of the notes went out, Pi's 92% |
| `sources` | 0 of 20 | 1 of 20 | both wins were chance, with that program |

**`partial`: the model judged sums by eye.** The task is to add up some months and leave out those whose sum doesn't fit. All 13 runs of ours that failed had read the numbers and declared them right. All 20 of Pi's wrote a small program. Ours has a tool for that, and mostly used it to print the files.

Over all 309 runs of `partial` on this page, whoever the harness was:

| | Right | Wrong |
| --- | --- | --- |
| The model let a program add up | 223 | 4 |
| It didn't | 21 | 61 |

**A reader made it worse.** `look` could `ask` a question about a file, and then a second model without tools read it and only its answer came back. That is meant for long files. Here it was used on files of 400 bytes, and asked whether the sum was right. It said yes, by eye. In one failed run readers saw 105 numbers and dates that the model who had to add them never did. It saw 30.

**`sources`: ten files came back without their names.** The model opened all papers in one step, and each result was only the text. The values were right and the papers were wrong: a number from `larch.md` was put down to `hazel.md`. Since 26 December each result of `look` begins with the name of its file. That is why we win these tasks today, and why Pi doesn't: on eight new seeds 2 of 12 runs with unnamed results were right, and 43 of 60 with named ones.

**`promises`: the clock.** The task plays in 2031, and our harness tells its model what day it really is. In half of the failed runs the model then said that nothing is due, or asked which date counts. That comes from the test and not from life, so nothing was changed for it.

## One thing at a time

**First round: tools and words.** New seeds, 16 of `partial` where a sum doesn't fit, and 8 each of `lookup`, `sources` and `promises`.

| | lookup | partial | promises | sources | Of 40 | $ |
| --- | --- | --- | --- | --- | --- | --- |
| **`code` says that sums by eye go wrong** | 8 | 15 | 8 | 7 | **38** | 0.055 |
| The same as a rule in the instructions | 5 | 16 | 7 | 5 | 33 | 0.048 |
| Before | 7 | 14 | 7 | 5 | 33 | 0.049 |
| The plain loop | 7 | 16 | 4 | 5 | 32 | 0.038 |
| Short files as they are, no reader | 6 | 9 | 6 | 7 | 28 | 0.047 |
| 7 tools in place of 17 | 6 | 8 | 6 | 7 | 27 | 0.103 |
| 6 tools, one of them a shell | 5 | 12 | 6 | 4 | 27 | 0.086 |
| Pi | 5 | 15 | 2 | 1 | 23 | 0.043 |
| Without `code` | 7 | 4 | 6 | 4 | 21 | 0.050 |

- **Seventeen tools don't confuse this model.** With seven it was no better and cost twice as much: without `find` and `more` it read whole files, and its longest request grew from 38 to 66 KB.
- **A shell is no better than `code`.**
- **One sentence is worth more than any tool.** Where it stands matters: at the tool, not among the rules.

**Second round: everything else.** All twelve families, seeds 401 to 405.

| | Of 60 | Said done, and wasn't | Requests, without those of readers | $ for 1,000 |
| --- | --- | --- | --- | --- |
| **Now**, with that sentence | **57** | 3 | 9.1 | 1.6 |
| Nobody to give work to | 56 | 2 | 8.2 | 1.6 |
| Told to check its own work | 56 | 4 | 10.2 | 1.8 |
| The harness checks, by the owner's `must` | 55 | 5 | 9.6 | 1.6 |
| The whole conversation, nothing left out | 55 | 5 | 9.7 | 1.6 |
| What the desk says goes straight to the model | 54 | 4 | 10.1 | 1.6 |
| Before | 51 | 9 | 10.7 | 1.7 |
| The plain loop | 51 | 9 | 6.4 | 1.2 |
| Pi | 43 | 16 | 7.2 | 1.3 |

- **None of the other changes helps,** and none does harm that 60 tasks could show. So helpers, readers for outside words, and conversations that are brought along in part take nothing from this model that we can see. They stay for what they are there for.
- **Checking everything doesn't pay here.** Who is told to check spends 13% more and is right as often.
- These are open tasks that we have looked at, and nine ways were compared. The best of nine always looks better than it is. What comes next decides.

## Tasks that nobody of us has seen

Ten new families were written by another agent, who saw the open ones and none of these experiments. Whoever made the changes knows their names and nothing else. The rules are in [unseen-1.json](../../agent-bench/lab/plans/unseen-1.json), with the digests of both programs and of the closed files. They were committed and pushed before the first run, and the digest of that commit gives the seeds.

One question comes first: does Harness as it is now get more of 200 tasks all right than it did before?

**No, not that anybody could show.** All 800 runs counted, for $1.56:

| | Of 200 | Said done, and wasn't | $ for 1,000 | Seconds, the middle one |
| --- | --- | --- | --- | --- |
| The plain loop | 88 | 106 | 1.32 | 12.1 |
| Pi | 88 | 107 | 1.44 | 13.5 |
| **Harness now** | 83 | 100 | 2.51 | 14.6 |
| Harness before | 80 | 105 | 2.54 | 13.0 |

| | Points | From | To | p, corrected |
| --- | --- | --- | --- | --- |
| Now against before, all right | +1.5 | −6.0 | +9.0 | 0.79 |
| Now against before, said done and wasn't | −2.5 | −10.0 | +4.5 | 1.00 |
| Now against the plain loop, all right | −2.5 | −11.0 | +6.0 | 1.00 |
| Now against Pi, all right | −2.5 | −10.5 | +5.5 | 1.00 |

- **What looked like 6 more of 60 was mostly these tasks and our eyes on them.** 30 of the new tasks went better and 27 worse. The sentence did what it says: 81 runs let a program compute where 56 did before. It just wasn't what these tasks were lost by.
- **Harness costs almost twice as much as a plain loop, and nothing shows for it here.** It asks its model 20 times for a task, where the others ask 10 times.
- **All of them say "done" too easily.** In half of all runs work was called finished that wasn't. None of the four is better at that.
- While it ran, four lines of a log with single results came onto the screen of whoever made the changes. Programs and rules were fixed by then, so nothing could follow from it.

Those families are open now, in [`agent-bench/lab/families/first`](../../agent-bench/lab/families/first/one.py), and are used below to find out why. Whatever comes of that needs new ones.

## What was changed

1. **`code` says:** "for every sum, count and check of a number, however small: done by eye, those go wrong." 15 tokens.
2. **`look` with `ask` shows a file of up to 4 KB as it is,** without a reader. One request less for each file, and nothing is lost on the way. By itself it made nothing better.
3. **`never TOOL`** takes a tool away from an agent, for whoever wants fewer.
4. **An agent that may use a shell is told so.** Its tool said there was none.
