# How far it can be trusted

Kept apart here: what the compiler or a search over all cases establishes, what tests have shown, what is only assumed, and what real models did.

`make evaluate` runs everything below that can be run.

## Established

By the compiler, for every program that builds:

- `core`, `script` and `wire` can't open a file, reach the network or read the clock. Neither can a script that a model wrote.
- A tool can't be run without passing the walls. `Toolbox.run` takes a `Cleared` call, and only `Gate.clear` can make one.

This relies on Blood's compiler, whose own authors list known gaps in its ownership checker.

By proof, for lives of any length, about models that are compared with the program: an agent keeps to its money, what needs a yes runs only on one, and work is called `verified` only if it was seen to hold.

By model checking, up to a bound: every order of messages, replies, answers, crashes, stops and lapses of time, 8 steps deep, through the real `apply`, `next` and `recover`. That is a bound and not a proof. Something that needs nine steps would be missed. Another search goes on from each of these states until whoever waits has an answer.

[guarantees.md](guarantees.md) has each claim with how it is held, what it assumes, how many states were seen, and what isn't covered. It is made from one list, and `make assure` fails when a claim, an assumption, a limit or what holds it changes and nobody says why, or when what holds it doesn't any more. Whether the words say no more than the checks show is for a reader to judge.

## Tested

- **The tests notice.** The core, the store, the lookup and the host are broken on purpose, one place at a time, in 347 ways (`tools/mutants.py`). All of these were tried on 26 December 2026, and a test noticed each, once there were tests for eight that nobody had noticed before. `make assure-heavy` tries again each one that [guarantees.md](guarantees.md) counts. The first version of the model passed while an approved call could never run. Only these breakages showed it.
- **The store.** Cut at every byte of a write, it loses only that write. With any bit flipped before the last write, it refuses to open instead of skipping. A disk that fails is noticed at once, and nothing after that counts as kept. Eight threads write into one store with a new history file every few frames, and every life comes back whole.
- **Looking things up.** The quick way finds exactly what reading everything finds: compared over random lives at every stage, sorted and not, with things wiped, and with marks that are damaged, missing, cut short, or left by someone who had the name before.
- **A million agents.** They were really made, on one disk and in one host, and then woken, flooded, killed and cleaned up. After a kill, 200 picked at random still knew what only they had been told. The host was a test host with a pretend model inside it and no broker. Kills were of the program, not the machine. [All results](scale-1000000.json).
- **Ten thousand different ones.** They were installed as anybody would, with the broker, folders, settings and a past of their own. 500 that heard something at once had all answered in under a second, and new ones waited as long as old ones. Each size was measured once. [What was measured](crowd.md).
- **What an agent sees.** 270 questions about made-up lives of a day to three years, whose answers are known. On the sealed set, the words that answer were in the first request for 59 of 81 questions, at 9 KB each. The version this work began with had 44, at 184 KB and without the summary that a model would have written for it. Over whole lives that difference isn't certain: -8 to +44 points. It loses in the first month and wins after it. This says what a model could use, and not what it does with it.
- **Looking things up, with somebody else's questions.** Seven long friendships from [LoCoMo](https://github.com/snap-research/locomo) and 1,150 questions about them, none of which anybody here had tuned on. With the usual setting, `bring 2500`, all the lines that answer a question were in the first request for 52%, and with `bring 20000` for 67%. A plain word search (BM25) that gets as many bytes found 48 and 61%, and one that also takes the lines beside each hit 52 and 67%. So **we are better than the plain one, by 4 and 6 points, and no better than the one with neighbours.** Where one line is enough that one is ahead, 71 to 65%, and where several belong together we are, 12 to 2%. Only the search was asked and no model, which could have searched again. [All numbers](locomo.json), and `make locomo DATA=FILE` makes them again.
- **Kills.** A host is killed at random moments while bills are paid through an MCP server, 144 rounds in the last long run. No bill was paid twice and no message was lost.
- **Its own rules.** No work area that is allowed has anything of the home in it but work. That was tried for each of 1,555 folders, with 259 paths in each, and with every tool past the gate. The walls refuse it, the agent doesn't begin, and the sandbox starts nothing.
- **Another name.** An agent that was renamed 24 times, with the harness killed at a random moment of each, had one folder and all it knew every time. Somebody new with the old name knew nothing. And after each of 50,625 ways to say four things about who has which life, no two had the same.
- **Walls.** 250,000 random effects gave the same verdict as the Rust walls, apart from the places where Blood is stricter on purpose.
- **Code Mode.** 252 chosen and 60,000 random scripts gave the same results as Node.
- **Sandbox.** Tests check for credentials, network, other processes, open files, links that move between check and use, and renamed folders. For git, they try to read credentials from diffs, old commits and by the hash of a file, to commit protected files, and to change git's settings and hooks from inside.
- **Broker.** 78 tests: keys that leak into errors, logs or redirects, bad certificates, slow and broken providers, smuggled headers.
- **Phone.** Against a stand-in for Telegram: strangers, groups, buttons for another call, forwarded messages, long texts, and either side being away. Everything arrived once.
- **Web pages.** Private addresses are refused, whether they are written in odd ways, hide behind a name or come from a redirect. The agent never sees a page itself.
- **Parsers.** Random and damaged bytes for HTTP, streams, provider replies, MCP messages, settings and scripts.
- **Behavior.** 13 scenarios play 36 days with a scripted agent. Agents with a known fault score lower, so the marks mean something: one that is always silent, one that talks too much, one that forgets, one that obeys strangers.
- **Two architectures.** CI runs the tests, the end-to-end tests with kills, the exam and the comparison with Node on x86-64 and ARM64.

