# What is held, and how

Made by `python3 proofs/assure.py --write` from [proofs/ledger.json](../proofs/ledger.json). Change it there. `make assure` checks all of it that is quick for every change, and `make assure-heavy` the rest.

A model isn't the program, and a number of steps isn't all of them. So each line says which it is:

| | Claims | |
|---|---|---|
| **proven** | 15 | For lives of any length, by induction, about a model in Lean. The traces and the compiled code tie the model to the program |
| **the compiled code** | 9 | For every input, about the LLVM code that Blood makes of the program, which `tools/small-clang` and LLVM then make smaller and translate |
| **all states** | 2 | The program itself, in every state that there is within the numbers named |
| **searched** | 4 | The program itself, in every order of events up to a number of steps. What needs more steps would be missed |
| **traces** | 0 | Compared over many lives, which is a test and not a proof |
| **tests** | 44 | Tried with examples, some of them random |
| **not covered** | 3 | Nothing here holds this |

## What is assumed

Nothing here is checked. If one of these isn't so, what rests on it says nothing.

| | | Rests on it |
|---|---|---|
| **prices** | The provider bills by the prices in the settings and takes no more tokens than it was sent and allowed to write, where no token of what is sent is shorter than a byte. A price for cached tokens that is left out counts as 0 there. A provider that was busy or refused took nothing. | W-MONEY, B-DAY, B-TOTAL, B-CUT, B-PRICES |
| **times** | Times are from 1970 on and before the year 146 million, and no event is dated before the moment it was decided at. | S-CLOCK, W-MONEY, B-DAY, B-TOTAL |
| **limit** | The daily limit is below 2^64 - 1 millionths of a dollar, and what a worker may cost, and what is set aside for helpers together, below 2^63. | W-MONEY, B-DAY, B-TOTAL |
| **saved** | `agent/live.blood` saves what it is about to do before it does it, and the disk keeps what it was given. R-LIVE tries that. | S-ORDERS, W-MONEY, W-ONCE, W-WORK, A-YES, A-ONE, A-ASK, A-TWO, B-DAY, B-TOTAL, R-ONCE, V-VERIFIED, V-FAILED, V-SEARCH |
| **alone** | One program at a time runs an agent. | A-YES, A-ONE, A-ASK, A-TWO, B-DAY, B-TOTAL, V-VERIFIED, V-FAILED |
| **looker** | Whoever looks at the work says truly what it is, what the checks found, and by which rules (their mark). That is `harness-prove` with the sandbox, or the owner. Places where it wasn't so are closed, and `reviews/claims.py` tries each. What stays: a checker is known by its path, length and date, and not what it loads by itself, nor a path inside quotes. What a part saw outside may be different by now. A program that is checked can deceive its own test, since both run in one process. That no test ran is noticed only in words of runners that are known. | W-WORK, V-VERIFIED, V-FAILED, V-LOOKED |
| **looks** | Whoever is asked to look answers in the end. Without a checker the answer is that nobody knows. There are finitely many crashes, and the owner doesn't go on asking for more for ever. | V-ENDS |
| **policy** | The rules that are written down have a digest. Without a checker they have none, and then nothing is verified either. | W-WORK |
| **all_goes_well** | From then on whatever was started ends, the provider answers with words, time passes, an agent that rests until some time is woken then, and nothing dies. | S-ANSWER |
| **blood** | Blood 0.0.24 and what comes after it, LLVM and the linker, translate rightly. | C-CHANGED, C-SPEND, C-TURN, C-DAY, C-MONEY, C-BROKE, C-HIRE, C-WITH, C-NEXT |
| **machine** | The kernel, bubblewrap and OpenSSL do what they say, and `fsync` keeps what it was given. | L-TORN, L-POWER, A-WALLS, A-LESS, R-LIVE, V-DIGEST, K-ALONE, N-KEYS, N-NOW |
| **read_only** | A tool that is marked as one that only looks does only that. | R-ONCE |
| **small** | `tools/small-clang`, which rewrites the LLVM code that Blood hands on to make programs smaller, leaves what they do as it is. `proofs/small/check.py` compares that block by block with Z3, in CI for `tiny` and the library and with `make rewriting` for all programs. It has assumptions of its own, which stand in `proofs/small/same.py`, and isn't part of what `make assure` runs. | C-CHANGED, C-SPEND, C-TURN, C-DAY, C-MONEY, C-BROKE, C-HIRE, C-WITH, C-NEXT |

## Event log and snapshots

A crash loses only what was being written, damage is refused, and the same log gives the same agent.

| | Claim | Held by | Limits |
|---|---|---|---|
| **L-TORN** | A crash at any byte of a write loses that write and nothing before it. | **tests**, log/ and store/ | Every byte of the writes in these tests. What a host does that loses its power is L-POWER. Assumes machine. *Next:* The store alone against its reader, with all orders of a few writes. |
| **L-DAMAGE** | Damage before the last write is refused and never skipped. | **tests**, log/ and store/ | Every bit of the files in these tests. Damage made on purpose, with the checksums made to fit, isn't noticed. *Next:* Nothing planned: it is a checksum and not a signature. |
| **L-SAME** | However a life is read, from its events or from a saved state and the rest, it is the same agent. | **tests**, agent/ and core/ | The lives in these tests. *Next:* Compare the saved state with the replayed one in the traces, which already have thousands of lives. |
| **L-OLD** | The bytes of every kind of event stay as they are, so older logs can be read. | **tests**, agent/ | Going back to an older program isn't covered. *Next:* Logs of each released version, kept and read again. |
| **L-POWER** | A host that loses power in the middle of a write keeps all that was confirmed. | **tests**, the real loop, core and store, on the disk of std.sim. 2,496 cases | A disk in memory that keeps, loses or tears what wasn't flushed. No real disk lost its power. Assumes machine. *Next:* A real disk that forgets what wasn't flushed, such as `dm-flakey`, in a virtual machine. |

## State machine and time

Only sound steps, clocks that jump, days that change, and nobody waits for ever.

