# Phase two: the report

28 December 2026, branch `claude/blood-phase-2`. The gate, the matrix, the claims and the benchmark on one page: [phase-two.html](phase-two.html). What each stream did: [WORK.md](../WORK.md). How it came about, with everything that went wrong: [the journal](journal.md).

## In short

You can install Harness as a personal assistant from an archive that you build yourself, define agents in Git, and have work count as done only when something other than the model has checked it. It is small, it came back from every kill we tried, and with a cheap model it costs little.

**With a cheap model it gets a little less done than Codex, and no more than a plain loop does.** On 192 new tasks Harness solved 157 and Codex 174 ([the run](../../agent-bench/published/held-2/README.md)). The plain loop solved 177 there, but by a mistake of ours it was allowed to think more than the others. On 200 other new tasks, thinking the same, the plain loop solved 88, Pi 88 and Harness 83, which is no difference that can be shown, and Harness cost about twice as much ([the search for the reason](interference.md)). One fault was found and mended since. Whether that helps on new tasks isn't known: OpenAI turned that test away, because the account is at its spend limit. And everything that reaches the outside world was tried with stand-ins, not with an account.

**What matters most:**

1. **Four holes in the Rust runtime that is deployed today** are closed in #42, which waits for a yes. A command could read credentials and write outside its work area.
2. **#41 shouldn't be used alone.** One damaged byte near the start of its store, and `harness start` refuses after it has emptied the newest file. Up to half of the calls right after a change still go by the old settings, such as a key that was taken away. `harness remove` can leave the removed agent's words behind, `forget` missed some words, and an agent could reach its owner at night without that being counted. All of it is mended in #43, and not there, because #41 stays as it was reviewed.
3. **"Verified" is worth what the check is worth.** With tests that know what is wanted, it stood on work that was right in 58 of 76 turns. With the tests a project already has, in 20 of 40, a coin toss. It means that these checks passed on these files, and nothing more.
4. **No real account was ever used.** Mail, calendars, messengers, sign-in and Git hosts follow their documents and pass against pretended services. The first hour with a real one will find something. Real were the model, public MCP servers and package registries.
5. **#43 can't be merged before somebody decides about its limits.** 44 of 56 that count something hold. Of the twelve that don't, one is the sum of all 14 programs, nearly twice its limit, because there were 7 when it was set. `harness-keep` is 19% over. The compiler of this month costs four small programs, and the start of the smallest one, 1 to 11%. `harness`, `harness-part` and the C library are over by 0.2 to 1.8%. The last two are what an agent is told: the first request is 276 bytes over and the fortieth 310, for the dates of the coming week, which is what made promises over several days come out right. On GitHub's machines the most memory at once is past as well, and a short reply takes 0.1 ms longer than at the start of phase one, where 5% was allowed and it is 14. Five new programs have no limit yet. [The proposal](budget-proposal.md) asks for each. Nothing was raised, so `blood-gate` is red, and this repository doesn't merge what is red.
6. **It is a lot to review:** some 700 commits on top of #41, with about 32,000 lines of Blood, 42,000 of Python, most of them tests and packs, and 6,000 of Lean. Reviewers here were programs. No person has read it yet, as far as we know.

**What to do next, by what it is worth:** look at #42. Then one real account of each kind, one after the other, with somebody watching. That answers more than any further test here can.

## 1. What can somebody do today?

| | Try it |
| --- | --- |
| Install it on an empty Ubuntu 24.04 and get an answer | [install.md](install.md), `make clean-machine`. The archive is built first, and the model there is a pretended one |
| Talk in the terminal or a browser. In the page see everything, answer questions, and change most settings, get and update agents, and add parts. Keys and backups are made in the terminal | `harness`, `harness web`, `harness desk` ([desk.md](desk.md)) |
| Talk over Telegram, WhatsApp, Signal, Slack, Discord, Matrix, text messages or Google Chat | [channels.md](channels.md). Only with stand-ins so far, and Meta's terms forbid a general assistant on WhatsApp's business interface |
| Come from Hermes, OpenClaw, Codex or Claude Code, and be told what stays behind | `harness import ~/.hermes --preview` ([moving.md](moving.md)). Never tried on somebody's real folder |
| Take an agent from Git, see what it wants, update it, refuse, go back | [agents.md](agents.md), `python3 demo/git.py` |
| Have work count only when it was checked | [proof.md](proof.md), `python3 demo/assurance.py`. A task needs a `must` line for it |
| Add other people's MCP servers and skills in one command each | [servers.md](servers.md). Of 19 well-known servers 18 could be added, and 10 did what was asked. The others want a key |
| Write a tool, channel, model or loop, and share it at a fixed version | [parts.md](parts.md), [channels.md](channels.md), `python3 demo/developer.py` |
| Put the smallest agent inside another program | [embedding.md](embedding.md), `python3 examples/embedded/test.py` |
| Update, and go back by itself if the new one doesn't start or answer | `harness update ARCHIVE`, `harness update back`. Whether its answers are worse, it can't see |

