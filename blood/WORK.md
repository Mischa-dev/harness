# Phase two: where it stands

The record of this phase, so that anyone can take it up after a break. The assignment is the page "Blood Phase 2 | Opus master implementation prompt" in the Harness space of Agent Workspace. [PROGRESS.md](PROGRESS.md) has what came before.

Branch `claude/blood-phase-2`, from the first reference. PR 41 (`claude/jolly-bohr-cjabpm`) stays as it was reviewed.

## Rules that hold all the time

- No unapproved spend, real accounts, outside messages, releases, deployments, public registries or merges.
- Paid models only through `iq/forward.py`: $50 for everything together, $30.63 spent before this phase, $12 kept for a last judgement on sealed sets. `python3 iq/forward.py | tail -1` says how much by now.
- Sealed sets stay closed. Only their totals are read.
- Nobody working here raises a budget. What needs more goes into [docs/budget-proposal.md](docs/budget-proposal.md) and waits for Mischa.

## References

| | Commit | Where | How to get it |
| --- | --- | --- | --- |
| Frozen baseline of all gates | `fbd3f19` | `bin/fixed` | `python3 tools/gate.py` builds it |
| End of phase one, PR 41 | `42abb6d` | `bin/phase1` | `git worktree add bin/phase1 42abb6d`, then `make small-now` in `bin/phase1/blood` |

## Streams

Each needs what is to the left of its arrow.

```text
references ─┬─> verified completion ─┬─> verifier packs ──┐
            ├─> guarantee ledger ────┤                    ├─> demonstrations ─> sealed judgement ─> final report
            ├─> capability matrix ───┼─> agents in Git ───┤
            ├─> benchmark project ───┤    └─> registry ───┤
            └─> two-reference gate ──┘         └─> packs ─┘
```

| | State | Evidence | Next step |
| --- | --- | --- | --- |
| Verified completion | works for agents, workers, coder and restarts, from settings and from a request, with a person's yes, an owner's override, the work as it was before, what was done, and parts that ask a server | `core/proof.blood`, `core/proof_model_tests.blood`, `proof/test.py` (28), `docs/proof.md` | what it costs in time, a cache of digests |
| Verifier packs | code, pages, actions, research | `checks/`, `checks/test.py` (18) | agents in Git, delegation as a whole |
| Formal methods | money and approvals proven in Lean for any length; seven false properties found and mended | `proofs/`, `make proofs` | `lab/proofs-2`: completion, ledger, gate in CI |
| Capability matrix | done, 145 rows | `parity/`, `docs/parity.md` | keep it true as gaps close |
| Agents in Git | the design is chosen, a helper builds it | `docs/design/agents-in-git.md`, `lab/agents` | review slice by slice |
| Two stalls of 660 | a helper looks for the cause | `lab/stall` | review and merge |
| Benchmark project | a helper builds it | `lab/bench` | review and merge |
| Everyday gaps | a helper is on service, cron, backup | `lab/everyday` | review and merge |
| Program size | a helper wins it back | `lab/size` | review and merge |
| Extensions and registry | not begun | | |
| Packs and profiles | not begun | | |
| Two-reference gate | not begun | | `bin/phase1` is there and not built |

## Decisions

| | Why |
| --- | --- |
| The verdict is one pure function in the core, not a tool | A tool can be left out, by the model or by another loop. The end of a turn can't |
| `harness-prove` is a program of its own | In `harness` it was 81 KB for everyone. Apart it is 30, and only who has a `must` ever starts it |
| Checks run on a copy, and the work is looked at again afterwards | So a check can't change what is delivered, and a change during the check is noticed |
| A failure for exactly this work stays, a check that couldn't answer may be asked again | Otherwise a flaky test is run until it passes |
| The second repair of the same work isn't asked for | Nothing changed, so it can only cost money |
| Agents in Git: `agent.md` with a head of settings lines, one rename as the whole transaction, a life with an id of its own | Five formats were compared on two real agents, and the core was tried in a prototype. `docs/design/agents-in-git.md` |

## Failures worth remembering

- A turn without anything that had to hold was judged by what had to hold for the one before. A test of the whole program found it, and no search did, because the search always had a `must`.

- `programs FOLDER` was said to reach `run` and never did. A pack that needed a browser found it.
- The daily limit held nobody back after the clock had been ahead once. No test and no model had a clock that goes back; the proof had to say that it assumes one that doesn't.
- A disk that is full looks like a compiler that is broken. `blood cache prune --max-gb 3` gives back most of it.
- The core state grew every program: `tiny` is 12.7 KB over its budget and `harness` about 27. See the proposal.
- `host.call` gives a part an object where the tool answered with JSON. The coder parsed it again, its loop fell over, and the harness's own check still held the answer back.

## Taking it up again

```sh
export PATH="$HOME/.blood/bin:$PATH"; cd blood
make -s small-now                                  # about 4 minutes, into bin/small
blood test --timeout=300                           # all tests; the two searches need more than the usual 30 s on a busy machine
python3 proof/test.py                              # nobody gets away with a false success
python3 full/e2e.py; python3 consumers/test.py     # the whole program with a pretend model
python3 tools/mutants.py                           # every breakage must be noticed
python3 tools/gate.py --exact                      # size, work and memory against the baseline
```
