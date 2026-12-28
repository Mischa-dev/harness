# Proofs

Three promises are proven here for lives of any length, of a model of the core and not of the core itself. For two calls the core itself went through all of its states: an agent keeps to its money, what needs a yes runs only on one, in time and once, and work is called `verified` only if it was seen to hold. And here is the list of everything that is claimed about the harness, `ledger.json`, with a gate that holds it. No program depends on this folder.

```sh
proofs/get-tools.sh           # Lean 4.25.0, pinned with its checksum, in ~/.cache/harness-proofs. Needs zstd
make assure                   # the gate for every change: the list, the proofs, the traces, the core's tests and searches
make assure-heavy             # the rest of what is claimed, with every way to break it. Writes evidence.json
proofs/assure.py --stale      # the same, only for claims whose files changed since
make conformance              # the traces: the real core beside the models
make explore                  # every order of events up to the depths that are named, and all states of the closed worlds
make controls                 # the models, the list and its gate broken on purpose
make mutants WORDS="..."      # the programs broken on purpose
make faults                   # kills, a full disk and lost power, against the real programs and the real store
make proofs                   # only this folder: proofs, traces, broken models and compiled code
make rewriting                # something else: whether tools/small-clang keeps what a program does. docs/size.md, "Whether the programs still do the same"
```

## The list

[`ledger.json`](ledger.json) is the only place where a claim is made, and [docs/guarantees.md](../docs/guarantees.md) is made from it (`proofs/assure.py --write`). Each claim has a number that stays, what it is about, by which method it is held, the checks that hold it, what it assumes, its limits, the ways to break it that have to be noticed, the files it is about, and what would make it stronger. What isn't covered is in it too.

The method says how much a claim is worth, and nothing may be called more than it is: proven by induction, of the compiled code, all states, searched up to a bound, compared by traces, tests, or not covered.

`make assure` fails when

- a claim names a theorem, a test, a command of CI, a file or a way to break it that isn't there. A command counts only if CI runs it for each change and stops when it fails: not in a comment, not with `|| true`, not with an `if:`. Some packs have a program of their own that breaks them in one place after the other. As a way to break something, `ci:` names such a program, and its file has to be among the sources,
- a named test isn't what it was. `tests` has how often each asserts something and a number for what it does, with the helpers that it calls in files of tests. The gate says what the new number is. `programs` has how often a test program asserts something, and that has to be exact: when tests are added the number goes up with them, and without a word in `eased` it never gets less,
- a theorem says something else than it did, or a definition that it goes back to does. `Audit.lean` gives each a number for that, so an assumption can't slip in,
- a theorem rests on anything but `propext`, `Classical.choice` and `Quot.sound`, which are Lean's own mathematics. `sorry` would show up there, and so would anything that trusts a compiled program,
- the model and the core differ in any line of the traces, or nothing happened in them,
- a search was cut off before the depth it is said to have, or saw fewer states,
- something else is claimed than at `ASSURE_BASE`, or than when `evidence.json` was written: other words, limits or objects, a check, a source or a way to break it less, more that is assumed, or fewer things asserted. Then `eased` has to say why, or `gone` if the claim isn't there any more. If the words of an assumption are others, `reworded` has to. One reason is good for one time. What is new, stronger, weaker and gone is printed,
- a file changed since the models, the programs and the compiled code were last held against it. Comments don't count. Then `proofs/assure.py --stale` is the answer, and it takes from a minute to an hour.

The long run takes about two hours on 4 cores that others use too. If it is cut off, the next one goes on where it was, as long as no file and no claim changed. A search takes up to 2.7 GB, measured on 4 cores, and no test gets more than 3.5 GB. Broken programs can have states without end: one that asks for more than that counts as noticed only if it says so itself, and one that is killed from outside never does. Before anything is broken, all tests of the packages that are broken have to pass, with real programs too where those are what notices. Otherwise a test that fails already would count as a catch. `assure.yml` runs it from nothing, with longer random runs and `make rewriting` beside it, and compares `evidence.json` with what comes out. GitHub starts it each Saturday and by hand once that file is on the default branch. It isn't there yet, so until then only a pull request that changes the file starts it.

`test_assure.py` breaks copies of the list and of the outcomes, and sees that each is noticed. The gate can't tell whether the words of a claim say what its theorem says, or whether a reason is a good one. That takes a reader. In December 2026 one read all that is called proven and found that five of the claims said more than their theorems. Four of these have theorems now that say it, and the fifth says less. So do some that were held in other ways.

## What is proven, and of what

A proof is about a model, and the model is in Lean. Three things tie it to the program, and none of them is whole:

| | Is about | Covers |
|---|---|---|
| **Proof** | the model, for lives of any length | `Budget.lean`, `Approval.lean`, `Completion.lean`, `Authority.lean`, and `Room.lean`, which no trace compares |
| **Compiled code** | the LLVM code that Blood makes when it builds `harness` for shipping on x86-64, before `tools/small-clang` rewrites it, for every input | the arithmetic of money: `changed`, `Budget.spend`, `Budget.turn_to`, `day_of`, `State.money`, `State.short_for`, `broke`. The decisions about work: `Verdict.with` and `Verdict.next` |
| **Traces** | the real `apply`, `recover` and `next`, and the walls with their gate, built with `--dev` | 100 random lives of 200 steps for money and yeses, 100 of 400 for work, 4,000 rule books with a worker and a call each, every order of 4 events about calls and of 5 about work, amounts and offsets up to the ends of 64 and 32 bits |