[demo/README.md](../demo/README.md) has seven demonstrations, and each ends in an error if anything isn't as it says.

It can't be downloaded anywhere. Nothing is signed or published, and the repository has no licence, so nobody else may use it yet. It runs on Linux only, and is built with Blood 0.0.24, whose authors call it a pre-alpha. Going from 0.0.19 to it took six changes in our sources. A turn costs 8% fewer instructions with it, and small programs are up to 80 KB bigger.

## 2. How does it compare?

**The run that counts:** [held-2](../../agent-bench/published/held-2/README.md), 192 tasks that nobody could know before the programs were fixed, with GPT-6 Luna.

| | Solved | Against Harness, in points | Said done, and wasn't | Cost, Harness is |
| --- | --- | --- | --- | --- |
| A plain loop of a hundred lines, thinking more by mistake | 177 | can't be compared | 14 | can't be compared |
| Codex | 174 | **Harness is worse, barely:** −9 (−15 to −3) | 15 | 0.58 times |
| Harness with `must` | 167 | no difference shown: −5 (−12 to 1) | 22 | 1.04 times |
| Pi | 166 | no difference shown: −5 (−11 to 2) | 24 | 1.38 times |
| Hermes | 157 | the same: 0 (−6 to 6) | 34 | 0.41 times |
| Harness | 157 | | 28 | |

Most of what Harness solved less is in four of twelve kinds of work: keeping promises over several days, finding a fact in many files, saying what can't be done, and which of several sources is right. All had their own tools and instructions. The track where everybody has the same ones hasn't been run.

Everything else in this table is older, or from documents:

| Against others | | How sure |
| --- | --- | --- |
| **Wins** | Cost with one cheap model: 0.4, 0.22 and 0.27 times OpenCode, Hermes and OpenClaw | On two sealed sets, before this phase, against the versions of that week. OpenCode has since become another program |
| **Ties** | Whole tasks against Pi, OpenCode, Hermes and OpenClaw, and promises over weeks against an agent with one plain list | No difference was shown. That isn't the same as none |
| | Whole tasks against a plain loop, both thinking little: 83 and 88 of 200 | One set of new tasks ([interference.md](interference.md)). An older sealed set where neither was thinking had 72 against 56%. The pilot and held-2 say nothing about it, as the loop was allowed to think more there |
| **Open** | Promises over several days, since the fault with them was mended | 35 of 40 on open tasks that we had looked at, 20 before, and 29 for the plain loop. New tasks for it are waiting |
| | Any of this with Claude models | The plan and a kit for a machine outside are there ([next-tests.md](next-tests.md)). No run yet |
| **Loses** | Cost against Pi: 1.38 times with the cheap model, 1.25 with a stronger one. Against a plain loop about twice | One sealed set each |
| | How many services it connects to. Talking aloud on a phone. An app for the desktop. Mac and Windows. Signing in with a subscription | By their documents, against Hermes and OpenClaw |
| **Can't be compared yet** | Real accounts, real phones, a person's real weeks, anybody else's size and memory | Nobody measured |

[parity.md](parity.md) has 145 things that people want, and what ten other programs and a plain loop do about each, mostly by their own documents. For ours a test goes through 80 from end to end, 28 were tried against stand-ins, 1 is there without such a test, 5 can be wired together, 26 are there in part, and 5 are missing. Ours was judged by tests and theirs by what they write, so the columns aren't equally strict.

**Is it better than phase one?** No gain and no loss was shown, on sealed sets that were used for the third time. The nearest to one: of what was promised over weeks 142 of 160 was kept, and 131 before (−1.3 to 13.8 points), with 4 things done twice instead of 10. It seems to cost a little more: 1.04, 1.04 and 1.11 times, the last from 0.96 to 1.33.

**Does checking help?** Only if the check knows what is wanted. With the owner's tests, 82 of 100 hidden tests passed instead of 74 (0.3 to 16.5 points), for 1.4 times the money. The tests that were there already brought nothing.

**What didn't pay off:** a crew of agents instead of one, learning from what went wrong (5.8 points for 1.5 times the money, so it isn't in `personal`), a second round on finding old messages (78.1 and 78.5%). The reader that looks at what comes from outside before the agent does nearly doubles the calls for mail.

**Does the harness hold its model back?** We took it apart, piece by piece, on open tasks, and followed what the model is shown. The one real fault was forgetting: from one day to the next too little of what was said stayed in sight. Fewer tools, results without the reader, and looking at the work once more made no difference that could be shown. The wall between the agent and what strangers write stayed up in all of it. It is part of what Harness costs more.

