# What asks for a higher budget

**Nothing in here is decided.** Nobody who works on this raises a budget. The limits in `tools/gate/budgets.json` are the ones from the end of phase one, or the first and provisional ones of programs that came later. `blood-gate` stays red until each row is answered: raise it, cut something, or live with red.

Measured on 27 December 2026 with `python3 tools/gate.py --exact`, as the programs are shipped, against the fixed baseline `fbd3f19` and the end of phase one `42abb6d`. 53 of 56 counted limits hold.

| | Phase one | Now | Limit | Asked for |
| --- | --- | --- | --- | --- |
| **1. Everything an installation can have** | 6,519,616 | 12,031,080 | 6,550,000 | a limit for each profile instead |
| **2. `harness-keep`** | | 1,478,648 | 1,236,998 | 1,508,000 |
| **3. Memory at rest after an old agent was opened** | 2,384 KB | 3,768 KB | 2,900 KB | 4,000 KB |
| **4. Five programs without a limit** | | | | their first ones, below |
| **5. Memory, on GitHub's machines only** | | 1.07 to 1.17 times the baseline | 1.10 and 1.12 times | 1.17 and 1.16 times |

What isn't on the list, because it is inside its limit and mostly below phase one: all sizes of `tiny`, the library, `harness` and `broker`, a turn, a late turn, a new agent, starting, opening, searching, requests, what parts add, and what is written.

## 1. Everything together

There were 7 programs when the limit was set, and there are 14 now. The seven that came since are 5,622,512 bytes. `harness-desk` isn't in the sum, because nobody has to install it.

| | Bytes | Runs |
| --- | --- | --- |
| `harness`, `broker` | 2,639,160 | always |
| `chat` | 815,032 | while somebody sits there |
| `web`, `telegram`, `webhook` | 1,255,128 | who has them |
| `harness-beside`, `harness-reach`, `harness-sign` | 1,772,944 | who has a packed channel or model, lets programs reach a host, or signs in |
| `harness-part`, `harness-keep`, `harness-shelf`, `harness-agent`, `harness-prove` | 5,548,816 | while a command is typed, or work is checked |

So what grew is on the disk and not in memory. The sum also says little about anybody's installation: the smallest profile takes 5 of them. **The proposal** is a limit for each profile, measured from its archive, and none for the sum. Those who only want the sum smaller can have 1.2 MB of it back by making `part`, `keep` and `shelf` one program (2,545,632 bytes instead of 3,784,288, measured on 26 December, before `harness update` came). We didn't, because then what reads a stranger's index and archives would be inside the program that writes down a yes.
Whoever finds that acceptable can say so.

## 2. `harness-keep`

It has what is typed about a whole home: backup, restore, service, copies, import from other programs, and since then cost, health, trace, replay, report, and one agent alone from a backup. There is no single waste in it: what it reads and writes for a person is 305 KB, the core 146, reading what other programs left 130, Blood's own library 98, the store 43. Taking importers out would save 130 KB here and cost some 500 for a program of their own.

## 3. Memory after an old agent was opened

Blood's library keeps 1 MB for each thread that ever worked and never gives it back, and two worked. The limit was set when one of them mostly hadn't yet: the accepted number is 2,408 KB, and phase one gives 3,700 today with the program of then. What was tried:

| | |
| --- | --- |
| other limits of glibc for large pieces | 6 of 6 runs as before |
| one worker | 2,200 KB, and an agent waits while another one hears from its model |
| giving it back | can't be done from outside of Blood's library |

On 26 December eleven runs were made with each program. The one of phase one gives 2,400 KB in six of them and 3,700 in the others, by whether two things happened to be done at once while it started. The one of now gives 3,760 to 3,840 each time that somebody writes while it starts, and 2,280 if they wait two seconds (two runs).

It is no growth, and it is a real cost: an upstream change would win 2 MB for everybody.

## 4. First limits

Each is what was measured and 2%, as for the others before. `harness-beside` was meant to have 500,000 bytes before it was written, and **missed that by 39%**: 280 KB of it are Blood's library and runtime, and 200 KB are ours, half of those for the words that a person types.

| | Measured | First limit |
| --- | --- | --- |
| `harness-beside` | 696,472 | 500,000 as it was meant, or 711,000 |
| `harness-prove` | 626,624 | 639,000 |
| `harness-agent` | 895,128 | 913,000 |
| `harness-sign` | 644,752 | 658,000 |
| `harness-reach` | 431,720 | 441,000 |

`harness-prove` was 516,000 before a reviewer's 34 ways to a false "verified" were closed.

`harness-shelf` and `harness-desk` have their first ones and are inside.

## 5. Memory on GitHub's machines

Here both limits hold: at rest 3,921 KB of 4,025, at most 6,904 of 7,228. On GitHub's machines the most at once was past in three of five runs of 26 and 27 December, by up to 332 KB, and memory at rest in two of those, by up to 82 KB. This page said that it was chance. It isn't: we sit on the limit, and chance only decides on which side.

| | Times the baseline, five runs there | Here | Limit | Asked for |
| --- | --- | --- | --- | --- |
| At rest, with its share of code | 1.07, 1.09, 1.12, 1.15, 1.17 | 1.12 | 1.12 and 96 KB | 1.16 and 96 KB |
| The most at once | 1.09, 1.10, 1.13, 1.14, 1.17 | 1.06 | 1.10 and 96 KB | 1.17 and 96 KB |

**What it is:** code. All of the program is in memory after a few turns, 1,984 KB of it where the baseline had 1,556. The kernel brings 16 pages for each one that is needed. What belongs to the program alone, and can't be used by anybody else, fell from 1,288 KB to 1,132.

The program could give its code back before it goes to sleep. The number at rest would fall by more than a megabyte, and nobody would have gained anything: the kernel takes those pages by itself when it needs them, and each message would have to fetch them again. So we didn't.
