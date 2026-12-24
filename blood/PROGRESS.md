# Progress

Where the work stands, so it can go on after a break.

Rules for this work: no releases, deploys, real accounts, paid models or merges without Mischa's yes.

## Done

- The runtime: log, core, walls, tools, sandbox, Code Mode, MCP, Agent Workspace, workers, host, broker, webhooks, command line, a page for the browser, Telegram, reading web pages.
- Programs: `tiny`, `harness` (with `harness hook` and `harness page` in it), `chat` and `web` (its faces), `broker`, `exam`, and `examples/shop`. A C library, `libharness.so`.
- `make demo`, `make evaluate`, a Nix flake, a pinned install, CI on x86-64 and ARM64.
- One store for all agents, tried with a million. Agents that wait for a model without a thread.
- A new way to choose what an agent sees, and a benchmark of made-up lives for it, `iq/`. `docs/journal.md` has the numbers.
- Parts: new tools, commands, routines and whole loops in JavaScript, Python, TypeScript or Rust, without a rebuild. `docs/parts.md`.
- Four agents of other kinds on the same interfaces, in `consumers/`: a coder, one that sees one page at a time, a crew, and a shop with an agent for every customer.
- `evals/`: whole tasks, tasks on real libraries, and tasks about keeping promises. $3.50 of the $10 for real models is spent.
- Docs. `docs/evidence.md` says what is established and what isn't.

## Next

1. Get `tiny`, the library and `harness` back within their size budgets, which they are 1 to 2% past. Then run `tools/gate.py --exact` in CI.
2. Merge `lab/senses`: files and pictures in and out, channels, Telegram as a program of its own.
3. The two consumers that are missing: a teammate in Agent Workspace and the full assistant. After that the connection to Agent Workspace leaves `harness`.
4. Try the crew with a real model. Old promises are still forgotten in 5 of 24, see the journal.
5. The exam with a real model, in the Lab. It needs a budget from Mischa. `iq/bench.py minds --web` stops at a limit, and all 810 answers of the last run cost $1.04.
6. The first month of a life: sending everything shows more than looking it up. Learn from the open sets, and write a new sealed one.
7. Try Agent Workspace and Telegram for real, with test accounts.
8. What is missed most: the list at the end of [docs/capabilities.md](docs/capabilities.md).

## Good to know

- Never trust a green model check without `tools/mutants.py`.
- `final` in `iq/` is the sealed set. Look only at its totals, and never tune on it.
- Raise `MARKS` in `agent/marks.blood` when words, passages or rules are cut or told apart differently.
- Run `make evaluate` on a quiet machine. Times double when something else is building.
- `blood check` misses some errors that `blood test` and `make` find.
- New kinds of event go at the end of the enum, or old logs can't be read. Raise `SHAPE` when the state changes.
- The fault injection in `full/e2e.py` is random. Run it with `CRASH_RUNS=24` after a change to the host, the log or the loop.