**How well does it find things in somebody else's conversations?** In LoCoMo, 1,150 questions about seven long friendships, everything that holds the answer was among what the lookup shows for 51.5% with the usual setting and 67.2% with eight times as much text. A search from the textbook has 47.6 to 61.2%. No model answered, and nothing was tuned on it.

All runs with a real model together cost about $45 of the $50 allowed. On 28 December OpenAI began to refuse everything, because the account had reached the spend limit that its owner has set there.

## 3. What is proved, and about what?

There is no "formally verified harness" here. [guarantees.md](guarantees.md) has 97 claims, says for each how it is held, and has 13 assumptions.

- **About a model in Lean, for lives of any length:** an agent keeps to its money, a call that waits for a yes runs only on one, and work is `verified` only if it was seen to hold. Traces compare the model with the program, which is a test. Which calls need a yes is also only tested.
- **About nine small functions of the x86-64 program, for every input:** they count money, count days, and decide who may be hired and what a check means. Looked at is what Blood hands to LLVM. Some hold only where counting a day doesn't end the program.
- **About the step that makes the programs small:** it changes nothing, block by block, for all values, under six assumptions. One difference is known, when memory runs out while a list is copied. CI looks at two of the programs, and `make rewriting` at all.
- **About the program itself, up to a number of steps:** no order of events runs a call twice or forgets who waits. A message is the exception: after a crash it can be said twice. So is looking something up. With more steps than were searched it might be otherwise.
- **Only tested:** everything else, with the sandbox, the disk and the broker among it.
- **Not covered:** that only one of several machines works for an agent at a time, that a provider's bill is what we counted, and that a request always fits by the provider's own count.

Four programs weren't in the list of the check that the small programs do the same, and for two days that check let blocks stand in for others that weren't alike. Mended, it finds nothing wrong in any of the 18.

Trying to prove things, and writing down what we promise, found fourteen that weren't true, and those are mended. The last three: many long results at once could stop an agent for good, a request was counted too small before it went out, and pictures weren't counted at all when it was decided whether a request costs the higher price. It all rests on Blood's compiler, LLVM, the linker, the kernel, bubblewrap, OpenSSL, a disk that keeps what it says it kept, right prices, and one program for each agent.

## 4. Where is it uncertain?

- Whether it is any better at real work. Our tasks are made up, and most differences need several times as many of them.
- How it does with other models. Nearly all runs were with one cheap one. Our cloud environment takes no key for Anthropic, so the runs with Claude models can only be made on a machine outside, and haven't been.
- Whether our own benchmark is wrong somewhere. In the last week it was, three times: the plain loop was allowed to think more, the limit on money had holes, and runs that the provider turned away were taken for failures. The first spoiled a comparison that we had published. The others were found before they could.
- Whether the new tasks are still new. Whoever wrote them knows none of our experiments, and we don't read them, but they are in this public repository, and the files of one came before our eyes by mistake. The results will be given with that kind of task and without.
- What nobody thought of. Each of a dozen reviewers found something real, and so did the last days: a mail that hid who sent it, a channel that one crowd could stop, a team whose runner could die when somebody asked for the board, a broker that blamed the provider when it was out of files itself, and a channel that had no daily limit while its settings were being saved. The last three came to light only because a test failed once on a slower machine.
- The benchmark's rules were written before the run that counts, and changed once after the pilot. They are by the same author as Harness.
- A failure that nobody has explained is in [WORK.md](../WORK.md): a disk that "failed" once, for no reason that we know.
- [limits.md](limits.md) has all that is known not to work.

## The pull requests

| | What | State |
| --- | --- | --- |
| #42 | Four holes in the Rust runtime that is deployed today | draft, ready to be looked at |
| #41 | Phase one: the harness in Blood | draft, as it was reviewed. See 2 above before anybody uses it |
| #43 | This phase, on top of #41 | draft, waits for the limits |

## For whoever goes on

- **How it is built:** [DESIGN.md](../DESIGN.md). **The interfaces:** [settings.md](settings.md), [clients.md](clients.md), [parts.md](parts.md), [channels.md](channels.md), [agent.schema.json](agent.schema.json).
- **Make the numbers again:** `make evaluate`, `make assure-heavy`, `python3 tools/gate.py`, and for the benchmark `python3 ../agent-bench/published/check.py`.
- **The benchmark** is a project of its own: [agent-bench](../../agent-bench/README.md).

**Left to do, by what it is worth:**

1. #42.
2. Real accounts: a phone, mail, a calendar, one MCP server that needs a sign-in.
3. A person who reads what holds the walls: `walls/`, `hands/`, `broker/`.
4. Yes or no to [the limits](budget-proposal.md).
5. A licence, a signature, and a place to download it from.
6. Harder and longer tasks in the benchmark, where a harness can matter at all, by somebody else.
7. The runs that are planned: about $3 with Luna once OpenAI's limit is raised, and up to $100 with Claude models outside.
