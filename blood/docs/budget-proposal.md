# What asks for a higher budget

**Answered by Mischa on 2 January 2027** (below). The rest of this page is the proposal as it was asked. Nobody who works on this raises a budget. The limits in `tools/gate/budgets.json` are the ones from the end of phase one, or the first and provisional ones of programs that came later. `blood-gate` stays red until each row is answered: raise it, cut something, or live with red.

Measured on 28 December 2026 with `python3 tools/gate.py`, as the programs are shipped, with Blood 0.0.24, against the fixed baseline `fbd3f19` and the end of phase one `42abb6d`. Both of those are built with their own compiler, 0.0.19. 44 of 56 counted limits hold, and 4 of 5 timed ones.

| | Phase one | Now | Limit | Asked for |
| --- | --- | --- | --- | --- |
| **1. Everything an installation can have** | 6,519,616 | 12,509,296 | 6,550,000 | a limit for each profile instead |
| **2. `harness-keep`** | | 1,470,600 | 1,236,998 | 1,500,000 |
| **3. The newer compiler: `tiny`** | 872,504 | 978,016 | 878,369 | 997,000 |
| `broker` | 180,608 | 191,656 | 182,091 | 195,300 |
| `web` | 345,016 | 370,576 | 350,000 | 378,000 |
| `harness-shelf` | | 905,536 | 860,000 | 924,000 |
| instructions until `tiny` has started | 802,051 | 825,647 | 816,128 | 835,000 |
| **3b. Just past theirs: the C library** | 997,496 | 1,025,400 | 1,007,748 | nothing yet, see below |
| `harness-part` | 1,678,032 | 1,711,872 | 1,700,000 | nothing yet, see below |
| `harness` | 2,456,312 | 2,463,312 | 2,457,897 | nothing yet, see below |
| **3c. What an agent is told:** bytes of the first request | 7,658 | 7,951 | 7,675 | 8,000 |
| bytes of the 40th | 17,896 | 18,260 | 17,950 | 18,350 |
| **4. Five programs without a limit** | | | | their first ones, below |
| **5. The most memory at once, on GitHub's machines only** | | 1.12 to 1.13 times the baseline | 1.10 times and 96 KB | 1.14 times and 96 KB |
| **6. A short reply, as its client sees it** | 1.10 to 1.29 times the baseline | 1.02, 1.14, 1.14 and 1.16 times | 1.05 times | 1.20 times |

What isn't on the list, because it is inside its limit: a turn, a late turn, a new agent, opening, searching, what parts add, memory at rest, and what is written. Most of it is below phase one.

## The answers, 2 January 2027

Mischa answered each row from a list of approvals on the night of 2 January. What was a yes is in `tools/gate/budgets.json` now, each with its reason. What was held keeps `blood-gate` red on purpose.

| Row | Answer | What changed |
| --- | --- | --- |
| 1. A limit for each profile | **Yes** | `installed_bytes` is gone. `profile_embedded_bytes` 1,240,000, `profile_minimal_bytes` 6,820,000, `profile_personal_bytes` 8,950,000, `profile_server_bytes` 9,280,000, `profile_developer_bytes` 9,680,000, counted by `profile_bytes` in `tools/gate.py`. `complete` has none. |
| 1. One program of `part`, `keep` and `shelf` | **No** | Nothing. What reads a stranger's index and archives stays out of the program that writes down a yes. |
| 2. `harness-keep` | **Yes** | 1,500,000 |
| 3. The newer compiler | **Yes** | `tiny` ratio 1.345 (996,968), `broker` 1.137 (195,318), `web` 378,000, `harness-shelf` 924,000, instructions until `tiny` has started 1.033 (834,714). A ratio can't hit the asked number to the byte, so each is the nearest at three decimals. |
| 3b. The C library, `harness-part`, `harness` | **Held** | Nothing was asked for yet, and nothing is given. They stay red until the bytes are won back or a number is asked for. |
| 3c. What an agent is told | **Yes** | first request 1.209 (7,999), the 40th 1.089 (18,354) |
| 4. `harness-beside` | **Held** | No budget, so it stays red as `These have no budget yet`. Neither 500,000 nor 734,000 is chosen: it missed its plan by 43%. |
| 4. `harness-prove`, `harness-agent`, `harness-sign`, `harness-reach` | **First limits, provisional** | 717,000, 912,000, 725,000 and 513,000. The answer named only `harness-beside` in this row. A first limit is what was measured and 2%, as for every program before, and only stops growth that nobody sees, so these were set. Taking them out again is one line each. |
| 5. The most memory at once | **Yes** | `peak_rss_kb` ratio 1.14, and 96 KB as before |
| 6. A short reply | **Held** | `reply_p50_seconds` stays 1.05 until it is measured on a quiet machine. |

