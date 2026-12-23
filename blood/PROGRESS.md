# Progress

Where the work stands, so it can go on after a break.

Rules for this work: no releases, deploys, real accounts, paid models or merges without Mischa's yes.

## Done

- The runtime: log, core, walls, tools, sandbox, Code Mode, MCP, Agent Workspace, workers, host, broker, webhooks, command line, a page for the browser, Telegram, reading web pages.
- Programs: `tiny`, `harness`, `broker`, `hook`, `page`, `exam`, and `examples/shop`. A C library, `libharness.so`.
- `make demo`, `make evaluate`, a Nix flake, a pinned install, CI on x86-64 and ARM64.
- Docs. `docs/evidence.md` says what is established and what isn't.

## Next

1. Try it with a real model, in the Lab. The exam can do that with `--broker` and `--model`, and it needs a budget from Mischa.
2. Try Agent Workspace and Telegram for real, with test accounts.
3. What is missed most: the list at the end of [docs/capabilities.md](docs/capabilities.md).

## Good to know

- Never trust a green model check without `tools/mutants.py`.
- Run `make evaluate` on a quiet machine. Times double when something else is building.
- `blood check` misses some errors that `blood test` and `make` find.
- New kinds of event go at the end of the enum, or old logs can't be read. Raise `SHAPE` when the state changes.
- The fault injection in `full/e2e.py` is random. Run it with `CRASH_RUNS=24` after a change to the host, the log or the loop.
