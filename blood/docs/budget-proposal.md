# What asks for a higher budget

**Nothing in here is decided.** Nobody who works on this raises a budget. The limits in `tools/gate/budgets.json` are the ones from the end of phase one, or the first and provisional ones of programs that came later. `blood-gate` stays red until each row is answered: raise it, cut something, or live with red.

Measured on 26 December 2026 with `python3 tools/gate.py --exact`, as the programs are shipped, against the fixed baseline `fbd3f19` and the end of phase one `42abb6d`. 53 of 56 counted limits hold.

| | Phase one | Now | Limit | Asked for |
| --- | --- | --- | --- | --- |
| **1. Everything an installation can have** | 6,519,616 | 10,763,048 | 6,550,000 | a limit for each profile instead |
| **2. `harness-keep`** | | 1,455,640 | 1,236,998 | 1,480,000 |
| **3. Memory at rest after an old agent was opened** | 3,700 KB | 3,768 KB | 2,900 KB | 4,000 KB |
| **4. Four programs without a limit** | | | | their first ones, below |

What isn't on the list, because it is inside its limit and mostly below phase one: all sizes of `tiny`, the library, `harness` and `broker`, a turn, a late turn, a new agent, starting, opening, searching, requests, what parts add, and what is written.

## 1. Everything together

There were 7 programs when the limit was set, and there were 12 when this was written. The five that came since are 4.5 MB. `harness-sign` came later with 643,720 bytes and `harness-reach` with 430,792, and they aren't in the sums here.

| | Bytes | Runs |
| --- | --- | --- |
| `harness`, `broker` | 2,618,536 | always |
| `chat` | 803,480 | while somebody sits there |
| `web`, `telegram`, `webhook` | 1,254,152 | who has them |
| `harness-beside` | 692,264 | who has a packed channel or model |
| `harness-part`, `harness-keep`, `harness-shelf`, `harness-agent`, `harness-prove` | 5,394,280 | while a command is typed, or work is checked |

So what grew is on the disk and not in memory. The sum also says little about anybody's installation: the smallest profile takes 5 of them. **The proposal** is a limit for each profile, measured from its archive, and none for the sum. Those who only want the sum smaller can have 1.2 MB of it back by making `part`, `keep` and `shelf` one program (2,545,632 bytes instead of 3,784,288, measured on 26 December). We didn't, because then what reads a stranger's index and archives would be inside the program that writes down a yes.
Whoever finds that acceptable can say so.

## 2. `harness-keep`

It has what is typed about a whole home: backup, restore, service, copies, import from other programs, and since then cost, health, trace, replay, report, and one agent alone from a backup. There is no single waste in it: what it reads and writes for a person is 305 KB, the core 146, reading what other programs left 130, Blood's own library 98, the store 43. Taking importers out would save 130 KB here and cost some 500 for a program of their own. With `harness update` it is 1,470,784 bytes on 27 December.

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

Each is what was measured and 2%, as for the others before. `harness-beside` was meant to have 500,000 bytes before it was written, and **missed that by 38%**: 280 KB of it are Blood's library and runtime, and 200 KB are ours, half of those for the words that a person types.

| | Measured | First limit |
| --- | --- | --- |
| `harness-beside` | 692,264 | 500,000 as it was meant, or 706,000 |
| `harness-prove` | 625,424 | 638,000 |
| `harness-agent` | 863,496 | 881,000 |
| `harness-sign` | 643,720 | 657,000 |
| `harness-reach` | 430,792 | 440,000 |

`harness-prove` was 516,000 before a reviewer's 34 ways to a false "verified" were closed.

`harness-shelf` and `harness-desk` have their first ones and are inside.

## Not asked for: the most memory at once

On one of GitHub's machines it was 6,976 KB, over its limit of 6,832, which is 1.1 times what the baseline takes there and 96 KB. In the next run on another one of the same kind it was 7,144 of 7,281, and here it is 6,816 of 7,299. The baseline alone moved from 6,124 to 6,532 between those two. How much of a file comes into memory along with one page of it is up to the kernel, and that is most of it. So the limit stays, and may be red there by chance.