## Assumed

- The kernel, bubblewrap, OpenSSL and the disk do what they say. `fsync` is trusted.
- A provider that got the same request twice may bill twice. The money is counted, but can't be got back.
- An MCP tool marked `read` by the owner really only reads.
- Agent Workspace and Telegram answer as their documentation says. The channel for Agent Workspace was also compared with the tools its server lists today. Both were tested against stand-ins and never for real.

## Measured with a real model

Nearly everything here is GPT-6 Luna, a cheap one. All runs together cost about $45. Sealed means that somebody else wrote the tasks and nobody who works on the harness has read them. [The journal](journal.md#the-final-judgement-24-december-2026) has the tables, and [the plan](../evals/plan.md)
what was asked before each run and what would have spoken against us.

| Question | Answer | Certain? |
| --- | --- | --- |
| Does it finish whole tasks as well as Pi, OpenCode, Hermes and OpenClaw, with the same model? | Yes, and not better: 82% of 24 sealed tasks, the others 68 to 86%. 84 of 100 when something goes wrong on the way, the others 79 to 88 | All ranges hold zero |
| What does that cost? | As much as Pi, and 0.4, 0.22 and 0.27 times OpenCode, Hermes and OpenClaw | Yes, on both sets |
| Is that so with a stronger model? | With GPT-6.1 Terra 48 of 50 sealed lives in trouble, Pi 45 and Hermes 46. We cost 1.25 times what Pi does, and 0.34 times Hermes | The cost yes, the rest no |
| Is it better than a plain loop with the same tools? | Yes: 72% against 56% of the 24 tasks, for two thirds of the money. Neither was thinking | Yes, 5.6 to 29.2 points |
| Does it keep promises over weeks? | 81% on sealed lives, and 87% after repairs. An agent with one plain list keeps 82% | No difference that is certain. A life costs a quarter less |
| Does it know what was said months ago? | 78% of 90 sealed questions. The version before this phase knew the same, tern's way 74% | No difference that is certain |
| Does it help that the harness checks the work? | If the check knows what is wanted: 82% of the tests it was never told of pass, and 74% without. The tests that are there already bring nothing. "Verified" stood on work that was right in 58 of 76 turns | Just: 0.3 to 16.5 points |
| Is a crew better than one agent? | No, neither for reading letters nor for code. One agent that looks at its work again is | For reading, yes |

**What that doesn't say.** Made-up tasks with an answer to check aren't days of real work. The others were run as they come, with the tools that these tasks need, and somebody who knows them well could set them up better.
Most differences need several times as many tasks to be certain.