| | Claim | Held by | Limits |
|---|---|---|---|
| **S-ORDERS** | In every order of messages, replies, answers, crashes, stops and lapses of time: no call runs twice but `say` after a crash, spending stays within the limit, every call has one result before the model speaks again, and nobody who waits is forgotten. | **searched**, the real `apply`, `next` and `recover`. 407,356 states, 8 steps; 160,659 states, 8 steps; 117,480 states, 7 steps; 36,323 states, 7 steps; 41,846 states, 8 steps; 22,755 states, 8 steps | 8 steps from each start, 7 when conversations are put away. What needs more steps than that would be missed. Assumes saved. *Next:* Invariants for lives of any length, one promise at a time, as was done for money, yeses and work. |
| **S-ANSWER** | From every state within reach, whoever waits gets an answer, without the owner having to do anything. | **searched**, the real `apply`, `next` and `recover`. 339,444 states, 8 steps; 63,715 states, 8 steps; 69,310 states, 8 steps; 96,944 states, 8 steps; 117,480 states, 7 steps; 55,623 states, 7 steps; 41,846 states, 8 steps; 22,755 states, 8 steps | The states within 8 steps, each followed for 50 more at most, with a budget that a call fits in. An agent whose next question may cost more than the budget of a whole day waits for its owner to allow more. Assumes all_goes_well. *Next:* A measure that gets smaller with every step, for any state. |
| **S-CLOCK** | Eight in the morning stays eight in the morning when the clocks change, nothing due is lost or comes twice, and a clock that was put back makes no wait longer. | **tests**, core/ | A harness at rest doesn't notice that the clock was set forward, or that the machine slept. Assumes times. *Next:* All days of ten years in all zones against another library. |

## Concurrent workers

Money set aside for each, late results, and what becomes of the work.

| | Claim | Held by | Limits |
|---|---|---|---|
| **W-MONEY** | All that a worker may cost counts as spent on the day they are hired, on top of what counted already. What they didn't use goes back to the allowance that paid for them, or to none. | **proven**, the model | A worker itself keeps to its limit, since it is an agent with that as `total_limit` (B-TOTAL). Assumes prices, times, limit, saved. *Next:* Tie `hired` and `returned` to the compiled code. They have a loop over the workers. |
| **W-ONCE** | A worker's report counts once, goes to whoever asked for it, and isn't lost with the job that wanted it. | **tests**, core/ | Assumes saved. *Next:* Workers in the search of S-ORDERS. |
| **W-WORK** | What workers do is never outside of every goal. However many turns and workers come and go, the work is compared with how it was when that piece of work began, and what was asked for stays asked for. Only a look that says how it stands, the owner's stop, or being a copy ends it. | **proven**, the model | If a worker never reports, its work is never looked at, and nobody calls it verified. Assumes looker, policy, saved. *Next:* That every worker reports in the end. |
| **W-LEASE** | Several programs share the work of one agent, and only one at a time has it. | **not covered** | There is no such thing: one program runs an agent, and a lock on its folder keeps others out. *Next:* Only if several hosts are to share agents. |

## Permissions and delegation

A yes is for one call and its words, and nobody passes on more than they have.

| | Claim | Held by | Limits |
|---|---|---|---|
| **A-YES** | A call that needs a yes runs only after one for its number and exactly its words, and before that lapses. No yes is good for two runs, and nothing but `say` runs twice. | **proven**, the model | That the walls ask for a yes where one is needed is A-WALLS. Assumes saved, alone. *Next:* The order of saving in the model, and not only tried (R-LIVE). |
| **A-ONE** | One answer of the owner's is a yes to one call at most. | **proven**, the model | Assumes saved, alone. |
| **A-ASK** | The owner isn't asked twice about one call, but for `say`, which goes out again if a crash cut it off. The question waits, through crashes too, until it is answered, its time is up, or its call is stopped or dropped. A yes before that makes exactly that call ready. So asking comes to an end. | **proven**, the model | Assumes saved, alone. |
| **A-TWO** | The same of the program itself, for two calls: they run only on a yes in time, and once, whatever is answered, stopped, lapses or crashes, for however long. | **all states**, the real `apply`, `next` and `recover`. 7,856 states | Two calls. Assumes saved, alone. |
| **A-WALLS** | Walled actions need a yes, protected files can't be written, and a yes opens no other wall. | **tests**, walls/, and the types: only `Gate.clear` can make the `Cleared` that a tool wants | Compared with the Rust walls on 250,000 random effects, by hand and not on every change. Assumes machine. *Next:* An exhaustive table of effects and rules against a specification in Lean. |
| **A-AREA** | No work area can have in it what decides about an agent, wherever a link leads and whenever it comes. | **tests**, walls/, home/ and hands/ | Small homes, each arrangement of them. |
| **A-LESS** | Nobody passes on more than they have: a worker can change only what it was given, a part uses only what it was granted, and a worker's own wishes don't widen what is run. | **tests**, hands/, parts/ and prover/ | Assumes machine. *Next:* Grants as sets, and a proof that each hand over makes them smaller. |
| **A-REVOKE** | A right that is taken away in the middle of a turn isn't used by any call that begins after that, also if one answer asked for several. | **tests**, agent/, and the installed programs: a turn with three calls, of which the first still runs, a program of the agent's own in Code Mode, settings behind a link, and files that are rewritten while it works | A program in the sandbox or a part that runs already goes on with what it was given, also with a host of `reach`. While somebody saves the settings they are waited for, until nothing was written for a tenth of a second and for no longer than a second. Whoever leaves a file half written for longer has it read like that. The files are looked at by the time they were written and their length, and between that look and the call there are some microseconds. The list of all servers, `servers`, is read when the harness starts. *Next:* The order of the two in the model. |

## Cost tracking

Limits hold, sums don't overflow, and rounding is never in the agent's favor.

