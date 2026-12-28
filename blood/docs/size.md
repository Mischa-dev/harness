# Program sizes against the fixed baseline

The baseline is commit `fbd3f19`. `python3 tools/gate.py --exact` measures all of this again. Nothing else that is measured got worse by more than 1.5%, and a whole turn takes a third fewer instructions.

| File | Baseline | Now | First budget | Second | Budget now |
| --- | --- | --- | --- | --- | --- |
| `tiny`, the smallest agent | 741 KB | 870 KB | +2% | +9% | +18.5% |
| `libharness.so` | 854 KB | 1,000 KB | +2% | +9% | +18% |
| `harness`, the standard program | 1,951 KB | 2,457 KB | +5% | +15% | +26% |
| `broker` | 172 KB | 182 KB | +2% | +2% | +6% |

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

What runs only while someone uses it is a program of its own: `chat` 815 KB, `web` 337, `harness-part` 1,699, `harness-keep` 1,479, `harness-shelf` 849, `harness-beside` 696, `harness-prove` 627, `harness-agent` 895, `harness-sign` 645, `harness-reach` 432, `telegram` 452, `webhook` 466. Everything an installation can have is over its budget of 6.55 MB: [the proposal](budget-proposal.md) says by how much and why. `harness-desk`, 733 KB, is not in that sum: nobody has to install it.

What the raises did not cost, from `tools/gate.py --exact`:

| | Baseline | Now |
| --- | --- | --- |
| Instructions of a turn, the loop alone | 260,735 | 238,783 |
| of a whole turn, with socket, disk and broker | 2,033,975 | 1,394,720 |
| to open an agent with 1,000 turns behind it | 45,933,800 | 41,667,200 |
| what a part adds to a turn when nobody calls it | | 106,992 |
| what the flagship's parts add | | 1,429,308, and 3,055,346 at the end of phase one |
| Memory at rest, their own | 1,364 KB | 1,076 KB |
| with their share of code | 3,383 KB | 3,587 KB |
| The flagship with goals, calendar and search, at rest | | 1,632 KB of its own, 4,163 with its share |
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

**After the review of shelves.** As they are shipped, before and after its nine repairs, each in a folder of its own:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness-part` | 1,569,528 | 1,587,200 | +17,672: a yes for each agent and mark, the lock, what a kill left, and whose settings a part gets |
| `harness-shelf` | 768,344 | 770,368 | +2,024: the same signs spelled out, an import that proves where things are from, and limits for `git` |
| `telegram`, `webhook` | 449,968, 463,928 | 452,536, 465,784 | signs that nobody sees in a question |
| `harness` | 2,405,712 | 2,406,736 | +1,024: the lock |
| `harness-desk`, `chat`, `web` | 725,512, 793,960, 335,912 | 727,072, 795,560, 336,216 | the lock, and the same signs on the page |

`harness-keep`, `harness-agent` and `harness-prove` changed by less than that depends on the folder. To mark large functions of `harness-part` as `@inline(never)` won 9 KB of it, and 3 KB in `harness-shelf`, before what is told below. The compiler had put nearly all of them into one.

**Operating several agents, not accepted yet.** `cost`, `health`, `trace`, `replay`, `report`, one agent alone from a backup, and OpenClaw's database, all in `harness-keep`:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness` | 2,392,016 | 2,391,824 | the words that go to `harness-keep`, and a line of help. Both built in the same folder |
| `chat` | 792,400 | 793,744 | a page of help, and what the shell completes |
| `harness-keep` | 1,073,632 | 1,432,400 | +358,768. It starts only for these words |

`harness-keep` was under its budget of 1,236,998 bytes and is over it now. That one was provisional, and wasn't changed. A program of its own would be larger in total: what they share with the rest of `harness-keep`, the core, the store, the home and what every program of Blood has, was some 380 KB of it by its symbols, counted a few commits before.

**Channels and models from packages, not accepted yet.** As they are shipped. `harness` was built before and after in the same folder, the others each in a folder of its own:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness` | 2,406,288 | 2,409,872 | +3,584: starting `harness-beside`, and where a model's socket is |
| `harness-beside` | | 692,168 | new. It runs only in a home that has such a package: two processes with 0.7 MB of their own together, and a broker with 0.2 MB for each package that has `hosts` |
| `harness-part` | 1,588,848 | 1,600,632 | +11,784: the words that go to `harness-beside`, `new` and the list |
| `harness-shelf` | 770,416 | 824,864 | +54,448: what such a package says about itself, read before anything runs |
| `harness-keep` | 1,447,600 | 1,452,824 | +5,224: backup, rename, health and report know of them |
| `chat` | 796,040 | 798,504 | +2,464: a model that has no key here |

`harness-beside` has no budget yet. [The proposal](budget-proposal.md) has one, and its size counts in all that is installed.

**Signing in.** As they are shipped, before and after each in a new copy:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness` | 2,439,360 | 2,440,896 | +1,536, which is all that it was allowed: when the next key is due, `status`, a line of help, and a header that has the broker hide keys from MCP servers |
| `harness-sign` | | 643,720 | new. It runs while somebody signs in, for a moment when a key is due, and for `harness status` |
| `harness-part` | 1,625,800 | 1,628,408 | +2,608: `check`, and another key when the tools of a server are looked at |
| `broker` | 181,880 | 181,880 | |

