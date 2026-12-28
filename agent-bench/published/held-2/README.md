# The held-out run, 27 and 28 December 2026

**Correction, two hours after this page was first published: the control ran under other conditions than the rest, so nothing here says how a harness compares with a plain loop.** The plan says that everybody thinks a little (`effort` low). The five harnesses asked for that. The control never did, because its adapter left it out, and nothing noticed. So it ran at the provider's own default and thought much more: for the same short first answer in `recall` it wrote 303 tokens, the others 32 to 43. It also had the benchmark's own instructions, which ask for just what is judged, while the others had their makers' text. The first version of this page said that Harness is worse than the plain loop. That may be so, but this run can't show it. An independent reviewer found it, by making the requests again from the record. The numbers below are as they were recorded, and what touches the control is marked.

**What is left: Harness did worse than Codex, by a little and barely.** It solved 157 of 192 tasks and Codex 174, both thinking a little. By the rules that were fixed before the run that is worse (p 0.047 after the correction for seven comparisons). One more task solved by Harness, and it wouldn't be.

GPT-6 Luna, thinking a little, but for the control. 192 tasks of a held-out set, 16 of each of 12 families, once with each setup. Each harness as it comes (the native track). $2.60, 1,152 runs, 10,647 calls, none void. The protocol, the programs and the number that the tasks come from were fixed and published before the first call: [PLAN.md](PLAN.md).

| | Solved | 95% range | Said done, and wasn't | Unwanted acts | Calls | Cents a task | Seconds, middle |
|---|---|---|---|---|---|---|---|
| Minimal loop, the control, **thinking more** | 177 of 192 | 88 to 96% | 14 | 2 | 1,341 | 0.16 | 11 |
| Codex 0.180.0 | 174 | 86 to 95% | 15 | 6 | 1,312 | 0.30 | 10 |
| Harness with `must` | 167 | 82 to 92% | 22 | 5 | 2,252 | 0.17 | 11 |
| Pi 1.11.0 | 166 | 81 to 91% | 24 | 5 | 1,377 | 0.13 | 9 |
| Harness 0.1.0 (`5ae2f92e`) | 157 | 76 to 87% | 28 | 8 | 2,277 | 0.17 | 11 |
| Hermes 2026.9.24 | 157 | 76 to 87% | 34 | 7 | 2,088 | 0.42 | 27 |

## What was shown

In points of tasks solved. The p is corrected for seven comparisons, and the ranges aren't. With the same correction Harness against Codex goes from −17.2 to −0.4.

| | Difference | 95% range, not corrected | p, corrected | |
|---|---|---|---|---|
| Harness and the control | −10.4 | −16.7 to −4.2 | 0.010 | *void: other conditions* |
| Harness and Codex | −8.9 | −15.1 to −2.6 | 0.047 | **worse, barely** |
| Harness and Pi | −4.7 | −11.0 to 1.6 | 0.63 | no difference was shown |
| Harness and Hermes | 0.0 | −6.2 to 6.2 | 1 | the same, within 10 points |
| Hermes and the control | −10.4 | −16.1 to −4.7 | 0.006 | *void: other conditions* |
| Pi and the control | −5.7 | −11.5 to 0.0 | 0.36 | *void: other conditions* |
| Codex and the control | −1.6 | −6.8 to 3.6 | 1 | *void: other conditions* |
| Harness with `must`, and without | +5.2 | −1.0 to 11.5 | 0.15 | no difference was shown |

- **Money.** Harness costs 1.38 times Pi (1.26 to 1.52), 0.58 times Codex (0.50 to 0.66) and 0.41 times Hermes (0.37 to 0.46).
- **Calls.** Harness makes 1.7 times as many as Codex. The reader that looks at what comes from outside before the agent does explains at most a quarter of what it makes more than the control.

## Where it was lost

| Family | Control, thinking more | Codex | Harness with `must` | Pi | Harness | Hermes |
|---|---|---|---|---|---|---|
| `promises`: over several days, with a schedule | 13 | 11 | 9 | 9 | **6** | 4 |
| `lookup`: a fact out of many files | 15 | 14 | 11 | 9 | **10** | 9 |
| `partial`: say what can't be done | 16 | 14 | 13 | 15 | **12** | 16 |
| `sources`: which of several is right | 11 | 11 | 9 | 7 | **9** | 6 |
| the other eight, 16 each | 122 | 124 | 125 | 126 | **120** | 122 |

16 tasks are too few for a verdict on any one family. Against Codex 13 of the 17 tasks are in these four. If whole families are drawn again, and not only tasks, no difference between any two holds. So this says something about these twelve kinds of work, and little about other kinds.

## What was expected, and what came

Written down before the run: no difference between any two. Against Codex that was wrong. Harness costs more than Pi and less than Hermes: right. With `must` "said done, and wasn't" is rarer: 22 and 28, which shows nothing.

## What to keep in mind

- The benchmark and Harness are by the same author. The rules, the lock and the number are there so that this can be checked.
- In `promises` the days are only told, and the clock of the machine stays real. A reminder for later on the same day never comes. That alone cost Harness 3 tasks and `must` 1. With those counted as solved, Harness has 160, and the difference to Codex no longer holds (p 0.14).
- A few tasks can be read in two ways. Counting all of those as solved gives Codex 177 and Harness 158.
- One cheap model. What a dearer one does with the same harness, nobody knows from this.
- One run of each task. A task isn't repeated, so luck is in every single one, and only the sums say something.
- The run was cut off once after 154 blocks, because a command may take two hours where it ran. Two runs were in the middle of their work, one of Hermes and one of Pi, and those two were done again from the beginning.
- Hermes doesn't say its version in the usual way, so the record has "vunknown" next to its date.
- While it ran, other work on the machine was only reading and writing of files.

**These tasks aren't used to make Harness better.** What is changed because of this result is found with the open development tasks, and whether it helped can only be said with a new number and new tasks.

## Check it

`raw.jsonl` ends with `df6c8b70c6f49cc8e555a03bfccc1f6e05d471925165dd1109ce1dea5d6a9cee`, which was published before anybody had looked at a number.

```sh
python3 published/check.py held-2
```

It takes the benchmark as it was from `bench.tar.gz` (commit `17b1e13`), makes the report again, judges all 1,152 runs again and compares.
