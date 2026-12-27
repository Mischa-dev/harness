# What asks for a higher budget

**Nothing in here is decided.** Nobody who works on this raises a budget. The limits in `tools/gate/budgets.json` are the ones from the end of phase one, or the first and provisional ones of programs that came later. `blood-gate` stays red until each row is answered: raise it, cut something, or live with red.

Measured on 27 December 2026 with `python3 tools/gate.py --exact`, as the programs are shipped, with Blood 0.0.24, against the fixed baseline `fbd3f19` and the end of phase one `42abb6d`. Both of those are built with their own compiler, 0.0.19. 49 of 56 counted limits hold.

| | Phase one | Now | Limit | Asked for |
| --- | --- | --- | --- | --- |
| **1. Everything an installation can have** | 6,519,616 | 12,321,912 | 6,550,000 | a limit for each profile instead |
| **2. `harness-keep`** | | 1,453,904 | 1,236,998 | 1,483,000 |
| **3. The newer compiler: `tiny`** | 872,504 | 949,080 | 878,369 | 968,000 |
| `broker` | 180,608 | 191,656 | 182,091 | 195,300 |
| `web` | 345,016 | 370,176 | 350,000 | 378,000 |
| `harness-shelf` | | 895,920 | 860,000 | 914,000 |
| instructions until `tiny` has started | 801,644 | 817,850 | 808,705 | 834,000 |
| **4. Five programs without a limit** | | | | their first ones, below |
| **5. Memory, on GitHub's machines only** | | 1.07 to 1.17 times the baseline before the new compiler | 1.10 and 1.12 times | to be seen again first |

What isn't on the list, because it is inside its limit: the size of `harness` and the library, a turn, a late turn, a new agent, opening, searching, requests, what parts add, memory, and what is written. Most of it is below phase one.

## 1. Everything together

There were 7 programs when the limit was set, and there are 14 now. The seven that came since are 5,807,912 bytes. `harness-desk` isn't in the sum, because nobody has to install it.

| | Bytes | Runs |
| --- | --- | --- |
| `harness`, `broker` | 2,610,992 | always |
| `chat` | 833,080 | while somebody sits there |
| `web`, `telegram`, `webhook` | 1,371,936 | who has them |
| `harness-beside`, `harness-reach`, `harness-sign` | 1,930,008 | who has a packed channel or model, lets programs reach a host, or signs in |
| `harness-part`, `harness-keep`, `harness-shelf`, `harness-agent`, `harness-prove` | 5,575,896 | while a command is typed, or work is checked |

So what grew is on the disk and not in memory. The sum also says little about anybody's installation: the smallest profile takes 5 of them. **The proposal** is a limit for each profile, measured from its archive, and none for the sum. Those who only want the sum smaller can have 1.2 MB of it back by making `part`, `keep` and `shelf` one program (2,545,632 bytes instead of 3,784,288, measured on 26 December, before `harness update` came). We didn't, because then what reads a stranger's index and archives would be inside the program that writes down a yes.
Whoever finds that acceptable can say so.

## 2. `harness-keep`

It has what is typed about a whole home: backup, restore, service, copies, import from other programs, and since then cost, health, trace, replay, report, and one agent alone from a backup. There is no single waste in it: what it reads and writes for a person is 305 KB, the core 146, reading what other programs left 130, Blood's own library 98, the store 43. Taking importers out would save 130 KB here and cost some 500 for a program of their own.

## 3. The newer compiler

On 27 December the compiler went from Blood 0.0.19 to 0.0.24. That is mostly a gain, measured on the same source an hour apart:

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

## 4. First limits

Each is what was measured and 2%, as for the others before. `harness-beside` was meant to have 500,000 bytes before it was written, and **missed that by 43%**. Of the 696,472 bytes that it had with the older compiler, 280 KB were Blood's library and runtime, and 200 KB ours, half of those for the words that a person types.

| | Measured | First limit |
| --- | --- | --- |
| `harness-beside` | 716,208 | 500,000 as it was meant, or 731,000 |
| `harness-prove` | 644,656 | 658,000 |
| `harness-agent` | 883,424 | 901,000 |
| `harness-sign` | 711,224 | 725,000 |
| `harness-reach` | 502,576 | 513,000 |

`harness-prove` was 516,000 before a reviewer's 34 ways to a false "verified" were closed.

`harness-desk` has its first one and is inside. `harness-shelf` was, until the new compiler.

## 5. Memory on GitHub's machines

With the older compiler. The newer one takes less memory here (at rest 1.01 times the baseline instead of 1.12), so these runs have to be made again there before anybody decides.

Here both limits held: at rest 3,921 KB of 4,025, at most 6,904 of 7,228. On GitHub's machines the most at once was past in three of five runs of 26 and 27 December, by up to 332 KB, and memory at rest in two of those, by up to 82 KB. This page said that it was chance. It isn't: we sit on the limit, and chance only decides on which side.

| | Times the baseline, five runs there | Here | Limit | Asked for |
| --- | --- | --- | --- | --- |
| At rest, with its share of code | 1.07, 1.09, 1.12, 1.15, 1.17 | 1.12 | 1.12 and 96 KB | 1.16 and 96 KB, if it is still needed |
| The most at once | 1.09, 1.10, 1.13, 1.14, 1.17 | 1.06 | 1.10 and 96 KB | 1.17 and 96 KB, if it is still needed |

**What it is:** code. All of the program is in memory after a few turns, 1,984 KB of it where the baseline had 1,556. The kernel brings 16 pages for each one that is needed. What belongs to the program alone, and can't be used by anybody else, fell from 1,288 KB to 1,132.

The program could give its code back before it goes to sleep. The number at rest would fall by more than a megabyte, and nobody would have gained anything: the kernel takes those pages by itself when it needs them, and each message would have to fetch them again. So we didn't.