`Goal.verdict` has a loop over what must hold, and `ir2lean.py` takes no loops. So what one finding does to the verdict, and what follows from the verdict, are two functions without a loop, and those are compared as compiled code. The loop, and what `apply` does to the list, are compared by traces, and by the search in `core/proof_model_tests.blood`.

And `traces/whole_tests.blood` needs no model: it visits all 7,856 states that the real core can be in with two calls that need a yes, so for those two calls the promise is proven of the core itself.

**What isn't covered.** What lies around the core is in the models as `step` and as assumptions, written after reading the code: that the disk keeps what it was given, that whoever looks at the work says truly what was found, and that `agent/live.blood` saves before it acts. The last of these is tried: `agent/crash_tests.blood` has the real loop and store live on a disk of `std.sim` whose power is cut at every write and every flush, and looks at what the models promise. That is one life and not a proof. The machine code: `tools/small-clang`, LLVM and the linker come after what is looked at. The rest of `apply`: traces are tests, not a proof.

What each theorem takes for granted is in `Given` and `fair` in `Budget.lean`, in `fair` in `Completion.lean`, and in words in the list.

## What was found

Trying to prove it showed ten places where it wasn't so. All are mended, and `ledger.json` has them under `found`, with the tests that would show them again. For seven of them there is a life in Lean that goes wrong with the code as it was. `Code` in the models has a switch for each of those, and `check.py --broken` turns them back one at a time.

## How it is kept honest

- Good lives show that the promises aren't empty: a day of work, a no, a crash and going on after it, a repair. Warnings of Lean are errors.
- `check.py --broken` breaks the models in 45 ways, one at a time. Each time the proof has to fail, a life has to show that the promise really is false then, and the traces have to differ. Four of them the traces can't see, because they are about when something is saved, or in the one of the sums, which isn't compared. Each is compared with some 12,000 lines about its model.
- The traces also notice when the core is broken. Of 21 breakages in `tools/mutants.py` that are about calls or money, tried by hand on 2026-12-26, they show 17. The other four are about turns and messages, which the models don't know.
- `check.py --code` builds `harness` with the settings for shipping and `catch-clang` in the place of the C compiler, and translates what Blood hands to it. If that isn't `lean/Core.lean` any more, it fails and says where the new one is. Mostly it is enough to put it there, and `Compiled.lean` then says whether the arithmetic is still the same.
- When the traces differ, the line that is printed is a whole counterexample: state, event, and what the core and the model made of it.

**Who has to be trusted**: Lean's kernel (4.25.0). `ir2lean.py`, which reads LLVM code: an instruction it doesn't know becomes `other`, which no theorem accepts where it matters, but one it read wrongly would go unnoticed if the traces missed it, too. That what Blood promises LLVM about pointers is so. Blood's compiler for all but the arithmetic, `tools/small-clang`, which rewrites Blood's code to make programs smaller, and LLVM. `small/check.py` compares what `small-clang` makes with what it was given, block by block, with Z3. It needs `small/get-z3.sh`. CI runs it for `tiny` and the library, `make rewriting` for all programs, and `make assure` doesn't. And whoever reads the statements: a proof says no more than its theorem does.

## Adding one

Write the promise from the documentation first, then the model of what the code does, and only then the proof. Give every update of a state a name of its own (`S.turn`, `S.settle`) and prove things about it for any state: Lean's kernel gives up on larger terms with a division in them. Add good lives, a way to break it to `BROKEN`, the events to the traces and `Check.lean`, and a claim to `ledger.json`.

A theorem's number for `statements` is in what `make assure` says when it is wrong. In the core it helps most to keep a decision in a function of plain numbers without loops. `ir2lean.py` can take that as it is (`WANTED`), and then nobody has to believe that the model is the code.

## Why Lean, and what Blood can do itself

Measured on one machine with 4 cores that others used, too.

| | Size | Tried | |
|---|---|---|---|
| Lean 4.25.0 | 497 MB to fetch, 2.0 GB on disk, 20 s to install | all of this | A small kernel checks each proof. The same version is in the pinned nixpkgs |
| Dafny 4.11.0 | 65 MB, 148 MB | the budget with one call at a time, 7 of 7 in 2 s | Much less to write. Trusts Z3 and its own translation |
| Z3 5.5.0 | 40 MB | `changed` against numbers without an end, 0.4 s | No answer in 60 s on whether days are in order, which has a division in it. No induction |
| Apalache 0.63.0 | 192 MB, 372 MB with its archive | one yes, one step of the invariant, 6 s | Has no 64-bit numbers |
| TLC 1.7.4 | 2 MB | one yes, 20 states, 2 s | Only for finite models, which Blood can do itself |

There is no tool like Kani for Blood. What Blood 0.0.24 has:

- `requires` and `ensures` are checked while the program runs. `ensures { r => r <= limit }` on a function that adds without looking passes `blood check`, and traps in the test that goes past the limit.
- `type Percent = u64 where self <= 100` is proven where a value is compared on the way there, and refused where it isn't. It can't relate two values, such as what is spent and the limit.
- `blood profile ENTRY --prove` says which bounds checks aren't needed. It proves nothing else.
- `verify` visits every state of a finite model and calls the real functions, as `traces/whole_tests.blood` does. That is a proof if the states run out. Money and time don't, and there `core/model_tests.blood` gives a bound.
- What a package may touch is in its `caps`, and the compiler holds it to that. For "the core reads no clock" nothing else is needed.