| | Claim | Held by | Limits |
|---|---|---|---|
| **B-DAY** | What an allowance really pays for, and what the program thinks it has spent and set aside, stay within the largest daily limit there was. | **proven**, the model | It says nothing about what a provider bills beside that. The clock may jump, and the owner may travel. Assumes prices, times, limit, saved, alone. |
| **B-ALLOWANCE** | From any moment to a later one there are no more new allowances than new days and yeses of the owner to go on, whatever things cost, whatever the limits are and whatever the clock shows. | **proven**, the model | New days are days of the agent's own calendar, which only goes forward. A clock that is ahead brings its day early, and only once. |
| **B-TOTAL** | What an agent costs in all of its life, with its workers, stays within `total_limit`. | **proven**, the model | As long as `total_limit` itself stays the same or grows. Assumes prices, times, limit, saved, alone. |
| **B-CUT** | A model call that was cut off, of which no provider says what it cost, counts with at least what went out and what can have been written by then, or with all that was set aside. | **tests**, core/, and evals/tokens.py for what a token is | Instructions and notes are taken for what people write, with three bytes a token or more. By the count of GPT-6 Luna prose has 3.6 to 7.9 in seven languages, a list of files 2.1 and base64 1.5. A picture counts as 6,000. No model is taken to write more than 1,000 tokens a second. Assumes prices. *Next:* The count of other providers. |
| **B-PRICES** | What is set aside for a call covers it, whatever part of it was cached, also where a long request costs more, and also where a request got longer than the settings say of the model. | **proven**, the arithmetic of wire/profile.blood, home/home.blood and `Rules.most_for` in core/next.blood, written again in Lean | For prices as the settings allow them: a long request never costs less than a short one. Whole numbers without an end. In 64 bits it would need more than 10^19 millionths. That the runtime counts every byte that goes out is tested and not proven. Assumes prices. *Next:* The same of the compiled code. `cost` has no loop, but `Home.agent` does. |
| **C-CHANGED** | The compiled code does what the model does: `changed`, which adds and takes off without going round, for all inputs. It never traps. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **C-SPEND** | The compiled code does what the model does: `Budget.spend`, for all inputs. It never traps. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **C-TURN** | The compiled code does what the model does: `Budget.turn_to`, for all inputs. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **C-DAY** | The compiled code does what the model does: `day_of`, for all inputs, and exactly when it traps. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **C-MONEY** | The compiled code does what the model does: `State.money`, wherever `day_of` doesn't trap. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **C-BROKE** | The compiled code does what the model does: `broke`, wherever `day_of` doesn't trap and the provider didn't refuse four times: whether it says no, and not what it says. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **C-HIRE** | The compiled code does what the model does: `State.short_for`, which says whether a worker can be paid, wherever `day_of` doesn't trap and the two sums fit. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **B-PROVIDER** | What the provider's bill says is what was counted. | **not covered** | It can't be seen from here. A provider that got a request twice may bill twice. *Next:* Compare with the bill where a provider has an interface for it. |

## Recovery and external actions

What may have been done isn't blindly done again.

| | Claim | Held by | Limits |
|---|---|---|---|
| **R-ONCE** | What was running in a crash doesn't run again by itself unless it only looks or is `say`, and the agent is told that it may have happened. | **searched**, the real `apply`, `next` and `recover`. 407,356 states, 8 steps | 8 steps. Of calls with a yes it is proven for any length (A-YES). Words that were cut off go out again, so somebody may get them twice. Assumes saved, read_only. |
| **R-DOUBT** | An order that was given already isn't given again without a second look, and what was cut off counts as maybe done. | **tests**, core/ and agent/ | Only the exact same order is noticed, not the same in other words. *Next:* Nothing planned: it would need a judgement about meaning. |
| **R-LIVE** | The loop saves before it acts. Wherever its power is cut, nothing with a yes is done twice, no answer of a model or a reader goes uncounted, and whoever wrote gets an answer after all. | **tests**, the real loop, core and store, on the disk of std.sim, with a model that is played. 2,496 cases | One life, with a reader, a call that needs a yes, and a stranger. The power is cut before and after every write and every flush, with four ways to lose what wasn't flushed, and once more within 12 steps of recovering. No workers and no parts. Assumes machine. *Next:* Random lives, with workers and with checks of the work, and each step compared with `step` of the models. |

## Completion and evidence

`verified` is said only of what was seen to hold, for exactly this work.