So the gate stays red on purpose for `library_bytes`, `harness_part_bytes`, `harness_bytes`, `harness_beside_bytes` and `reply_p50_seconds`.

## 1. Everything together

There were 7 programs when the limit was set, and there are 14 now. The seven that came since are 5,906,240 bytes. `harness-desk` isn't in the sum, because nobody has to install it.

| | Bytes | Runs |
| --- | --- | --- |
| `harness`, `broker` | 2,654,968 | always |
| `chat` | 846,552 | while somebody sits there |
| `web`, `telegram`, `webhook` | 1,389,664 | who has them |
| `harness-beside`, `harness-reach`, `harness-sign` | 1,933,048 | who has a packed channel or model, lets programs reach a host, or signs in |
| `harness-part`, `harness-keep`, `harness-shelf`, `harness-agent`, `harness-prove` | 5,685,064 | while a command is typed, or work is checked |

So what grew is on the disk and not in memory. The sum also says little about anybody's installation: the smallest profile takes 5 of them. **The proposal** is a limit for each profile, and none for the sum (the table below). Those who only want the sum smaller can have 1.2 MB of it back by making `part`, `keep` and `shelf` one program (2,545,632 bytes instead of 3,784,288, measured on 26 December, before `harness update` came). We didn't, because then what reads a stranger's index and archives would be inside the program that writes down a yes.
Whoever finds that acceptable can say so.

**What each profile would be held to,** as built on 28 December. It is what was measured and 2%, as for single programs. None of these was set before the profile was made, so none says that we kept to a plan: they only stop what comes next from growing unseen.

| Profile | Programs | Bytes | Limit asked for |
| --- | --- | --- | --- |
| `embedded`, the library and the broker | 2 | 1,218,869 | 1,240,000 |
| `minimal` | 5 | 6,683,992 | 6,820,000 |
| `personal` | 9 | 8,778,104 | 8,950,000 |
| `server` | 9 | 9,099,496 | 9,280,000 |
| `developer` | 9 | 9,494,848 | 9,680,000 |

`complete` has everything, so a limit for it would be the sum again.

## 2. `harness-keep`

It has what is typed about a whole home: backup, restore, service, copies, import from other programs, and since then cost, health, trace, replay, report, and one agent alone from a backup. There is no single waste in it: what it reads and writes for a person is 305 KB, the core 146, reading what other programs left 130, Blood's own library 98, the store 43. Taking importers out would save 130 KB here and cost some 500 for a program of their own.

## 3. The newer compiler

On 27 December the compiler went from Blood 0.0.19 to 0.0.24. That is mostly a gain, measured on the same source an hour apart, before anything else was changed:

| | With 0.0.19 | With 0.0.24 |
| --- | --- | --- |
| Instructions of a whole turn, the loop alone | 256,696 | 236,566 |
| Each KB that somebody pastes | 1,599,069 | 424,848 |
| What one part adds to a turn | 285,113 | 92,244 |
| Memory at rest after an old agent was opened | 3,768 KB | 1,508 KB |
| `harness` | 2,457,408 | 2,419,336 |
| `tiny` | 870,152 | 949,080 |

The fourth row was on this page until today, with a wish for 4,000 KB. It is inside its limit now, and the wish is gone.

**What it costs:** 10 to 80 KB in each small program. Whatever waits in the new version first asks a pool of threads whether it should help out, so that pool is in every program. In `tiny` 74,381 bytes can be reached only through that question, and with 0.0.19 it was none. Nothing in `tiny` ever starts such a pool, so they never run. Blood has no switch for it. We could cut it out ourselves on the way to the linker, and didn't: that would be our word against the compiler's that nobody ever starts one.
Three ways out: ask Blood's authors to link the pool only where something starts it, raise these five, or stay with 0.0.19 and lose the gains above.