`harness-keep` and `chat` came out 288 and 1,384 bytes smaller. They only got words more, so that is how the compiler happened to share code. Built in a folder where other things were built before, `harness` was 448 bytes larger than here.

`harness-sign` has no budget yet, and counts in all that is installed.

A review of it on the same day added 64 bytes to `harness`, for a clock that is set back, and 3,440 to `harness-sign`, which is 647,160 now. Measured one after the other in the same folder.

**Updates, not accepted yet.** As they are shipped, before and after each in a folder of its own:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness` | 2,444,864 | 2,447,040 | +2,176: a store says which format it is of, a record or a letter that isn't known is refused, and a line of help |
| `harness-keep` | 1,461,872 | 1,470,784 | +8,912: the same, `update`, and two folders that change places. It was over its budget before, and that wasn't changed |
| `harness-part` | 1,628,840 | 1,628,232 | -608 |
| `chat` | 804,824 | 805,360 | +536 |
| `tiny` | 856,184 | 864,648 | +8,464, the format and what is refused. Still inside its budget |
| the library | 986,552 | 994,696 | +8,144, the same |

The rest of `harness update` is `profiles/install.sh`, 23 KB of text that comes with each archive.

**Servers and skills of somebody else.** As they are shipped, before (`f0c05f4`) and after, on 27 December 2026:

| File | Before | After | |
| --- | --- | --- | --- |
| `harness` | 2,444,864 | 2,445,696 | +832: a server's tools are listed again after 10 minutes, the places that other agents fill in in a skill, and two lines of help |
| `harness-part` | 1,628,840 | 1,699,872 | +71,032: `harness server`, and what a skill needs. **128 bytes are left of its budget** |
| `harness-shelf` | 828,784 | 847,888 | +19,104: `harness skill`, which takes one out of a repository |
| `harness-keep` | 1,461,872 | 1,461,256 | −616 |
| `harness-sign` | 648,136 | 645,200 | −2,936 |

Both are mostly two scripts that the interpreter of parts runs, 40 and 18 KB of text. As Blood, `harness server` was 180 KB and all of `harness skill` 94. The comments of the scripts stand above them, since in them they would be shipped.

**Blood 0.0.24 instead of 0.0.19,** the same source, on 27 December 2026:

| File | Before | After |
| --- | --- | --- |
| `harness` | 2,457,408 | 2,419,336 |
| `harness-part` | 1,699,248 | 1,697,992 |
| `harness-keep` | 1,478,648 | 1,453,904 |
| `harness-agent` | 895,128 | 883,424 |
| the library | 1,000,264 | 996,016 |
| `chat` | 815,032 | 833,080 |
| `tiny` | 870,152 | 949,080 |
| `web` | 337,224 | 370,176 |
| `broker` | 181,752 | 191,656 |
| `harness-shelf` | 849,168 | 895,920 |
| `harness-reach` | 431,720 | 502,576 |
| `harness-sign` | 644,752 | 711,224 |

What waits asks a pool of threads for work first, so that pool is in every program now, 74 KB of it in `tiny`. [What asks for a higher budget](budget-proposal.md#3-the-newer-compiler) has what was gained for it.
`tools/small-clang` had to learn how the new version writes things. Its place where the names in crash reports lost their hashes is gone, since Blood leaves those out itself. And until we saw that Blood asks for `optsize` by itself now, our "compiled for speed" had no effect, and a turn cost 6% more instead of 8% less.

## What was won back, 26 December 2026

Verified completion had put all sizes over their budgets again. No budget was raised this time. Blood writes short things out in full wherever they happen, and `tools/small-clang` now makes calls of them, before LLVM compiles the code. Nothing in the harness itself was changed for it. All in bytes, each step on top of the one before, built in the same folder. The library after each step was built whole, the others were linked again from what was kept:

| Step | `harness` | `tiny` | Library | `harness-part` |
| --- | --- | --- | --- | --- |
| Before | 2,506,872 | 899,976 | 1,024,752 | 1,700,608 |
| Copies of 16 bytes at once and not 32, and what a turn runs most compiled for speed | +1,888 | −80 | −80 | +5,936 |
| A full list grows in one place | −4,784 | −3,984 | −3,600 | −4,528 |
| Adding a text of the program to a string, 1,182 places in `harness` | −98,048 | −23,616 | −26,160 | −81,712 |
| Counting how deep it is in endings, for reports of crashes | −67,152 | −39,792 | −38,528 | −26,208 |
| Looking at a string before it is kept, adding and dropping it in one call | −25,912 | −3,552 | −3,536 | −9,176 |
| Comparing two strings | −14,384 | −7,120 | −6,720 | −12,352 |
| Freeing what a list holds | −8,336 | −4,176 | −2,752 | −4,064 |
| Making a shared list one's own | −19,776 | −9,024 | −9,072 | −11,792 |
| Lists that only one function knows, and the search, stay as they were, for speed | +2,784 | +1,824 | +512 | |
| Programs that no plain turn waits for: nothing for speed, and pieces of code shared from the first byte saved | | | | −28,400 |
| After | 2,273,152 | 810,456 | 934,816 | 1,528,312 |

The first step costs bytes in `harness`, and is there for speed. Without it the calls cost 1.7% of a turn and 2% of opening an agent. So what most instructions run in is compiled for speed. That is a list of names at the top of the script. The last step also took 17,072 from `chat`, 11,072 from `harness-prove`, 8,816 from `webhook`, 8,672 from `telegram` and 6,640 from `web`. All that is installed is 6,537,976, and was 7,149,480. `harness-prove` takes 3% more processor time for it.

Nothing that is counted got slower by it. Instructions before and after, in the same folder: a turn, the loop alone, 259,435 and 232,490. A whole turn 1,435,440 and 1,309,669. Opening an agent with 1,000 turns behind it 46.6 and 39.8 million. A turn after 3,000 messages 48.3 and 46.8 million.

The script goes by how the code of Blood 0.0.24 looks. It compares every line it takes out with what is written down in it, and leaves alone what looks different. If an update of Blood changes one of these places, the check below says that less is found, and sizes go up. A new list or search that every turn goes through may have to go on the list at its top, and only `old_turn_instructions` and `note_adds_instructions` of the gate show that.

### Whether the programs still do the same

`proofs/small/check.py` takes the code of a program before and after the script. Every block that isn't word for word the same is run both ways with values nobody knows, and Z3 is asked whether any of them leads to another place, another result, another call or another memory. It doesn't know the patterns of the script. `make rewriting` does it for all programs, about a quarter of an hour on a busy machine with 4 cores. CI does it for `tiny` and the library.

| Shown on 28 December 2026, with Blood 0.0.24 | |
| --- | --- |
| Every block that was changed does the same: 3,510 in `tiny`, 3,637 in the library, 8,585 in `harness`, and those of the 15 other builds, one of them `harness` for ARM64 | Z3, for all values, under what is assumed below |
| Outside of these blocks only names in crash reports, and wishes about speed, size and place differ | compared as text |
| About 740 single changes in what Blood writes, such as another number, another comparison or a call in between, are left alone or still come out right | tried one by one, at two places of each kind in `tiny`. The script as it was until then turned 163 of them into something wrong, without a word |
| The check notices when the script is broken: 20 ways in what it writes, 2 in what it looks at | `check.py --broken` |
| Blocks that look the same are shown once, and that is enough: worked out again each time, they get the same answer. Until 28 December they didn't always, [see the journal](journal.md#a-proof-that-stood-in-for-another-28-december-2026) | `check.py --broken` |
| How many of the places are found, for each kind | an error if it is much less than now, or if there are none left to find |

**Assumed, and not shown.** The list is at the top of `proofs/small/same.py`. In short: a call does the same if it is given the same and finds the same memory. A place on the stack that is lent to a call isn't kept by it. No other thread writes to a string or list while it is used, which Blood promises. The function that copies a shared list doesn't look at the place that says where the list is. That one is checked by its shape only. LLVM and the linker come after what is looked at, and so do the settings for the linker that share pieces of code.

**What is different.** A crash report can have one more function in it where a list grew, and names without their number. If memory runs out while a shared list is copied, the list in its place is half new, where before it was the old one. A program ends there. The library goes back to its caller, and whether that could still see the list wasn't looked into.

What didn't help, all measured on `tiny`: other settings of the linker (merging the same functions, more passes, less inlining), 1.3 KB at most. Always calling what drops a string, 4.5 KB more, because LLVM often sees that there is nothing to drop. Finding out in one place where a string is kept, 30 KB more. Code for processors without AVX2 doesn't compile, because Blood uses its registers. Sharing code from the first byte saved in all programs gives 8 KB, and opening an agent took longer on the clock, so only the rare programs have it.

The same source can give a program that is 3 KB larger or smaller, depending on what was built in that folder before. A step of that size says nothing. [In a new copy it is the same every time](install.md#build-the-archives).

To have the size of before: `tiny` and the library have no parts, no interpreter and no Responses format in them. `tools/gate.py` builds the programs of the baseline into `bin/fixed`.