| | Claim | Held by | Limits |
|---|---|---|---|
| **V-VERIFIED** | When the harness says `verified`, something had to hold, the rules are those of now, and each thing that must hold was seen to pass in this turn, on exactly the work that was just looked at, and hasn't failed on it. | **proven**, the model | It says nothing about whether the checks are good ones, nor about what they depend on that neither the digest nor the mark of the rules has in it (`looker`). Assumes looker, saved, alone. |
| **V-FAILED** | Once a check has failed on some work, that work isn't called `verified` as long as the check has to hold for it: not after another try, not if the owner asks for more in between, and not if workers had it. | **proven**, the model | In a new turn about work that is told already, it may be tried again. So it may after 64 failures of one check in one turn, but then nothing new is believed. Assumes looker, saved, alone. |
| **V-LOOKED** | What the harness says of the work comes from a look at it that was just taken, and from nothing else. All it says without one is "not yet", while workers are at it. | **proven**, the model | Assumes looker. |
| **V-WORDS** | Whatever words a turn ends with make no difference to what the harness makes of the findings, and none to checks that aren't given these words. | **proven**, the model | A check `with did` is given them, and what it finds then counts as what any other finds. |
| **V-SEAL** | Nothing that an agent, a part or a reminder has the harness send or show has the harness's line in it, in large letters or small, whatever signs, spaces or line ends are between its letters. | **tests**, core/ and agent/own.blood | Letters of another alphabet that look the same aren't noticed, nor a picture of the line. The terminal and Telegram show the verdict as text. `harness ask` and the desk show it from its own event, and `harness proof` can't be imitated. *Next:* Nothing planned: whoever wants to be sure asks `harness proof`. |
| **V-ACCEPTED** | Taking the work as it is changes no finding and no verdict. | **proven**, the model |  |
| **V-ENDS** | From any moment somebody is asked to look at the work seven times at most before the turn ends: three times because it changed, three times because it was sent back, and once more. | **proven**, the model | Between two looks the agent works, and how long is a matter of its steps and its money. Assumes looks. |
| **V-SEARCH** | The same of the program itself, for a few edits, checks, crashes, stops and orders in every order. | **all states**, the real `apply`, `next` and `recover`. 145,670 states; 213,040 states | So many of each as `Limits` says. No workers. Assumes saved. *Next:* Workers in this search. |
| **C-WITH** | The compiled code does what the model does: `Verdict.with`, how a finding changes what is said of all. It never traps. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | The loop over what must hold is in `Goal.verdict`, and is compared by traces. Assumes blood, small. |
| **C-NEXT** | The compiled code does what the model does: `Verdict.next`, whether the turn ends, the agent is sent back, or somebody looks again. For all numbers of looks. | **the compiled code**, the LLVM code that Blood makes of `harness` for x86-64, before `tools/small-clang` | What `tools/small-clang`, LLVM and the linker make of it isn't looked at here, nor `harness` for ARM64 and the other programs. Assumes blood, small. |
| **V-DIGEST** | The digest of the work changes with every name, folder, link and byte in it but for what the limits name, and with each path that a rule names, wherever that is. The mark of a rule changes with the files that judge by it. The checks run on a copy of exactly that, and a check that says it ran no tests, or that it can't tell, is no yes. | **tests**, hands/proof.blood and prover/ | Not part of it if no rule names it: `.git`, `target`, `__pycache__`, `.pytest_cache` and what `aside` names. Of files that are kept from the agent only the name counts then, and of a link only where it leads. Dates don't count, nor do rights but the one to run it. What else a checker depends on is in `looker`. Assumes machine. *Next:* Random trees against another implementation of the digest. |

## Git declarations

Agents described in a repository: sources that don't change, conflicts, reviews and rollback.

| | Claim | Held by | Limits |
|---|---|---|---|
| **G-SAME** | An agent that is described in files is the same from a folder, an archive or a repository. What comes from elsewhere is taken as the lock has it and no other way. What goes round, leads out, or isn't the same on every machine is refused. | **tests**, defs/ and `harness agent` | The definitions and the hostile repositories in the tests. |
| **G-RIGHTS** | A definition gives nothing that its owner didn't say yes to. An update gets nothing new by itself, what a base or an earlier version forbids stays forbidden until its owner lets go of it, and a plan that is old does nothing. | **tests**, defs/ | The definitions in the tests. *Next:* Rights as sets with an order, and a proof that an update without a yes only goes down. |
| **G-WHOLE** | An install or an update of an agent that is killed at any step is there wholly or not at all. | **tests**, `harness agent`, each program that it starts killed one step later each time | Kills of the program and not of the machine. CI runs it for every change. The gate only looks that CI still does. |
| **G-ALL** | Whatever a definition says, and whatever its next version says, without a yes the agent may do nothing that it couldn't before, nothing stops holding it back, and a second look changes nothing. With a yes to some of it there is that more and no other. The order of its files changes nothing. | **tests**, defs/plan.blood and defs/gather.blood, over 900 updates of 150 agents with lines drawn from all kinds that a definition can have. What an agent may do is read from the file alone, by code of the test | Drawn and not all, always the same ones. Up to what every agent has anyway a definition may raise a limit that it had set lower itself, and that is told and not asked. Two who change it at once are in G-RIGHTS, as a plan that is old does nothing. *Next:* Rights as sets with an order, in Lean. |

## Package manager and SDK

Versions, order, cycles, and parts that fail alone.

| | Claim | Held by | Limits |
|---|---|---|---|
| **K-ALONE** | A part that hangs, dies, floods or talks nonsense fails that one use, says why, and leaves nothing hanging when it is taken off. | **tests**, parts/ | Assumes machine. |
| **K-AGREED** | What the owner agreed to is what runs: a part whose files changed since is refused. | **tests**, parts/ and mcp/ |  |
| **K-CHOICE** | Of each package that is needed, the largest version that anybody names is taken, no other package comes along, and each comes after what it needs. If that can't be, the answer says who wanted what. A chain without an end ends in an answer. | **tests**, shelves/ | All shelves up to a small size, as the test makes them. *Next:* A proof that it ends, for shelves of any size. |
| **K-VERSIONS** | A part that says it was made for another version of the interface doesn't run, and the answer says which version it wants and which one is here. What this version doesn't have is named. | **tests**, parts/, for a script and for a program. Shelves refuse the same by what their index says: K-CHOICE | There is one version so far, so no older part was ever carried over. A script that names no version is taken for one of this version. What a program for another version says after it started isn't looked at, as it isn't started. *Next:* With a second version: every part of the first in the corpus, run on both. |

## Memory and context

Looking up finds what reading everything finds, wiped is gone, and nobody sees another's.

| | Claim | Held by | Limits |
|---|---|---|---|
| **M-SAME** | Looking something up finds what reading everything finds, in the same order. | **tests**, index/ and agent/ | Random lives. |
| **M-WIPED** | What the owner wants wiped never comes up again, also not from notes, reminders, marks or helpers. | **tests**, core/ and agent/ | In other words it can still be there. *Next:* A search over all fields of the state for a secret, after every event. |
| **M-APART** | Nobody finds what is another's, also not under the name of somebody who is gone. | **tests**, store/ and agent/ |  |
| **M-OUTSIDE** | The model with tools never sees outside words that no reader has read. | **searched**, the real `apply` and `next`. 407,356 states, 8 steps | 8 steps, and for parts and servers only tests. *Next:* Mark every text with where it comes from, and prove that the marks are never lost. |
| **M-KNOWN** | Once words from outside were in a conversation, that stays known: when it is made short, when words are struck, and when it is saved and read again. | **tests**, core/ | One life of each kind. *Next:* In the search: once it is known, no event takes it back. |
| **M-LONG** | One message that is longer than a model takes stops nobody: its start and end are shown, and so are those of all long messages when a provider says that it was sent too much. | **tests**, core/ | The words of three providers for that, and otherwise the last two of four refusals. |
| **M-ROOM** | What is sent to the model fits what it can read, by the provider's own count, and the instructions are always in it. | **not covered** | Whether a conversation is put away goes by the provider's own count of the last request. What came since isn't in it, and that can be as many tokens as it has bytes. If it was too much, the provider says so, and M-LONG is about what follows. *Next:* Count what came since as B-CUT does, and put away before the provider refuses. |

