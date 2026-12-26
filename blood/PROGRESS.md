# Progress

Where the work stands, so it can go on after a break.

Rules for this work: no releases, deploys, real accounts or merges without Mischa's yes. Paid models only through `iq/forward.py`, which stops at the $50 that Mischa allowed for everything together, and keeps $12 of it for the last judgement on sealed sets.

## Done

- The runtime: log, core, walls, tools, sandbox, Code Mode, MCP, workers, host, broker, webhooks, command line, a page for the browser, Telegram, reading web pages.
- Programs: `tiny`, `harness`, `harness-part` (the commands for parts, `harness set`, packs and the reader of web pages), `harness-keep` (what is typed about a whole home: backups, the service, reminders, copies, imports and removing), `chat` and `web` (its faces), `telegram`, `webhook`, `broker`, `exam`, and `examples/shop`. A C library, `libharness.so`.
- `make demo`, `make evaluate`, a Nix flake, a pinned install, CI on x86-64 and ARM64.
- One store for all agents, tried with a million. Agents that wait for a model without a thread.
- A new way to choose what an agent sees, and a benchmark of made-up lives for it, `iq/`. `docs/journal.md` has the numbers.
- Parts: new tools, commands, routines and whole loops in JavaScript, Python, TypeScript or Rust, without a rebuild. `docs/parts.md`.
- Seven agents and channels of other kinds on the same interfaces, in `consumers/` and `packs/`: a coder, one that sees one page at a time, a crew, a shop with an agent for every customer, a teammate in Agent Workspace, a mailbox, and the assistant.
- `evals/` and `weeks/`: whole tasks, tasks that go wrong on the way, tasks on real libraries, six simulated weeks of promises, and the same for Pi, OpenCode, Hermes and OpenClaw. `python3 iq/forward.py` shows what real models have cost, of the $50 they may.
- Docs. `docs/evidence.md` says what is established and what isn't.

## Next, most important first

| | Why it is still open |
| --- | --- |
| Try Agent Workspace, Telegram, GitHub, the mailbox, the calendar and the search for real | Needs test accounts from Mischa. All are tested against stand-ins |
| The first month of a life: sending everything shows more than looking it up (38 of 42 answers in sight, and 29) | `keep` gives it back for four times the bytes. A better answer would send more at first by itself |
| Fewer requests for each step: seven and more when the model looks at one thing at a time | A sentence in the prompt saved 7% and made another test worse, so it went out again |
| The same message to somebody twice, in other words | Only the exact same order is held back. Telling apart "again" from "still" needs a judgement about meaning |
| A turn waits for the disk three times, and keeps 2.5 KB of what was looked up | On a disk that needs 10 ms that is 33 ms, still little beside a model. Fewer waits would touch the promise that nothing confirmed is lost |
| A harness at rest doesn't notice that the clock was set forward, or that the machine slept | A timer on the wall clock (`timerfd`) would, for about 1 KB. `harness` has 0.5 KB left in its budget |
| More tasks, so that a difference of 5 points can be told from chance | Money: about five times as many |
| What is missed most in [docs/capabilities.md](docs/capabilities.md): a browser that signs in, voice, reading one's own mail | Each is a part that anyone can write |

## Good to know

- `tools/gate.py --exact` compares with the fixed baseline, and CI does too. Budgets are raised by hand, with the reason in `docs/size.md`.
- Never trust a green model check without `tools/mutants.py`.
- Sealed are `final` and `second_final` in `iq/`, `final` and `storm-final` in `evals/`, and `--worlds final` in `weeks/`. Look only at totals, never open them, and never tune on them.
- Raise `MARKS` in `agent/marks.blood` when words, passages or rules are cut or told apart differently.
- Run `make evaluate` on a quiet machine. Times double when something else is building.
- `blood check` misses some errors that `blood test` and `make` find.
- New kinds of event go at the end of the enum, or old logs can't be read. Raise `SHAPE` when the state changes.
- The fault injection in `full/e2e.py` is random. Run it with `CRASH_RUNS=24` after a change to the host, the log or the loop.
