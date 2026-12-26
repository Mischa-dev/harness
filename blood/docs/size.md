# Program sizes against the fixed baseline

The baseline is commit `fbd3f19`. `python3 tools/gate.py --exact` measures all of this again. Nothing else that is measured got worse by more than 1.5%, and a whole turn takes a third fewer instructions.

| File | Baseline | Now | First budget | Second | Budget now |
| --- | --- | --- | --- | --- | --- |
| `tiny`, the smallest agent | 741 KB | 873 KB | +2% | +9% | +18.5% |
| `libharness.so` | 854 KB | 1,001 KB | +2% | +9% | +18% |
| `harness`, the standard program | 1,951 KB | 2,453 KB | +5% | +15% | +26% |
| `broker` | 172 KB | 181 KB | +2% | +2% | +6% |

**The budgets for size weren't kept, six times.** They were raised by hand, and this is what for. All budgets for running, waiting, writing and requests are the ones from the beginning or tighter, except these: the first request may be 16% larger instead of 2, for `move`, `wait_for` and a question asked of a file, and memory at rest with its share of code, and the start of `harness`, follow its size.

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

Third raise, after the reviews. Only `harness`, `broker` and what runs while someone uses it:

- **Copies of agents, a yes for good, what can be changed over the socket, and `/undo`, 47 KB, only in `harness`.** 23 KB were won back at the same time: commands that only a person types went to `harness-part`, and `std.text.replace`, 6 KB of program wherever it is called, is gone.
- **A key that a server says back is hidden, about 1 KB of code, in the broker.** The file grew by 6 KB, because it grows in steps of a page.
- **`harness-part` is 300 KB larger,** with the commands from `harness` and the reader of web pages.

Fourth raise, after six simulated weeks and 36 letters with a real model ([journal](journal.md#six-simulated-weeks-and-what-they-showed-24-december-2026)):

- **What was done outside is remembered, 11 KB in every program.** The core holds back a payment that was made in an earlier conversation, so it has to know of it.
- **Waiting for news instead of looking for it, and a question asked of a file, 5 KB in every program and 666 bytes in every request.** The first saved about 100 model calls a day in a life that waits for something.

Fifth raise, after 28 more simulated weeks ([journal](journal.md#six-simulated-weeks-and-what-they-showed-24-december-2026)):

- **Guards around promises, 14 KB in every program and 147 bytes in every request.** What waits for news isn't done before there is any, what is for every time isn't held back, and what the owner
  asked for isn't dropped in passing. Each of them does what it is there for on recorded requests. Together they didn't raise the share of promises kept, which stayed at 84%. We keep them because a payment that nobody
  asked for yet weighs more than a late one, and that is a judgement and no measurement.

Sixth raise, for `tiny` and the library, after the final judgement ([journal](journal.md#after-the-judgement-24-december-2026)):

- **Seven repairs to what an agent is told about its own past, 7 KB.** On open tasks with labels to print, 1 of 4 lives ended well before and 6 of 8 since. On the way the search for rule words, which was 13% of
  a turn, was made to look at first letters only. So a turn is cheaper than before all of these raises: 256,520 instructions, and 260,725 in the baseline.

What runs only while someone uses it is a program of its own: `chat` 874 KB, `web` 345, `harness-part` 1,671, `harness-keep` 1,213, `harness-shelf` 854, `harness-prove` 612, `telegram` 488, `webhook` 500. Everything an installation can have is over its budget of 6.55 MB: [the proposal](budget-proposal.md) says by how much and why. `harness-desk`, 743 KB, is not in that sum: nobody has to install it.

What the raises did not cost, from `tools/gate.py --exact`:

| | Baseline | Now |
| --- | --- | --- |
| Instructions of a turn, the loop alone | 260,725 | 256,520 |
| of a whole turn, with socket, disk and broker | 2,071,386 | 1,449,021 |
| to open an agent with 1,000 turns behind it | 45,942,495 | 45,525,027 |
| what a part adds to a turn when nobody calls it | | 321,212, and 595,407 before its program was copied less |
| what the flagship's parts add | | 1,714,732, and 3,504,787 before |
| Memory at rest, their own | 1,408 KB | 1,300 KB |
| with their share of code | 3,761 KB | 4,161 KB |
| The flagship with goals, calendar and search, at rest | | 1,676 KB of its own, 4,529 with its share |
| Wakeups and processor at rest | 0 | 0 |

What was tried to get it back: one path through the layers instead of three (−50 KB, kept), scripts that stop at a tool instead of a service that calls it (−9 KB, kept), one call of `State.ask` instead of two (no change), and moving parts into a file of their own (it would save `harness` 170 KB, and cost everyone with a part a second program and 1.4 MB of memory, so not done).

`harness-part` holds the commands of `harness part`, because they would be 170 KB in `harness`. It only runs while someone types such a command, so it takes no memory at rest. `harness-keep` has what is typed about a whole home, such as `backup` and `service`. It needs what a life is made of and no scripts, which half of `harness-part` is. The importer is 288 KB of it: the readers of YAML, TOML and JSON5, and what four other programs call their files and settings. Two programs are 540 KB more on disk than one with all of it, and each command loads less. That is the difference to moving parts themselves, which is ruled out above.

**Shelves, not accepted yet.** Built one after the other from the same folders, before and after shelves came:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness` | 2,545,944 | 2,549,736 | +3,792: which words are about shelves, and an update that both marks are agreed to while it runs |
| `harness-part` | 2,052,512 | 2,067,384 | +14,872: what an author wrote down, held against what the part says, and going back |
| `harness-shelf` | | 853,368 | new. It starts only for words about shelves. 72 KB of it are `audit`, `publish` and `import` |
| All that can be installed | 7,588,016 | 8,460,048 | |

`harness`, `harness-part` and the sum were over their budgets before. No budget was changed. `harness-shelf` has its first one, 860,000 bytes.

**After the review of shelves,** with the shipped flags (`--opt z --lto full` and `tools/small-clang`), so these can't be compared with the table above:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness-part` | 1,720,080 | 1,737,976 | +17,896: a yes for each agent and mark, the lock, what a kill left, and whose settings a part gets. Its budget is 1,700,000, and it was over that before |
| `harness-shelf` | 855,464 | 859,184 | +3,720: the same signs spelled out, an import that proves where things are from, and limits for `git` |
| `telegram`, `webhook` | 490,016, 500,840 | 492,952, 502,488 | signs that nobody sees in a question |
| `harness` | 2,639,968 | 2,640,928 | +960: the lock |
| `harness-desk`, `chat`, `harness-keep`, `web` | | | +1,992, +1,576, +688 and +304 |

To mark large functions of `harness-part` as `@inline(never)` won 9 KB, and 3 KB in `harness-shelf`. The compiler had put nearly all of them into one.

The same source can give a program that is 3 KB larger or smaller, depending on the folder it is built in. A step of that size says nothing.

To have the size of before: `tiny` and the library have no parts, no interpreter and no Responses format in them. `tools/gate.py` builds the programs of the baseline into `bin/fixed`.