## Protocols and clients

Any bytes are read soundly, and every client is told the same.

| | Claim | Held by | Limits |
|---|---|---|---|
| **N-BYTES** | Any bytes from a provider, a server or a page end in a sound answer or a failure, however they are cut. | **tests**, wire/, mcp/, broker/ and page/ | Random bytes, some thousand of each. |
| **N-ROUND** | What was said comes back to each provider as it was, and nothing of one provider goes to another. | **tests**, wire/ |  |
| **N-KEYS** | A key goes only to the provider it is for, and never comes back in an answer. | **tests**, broker/ | A key that a provider says back in another form isn't noticed. Assumes machine. |
| **N-NOW** | Whoever calls the broker after its settings were changed is served by the new ones, however busy it is. | **tests**, the program `broker`, with six others who knock all the time | 600 changes in each run, no search through all orders. Who is in the middle of a call goes on with what was true when it began. With a mistake in the new settings the old ones stay, and it says so. A change that leaves the file's time and number as they were isn't seen. Assumes machine. |
| **N-VERDICT** | Every client shows the same verdict for the same work, when it is found and to whoever comes later. | **tests**, the installed programs: `harness ask`, `chat`, `log` and `proof`, both pages, Telegram, and the socket that all others use | Verified, failed and not to be checked, for one check, each asked for from three places. A package for another messenger gets the same words from the socket, and what that service makes of them isn't looked at. `harness log` of the time before this was tested showed the checks one by one and no verdict. *Next:* The same for a verdict that waits for a person. |

## Learning and migration

Imports take over no rights, and what is learned stays where it was learned.

| | Claim | Held by | Limits |
|---|---|---|---|
| **T-IMPORT** | An import writes over nothing that was changed here, can be ended anywhere without leaving half a skill, and leaves out what is surely a key. | **tests**, full/, shelves/ and moving/ | A key that looks like nothing known is taken for a word. |
| **T-RIGHTS** | An import gives nobody more rights than before, whatever the folder says, and a skill never does. | **tests**, full/, with a folder of each of the four programs, also with lines of ours behind every text in it | Skills, notes and routines are words that the agent follows, and with the rights it has it can do what they say. What is brought from a shelf or with a package is asked for by itself. |
| **T-BACKUP** | A life goes into a backup and comes out the same to the last entry, and what came due meanwhile doesn't come all at once. | **tests**, agent/ and full/archive.blood |  |

## User-facing applications

What is on the screen is what is done, once.

| | Claim | Held by | Limits |
|---|---|---|---|
| **U-YES** | A yes on the screen is for the call that was on the screen, and never for one that just came up. | **tests**, chat/ | The page in the browser is tried in `full/e2e.py` and `sdk/tests/browser.py`, and not for this. *Next:* The same test with the page. |
| **U-SAFE** | Nothing from a model can move the cursor, hide words or turn them around, and a page for one browser is for no other. | **tests**, chat/ and web/ |  |
| **U-ALL** | Whatever is pressed in whatever order in two windows, nothing is said or paid twice, nothing is paid that wasn't allowed, and both show the same questions. Both pages keep the rules of axe-core. | **tests**, the installed program: `harness desk` and `harness web` in Chromium | Random presses, keys, reloads and ways back, 250 for each number to begin from: one number in CI, 18 by hand. No search through all orders, and only `harness desk` is played with like that. The test plays two apps that are broken on purpose, and notices both. axe-core knows rules, and nobody who doesn't see has used the pages. That an old view says so is tested for the ways that we thought of. *Next:* Somebody who uses a screen reader. |

## Benchmark and reporting

Numbers are added up right, and what was left out is said.

| | Claim | Held by | Limits |
|---|---|---|---|
| **Q-SUMS** | The evaluations count what they say they count, on made-up runs with known results. | **tests**, evals/ and iq/ |  |
| **Q-BENCH** | In the comparison with other agents, intervals and tests give what other ways to work them out give, repeats count as no new tasks, and ways to cheat are caught. | **tests**, agent-bench/ | Worked out by hand, by full enumeration and by drawing, and not against another library. |
| **Q-NUMBERS** | Every measured number on the front page, and every sum in the budget proposal's first two tables, is what a recorded run says. The front page has no number that isn't accounted for. | **tests**, README.md and docs/budget-proposal.md, against docs/gate.json, speed.json, scale-1000000.json and context-dev.json | The other documents aren't looked at, and many of their numbers are older than the records that are kept. That a record is from the program of today is not said here: each has its commit in it. *Next:* docs/size.md and docs/experiments.md. |
| **Q-SELF** | This list itself is held: the gate notices what is said here and isn't so. | **tests**, proofs/ | The gate can't tell whether a claim says what its reader takes it to say. |

## What was found wrong

Each was shown by a proof that failed or a search, and has a test now that would show it again.

