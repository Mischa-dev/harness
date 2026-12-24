# Progress

Where the work stands, so it can go on after a break.

Rules for this work: no releases, deploys, real accounts or merges without Mischa's yes. Paid models only through `iq/forward.py`, which stops at the $50 that Mischa allowed for everything together, and keeps $12 of it for the last judgement on sealed sets.

## Done

- The runtime: log, core, walls, tools, sandbox, Code Mode, MCP, workers, host, broker, webhooks, command line, a page for the browser, Telegram, reading web pages.
- Programs: `tiny`, `harness`, `harness-part` (the commands for parts, `harness set`, imports and the reader of web pages), `chat` and `web` (its faces), `telegram`, `webhook`, `broker`, `exam`, and `examples/shop`. A C library, `libharness.so`.
- `make demo`, `make evaluate`, a Nix flake, a pinned install, CI on x86-64 and ARM64.
- One store for all agents, tried with a million. Agents that wait for a model without a thread.
- A new way to choose what an agent sees, and a benchmark of made-up lives for it, `iq/`. `docs/journal.md` has the numbers.
- Parts: new tools, commands, routines and whole loops in JavaScript, Python, TypeScript or Rust, without a rebuild. `docs/parts.md`.
- Seven agents and channels of other kinds on the same interfaces, in `consumers/` and `packs/`: a coder, one that sees one page at a time, a crew, a shop with an agent for every customer, a teammate in Agent Workspace, a mailbox, and the assistant.
- `evals/`: whole tasks, tasks on real libraries, and tasks about keeping promises. `python3 iq/forward.py` shows what real models have cost, of the $50 they may.
- Docs. `docs/evidence.md` says what is established and what isn't.

## Next

1. Four new tests with a small real model: tasks where something goes wrong on the way, six simulated weeks with promises, one agent or a crew for the same money, and two tests of others, PM-Bench and tau2. Each is written down with what would refute it before it is paid for.
2. The same tasks for other harnesses with the same model.
3. Fix what those show, on the open sets. Then once on sealed ones that someone else wrote.
4. The first month of a life: sending everything shows more than looking it up.
5. Try Agent Workspace, Telegram, the mailbox, the calendar and the search for real, with test accounts. That needs accounts from Mischa.
6. What is missed most: the list at the end of [docs/capabilities.md](docs/capabilities.md).

## Good to know

- `tools/gate.py --exact` compares with the fixed baseline, and CI does too. Budgets are raised by hand, with the reason in `docs/size.md`.
- Never trust a green model check without `tools/mutants.py`.
- `final` in `iq/` is the sealed set. Look only at its totals, and never tune on it.
- Raise `MARKS` in `agent/marks.blood` when words, passages or rules are cut or told apart differently.
- Run `make evaluate` on a quiet machine. Times double when something else is building.
- `blood check` misses some errors that `blood test` and `make` find.
- New kinds of event go at the end of the enum, or old logs can't be read. Raise `SHAPE` when the state changes.
- The fault injection in `full/e2e.py` is random. Run it with `CRASH_RUNS=24` after a change to the host, the log or the loop.
