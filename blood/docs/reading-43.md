# How to read #43

#43 is 731 commits and about 154,000 added lines in 1,017 files, on top of #41. Nobody reads that in one go, and most of it doesn't need reading by a person. This page says where to start, what can be trusted to its tests, and what could go into a pull request of its own. Written on 2 January 2027 from `git diff claude/jolly-bohr-cjabpm...claude/blood-phase-2`.

## Read first (about two hours)

1. **[WORK.md](../WORK.md)**, the table of streams. It says for each part what works, where its evidence is and what is open. Ten minutes.
2. **The core that every agent shares: `core/` (3,000 lines added), `agent/` (1,400) and `home/` (500).** This is where money, yeses, reminders and crashes are decided. Read `core/next.blood` (what happens next) and `core/apply.blood` (what an event does) with `core/event.blood` beside them. Everything else calls these.
3. **[docs/guarantees.md](guarantees.md)** and `proofs/README.md`: what is proven, tested or only claimed, claim by claim. It tells you which parts of the core you can skip because Lean or the state search covers them.
4. **[docs/proof.md](proof.md)**: verified work, the biggest new idea of the phase (`must ...`, and only the harness writes `verified`).
5. **[docs/budget-proposal.md](budget-proposal.md)** with its answers, and [docs/limits.md](limits.md): what is known to be wrong or over.

After that the night's run on a real server: the comment on #43 of 2 January and [docs/t3os.md](t3os.md) in #48.

## Trust to their tests, and skim

| Part | Added lines | Why skimming is enough |
| --- | --- | --- |
| `parity/` | 22,600 | A table of 145 rows comparing other harnesses, from their sources. Data, no code that runs. |
| `proofs/` | 17,100 | Lean, and a gate that fails when a claim loses its proof. `make proofs` checks it. |
| `agent-bench/` (published, lab, agentbench, outside) | 22,000 | The benchmark, its frozen protocol and its results. Nothing in the harness depends on it. |
| `reviews/` | 3,000 | Attacks that reviewers wrote. Each one passes now, so each is a test. |
| `docs/` | 8,100 | Read the five above. The rest is reference. |

## Could be split off

Each of these depends on the core, and nothing in the core depends on it. Each could be a pull request of its own onto #41, in this order, and be read by someone who knows only that part.

1. **The compiler, 0.0.19 to 0.0.24** (`tools/get-blood.sh`, `tools/pinned.py`, `flake.nix`, `tools/small-clang`). Small, and everything else is built with it. The size gate's reasons for the rises stand in `budgets.json`.
2. **Packs** (`packs/`, 27,000 lines in 213 files): assistant, messengers, office, research, developer, execution, learning, voice, teams, protocols, operations. The largest piece, and each pack is separate from the others. It could even be one pull request for each pack. Only stand-ins were ever used for the accounts.
3. **The shelf, agents in Git, and somebody else's servers and skills** (`shelves/`, `shelf/`, `defs/`, `beside/`, `reach/`, `signin/`): about 11,000 lines. Together, because `beside` and `reach` are the sandbox for what comes from a shelf.
4. **The page** (`desk/`, 2,400) and **Hearth**. Nothing depends on it.
5. **Verified work** (`core/proof.blood`, `prover/`, `checks/`, `proof/`). This does touch the core, so it is the hardest to split. It would be last, or it stays in #43 as the reason for the phase.

What is left in #43 after that is the core, the proofs and the everyday gaps (clock changes, sleep, service, backup, updates with a way back), which is what matters for running Blood every day.

## What the night of 2 January added, on `claude/blood-night`

- #48: the tailnet page, Anthropic behind a proxy, whole backups, the prover in `personal`, and the fixes from the first real night.
- A crash in the middle of an answer is booked for what it can have cost, not for the dearest call of any model ($2.06 for 2 cents before).
- The size limits that Mischa approved. The held rows stay red on purpose.
- A stop stops the helpers and says which, and a missed reminder says that it is late. Each is one constant in `core/apply.blood`, to switch back.
- `harness init` writes Anthropic's cache prices.
