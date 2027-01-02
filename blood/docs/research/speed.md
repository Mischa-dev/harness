# Speed, and what others know about it

Written on 24 December 2026. How each number is known:

- **[read]** I read the source itself: code, README, or a results file.
- **[seen]** Only an excerpt from a search. The page is blocked here (aws.amazon.com, arxiv.org, most blogs), so check it before quoting.
- **[here]** Measured by me on this machine: 4 cores of a 2.1 GHz Xeon, Linux 6.18, 16 GB. Other work was running (load 0.5 to 1.8), so these are rough.
- **[guess]** My arithmetic or judgement.

Almost every speed number below comes from whoever made the thing. I found no independent test of the light agent runtimes.

## 1. AWS Infinity

**It exists.** It is a Rust framework for many agents at once, from Hydro, a project of AWS and UC Berkeley. The code is at [hydro-project/infinity](https://github.com/hydro-project/infinity), not under awslabs. AWS announced it on 23 October 2026 and calls it an early research release ([blog](https://aws.amazon.com/blogs/opensource/introducing-infinity-a-runtime-for-extreme-agent-concurrency/) [seen]). It isn't part of Bedrock AgentCore. Strands is trying it in its Rust SDK ([source](https://techbytes.app/posts/strands-harness-and-harness-sdk-now-support-rust-with-a/) [seen]).

**It can be had.** Apache-2.0. The crates `infinity-agent-core`, `infinity-agent-cli` and `rap-protocol` are on crates.io in versions 0.1.0 and 0.2.0, and the source downloads from codeload.github.com. Both work from this container [here]. All its Rust is about 64,000 lines with tests, the core 17,000. The core's lock file reaches 258 packages, counting test packages and all platforms [here].

**Three parts** ([README](https://raw.githubusercontent.com/hydro-project/infinity/main/README.md) [read]): the runtime, the Reactive Agent Protocol (RAP) for tools, and Infinity Code, a coding agent.

### How it works

From its [architecture page](https://github.com/hydro-project/infinity/blob/main/docs/docs/infinity-runtime/architecture.md) and code [read]:

- **Everything is a message** in one queue: user text, tool results, timers, reports from children.
- **A slice** loads the history, asks the model once, saves, sends off the tool call and ends. Nothing waits. The result starts a new slice.
- **The call is saved before it is sent.** Messages carry an id, so one that arrives twice counts once.
- **One slice at a time for each thread**, many threads side by side. Locally one pool holds the running ones, and an idle one is freed. On AWS it is Lambda, SQS FIFO, DynamoDB and Aurora DSQL.
- **RAP:** one POST with a callback address. The tool says 200 at once and posts the result later, in seconds or days. A call can also stay open and send events. MCP servers work through a bridge.
- **A summary is a row of its own** that says how far it reaches. The log is never rewritten.
- **What can be replaced:** both stores, the model source, tools, the scheduler, and below that the loop itself.

This is close to Blood's own design: a log, one step at a time, nothing held while waiting. Two differences matter:

- **Idle agents keep their whole history in memory.** The benchmark uses in-memory stores. The store of its daemon writes JSON lines to disk with a flush, but it keeps each history it has loaded: I found no code that lets one go ([memory_store.rs](https://github.com/hydro-project/infinity/blob/main/crates/infinity-daemon/src/memory_store.rs) [read]). In Blood it leaves memory.
- **It has no limits on turns, children or money**, according to [someone who studied it](https://github.com/macula-io/martha/issues/15) [read, not checked]. They also report that the callback address isn't checked, and that a file in a checkout can start shell commands.

### Its published numbers

There is one benchmark, [agent_scale.rs](https://github.com/hydro-project/infinity/blob/main/crates/infinity-agent-core/examples/agent_scale.rs) [read]. It measures memory.

**Workload:** each agent does 20 turns. A turn is a user message, an answer of 1.1 KB that calls a tool, a result of 340 bytes, and a second answer of 1.1 KB. The model is a function in the same process that answers at once. One thread, stores in memory, no disk, no HTTP, no summaries. Groups of agents run one after the other. Then `malloc_trim` is called and VmRSS is read.

**Machine:** AMD EPYC 9R14. Its memory, the instance type and the compiler aren't given.

| Version | Result | Source |
| --- | --- | --- |
| First | 50,000 agents, 2,000,000 model calls in 255 s, 7.9 GB, 154 KB each | [changelog](https://github.com/hydro-project/infinity/blob/main/crates/infinity-agent-core/CHANGELOG.md) [read] |
| Later | 80,000 agents, 8.89 GB, 107.4 KB for each more, 8 GB reached at 71,700 | same [read] |
| On the site now | 80,000 agents, 8.41 GB: 105 KB each, or 101.5 for each more | [chart data](https://github.com/hydro-project/infinity/blob/main/docs/src/components/MemoryChart.tsx) [read], division mine |

- **"75,000 agents on a Raspberry Pi" was never run on one.** It is the EPYC line read off at 8 GB.
- **Half of it is text.** The messages alone are about 54 KB for each agent [guess, from the constants in the code]. What the runtime adds is about 50 KB.
- **Speed is only in the first row:** 7,800 calls a second, 128 µs each, without a disk [guess, by division]. Later runs give no time.
- **Not published, as far as I found:** latency, start, binary size, processor use at rest, anything with a disk or a real model.

### Its benchmark on the same machine

`tools/infinity.sh FOLDER` runs Infinity's own benchmark, at commit `f0667f3`, and the same work in Blood: the same words,
10,000 agents with 20 turns each, 400,000 model calls, one thread. Three rounds in turns, on 4 cores of a shared machine.
The range is over the rounds.

| | Infinity, all in memory | Blood, store in memory | Blood, on disk with a flush for each step |
| --- | --- | --- | --- |
| Time | 37.8 to 40.3 s | 36.0 to 36.3 s | 82.1 to 85.9 s |
| For each model call | 96 µs | 90 µs | 207 µs |
| Memory of the process | 1,013 MB | **7 MB** | **7 MB** |
| Stored for each agent | 104 KB, all of it in the process | 159 KB in `/dev/shm` | 159 KB on disk |
| The program | 8.1 MB | 0.7 MB | 0.7 MB |

- **Resting agents take no memory here, and that is the difference.** 10,000 or 1,000,000 of them, the process stays as large.
- **Blood stores half as much again,** and that is worse. 61 KB is the log, 75 the states and 20 the marks for searching. The state has
  the conversation in it once more, and older states stay until half of a file is out of date.
- **As fast in memory, and twice the time with a disk.** Infinity's benchmark has no disk, so that column has no counterpart. In Blood each
  agent is closed after each turn and opened again from the store for the next.
- **Not the same in all things.** Blood checks each call against its rules, plans the budget, and could search all of it afterwards. Infinity
  makes a task for each agent, streams the answer in 14 pieces through its real pipeline and draws random names. Blood gets its answer whole.
- Blood is compiled for size here, as it ships, and Infinity for speed.

## 2. What can be compared fairly here

A 4-core Linux container, a pretend model, numbers taken in turns on the same day. In order of worth:

1. **Infinity's own benchmark, in Blood.** Same 20 turns, same texts, 10,000 agents (their default, about 1 GB for them). Report memory **and disk** for each agent, processor time for each call, and time to wake one. Run theirs on the same machine too, not only their numbers from an EPYC.
   - **Two rows for Blood:** as it is, with a flush, and in memory only. Theirs has no flush, so one row alone would be unfair to someone.
   - **Say what is compared:** they hold 54 KB of text in memory by choice. Blood's 127 bytes don't include the history, which is on disk. "800 times smaller" would be misleading.
   - **Done** on 24 December 2026: see [below](#its-benchmark-on-the-same-machine).
2. **Infinity with a disk.** Its daemon store against Blood: write a turn, kill, start, answer. Needs a small program around their crates.
3. **NullClaw, ZeroClaw, PicoClaw.** Real programs for one person. Measure Pss and RssAnon of the running service, not `--help`. Also processor use at rest, start to first answer, a turn with one tool, bytes of the first request, and flushes.
4. **LangGraph and Strands from PyPI.** One tool step with a pretend model, with their SQLite or file store. A paper gives 4.5 ms to beat (section 3).
5. **OpenClaw, Pi and Letta Code from npm.** Unpacked they are 365, 26 and 35 MB without their dependencies ([openclaw](https://registry.npmjs.org/openclaw/latest), [pi](https://registry.npmjs.org/@earendil-works/pi-coding-agent/latest), [letta-code](https://registry.npmjs.org/@letta-ai/letta-code/latest) [read]). They do far more, so put a table of features beside it.

**Not fair, or not possible here:** Temporal, Restate and DBOS against Blood (servers for many machines, and Blood is one host). Cloudflare, Lambda and AgentCore (hosted). Anything against a number someone else took on other hardware.

**Rules for all of them:** the same model server for everyone, its time taken off. The same durability, or say which differs. Defaults, plus a second run with the settings its makers recommend. Publish the commands. Name what the other one does better.

## 3. Ideas from others, and their numbers

### Durable execution

| System | Worth taking | Numbers, by its makers |
| --- | --- | --- |
| [Restate](https://github.com/restatedev/restate) | A log is the only truth, and a handler that waits is put away. Per-key order like our desks. License BSL | Three steps: median 15 ms at low load. 17,000 requests/s with p90 76 ms ([1.2](https://restate.dev/blog/announcing-restate-1.2) [seen], hardware not seen) |
| Temporal | Steps with timeouts and retries that are declared, not coded. Versions of running work | Finishing one activity on their own server: p50 24, p90 62 ms, May 2024 ([test](https://temporal.io/blog/benchmarking-latency-temporal-cloud-vs-self-hosted-temporal) [seen]) |
| DBOS | A library in your process and not a server: a step is one write | About 1 ms a step ([Supabase](https://supabase.com/blog/durable-workflows-in-postgres-dbos) [seen]). 43,000 empty workflows/s on one Postgres server ([test](https://dbos.dev/blog/benchmarking-workflow-execution-scalability-on-postgres) [seen]) |
| Inngest | Go on at once and save in the background, for steps that may be repeated | "50 to 90% shorter", own use, no method ([post](https://www.inngest.com/blog/introducing-checkpointing) [seen]) |

Blood already is what DBOS argues for. What it lacks from this list is the first idea of Temporal: retries and deadlines for a tool, stated by the tool.

### Actors

- **Orleans** ([README](https://raw.githubusercontent.com/dotnet/orleans/main/README.md) [read]): an actor always exists, and is loaded when someone calls it. Nobody creates or ends one. In its paper 25 servers took about 130,000 heartbeats a second with a million actors, and the rate hardly changed from 2,000 to 2 million ([translation](https://shinesmile.gitbooks.io/orleans-msr-tr-2014-41-zh_cn/content/chapter-5.html) [seen]). **Take:** publish that curve, the same rate at any population.
- **Cloudflare Agents** ([README](https://raw.githubusercontent.com/cloudflare/agents/main/README.md) [read]): each agent has its own state, timers and SQLite, and sleeps when idle. **Take:** its small public face: state, methods, schedule, wake. And the *output gate*: go on after a write, but let nothing out before the write is safe ([blog](https://blog.cloudflare.com/sqlite-in-durable-objects) [seen]). Blood could overlap a flush with the next model request that way, if the request may be repeated. Its [limits](https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/docs/durable-objects/platform/limits.mdx) are 10 GB and by default 30 s of processor time a request [read].

### Runtimes that say they are light

| | Language, license | What they say | What it is worth |
| --- | --- | --- | --- |
| [NullClaw](https://raw.githubusercontent.com/nullclaw/nullclaw/main/README.md) | Zig, MIT | 678 KB, about 1 MB, start under 2 ms on Apple silicon [read] | Measured with `/usr/bin/time -l` on `--help` and `status`, on a Mac. Not an agent at work. A fault once made its idle service use a whole core ([851](https://github.com/nullclaw/nullclaw/issues/851) [read]) |
| [ZeroClaw](https://raw.githubusercontent.com/zeroclaw-labs/zeroclaw/master/README.md) | Rust, MIT or Apache-2.0 | No numbers in the README now [read] | Others repeat "8.8 MB, under 5 MB". zeroclaw.net isn't the official site ([warning](https://github.com/creke/zeroclaw) [seen]) |
| [PicoClaw](https://raw.githubusercontent.com/sipeed/picoclaw/main/README.md) | Go, MIT | Under 10 MB, start under 1 s at 0.6 GHz [read] | The same page says that new builds may use 10 to 20 MB |
| [OpenFang](https://raw.githubusercontent.com/RightNow-AI/openfang/main/README.md) | Rust, MIT | 32 MB, 40 MB idle, start 180 ms [read] | "Measured, not marketed", but gathered from documents, with no machine named. **Take:** tools in WASM with a limit on work |
| [Goose](https://raw.githubusercontent.com/aaif-goose/goose/main/README.md) | Rust, Apache-2.0 | No numbers [read] | **Take:** its new kit has a state machine that decides from the saved conversation, and storage is yours. It is in alpha. Also one binary behind any app over ACP |

All five exist. `tiny` at 743 KB is about NullClaw's size, and NullClaw does much more. "Smallest" is not ours to claim. "Many agents, durable, nothing at rest" may be.

### What a framework costs

- [Held While Waiting](https://arxiv.org/abs/2611.26480) (November 2026 [seen]): on AgentCore a step of LangGraph or Strands costs about 4.5 ms outside the model client. In LangGraph it grows by 0.25 ms for every 1,000 tokens of conversation. Only 0.2 to 1.5% of a step is computing. A conversation lasts 33 s, and its machine is held 15 minutes longer. **Take:** plot our own cost against the length of the conversation. It should be flat.
- [AgentCgroup](https://arxiv.org/abs/2602.09345) [seen]: a Node coding agent holds about 185 MB, and memory limits how many fit on a machine.

### Memory

- **Letta** began as MemGPT and is now [letta-code](https://github.com/letta-ai/letta-code). **Take:** memory as files with a history, and a pass in quiet times that tidies it ([post](https://www.letta.com/blog/context-repositories) [seen]). A plain agent with search over files got 74.0% on LoCoMo with GPT-4o mini, against 68.5% that Mem0 gave for itself then ([post](https://www.letta.com/blog/benchmarking-ai-agent-memory) [seen]). So good search and a model that looks twice go far.
- **Mem0** claims 92.5 on LoCoMo and 94.4 on LongMemEval with about 6,900 tokens and 1 s a question ([README](https://raw.githubusercontent.com/mem0ai/mem0/main/README.md) [read]; own test, method not checked). **Take:** always print tokens beside accuracy.
- **LangGraph** ([README](https://raw.githubusercontent.com/langchain-ai/langgraph/main/README.md) [read]) saves the state after each step. **Take:** going back to a step and branching from there. Blood's log makes that nearly free.

## 4. How to let others extend a small native host

Costs on this machine, release builds, p50 [here]:

| Way | Start | One call there and back | Memory | Adds to a binary |
| --- | --- | --- | --- | --- |
| Shared library, C ABI | 20 µs to load | 3.4 ns | almost none | nothing |
| wasm3 | 15 µs | 42 to 69 ns in, 12 to 16 out | 161 KB, 64 of it the module's own page | 193 KB |
| Lua 5.4.7 | 40 to 66 µs | 26 in, 21 to 26 out | 25 KB | 205 KB |
| QuickJS-ng 0.10 | 190 µs | 18 in, 68 out | 94 KB | 652 KB |
| Pipes, 200 bytes | see below | 22 µs, or 3.4 on one core | the other program's | nothing |
| Unix socket, 200 bytes | | 23 µs, or 5.5 on one core | | nothing |
| Local TCP, 200 bytes | | 29 µs, or 8.3 on one core | | nothing |

- **Starting a program that does nothing and waiting for its end:** 0.9 ms static C, 1.1 dynamic, 10.6 Python without site packages, 27 Node.
- The engine row "adds" is an `-Os` program with the engine minus one without. The calls add 1 to a number. JSON isn't included for pipes and sockets. 4 KB instead of 200 bytes changes them by at most a few µs.
- **The numbers for wasm3, Lua and QuickJS are from tiny scripts of my own.** They say what a boundary costs, not how fast real code runs in them.

From others:

- **Wasmtime:** the C library is 19 MB as built, about 700 KB with everything taken out, and a further minimal build 400 KB ([docs](https://raw.githubusercontent.com/bytecodealliance/wasmtime/main/docs/examples-minimal.md) [read]). The smallest can't compile, so modules must be compiled before. A new instance takes about 5 µs, with a prepared memory image, not from cold ([1.0 post](https://bytecodealliance.org/articles/wasmtime-1-0-fast-safe-and-production-ready) [seen]).
- **WAMR:** 59 KB for the fast interpreter and 29 KB for code compiled before, on a Cortex-M4 ([README](https://raw.githubusercontent.com/bytecodealliance/wasm-micro-runtime/main/README.md) [read]). Larger on x86, not measured.
- **wasm3:** 4 to 12 times slower than compiled code in its own old test ([2019-2020](https://raw.githubusercontent.com/wasm3/wasm3/main/docs/Performance.md) [read]). It is in minimal maintenance ([README](https://raw.githubusercontent.com/wasm3/wasm3/main/README.md) [read]), a bad basis for untrusted code.
- **MCP over stdio:** 21 ms a call with Python's FastMCP, and 57 over HTTP ([test](https://theshoal.github.io/shoal-cli/transport-spike) [seen]). Other tests disagree, one even on the order. The pipe is 0.02 of those 21, so the rest is the library.

**When each is right:**

1. **A program with JSON lines on stdio: the default.** Any language, crashes stay outside, the sandbox we have fits, and it can be killed. 22 µs is nothing beside a model that takes a second. Start it at first use, end it after some idle time, so nothing stays up.
2. **MCP** for tools that already exist. Same pipes, more talk. Not for hooks that run at every step.
3. **Unix socket** for something that lives longer than us, or serves many hosts.
4. **C ABI, or a Blood package** for trusted parts that are asked constantly: a store, a ranking, a context strategy. A fault there takes the host down.
5. **WASM** when strangers' code must run at every step without a process. Nobody needs that yet. If so: WAMR or Wasmtime with modules compiled before, behind a program of its own, so the core doesn't grow.
6. **Lua or QuickJS:** no. Code Mode already is a small interpreter that can only reach the tools, and a script takes 58 µs ([experiments](../experiments.md)).

**So:** one small protocol of lines (hello, tools, call, result, event, stop), with the same messages for a program, a socket and a C function. Take from RAP that a result may come much later and that a call can stay open and send events. Don't take the callback address: a line on a connection we opened can't be pointed elsewhere.

## 5. Testing how good the agent is

Prices for GPT-6 Luna: $0.10 for a million tokens in, $0.01 cached, $0.50 out ([one of several](https://www.eesel.ai/blog/gpt-6-luna-pricing) [seen]). Costs below are mine, without any cache, so high rather than low. The first two token counts come from result files in the tau2 repository with GPT-4.1 models [here], and Luna may use more or fewer steps.

| Suite | Size, license | Check | Network beside the model | Cost |
| --- | --- | --- | --- | --- |
| **tau2 telecom, alone** ([v1.0.1](https://github.com/sierra-research/tau2-bench/tree/v1.0.1)) | 20 small, 40 test, 114 base. MIT | Code only: the state at the end. No pretend user, no judge | none | 140,000 tokens in and 16 calls a task: $0.28, $0.57, $1.61 |
| **tau2 airline** (same) | 50. MIT | Code: database, and words that must be said. Needs a model as user | none | 59,000 in and 7,400 for the user: $0.36 a run |
| tau2 retail (same) | 114. MIT | 112 of them also ask a model to judge | none | about $0.90, without the judge |
| **LoCoMo, only search** ([data](https://github.com/snap-research/locomo)) | 10 lives, 1,986 questions. CC BY-NC | Did it bring the marked lines? | none | nothing |
| LoCoMo, answers | same | Word overlap, by code. Most others use a model as judge | none | $1.59 at 8,000 tokens each |
| LongMemEval S ([repo](https://github.com/xiaowu0162/LongMemEval)) | 500, about 115,000 tokens each. MIT | Search by code, answers by a judge | data is on Hugging Face | search nothing. Answers $0.40 at 8,000 tokens, $5.75 with everything in sight, plus the judge |
| AppWorld ([repo](https://github.com/StonyBrookNLP/appworld)) | 750 tasks ([paper](https://arxiv.org/abs/2407.18901) [seen]). Apache-2.0, parts under another license | Code: the databases at the end. Has an MCP server | data is a separate download | unknown, long tasks. Try 5 first |
| Aider polyglot ([repo](https://github.com/Aider-AI/polyglot-benchmark)) | 225, 34 in Python. Licenses of Exercism | Unit tests | compilers for the other five | not known |
| BFCL v4 ([bfcl-eval](https://pypi.org/project/bfcl-eval/)) | about 5,500, 800 with many turns. Apache-2.0 | Code | only its web part, 100 | not worked out. Mostly tests the model, not us |
| Gaia2-mini ([docs](https://github.com/facebookresearch/meta-agents-research-environments/blob/main/docs/user_guide/gaia2_evaluation.rst)) | 160 of 800, time passes in a simulation. Code MIT, data CC BY ([seen](https://huggingface.co/blog/gaia2)) | Its own judge, partly a model? Not checked | data is on Hugging Face | unknown |
| Terminal-Bench ([repo](https://github.com/laude-institute/terminal-bench)) | 241, core 80. Apache-2.0 | Tests in Docker | **yes:** 239 of 241 fetch packages when they are checked | too much |
| SWE-bench Lite, Verified ([README](https://github.com/SWE-bench/SWE-bench)) | Verified 500. MIT | Tests in Docker | images, 120 GB of free disk advised | too much |

License, count and check are [read] unless marked. I ran none of them.

**For about $3 with a cheap model:** tau2 telecom alone, 40 tasks, twice ($1.13). Airline, 50 tasks, twice ($0.73). That leaves about $1 for LoCoMo answers on a fixed sample of 1,000 questions ($0.80). Search on LoCoMo is free and can run at every change.

**To be honest with them:**

- **Same model, two harnesses.** Run tau2's own simple agent beside ours. The difference is ours, the score mostly the model's.
- **Small runs prove little.** With 80 results near 50%, the 95% range is about 11 points each way, and more if tasks repeat. Good for finding failures, not for ranking.
- tau2 is Python and hands out its tools itself. We need a thin bridge, as one of the programs in section 4. That is a good first test of the protocol.
- Use v1.0.1. Version 2.0 changed tasks and judges, and its scores can't be compared with the old ones ([README](https://raw.githubusercontent.com/sierra-research/tau2-bench/main/README.md) [read]).
- LoCoMo may not be used commercially. Don't put it in the repository. It is also old and public, so models may know it.
- None of these tests what Blood is for: years, reminders, being killed. Our own exam stays the main one.

## 6. What I would take, in order

1. **Infinity's benchmark as a permanent test**, with memory, disk and processor time side by side.
2. **One line protocol for extensions**, with late results and streams of events. Programs first.
3. **Cost of a turn against length of conversation**, and wake time against population, as curves in the report.
4. **tau2 telecom alone** as the outside test of quality, against tau2's own agent.
5. **Search on LoCoMo** as a free check of what the agent gets to see.
6. **Retries and deadlines stated by the tool**, and kept by `next`.
7. **Branch from any point of a log**, for repeating a failure with another model or prompt.
8. **Flush while the next request is on its way**, with nothing let out before it is safe. The aim of 250 µs a turn was missed partly because of four writes. Only for requests that may be repeated, and only if measured to help.

## Still open

- The AWS post and the papers weren't read in full. The post has a part on open questions that I couldn't see.
- Infinity wasn't built or run. Neither were the light runtimes.
- WAMR and Wasmtime weren't measured here.
