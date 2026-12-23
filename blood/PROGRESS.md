# Progress

Where the work stands, so it can go on after a break.

Rules for this work: no releases, deploys, real accounts, paid models or merges without Mischa's yes.

## Done

- The runtime: log, core, walls, tools, sandbox, Code Mode, MCP, Agent Workspace, workers, host, broker, webhooks, command line, a page for the browser, Telegram, reading web pages.
- Programs: `tiny`, `harness` (with `harness hook` and `harness page` in it), `broker`, `exam`, and `examples/shop`. A C library, `libharness.so`.
- `make demo`, `make evaluate`, a Nix flake, a pinned install, CI on x86-64 and ARM64.
- One store for all agents, tried with a million. Agents that wait for a model without a thread.
- A new way to choose what an agent sees, and a benchmark of made-up lives for it, `iq/`. `docs/journal.md` has the numbers.
- Docs. `docs/evidence.md` says what is established and what isn't.

## Next

1. Try it with a large model, in the Lab. So far only a small one on this machine has answered. `iq/bench.py minds` and the exam can do that, and `python3 iq/bench.py estimate` says what it costs. It needs a budget from Mischa.
2. The first month of a life: sending everything shows more than looking it up. Learn from the open sets, and write a new sealed one.
3. Try Agent Workspace and Telegram for real, with test accounts.
4. What is missed most: the list at the end of [docs/capabilities.md](docs/capabilities.md).

## Good to know

- Never trust a green model check without `tools/mutants.py`.
- `final` in `iq/` is the sealed set. Look only at its totals, and never tune on it.
- Raise `MARKS` in `agent/marks.blood` when words, passages or rules are cut or told apart differently.
- Run `make evaluate` on a quiet machine. Times double when something else is building.
- `blood check` misses some errors that `blood test` and `make` find.
- New kinds of event go at the end of the enum, or old logs can't be read. Raise `SHAPE` when the state changes.
- The fault injection in `full/e2e.py` is random. Run it with `CRASH_RUNS=24` after a change to the host, the log or the loop.
