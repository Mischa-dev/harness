# Program sizes against the fixed baseline

The baseline is commit `fbd3f19`. `python3 tools/gate.py --exact` measures all of this again. Nothing else that is measured got worse by more than 1.5%, and a whole turn takes a third fewer instructions.

| File | Baseline | Now | First budget | Second | Budget now |
| --- | --- | --- | --- | --- | --- |
| `tiny`, the smallest agent | 741 KB | 829 KB | +2% | +9% | +13% |
| `libharness.so` | 854 KB | 958 KB | +2% | +9% | +13% |
| `harness`, the standard program | 1,951 KB | 2,330 KB | +5% | +15% | +20% |
| `broker` | 172 KB | 174 KB | +2% | +2% | +2% |

**The budgets for size weren't kept, twice.** They were raised by hand, and this is what for. All budgets for running, waiting, writing and requests are the ones from the beginning or tighter, except three: the first request may be 4% larger instead of 2, for the tool `move`, and memory at rest with its share of code, and the start of `harness`, follow its size.

First raise, for parts:

- **Work that goes on step by step after a restart, about 34 KB, in every program.** Someone's own loop, command or routine can wait a day for a yes, or be killed in the middle, and goes on where it was. The core has to know about it, because the core decides what may happen in a life. An agent without such work pays one byte in its state.
- **Checks of the owner's settings and tool descriptions, 8 KB, in every program.**
- **Parts, their commands and `host.fetch`, about 200 KB, only in `harness`.**
- **OpenAI's Responses format, 14 KB, only in `harness`.**

Second raise:

- **Files and pictures, 8 to 9 KB in every program, 42 in `harness`.** The core has to know where a file belongs, what a reader may see, and that a picture goes when a conversation is put away. `tiny` and the library can't take files in, but a life that has some opens in them. In `harness` it is also who wrote from where and what they may do.
- **Reads that go at the same time, 7 KB in every program, 36 in `harness`.** Five slow pages take 0.8 s instead of 3.5.
- **`encodeURIComponent` in scripts, 2 KB, only in `harness`.** Every part that searches or calls a service needs it.
- **Programs as parts, 11 KB, only in `harness`.**

What runs only while someone uses it is a program of its own: `chat` 826 KB, `web` 336, `harness-part` 1,350, `telegram` 490, `webhook` 488. Everything an installation can have is 6.0 MB, and has a budget too.

What the raises did not cost, from `tools/gate.py --exact`:

| | Baseline | Now |
| --- | --- | --- |
| Instructions of a turn, the loop alone | 260,699 | 261,542 |
| of a whole turn, with socket, disk and broker | 2,067,271 | 1,408,649 |
| to open an agent with 1,000 turns behind it | 45,933,830 | 44,757,072 |
| Memory at rest, their own | 1,332 KB | 1,068 KB |
| with their share of code | 3,774 KB | 3,878 KB |
| The flagship with goals, calendar and search, at rest | | 1,640 KB of its own, 4,438 with its share |
| Wakeups and processor at rest | 0 | 0 |

What was tried to get it back: one path through the layers instead of three (−50 KB, kept), scripts that stop at a tool instead of a service that calls it (−9 KB, kept), one call of `State.ask` instead of two (no change), and moving parts into a file of their own (it would save `harness` 170 KB, and cost everyone with a part a second program and 1.4 MB of memory, so not done).

`harness-part` holds the commands of `harness part`, because they would be 170 KB in `harness`. It only runs while someone types such a command, so it takes no memory at rest. That is the difference to moving parts themselves, which is ruled out above.

The same source can give a program that is 3 KB larger or smaller, depending on the folder it is built in. A step of that size says nothing.

To have the size of before: `tiny` and the library have no parts, no interpreter and no Responses format in them. `tools/gate.py` builds the programs of the baseline into `bin/fixed`.
