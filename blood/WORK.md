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
| Verified completion | works for agents, workers, the coder and restarts, from settings and from a request, with a person's yes, an owner's override, the work as it was before, and parts that ask a server. With a real model it raised hidden tests passed from 74 to 82 of 100 where the owner had tests, for 1.4 times the money | `core/proof.blood`, `proof/test.py` (29), `docs/proof.md`, `docs/experiments.md` | a cache of digests |
| Verifier packs | code, pages, agents from Git, actions, research, delegation | `checks/`, `checks/test.py` (19), `checks/delegation/`, `agents/test.py` | |
| Formal methods | money, approvals and completion proven in Lean for any length; fourteen false properties found and mended; two workers, crashes, stops and new days in the state search; a ledger of 97 claims with a gate, so that no obligation goes away unseen; the rewriting of the compiler's output shown equal for 14 builds | `proofs/`, `make proofs`, `make assure`, `docs/guarantees.md` | two claims that nothing covers, each with its reason in the list |
| Capability matrix | 145 rows, kept up as packs land | `parity/`, `docs/parity.md` | |
| Agents in Git | `harness agent` with all its words, from folders, Git and archives, with locks, plans, rollback and doctor; updates killed at every step; 30 hostile repositories; plans in the page; a check for a repository's CI | `defs/`, `agents/test.py` (30), `checks/agents/` (29), `docs/agents.md` | an SDK |
| Whether the harness holds its model back | one real fault: overnight it forgot too much. With that mended it finishes 35 of 40 tasks over days and not 20, on two open families. The changes before that showed nothing on 200 unseen tasks | `docs/interference.md`, `../agent-bench/lab/` | the unseen tasks of the next plan, with four models |
| The paid part elsewhere | a kit for a machine outside, tried from a clean checkout by an ordinary user with a pretend model | `../agent-bench/outside/HANDOFF.md`, `docs/next-tests.md` | the held-out tasks, and somebody with a key |
| Two stalls of 660 | cause found and closed | `docs/journal.md`, `make stress` | |
| Long messages | shown by start and end, and cut when a provider refuses them | `core/words.blood`, `full/e2e.py` | a real model with a book |
| Benchmark project | frozen protocol, a pilot, and one held-out run of 192 new tasks with six contestants that was said beforehand: a little behind Codex, no difference shown to Pi, level with Hermes. A reviewer found that the plain loop had been allowed to think more, so nothing compares with it. Since then a plan with such a difference is refused | `../agent-bench/`, `../agent-bench/published/` | a second held-out run on new seeds, with everybody at the same effort |
| Everyday gaps | clock changes, laptops that sleep, service, backup | `core/next.blood`, `host/alarm.blood`, `lab/everyday` | importers |
| Updates and restarts | `harness update` and back, with the last programs kept, killed at every step; a real systemd in a container through restarts and power cuts | `profiles/install.sh`, `profiles/test_update.py`, `container/machine.py` | a newer format of the store, which nobody needed yet |
| Program size | `harness` is 7 KB larger than at the end of phase one, with a compiler that makes small programs larger. The build rewrites what the compiler puts out, and Z3 shows for each build that this changes nothing | `docs/size.md`, `tools/small-clang`, `make rewriting` | |
| Registry | works from a folder or Git, with pins and rollback, for parts, skills, checks, channels and models. A reviewer broke it in nine places and another one the packaged channels and models in ten, all mended | `shelves/`, `beside/`, `docs/design/shelf.md`, `reviews/shelf.py`, `full/beside.py`, `reviews/beside.py`, `demo/developer.py` | what the second reviewer left open stands in `docs/limits.md` |
| Packs | assistant, communication, office, research, protocols, learning, voice, developer, execution, teams, operations, and an agent inside another program. A reviewer found 20 mistakes in those that reach outside, all mended. Another one found 37 in assistant, learning and teams, all mended too. Six profiles, archives, and a first answer on an empty Ubuntu | `packs/*/tests/`, `packs/together.py`, `reviews/packs.py`, `reviews/daily.py`, `docs/operations.md`, `examples/embedded/`, `profiles/`, `docs/install.md` | real accounts, which need Mischa |
| Signing in, and doors where strangers knock | `harness sign in` for services and MCP servers; WhatsApp, text messages, Google Chat; being an MCP server for others. Two reviewers found 18 holes in each half, all mended or said. Mail and calendar of Google and Microsoft use it. A reviewer found 20 mistakes there, nearly all mended. Never tried with a real service | `signin/`, `packs/communication/`, `packs/protocols/`, `packs/office/`, `reviews/signin.py`, `reviews/doors.py`, `reviews/clouds.py` | real accounts, which need Mischa |
| Servers and skills of somebody else | `harness server add` and `harness skill add`, each in one command. 18 of 19 public MCP servers were added in the sandbox and 10 did what was asked. What a skill lacks is a guess from its words: right for 14 of 16 that it wasn't made with | `docs/servers.md`, `full/servers.py` (8), `full/skills.py` (3), `packs/developer/tests/test_rules.py` (3) | a real model with such a skill, an address with a real key; `harness-part` is 752 bytes below its budget |
| False verdicts | a second reviewer looked for work that is called verified and isn't, and found 22 ways. All of them and 16 more that were found on the way are closed, or are said to be open in the list | `reviews/claims.py` (39), `docs/journal.md` | |
| Developers who had never seen it | two built a provider, a channel, a loop, a memory and a page from the documents alone, and found what was wrong for them | `docs/journal.md`, `full/senses.py`, `full/shelves.py` | |
| Graphical application | works, with keys alone too, keeps the rules of axe-core on every page, and stands a play that presses anything in any order in two windows. What a reviewer broke is mended | `desk/`, `docs/desk.md`, `full/desk.py`, `reviews/desk.py` | erasing an agent for good, and writing a definition in the page |
| Reaching the network from a sandbox | `reach` names the hosts that a command may talk to, and `port` what may be opened. Real installs with npm, pip, go and cargo went through it. A reviewer found eight holes, all mended | `reach/`, `reach/test.py`, `reviews/reach.py`, `docs/limits.md` | apt was never tried |
| Whether phase two made it worse | on the sealed sets no loss was shown and no win: 87 and 87 of 100 in storms, 131 and 142 of 160 promises kept over weeks. It costs 1.04 to 1.11 times as much | `docs/journal.md` | |
| Two-reference gate | runs against both. 44 of 56 counted limits hold and 4 of 5 timed ones: the sum of all programs and `harness-keep` don't, since the newer compiler neither do four small programs and the start of `tiny`, `harness`, `harness-part` and the C library are 0.2 to 1.8% past, what an agent is told is some 300 bytes past, and a short reply takes 0.1 ms longer than at the start. None was raised | `tools/gate.py`, `tools/gate/grown.json`, `docs/budget-proposal.md` | Mischa decides about the proposal. Times on a quiet machine |
| Compiler | from Blood 0.0.19 to 0.0.24. The proofs of compiled functions and of the step that makes programs small hold for it too. A turn takes 8% fewer instructions, pasting a quarter, and small programs grew by up to 80 KB | `tools/get-blood.sh`, `tools/pinned.py`, `docs/budget-proposal.md` | its pool of threads is linked into everything, which only its authors can change |