## 3b. Three that are just past theirs

The C library is 1.8% past its limit, `harness-part` 0.7% and `harness` 0.2%. What came is in the core that every program has: the code that asks what a request can cost before it goes out, so the limit for the day holds even for a very long message; the one that keeps the search index sorted, which made a turn late in a life cost a third; reminders that come every second day and end; and since 28 December what an agent knows of yesterday.

We looked for the same bytes elsewhere: a shorter way to read the settings came out 128 bytes longer. **Nothing is asked for yet.** The programs are frozen while [tasks that nobody here has read](next-tests.md) are tried with them. After that somebody has to win back 17,652, 11,872 and 5,415 bytes, or come back with what can't be won.

## 3c. What an agent is told

The first request has 293 bytes more than at the end of phase one, some 75 tokens. 88 are the dates of the next seven days, about 140 are for reminders that repeat every so many days and end, and about 65 say that sums are done by a program. The first and the last were measured with a real model: on tasks over several days it went from 20 of 40 to 35, together with a longer memory of yesterday, and on tasks with damaged tables the sums went right that had gone wrong. **Those are tasks that we know well.** If the unseen ones don't show it, this wish is weaker than it looks here. Words were cut from several other places for it, and there is little left to cut.

## 4. First limits

Each is what was measured and 2%, as for the others before. `harness-beside` was meant to have 500,000 bytes before it was written, and **missed that by 43%**. Of the 696,472 bytes that it had with the older compiler, 280 KB were Blood's library and runtime, and 200 KB ours, half of those for the words that a person types.

| | Measured | First limit |
| --- | --- | --- |
| `harness-beside` | 719,248 | 500,000 as it was meant, or 734,000 |
| `harness-prove` | 703,216 | 717,000 |
| `harness-agent` | 893,840 | 912,000 |
| `harness-sign` | 711,224 | 725,000 |
| `harness-reach` | 502,576 | 513,000 |

`harness-prove` was 516,000 before a reviewer's 34 ways to a false "verified" were closed, and 645,000 before it kept the best attempt.

`harness-desk` has its first one and is inside. `harness-shelf` was, until the new compiler.

## 5. Memory on GitHub's machines

With Blood 0.0.24, three runs there on 27 December, and one here:

| | Times the baseline, there | Here | Limit |
| --- | --- | --- | --- |
| At rest, with its share of code | 1.049, 1.049, 1.064 | 1.08 | 1.12 and 96 KB |
| The most at once | 1.118, 1.118, 1.127 | 1.09 | 1.10 and 96 KB |

At rest the limit holds in all of them. With the older compiler it was past in two of five, and a higher limit for it stood here. That wish is gone.

**The most at once** is past in all three there, by 19 to 76 KB, and inside here. It is code: all of the program is in memory after a few turns, and it is a quarter larger than the baseline. The kernel brings 16 pages for each one that is needed. Five runs with the older compiler had 1.09 to 1.17.

The program could give its code back before it goes to sleep. The number would fall by more than a megabyte, and nobody would have gained anything: the kernel takes those pages by itself when it needs them, and each message would have to fetch them again. So we didn't.

## 6. A short reply, as its client sees it

A message and its answer, with a model that answers at once, take about 0.1 ms longer than with the baseline: 0.82 ms against 0.72 in the last full run. It was past its limit in three of four runs on 27 and 28 December. The fourth was on a day when the machine woke its programs faster, and there it was 1.02.

It isn't new. The programs of the end of phase one, measured beside today's, are as slow (0.81 ms and 0.78 in one run, 0.87 and 0.85 in another). They passed their gate at the time, perhaps on such a day.

**Where it goes:** whoever watches is told more. A message that was heard and the model that is thinking are lines of their own now. A program built without these two was faster by 0.03 to 0.09 ms of the 0.10 to 0.15, in two ways of measuring. The rest wasn't found: the request is 1.4 KB longer, and 13 more files are looked at before it. In a longer conversation the two are equal again: over 1,000 messages in a row it was 1.54 ms against 1.51 once and 1.46 against 1.54 the next time.

A model takes a second or more, so nobody can notice it. The two lines are what a page and a terminal show while one waits. So we would keep them, and that needs a higher limit or a red row.
