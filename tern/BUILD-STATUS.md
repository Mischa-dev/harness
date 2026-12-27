# BUILD-STATUS

For the handoff, see `MORNING.md`. This file is the short working state.

## State (end of the overnight session)
- All five demonstrations run offline: `scripts/demo.sh`.
- 48 tests pass (`cargo test --workspace --all-features`). The minimal edition's tests pass. clippy with `-D warnings` and fmt are clean.
- Kani: 2 harnesses verify; the broken variant is caught (`scripts/prove.sh`).
- Lab results are in `lab/results/` (context, codemode, bench).
- cargo-dist archives build for Linux x86_64.
- Commits are on the local branch `claude/sweet-thompson-vs74bg`, **not pushed** (the brief forbids publishing without approval).

## Open
- Real-model evaluation of the context candidates (needs a budget).
- Live Telegram, MCP and provider runs (need credentials and authorization).
- A third fresh case set before any further change to `dated`.
- An OS service install for always-on reminders.