## Decisions

| | Why |
| --- | --- |
| The verdict is one pure function in the core, not a tool | A tool can be left out, by the model or by another loop. The end of a turn can't |
| `harness-prove` is a program of its own | In `harness` it was 81 KB for everyone. Apart it is 30, and only who has a `must` ever starts it |
| Checks run on a copy, and the work is looked at again afterwards | So a check can't change what is delivered, and a change during the check is noticed |
| A failure for exactly this work stays, a check that couldn't answer may be asked again | Otherwise a flaky test is run until it passes |
| The second repair of the same work isn't asked for | Nothing changed, so it can only cost money |
| Agents in Git: `agent.md` with a head of settings lines, one rename as the whole transaction, a life with an id of its own | Five formats were compared on two real agents, and the core was tried in a prototype. `docs/design/agents-in-git.md` |

## Failures that nobody has explained yet

- **26 December, 20:26 UTC.** In a full run beside other builds an agent of `full/desk.py` said "the disk failed at " while it did the first thing it was asked, with 9 GB free and nothing in the log. The message had no place and no reason. It didn't come back in 27 runs of that test and 150 more of its beginning. Now the message says what the system said. Whoever sees it again: write it down here.

## Failures worth remembering

- Two tests were called flaky for days. One had found that `harness stop` says "Stopped." a moment before the files are closed, so that somebody who copies the home right then gets it half closed. The other one kills everything at any moment, and sometimes letters never came again. We first wrote here that it only didn't allow for the minute a program waits after five deaths, and gave it more time. That was wrong, and more time didn't help: `harness` looked after `harness-beside` only when an agent woke, and with the channel dead no letter could wake one. **"Flaky under load" is a name for something that nobody has looked at.**

