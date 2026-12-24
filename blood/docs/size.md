# Program sizes against the fixed baseline

The baseline is commit `fbd3f19`. `python3 tools/gate.py --exact` measures all of this again. Nothing else that is measured got worse by more than 1.5%, and a whole turn takes a third fewer instructions.

| File | Baseline | Now | First budget | Budget now |
| --- | --- | --- | --- | --- |
| `tiny`, the smallest agent | 741 KB | 806 KB | +2% | +9% |
| `libharness.so` | 854 KB | 926 KB | +2% | +9% |
| `harness`, the standard program | 1,951 KB | 2,241 KB | +5% | +15% |
| `broker` | 172 KB | 172 KB | +2% | +2% |

The first three budgets were set before parts were built, and weren't kept. They were raised here, by hand, for these reasons:

- **Work that goes on step by step after a restart, about 34 KB, in every program.** Someone's own loop, command or routine can wait a day for a yes, or be killed in the middle, and goes on where it was. The core has to know about it, because the core decides what may happen in a life. An agent without such work pays one byte in its state.
- **Checks of the owner's settings and tool descriptions, 8 KB, in every program.**
- **Parts, their commands and `host.fetch`, about 200 KB, only in `harness`.**
- **OpenAI's Responses format, 14 KB, only in `harness`.**

The faces are programs of their own, `chat` with 827 KB and `web` with 335 KB, and have no budget. Nothing runs them until someone asks. What `harness` has for them, the lines that show and change things, is about as large as the old terminal and page that moved out, so it grew by 5 KB.
**Files and channels came after that table, and are past the budgets of now.** They weren't raised for it yet.

| File | Before | With files and channels | Budget |
| --- | --- | --- | --- |
| `tiny` | 800,536 | 808,744 | 807,952 |
| `libharness.so` | 924,824 | 933,720 | 930,886 |
| `harness` | 2,229,840 | 2,272,136 | 2,243,319 |

- `tiny` and the library got 8 to 9 KB: the core has to know where a file belongs, what a reader may see, and that a picture goes when a conversation is put away. They can't take files in, but a life that has some opens in them.
- `harness` got 42 KB: who wrote from where and what they may do, keeping files and telling what they are, looking at them, handing them out, and base64.
- `telegram` and `webhook` are 487 and 488 KB, and nothing of them is in `harness`. The phone was in it before.

What was tried to get it back: one path through the layers instead of three (−50 KB, kept), scripts that stop at a tool instead of a service that calls it (−9 KB, kept), one call of `State.ask` instead of two (no change), and moving parts into a file of their own (it would save `harness` 170 KB, and cost everyone with a part a second program and 1.4 MB of memory, so not done).

**Parts that are programs added 11 KB to `harness`**, and 170 KB before the commands of `harness part` moved into a program of their own. `harness-part` is 1,294 KB on the disk. It only runs while someone types such a command, so it takes no memory at rest. That is the difference to moving parts themselves, which is ruled out above. Everything that is installed is 1.3 MB larger for it, and the SDKs are text.

The same source can give a program that is 3 KB larger or smaller, depending on the folder it is built in. A step of that size says nothing.

Memory at rest: the agent's own is the same. With its share of code it is 7% more, because the file is larger.

To have the size of before: `tiny` and the library have no parts, no interpreter and no Responses format in them. `tools/gate.py` builds the programs of the baseline into `bin/fixed`.
