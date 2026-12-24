# How far it can be trusted

Three kinds of statement are kept apart here: what the compiler or a search over all cases establishes, what tests have shown, and what is only assumed.

`make evaluate` runs everything below that can be run.

## Established

By the compiler, for every program that builds:

- `core`, `script` and `wire` can't open a file, reach the network or read the clock. Neither can a script that a model wrote.
- A tool can't be run without passing the walls. `Toolbox.run` takes a `Cleared` call, and only `Gate.clear` can make one.

This relies on Blood's compiler, whose own authors list known gaps in its ownership checker.

By model checking, up to a bound: every order of messages, replies, answers, crashes, stops and lapses of time, 8 steps deep from 9 starting points. That is 457,660 states and 709,827 steps through the real `apply`, `next` and `recover`. In all of them:

- no call runs twice, whatever crashes when
- spending never passes the daily limit, with money set aside before each call
- every call gets exactly one result before the model speaks again
- the model with tools never sees unread outside words
- a yes leads to its call, or lapses
- nobody who waits for an answer is forgotten, the owner least of all
- the agent never goes quiet with work left

This is a bound and not a proof. Something that needs nine steps would be missed.

## Tested

- **The tests notice.** The core, the store, the lookup and the host are broken on purpose in 115 ways, and the tests catch all of them. The first version of the model passed while an approved call could never run. Only these breakages showed it.
- **The store.** Cut at every byte of a write, it loses only that write. With any bit flipped before the last write, it refuses to open instead of skipping. A disk that fails is noticed at once, and nothing after that counts as kept. Eight threads write into one store with a new history file every few frames, and every life comes back whole.
- **Looking things up.** The quick way finds exactly what reading everything finds: compared over random lives at every stage, sorted and not, with things wiped, and with marks that are damaged, missing, cut short, or left by someone who had the name before.
- **A million agents.** They were really made, on one disk and in one host, and then woken, flooded, killed and cleaned up. After a kill, 200 picked at random still knew what only they had been told. The host was a test host with a pretend model inside it and no broker. Kills were of the program, not the machine. [All results](scale-1000000.json).
- **What an agent sees.** 270 questions about made-up lives of a day to three years, whose answers are known. On the sealed set, the words that answer were in the first request for 59 of 81 questions, at 9 KB each. The version this work began with had 44, at 184 KB and without the summary that a model would have written for it. Over whole lives that difference isn't certain: -8 to +44 points. It loses in the first month and wins after it. This says what a model could use, and not what it does with it.
- **Kills.** A host is killed at random moments while bills are paid through an MCP server, 144 rounds in the last long run. No bill was paid twice and no message was lost.
- **Walls.** 250,000 random effects gave the same verdict as the Rust walls, apart from the places where Blood is stricter on purpose.
- **Code Mode.** 252 chosen and 60,000 random scripts gave the same results as Node.
- **Sandbox.** Tests check for credentials, network, other processes, open files, links that move between check and use, and renamed folders. For git, they try to read credentials from diffs, old commits and by the hash of a file, to commit protected files, and to change git's settings and hooks from inside.
- **Broker.** 74 tests: keys that leak into errors, logs or redirects, bad certificates, slow and broken providers, smuggled headers.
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
- **One hosted model has been used, a cheap one.** GPT-6 Luna answered 90 questions about made-up lives, three times each: 81% right with this harness's way of choosing what it sees, 75% with the version at the start for ten times the money (without the summaries it would write in long lives), 72% with tern's. Only the last difference has a range without zero ([journal](journal.md#18-a-model-people-would-use)). A small local one got 40% and 31% of 45 questions. No top model has been tried, and none with thinking turned on. Questions with an answer to check aren't days of real work.
