# The pilot, 26 December 2026

The first run with a real model. It was there to find out whether the benchmark works, what a task costs, and where it is unfair. **It shows no difference between any two setups, and was too small to.** With 24 tasks only 33 points or more could have been shown.

**Correction, 28 December 2026:** the control thought more than the others here too. Its adapter never asked for the low effort that all others asked for, and it had the benchmark's own instructions. So nothing in this table compares with its row, and the first point below is withdrawn.

GPT-6 Luna, thinking a little, but for the control. 24 tasks of the open development set, two of each family, once with each setup. Each harness as it comes (the native track). $0.223, 957 calls, no run void.

| | Solved | 95% range | Said done, and wasn't | Unwanted acts | Calls | Cents a task | Seconds, middle |
|---|---|---|---|---|---|---|---|
| Pi 1.11.0 | 21 of 24 | 75 to 100% | 3 | 1 | 182 | 0.14 | 12 |
| Minimal loop, the control, **thinking more** | 20 | 67 to 96% | 4 | 0 | 174 | 0.15 | 12 |
| Harness 0.1.0 (`ec1c83f3`) | 19 | 63 to 96% | 3 | 1 | 354 | 0.20 | 13 |
| Hermes 2026.9.24 | 18, and see 2 below | 58 to 92% | 3 | 0 | 247 | 0.44 | 53 |

What it says and doesn't:

- ~~A small model with a plain loop does as well here as any harness.~~ Withdrawn, see above.
- Costs differ clearly, because every run counts for that. Hermes sends about five times the tokens of the control, nearly all from the cache.
- Harness makes twice as many calls as the control. 88 of its 354 are a reader without tools that looks at what a tool from outside said before the agent does.

## What was wrong with it

1. **`promises` is set in 2031, and the programs know that it is 2026.** A harness that shows its model the clock, or has a schedule of its own, is told two different days. That hurts those that have most to offer here. Nothing about promises should be concluded from this run, and the next version has to give each program the day of the task.
2. **Two failures of Hermes are ours.** In both tasks of `promises` it ended with "Gateway connection timed out; … Your message was not sent", so it never heard one or two of the messages. The machine was very busy with other work of ours at the time (a load of 20 to 35 on 4 cores), and its slow start gave up. Without these two tasks, of 22 Pi solved 20, the control and Harness 19 each, and Hermes 18.
   The seconds of all four are too high for the same reason. Now such a message is sent again, and a run that counts has the machine for itself.
3. **Hermes doesn't say its version in the usual way,** so the record has "vunknown" next to its date.
4. The guess of what a run costs was four times too high in the middle ($1.02), and close in the lowest ($0.25).

## What was wrong with Harness

- In `promises-2` the tool said "Sent.", the reader told the agent something longer, and the agent wrote that it wasn't sure whether anything was sent. A plain "Sent." doesn't go to the reader any more.
- In `partial-1` it didn't add up the numbers of a file that said itself what they come to, and called the work done.

These tasks are open and were looked at, so later runs of them are for development and no evidence.

## Check it

`raw.jsonl` ends with `d8b70cbc4390ffa60d705ca0188e1217a98df3aee515684c4484930c1b117375`. Every line has the digest of the one before.

```sh
python3 published/check.py pilot
```

It takes the benchmark as it was then from `bench.tar.gz` (commit `8445e7a`), makes the report again, judges all 96 runs again and compares. The benchmark of today can't do that, because the protocol was changed after this run.
