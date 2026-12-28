# What asks for a higher budget

**Nothing in here is decided.** Nobody who works on this raises a budget. The limits in `tools/gate/budgets.json` are the ones from the end of phase one, or the first and provisional ones of programs that came later. `blood-gate` stays red until each row is answered: raise it, cut something, or live with red.

Measured on 27 December 2026 with `python3 tools/gate.py --exact`, as the programs are shipped, with Blood 0.0.24, against the fixed baseline `fbd3f19` and the end of phase one `42abb6d`. Both of those are built with their own compiler, 0.0.19. 47 of 56 counted limits hold.

| | Phase one | Now | Limit | Asked for |
| --- | --- | --- | --- | --- |
| **1. Everything an installation can have** | 6,519,616 | 12,367,640 | 6,550,000 | a limit for each profile instead |
| **2. `harness-keep`** | | 1,461,760 | 1,236,998 | 1,491,000 |
| **3. The newer compiler: `tiny`** | 872,504 | 963,800 | 878,369 | 983,000 |
| `broker` | 180,608 | 191,656 | 182,091 | 195,300 |
| `web` | 345,016 | 370,576 | 350,000 | 378,000 |
| `harness-shelf` | | 898,224 | 860,000 | 916,000 |
| instructions until `tiny` has started | 802,051 | 819,324 | 810,044 | 836,000 |
| **3b. Just past theirs: the C library** | 997,496 | 1,010,288 | 1,007,748 | nothing, see below |
| `harness-part` | 1,678,032 | 1,704,024 | 1,700,000 | nothing, see below |
| **4. Five programs without a limit** | | | | their first ones, below |
| **5. The most memory at once, on GitHub's machines only** | | 1.12 to 1.13 times the baseline | 1.10 times and 96 KB | 1.14 times and 96 KB |

What isn't on the list, because it is inside its limit: the size of `harness`, a turn, a late turn, a new agent, opening, searching, requests, what parts add, memory at rest, and what is written. Most of it is below phase one.

## 1. Everything together

There were 7 programs when the limit was set, and there are 14 now. The seven that came since are 5,807,912 bytes. `harness-desk` isn't in the sum, because nobody has to install it.

| | Bytes | Runs |
| --- | --- | --- |
| `harness`, `broker` | 2,610,992 | always |
| `chat` | 833,080 | while somebody sits there |
| `web`, `telegram`, `webhook` | 1,371,936 | who has them |
| `harness-beside`, `harness-reach`, `harness-sign` | 1,930,008 | who has a packed channel or model, lets programs reach a host, or signs in |
| `harness-part`, `harness-keep`, `harness-shelf`, `harness-agent`, `harness-prove` | 5,575,896 | while a command is typed, or work is checked |

So what grew is on the disk and not in memory. The sum also says little about anybody's installation: the smallest profile takes 5 of them. **The proposal** is a limit for each profile, and none for the sum (the table below). Those who only want the sum smaller can have 1.2 MB of it back by making `part`, `keep` and `shelf` one program (2,545,632 bytes instead of 3,784,288, measured on 26 December, before `harness update` came). We didn't, because then what reads a stranger's index and archives would be inside the program that writes down a yes.
Whoever finds that acceptable can say so.

**What each profile would be held to,** as built on 28 December. It is what was measured and 2%, as for single programs. None of these was set before the profile was made, so none says that we kept to a plan: they only stop what comes next from growing unseen.

| Profile | Programs | Bytes | Limit asked for |
| --- | --- | --- | --- |
| `embedded`, the library and the broker | 2 | 1,218,485 | 1,240,000 |
| `minimal` | 5 | 6,682,984 | 6,820,000 |
| `personal` | 9 | 8,776,664 | 8,950,000 |
| `server` | 9 | 9,098,056 | 9,280,000 |
| `developer` | 9 | 9,493,760 | 9,680,000 |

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

## 3b. Two that are just past theirs

The C library is 0.3% past its limit and `harness-part` 0.2%, since 27 December. What came is the code that asks what a request can cost before it goes out, so the limit for the day holds even for a very long message, and the one that keeps the search index sorted, which made a turn late in a life cost a third. Both are in the core that every program has.

We looked for the same bytes elsewhere: a shorter way to read the settings came out 128 bytes longer. **Nothing is asked for here.** The limits stay, both stay red, and the next thing that is written for the core has to win back 2,540 and 4,024 bytes.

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

With Blood 0.0.24, three runs there on 27 December, and one here:

| | Times the baseline, there | Here | Limit |
| --- | --- | --- | --- |
| At rest, with its share of code | 1.049, 1.049, 1.064 | 1.08 | 1.12 and 96 KB |
| The most at once | 1.118, 1.118, 1.127 | 1.09 | 1.10 and 96 KB |

At rest the limit holds in all of them. With the older compiler it was past in two of five, and a higher limit for it stood here. That wish is gone.

**The most at once** is past in all three there, by 19 to 76 KB, and inside here. It is code: all of the program is in memory after a few turns, and it is a quarter larger than the baseline. The kernel brings 16 pages for each one that is needed. Five runs with the older compiler had 1.09 to 1.17.

The program could give its code back before it goes to sleep. The number would fall by more than a megabyte, and nobody would have gained anything: the kernel takes those pages by itself when it needs them, and each message would have to fetch them again. So we didn't.