| | It was so | Now |
|---|---|---|
| **PB-1** | The clock was a day ahead for one event, and from then on every call found a new day. | What was spent counts until a later day. A journey to the west gives no second allowance either. |
| **PB-2** | Workers hired after midnight, in a turn from before it, were charged to yesterday. | The new day begins before they are paid. |
| **PB-3** | What a worker brought back was taken off a fresh allowance that never paid for it. | Workers from before a fresh allowance give nothing back to it. |
| **PB-4** | Hiring didn't look at `total_limit`. | It does. |
| **PB-5** | What was set aside was rounded down, and left out tokens read from a cache that cost more than new ones. | It is rounded up, and goes by the dearest kind. |
| **PB-6** | A request never reads more than the model's `context` and one answer. Many results at once, or a long message, made it longer, and one such call went past the daily limit. | What came since the provider last counted is counted before it goes out, a token for each byte. If the money doesn't cover that, only the start of each is read, or the agent waits. |
| **PA-1** | A tool that only looks and needs a yes wasn't written down before it ran, so after a crash one yes was used again. | It is written down if a yes was used. |
| **PA-2** | Words that a crash left behind were asked about for ever, and no answer counted. | The words beside the turn are looked at first. |
| **PC-1** | When the owner asked for more in the middle of a turn, or a worker had the work in between, it was forgotten that the work had failed. Another try of a test that fails now and then made it `verified`. | What failed stays failed for as long as it is the same work. |
| **PC-2** | The harness's own line could be faked: words said while waiting for a worker, a reminder for somebody and the last words of a part went out as they were. | All that the runtime sends goes through one place, which takes that line out and puts its own in. |
| **PC-3** | A turn of a part that was set aside and then let go left its words to the next turn, which would have ended with them before it did anything. | Only an open turn can end. |

## How each is checked

"Broken" is how often it is broken on purpose, and has to be noticed.

