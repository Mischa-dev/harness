# Many different agents in one installation

`python3 tools/crowd.py 100 1000 10000` measures this, and [crowd.json](crowd.json) has all of it. It was done on 28 December 2026 with commit `13da031`, on a machine with 4 cores. No model was asked: a pretend one answers at once, so all of the time is ours.

`make scale` puts a million equal agents into a test host. Here it is what somebody installs, `harness` and its broker, with a folder, settings, a character and a history for each agent. Half of them are new. 30 in 100 had five messages, 10 had 150, and 10 have eight skills and a program they may run.

| Agents | 100 | 1,000 | 10,000 |
| --- | --- | --- | --- |
| Memory of its own at rest, both programs | 652 KB | 652 KB | 788 KB |
| Wakes in ten seconds of rest | 0 | 0 | 0 |
| On disk, for each | 57 KB | 53 KB | 43 KB |
| Start | 5 ms | 38 ms | 336 ms |
| 500 hear something at once (100 of 100): all have answered after | 0.10 s | 0.60 s | 0.38 s |
| Answers in a second then | 1,040 | 830 | 1,329 |
| Processor time for each | 2.4 ms | 2.4 ms | 1.9 ms |
| One of them is flooded, another asks: its answer, half and 99 in 100 | 28, 31 ms | 33, 40 ms | 41, 47 ms |
| A fifth of all have something due in the same minute: all done after | 0.03 s | 0.16 s | 1.5 s |
| Memory of its own after all that | 7.3 MB | 7.8 MB | 9.3 MB |

**Nobody waits longer for being who they are.** With 10,000 agents, 99 in 100 of the new ones had their answer after 373 ms, of those with a long past after 370 and of those with skills after 374.

**What it says and what it doesn't.**

- A real model takes seconds and has limits of its own. At 1,000 answers in a second the bill and the provider stop you long before this does.
- 1,000 agents were slower than 10,000 in one of these rows. Each was measured once, the machine isn't ours alone, and such a burst is over in half a second. Take the times as "well under a second", not as a curve.
- The start grows with the number of agents, 34 µs for each, because each has a folder and settings that are looked at.
- The memory after a burst isn't given back at once.
- 10,000 is the most that was tried in this form. The million is [another test](../README.md), without broker and folders.
