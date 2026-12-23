# Progress

Where the work stands, so it can go on after a break.

Rules for this work: no releases, deploys, real accounts, paid models or merges without Mischa's yes.

## Done

- The runtime: log, core, walls, tools, sandbox, Code Mode, MCP, Agent Workspace, workers, host, broker, webhooks, command line.
- Programs: `tiny`, `harness`, `broker`, `hook`, `exam`, and `examples/shop`.
- `make demo`, `make evaluate`, a Nix flake, a pinned install, CI on x86-64 and ARM64.
- Docs. `docs/evidence.md` says what is established and what isn't.

## Next

1. Try it with a real model, in the Lab. The exam can do that with `--broker` and `--model`, and it needs a budget from Mischa.
2. Try Agent Workspace against the real service, with a test account.
3. Limits on memory and processes in the sandbox.
4. Git worktrees for workers, so work on code can move here from the Rust runtime.
5. A graphical interface, if anyone misses one. The socket has everything it needs.

## Good to know

- Never trust a green model check without `tools/mutants.py`.
- Run `make evaluate` on a quiet machine. Times double when something else is building.
- `blood check` misses some errors that `blood test` and `make` find.
- New kinds of event go at the end of the enum, or old logs can't be read. Raise `SHAPE` when the state changes.
- The fault injection in `full/e2e.py` is random. Run it with `CRASH_RUNS=24` after a change to the host, the log or the loop.