| | Checks | Broken |
|---|---|---|
| **L-TORN** | test in `log`: a crash at any byte loses only the batch being written<br>test in `store`: a crash at any byte of a write loses that write and nothing else<br>test in `store`: what a crash left of a write is gone before the next write | 1 |
| **L-DAMAGE** | test in `log`: any flipped bit before the last batch is refused, never skipped<br>test in `store`: damage before the end is refused, never skipped<br>test in `store`: a history that is shorter than the table says is refused | 2 |
| **L-SAME** | test in `agent`: however its life is read, it is the same life<br>test in `agent`: an agent comes back exactly as it was<br>test in `core`: a state with and without acts comes back as it was | 0 |
| **L-OLD** | test in `agent`: the bytes of every kind of event never change<br>test in `agent`: an agent from before there was a store moves in with all of its life | 0 |
| **L-POWER** | search in `agent`: whenever the power goes, nothing is done twice or uncounted, and whoever wrote gets an answer | 2 |
| **S-ORDERS** | search in `core`: every order of events within reach keeps every promise<br>search in `core`: every order of events within reach keeps every promise, from the other starts<br>search in `core`: it keeps every promise when each conversation is put away<br>search in `core`: it keeps every promise when each conversation is put away, from the other starts<br>search in `core`: every order of events keeps every promise when a part runs the turns<br>search in `core`: every order of events keeps every promise when a part runs the turns, from the other starts | 4 |
| **S-ANSWER** | search in `core`: whoever waits gets an answer, from every state within reach<br>search in `core`: whoever waits gets an answer, from every state within reach of the second starts<br>search in `core`: whoever waits gets an answer, from every state within reach of the third starts<br>search in `core`: whoever waits gets an answer, from every state within reach of the fourth starts<br>search in `core`: whoever waits gets an answer when each conversation is put away<br>search in `core`: whoever waits gets an answer when each conversation is put away, from the other starts<br>search in `core`: whoever waits gets an answer when a part runs the turns<br>search in `core`: whoever waits gets an answer when a part runs the turns, from the other starts<br>test in `core`: an agent that would never answer is seen | 1 |
| **S-CLOCK** | test in `core`: eight in the morning stays eight in the morning when the clocks are changed<br>test in `core`: the hour that is left out loses nothing, and the one that comes twice brings nothing twice<br>test in `core`: a clock that was put back doesn't make the wait for a busy provider longer<br>test in `core`: what is paused doesn't come, and goes on with the next time | 1 |
| **W-MONEY** | theorem `Harness.Budget.kept`<br>theorem `Harness.Budget.hired_today`<br>theorem `Harness.Budget.brought_back`<br>theorem `Harness.Budget.resume_with_worker_mended`<br>traces of `money`<br>traces of `hiring` | 7 |
| **W-ONCE** | test in `core`: a job that waits for a worker goes on when that one is done, or was dismissed<br>test in `core`: a worker's report isn't lost with the job that wanted it<br>test in `core`: what comes back late goes to whoever asked for it<br>`python3 full/e2e.py` | 2 |
| **W-WORK** | theorem `Harness.Completion.base_over_time`<br>theorem `Harness.Completion.base_stays`<br>theorem `Harness.Completion.workers_do_it`<br>traces of `goal`<br>test in `core`: what workers do belongs to the turn that hears from them, with all that was asked for<br>test in `core`: work that goes on is looked at from where it began, and what was asked for in it even if nothing changed | 4 |
| **A-YES** | theorem `Harness.Approval.promised`<br>traces of `calls`<br>traces of `runs`<br>traces of `alone`<br>theorem `Harness.Approval.good_path`<br>theorem `Harness.Approval.said_no`<br>theorem `Harness.Approval.too_late`<br>theorem `Harness.Approval.killed_before`<br>theorem `Harness.Approval.killed_within` | 10 |
| **A-ONE** | theorem `Harness.Approval.one_yes`<br>traces of `calls` | 1 |
| **A-ASK** | theorem `Harness.Approval.asked_once`<br>theorem `Harness.Approval.a_yes_counts`<br>theorem `Harness.Approval.asking_gets_somewhere`<br>theorem `Harness.Approval.held_waits`<br>traces of `calls` | 2 |
| **A-TWO** | search in `proofs/traces`: two calls run only on a yes in time, and once, whatever happens and for however long<br>test in `proofs/traces`: that is noticed if calls begin before it is saved<br>test in `proofs/traces`: both calls can run | 0 |
| **A-WALLS** | test in `walls`: walled actions need approval<br>test in `walls`: a yes opens an approval and no other wall<br>test in `walls`: links cannot launder a protected or outside path<br>test in `walls`: a standing yes counts for what the owner said it for, and for nothing else<br>test in `hands`: every tool stops at the walls | 0 |
| **A-AREA** | test in `walls`: no work area can have in it what decides about an agent<br>test in `walls`: in every small home, no work area that is allowed has anything in it but work | 3 |
| **A-LESS** | test in `hands`: a worker can change only what it was given<br>test in `parts`: a part uses the agent's tools only as far as it was granted, and never past the walls<br>`python3 proof/test.py` | 1 |
| **A-REVOKE** | test in `agent`: nothing more is run by rules that have changed, and nothing is lost by that<br>`python3 full/e2e.py`<br>`python3 reviews/reach.py` | 1 |
| **B-DAY** | theorem `Harness.Budget.kept`<br>traces of `money`<br>traces of `money restarts`<br>traces of `room`<br>traces of `hiring`<br>theorem `Harness.Budget.good_day`<br>theorem `Harness.Budget.no_more`<br>theorem `Harness.Budget.no_worker`<br>theorem `Harness.Budget.next_day`<br>theorem `Harness.Budget.goes_on`<br>theorem `Harness.Budget.crash_in_a_call` | 11 |
| **B-ALLOWANCE** | theorem `Harness.Budget.one_a_day`<br>traces of `money`<br>test in `proofs/traces`: a journey to the west, back into yesterday, gives nobody more to spend | 2 |
| **B-TOTAL** | theorem `Harness.Budget.kept_total`<br>traces of `money`<br>traces of `hiring`<br>theorem `Harness.Budget.hire_past_total_mended` | 1 |
| **B-CUT** | test in `core`: what a tool brought costs as many tokens as it has bytes, if nobody will ever say how many it were<br>test in `core`: a call that is stopped costs what it can have cost by then, and not the most it could have | 1 |
| **B-PRICES** | theorem `Harness.Budget.reserve_covers`<br>theorem `Harness.Budget.most_for_covers`<br>traces of `prices`<br>test in `core`: what came since the provider last counted is paid for too<br>test in `core`: a long message that can't be paid for is read by its start and end | 7 |
| **C-CHANGED** | theorem `Harness.Compiled.changed_is`<br>`check.py --code` | 0 |
| **C-SPEND** | theorem `Harness.Compiled.spend_is`<br>`check.py --code` | 0 |
| **C-TURN** | theorem `Harness.Compiled.turn_to_is`<br>`check.py --code` | 0 |
| **C-DAY** | theorem `Harness.Compiled.day_of_is`<br>`check.py --code` | 0 |
| **C-MONEY** | theorem `Harness.Compiled.money_is`<br>`check.py --code` | 0 |
| **C-BROKE** | theorem `Harness.Compiled.broke_is`<br>`check.py --code` | 0 |
| **C-HIRE** | theorem `Harness.Compiled.short_for_is`<br>`check.py --code` | 0 |
| **R-ONCE** | search in `core`: every order of events within reach keeps every promise<br>theorem `Harness.Approval.not_again`<br>traces of `calls restart`<br>`python3 full/e2e.py` | 3 |
| **R-DOUBT** | test in `core`: what was cut off may have been done, so it isn't just done again, and what failed is<br>test in `agent`: what was done in an earlier conversation isn't done again without a second look | 1 |
| **R-LIVE** | search in `agent`: whenever the power goes, nothing is done twice or uncounted, and whoever wrote gets an answer | 4 |
| **V-VERIFIED** | theorem `Harness.Completion.verified_means`<br>theorem `Harness.Completion.good_path`<br>theorem `Harness.Completion.put_right`<br>theorem `Harness.Completion.nobody_knows`<br>theorem `Harness.Completion.changed_meanwhile`<br>theorem `Harness.Completion.owner_looks`<br>traces of `goal`<br>`python3 proof/test.py`<br>`python3 reviews/claims.py` | 10 |
| **V-FAILED** | theorem `Harness.Completion.failure_stays`<br>theorem `Harness.Completion.tried_again`<br>theorem `Harness.Completion.worker_does_nothing`<br>traces of `goal`<br>test in `core`: a failure isn't taken back when the owner asks for more in the middle of the turn<br>test in `core`: a failure isn't taken back by handing the work to somebody in between | 6 |
| **V-LOOKED** | theorem `Harness.Completion.only_looking_says`<br>theorem `Harness.Completion.not_yet`<br>traces of `goal` | 2 |
| **V-WORDS** | theorem `Harness.Completion.words_change_nothing`<br>traces of `goal`<br>test in `core`: an agent can't write the harness's line, and what is wiped is wiped here too | 1 |
| **V-SEAL** | test in `core`: nothing that the runtime sends for an agent has the harness's line in it<br>traces of `goal`<br>`python3 proof/test.py`<br>`python3 reviews/claims.py`<br>test in `core`: no words look like the harness's line, whatever is between its letters | 2 |
| **V-ACCEPTED** | theorem `Harness.Completion.accepting_changes_nothing`<br>theorem `Harness.Completion.owner_accepts`<br>traces of `goal` | 2 |
| **V-ENDS** | theorem `Harness.Completion.the_turn_ends`<br>theorem `Harness.Completion.looked_once`<br>theorem `Harness.Completion.seven_looks`<br>traces of `goal` | 3 |
| **V-SEARCH** | search in `core`: work is called verified only if the host saw exactly that work hold, whatever comes in between<br>search in `core`: the same with what the owner asks for in passing, and wants to see for themselves | 2 |
| **C-WITH** | theorem `Harness.Compiled.verdict_with_is`<br>`check.py --code` | 0 |
| **C-NEXT** | theorem `Harness.Compiled.verdict_next_is`<br>`check.py --code` | 0 |
| **V-DIGEST** | test in `hands`: a digest changes with everything that matters, and with nothing else<br>test in `hands`: a copy is what was looked at, without what is kept from the agent<br>test in `hands`: a good end isn't enough when nothing was tested<br>`python3 proof/test.py`<br>`python3 checks/test.py`<br>`python3 reviews/claims.py` | 8 |
| **G-SAME** | test in `defs`: the digest is about names, bytes and whether it is a program<br>test in `defs`: files that aren't the same everywhere aren't taken<br>test in `defs`: an archive comes out as it went in, and a strange one is refused<br>test in `defs`: what goes round or leads out is refused<br>test in `defs`: what comes from elsewhere is taken at the version of the lock and no other<br>test in `defs`: an installed definition is the same when it is put together from its files<br>`python3 agents/test.py` | 4 |
| **G-RIGHTS** | test in `defs`: nothing is given before it is said yes to<br>test in `defs`: an update keeps what was given and gets nothing new by itself<br>test in `defs`: what one version takes away the next one doesn't give back by itself<br>test in `defs`: nobody gives back what a base takes away<br>test in `defs`: a plan is old as soon as anything it was made from is another | 4 |
| **G-WHOLE** | `python3 agents/test.py` | 0 |
| **G-ALL** | test in `defs`: whatever comes in whatever order, nothing is allowed that wasn't said yes to<br>test in `defs`: whatever definition it is, the order of its files changes nothing | 3 |
| **K-ALONE** | test in `parts`: one that hangs, dies, floods or talks nonsense fails that play only, and says why<br>test in `parts`: a part that is taken off leaves nothing hanging<br>test in `parts`: a part that is never content sends the agent back a few times, and no more | 0 |
| **K-AGREED** | test in `parts`: the mark is of every file, and links and changes after a yes are refused<br>test in `mcp`: a tool that changed is off, also when the server only then says so | 0 |
| **K-CHOICE** | test in `shelves`: what is taken is what the definition says, for every small shelf<br>test in `shelves`: whoever can't have it hears who wanted what<br>test in `shelves`: a chain without an end is no reason to wait<br>test in `shelves`: the newest is the newest that can be used | 4 |
| **K-VERSIONS** | test in `parts`: a part for another version is refused with words that say so, however it says it<br>test in `parts`: what part.json may say | 2 |
| **M-SAME** | test in `index`: a search finds what a plain one finds, in the same order, however the past is cut<br>test in `agent`: marks find what reading everything finds<br>test in `agent`: the same when they are sorted | 2 |
| **M-WIPED** | test in `core`: wiped words leave everything an agent carries around<br>test in `agent`: what the owner wants wiped never comes up again, and a note about it goes too<br>test in `agent`: wiped words go from reminders, from what waits, and from what a helper sees | 2 |
| **M-APART** | test in `store`: a state is only read as the one of whoever it is of<br>test in `store`: someone who is removed leaves nothing behind, even after a crash halfway<br>test in `agent`: whoever is gone leaves no marks, and the next one of that name finds nothing of theirs | 2 |
| **M-OUTSIDE** | search in `core`: every order of events within reach keeps every promise<br>test in `core`: unread outside words are never shown, even if the model is asked too early<br>test in `parts`: words from outside have no way around the reader: not as an error, a name, letters or numbers | 2 |
| **M-KNOWN** | test in `core`: that words from outside were there is known for good | 2 |
| **M-LONG** | test in `core`: a message that no model could take is shown by its start and end<br>test in `core`: long messages are shortened when the provider says that it was sent too much | 2 |
| **N-BYTES** | test in `wire`: fuzz: a damaged answer gives a sound reply or a failure, however it is cut<br>test in `wire`: fuzz: a chunked body reads the same however it is cut<br>test in `wire`: where the bytes are cut never matters<br>test in `mcp`: any bytes are read as a message, a schema, arguments or a file without a trap<br>test in `broker`: whatever a provider sends, the caller gets one sound answer or none<br>test in `page`: nothing in a page breaks the reader | 0 |
| **N-ROUND** | test in `wire`: a reply can be sent back in the format it came in<br>test in `wire`: what one provider keeps to itself never goes to another<br>test in `wire`: fuzz: every request becomes valid JSON that keeps its text | 0 |
| **N-KEYS** | test in `broker`: a request goes out with the route's key, and without the caller's<br>test in `broker`: a key that a server says back is hidden, however the answer is cut | 0 |
| **N-NOW** | `sudo python3 broker/e2e.py bin/broker` | 0 |
| **N-VERDICT** | `python3 full/e2e.py` | 2 |
| **T-IMPORT** | test in `full`: what somebody changed here is never written over<br>test in `full`: a note that was changed is known by what it still says<br>test in `shelves`: whatever ends it in the middle, a skill is the old one or the new one<br>test in `moving`: what is surely a key is left out of a text<br>test in `moving`: what a program is started with has no keys either | 3 |
| **T-RIGHTS** | test in `full`: a line that an import may write takes something away or is no line at all<br>`python3 full/e2e.py` | 2 |
| **T-BACKUP** | test in `agent`: a life goes into a backup and out of it, and is the same to the last entry<br>test in `agent`: what came due since the backup doesn't come all at once<br>test in `full`: any byte that changed and any end that is missing is noticed<br>test in `full`: nothing gets out of the folder | 0 |
| **U-YES** | test in `chat`: a yes is for the call on the screen, and never for one that just came up<br>test in `chat`: a call that doesn't fit says so, and v shows all of it | 0 |
| **U-SAFE** | test in `chat`: nothing from a model can move the cursor, hide words or turn them around<br>test in `front`: the right browser gets everything, and the token works without a cookie<br>test in `front`: everyone else gets nothing | 0 |
| **U-ALL** | `python3 full/desk.py`<br>`python3 full/e2e.py` | 0 |
| **Q-SUMS** | `python3 evals/test_evals.py`<br>`bin/exam exam/scenarios` | 0 |
| **Q-BENCH** | `agent-bench/bench test` | 0 |
| **Q-NUMBERS** | `python3 tools/figures.py`<br>`python3 tools/figures.py --try` | 0 |
| **Q-SELF** | `python3 proofs/test_assure.py`<br>`python3 proofs/assure.py` | 0 |