- A third one was on the list above for days: the broker had once answered 404 for a key file that had just come, "once, under load, and 18 more runs were fine". Eight at a time it was red in 48 of 320 runs. The broker looked at its settings when somebody knocked, and then let in everybody who came while it was at the door. So with a busy door up to half of the calls right after a change met the old settings: a key that was taken away, or a program that was no longer allowed. PR #41 has it too. Now it looks when somebody has come in, and only then who that is.

- `checks/agents/test.py` stopped half-way twice, days apart, and never when somebody watched. The third time we looked at it before we stopped it: to show that a planted hook of git would run at all, the test starts one that reads its input to the end. In a terminal or in CI that ends at once. Behind a program that keeps its own input open it never does. **What hangs tells more while it hangs** than its log does afterwards.

- A rule was changed on purpose and only its new test was run. The old one, which said the stricter rule, was red for half a day in a branch that was called finished. After a change to a package all its tests are run.

- Whatever a program shows before somebody says yes has to be read whole. The desk looked for the end of a question in what had arrived so far, and a part could put that end wherever it liked.
- A record of consent belongs to one agent and one exact thing. One file for all agents let an update say "stays the same" to somebody who had agreed to less.
- A turn without anything that had to hold was judged by what had to hold for the one before. A test of the whole program found it, and no search did, because the search always had a `must`.

- `programs FOLDER` was said to reach `run` and never did. A pack that needed a browser found it.
- The daily limit held nobody back after the clock had been ahead once. No test and no model had a clock that goes back; the proof had to say that it assumes one that doesn't.
- A disk that is full looks like a compiler that is broken. `blood cache prune --max-gb 3` gives back most of it.
- The core state grew every program: at one time `tiny` was 12.7 KB over its budget and `harness` about 27. That was won back without a higher limit (`docs/size.md`).
- **PR 41 loses data in a rare case.** If one byte near the start of its store is damaged, `harness start` says so and stops, and by then it has cut the newest file to nothing. It is mended here, with a test (`store/store_tests.blood`), and not there, because that branch stays as it was reviewed.
- Two pages passed our own look at names, colors and sizes, and broke rules that a common checker knows. Ask the common checker first.
- Every harness of a test whose folder was erased went on for ever: dozens of them by the end of a day. The product had the same gap, and people do delete folders. It stops by itself now (`host/gone.blood`).
- The sum of a pretend world isn't a machine under load. Hermes lost tasks in our pilot because its start waits 90 seconds and we ran too much at once. That was our fault, and it is written beside the numbers.
- `host.call` gives a part an object where the tool answered with JSON. The coder parsed it again, its loop fell over, and the harness's own check still held the answer back.
- The daily limit for text messages failed once in a reviewer's run and never again. Hours later it failed on GitHub, and this time the pretended service had kept the address it was asked at: there was no account in it. The channel had read its settings while the test was saving them.
- Each failure that came only once on GitHub's machines, and never here, had a cause: a part of the teams pack that could stop for good, a pack that said "erased" and left a folder, a broker that let a caller in with its last file and then said that the provider was away,
  a mail that hid its sender, a browser that was used half set up. Eight copies of the same test at once show most of these here too, within minutes.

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
