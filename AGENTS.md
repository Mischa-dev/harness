# Repository guidance

This repository is the teammate runtime: the always-on mind for model-agnostic agents that work as teammates in Agent Workspace and are deployed by Agent OS. The prompts in `prompts/` are product code.

`ARCHITECTURE.md` describes the target design. Parts of it aren't built yet, so check the code for what exists. `PLAN.md` has the decisions, milestones and the exam; its checkboxes aren't kept up to date. Open the relevant section when a task touches the design.

Work is tracked in the runtime's Agent Workspace project. Claim the task you're working on, and when it lands, move it forward and comment with the evidence (commit, tests). New work you discover becomes a task, not a note in chat. Without a Workspace connection, put both in the PR description.

## Commands

- Build: `cargo check --workspace`
- Test: `cargo test --workspace`
- Lint and format: `cargo clippy --workspace --all-targets -- -D warnings` and `cargo fmt --check`
- Docs, checked by CI: `RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps`
- Run a scenario with the fake provider (fast, free): `cargo run -p sim -- run <scenario> --provider fake`
- Real-model scenarios (`--model <profile>`) aren't built yet; the command exits with an error. Once they work, they cost money and run only in the Lab.

## How much to check

- While building: `cargo check`, plus the tests for the code you changed.
- Before pushing: the full test suite, clippy, fmt and docs. Sandbox tests skip themselves when bubblewrap doesn't work on your machine; say so if they did.
- After a behavior change in the loop, the wake filter or the state view: run the affected scenarios and report the scores.
- The fake model ignores prompt wording, so a passing scenario says nothing about a change in `prompts/`. Report the effect of a prompt change as untested on a real model.
- Write tests first where a bug would be silent and costly: the policy executor (walls), leases and path locks, circuit breakers, the quarantine boundary, and provider adapter parsing (against `crates/providers/fixtures`, which are written by hand for now). Don't write test matrices for formatting or UI details.

## Architecture rules

- **Models are settings.** Provider-specific JSON stays inside `crates/providers`. Everything else uses the internal message format. Never hardcode a model name outside capability profiles and config.
- **Every tool call goes through the policy executor.** Never add a tool or code path that bypasses it. Walls are code, not prompt text.
- **The agent's time goes through the `Clock` trait:** sleep, schedules, leases, day boundaries and breaker windows. The simulator depends on this, so don't read the system clock for them outside the daemon's wiring. Timeouts on real processes and network calls can use ordinary timers.
- **No secrets anywhere the agent can see them:** not in state, transcripts, logs, prompts, memory files, or worker environments. Model keys live only in the broker or the forwarding proxy.
- **Untrusted text never enters the main thread raw.** Email, web content and outside issues reach the agent only as quarantined claims.
- **Talk to other systems only through their public interfaces:** Agent Workspace through its MCP server, Agent OS through its CLI and controller. No shared databases.
- **Use argument arrays for processes and git.** Never build a shell command from model output, messages or file contents.
- **Workers get no team credentials.** They report back to the agent that spawned them, and nothing else.
- **Keep the main thread's toolset small.** Bigger work belongs to workers.

## Never

- Run tests or scenarios against real projects, real conversations, or Nyx. Use the Lab organization and throwaway repos.
- Push to main, or merge your own PR before CI is green and the Codex review has finished with its findings handled. Mischa allowed merging your own PRs once both are done (2026-10-13).
- Edit a live agent's IDENTITY, SOUL or charter without Mischa asking.
- Commit `.env` files, keys, tokens or recorded fixtures that contain credentials. Scrub fixtures before committing.
