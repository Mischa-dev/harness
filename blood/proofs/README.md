# Proofs

Two promises of the core are proven here for lives of any length: an agent keeps to its money, and what needs a yes runs only on one, in time, and once. `make proofs` checks everything in one go. No program depends on this folder.

```sh
proofs/get-tools.sh           # Lean 4.25.0, pinned with its checksum, in ~/.cache/harness-proofs. Needs zstd
make rewriting                # something else: whether tools/small-clang keeps what a program does. docs/size.md, "Whether the programs still do the same"
make proofs                   # all of the below, 6 minutes on 4 cores, 13 when others build too
proofs/check.py               # only the proofs and the traces, under a minute
nix develop .#proofs -c make proofs
```

It ends with an error if anything isn't as said here. An answer that doesn't come within 10 minutes is an error too, and so is a comparison in which nothing happened.

## What is proven, and of what

A proof is about a model, and the model is in Lean. Three things tie it to the program, and none of them is whole:

| | Is about | Covers |
|---|---|---|
| **Proof** | the model, for lives of any length | `Budget.lean`, `Approval.lean` |
| **Compiled code** | the LLVM code Blood makes when it builds `harness` for shipping, for every input | the arithmetic: `changed`, `Budget.spend`, `Budget.turn_to`, `day_of`, `State.money`, `broke` |
| **Traces** | the real `apply`, `recover` and `next`, built with `--dev` | 100 random lives of 200 steps for each model, every order of 4 events about calls, amounts and offsets up to the ends of 64 and 32 bits |

And `traces/whole_tests.blood` needs no model: it visits all 7,856 states that the real core can be in with two calls that need a yes, so for those two calls the promise is proven of the core itself.

**What isn't covered.** What lies around the core: that `agent/live.blood` saves before it acts, that the disk keeps what it was given, that the walls ask for a yes where one is needed. The models have that as `step`, written after reading the code, and no trace checks it. The machine code: LLVM and the linker come after what is looked at. The rest of `apply`, beside its arithmetic: traces are tests, not a proof.

`properties.json` lists every promise with its number and its theorem, and `check.py` prints it. In short:

| | Promise | Assumed |
|---|---|---|
| **B-DAY** | What an allowance pays for, with what is set aside, stays within the largest daily limit there was | Prices, clock, hiring day, no worker out at a fresh allowance |
| **B-ALLOWANCE** | New allowances are never more than new days and the owner's yeses to go on | Clock, hiring day |
| **B-TOTAL** | A life stays within `total_limit` | Prices. Nobody is hired |
| **B-DAY-MENDED** | B-DAY with three changes that the core doesn't have | Prices, no event is dated before the clock reads, one time zone, times from 1970 on |
| **A-YES** | A call that needs a yes runs only after one for its number and exactly its words, before it lapses. It runs once, if it does anything | Nothing |
| **A-ONE** | One answer is a yes to one call at most | Nothing |

The assumptions, in `Given` and `fair` in `Budget.lean`:

- **Prices**: a call costs no more than was set aside for it, what is said at its end or when it is cut is no less than the truth, and a provider that was busy or refused took nothing. The limit is below 2^64 - 1 millionths of a dollar, and a worker's below 2^63.
- **Clock**: the owner's day never goes back.
- **Hiring day**: a worker is hired on the day that the budget is at.
- Times are such that adding the time zone doesn't overflow. The program stops there, and so nothing is spent.

## What is false

Each has a life in Lean in which it goes wrong, and the same life with the real code in `traces/found_tests.blood`. Those tests say what happens **today**. Whoever mends one turns its test round, and sets its switch in `Code` where the last column names one. The proofs hold with every setting of those. PB-5 is about what a proof assumes, and PA-2 about something no proof here says: that a question comes to an end.

| | What goes wrong | What would mend it |
|---|---|---|
| **PB-1** | The clock was a day ahead for one event. From then on each call finds a fresh day: 50 calls of 10 with a limit of 60 | What was spent counts until a day later than it (`clock`) |
| **PB-2** | Workers hired after midnight, in a turn from before it, are charged to yesterday | Turn the day before setting the limit aside (`hire`) |
| **PB-3** | A worker is out when the owner gives a fresh allowance. What it brings back is taken off the new one: 11 calls of 10 with a limit of 60 | Workers from before give nothing back to it (`resume`) |
| **PB-4** | Hiring doesn't look at `total_limit` | Look at it too (`total`). B-TOTAL then holds with workers |
| **PB-5** | The reserve is rounded down and the price up, so the largest call costs a millionth more than was set aside | Round the reserve up |
| **PA-1** | A tool that only looks and needs a yes isn't written down before it runs. After a crash one yes can run it again | Write it down if a yes was used (`looks`) |
| **PA-2** | Words that needed a yes went out in a crash, beside a call that isn't done. The new question can't be answered and is asked for ever, until the owner says stop | Look beside the turn first when a call is held |

## How it is kept honest

- `Audit.lean` asks Lean what each theorem rests on. Only `propext`, `Classical.choice` and `Quot.sound` are allowed, which are Lean's own mathematics. `sorry` would show up there, and so would anything that trusts a compiled program. Warnings are errors.
- Good lives show that the promises aren't empty: a day of work, a no, a crash and going on after it.
- `check.py --broken` breaks the models in 20 ways, one at a time. Each time the proof has to fail, a life has to show that the promise really is false then, and the traces have to differ. Two of them the traces can't see, because they are about when something is saved.
- The traces also notice when the core is broken. Of 21 breakages in `tools/mutants.py` that are about calls or money, tried by hand on 2026-12-26, they show 17. The other four are about turns and messages, which the models don't know.
- `check.py --code` builds `harness` as it is shipped, with `catch-clang` in the place of the C compiler, and translates what Blood hands to it. If that isn't `lean/Core.lean` any more, it fails and says where the new one is. Mostly it is enough to put it there, and `Compiled.lean` then says whether the arithmetic is still the same.
- When the traces differ, the line that is printed is a whole counterexample: state, event, and what the core and the model made of it.

**Who has to be trusted**: Lean's kernel (4.25.0). `ir2lean.py`, which reads LLVM code: an instruction it doesn't know becomes `other`, which no theorem accepts where it matters, but one it read wrongly would go unnoticed if the traces missed it, too. That what Blood promises LLVM about pointers is so. Blood's compiler for all but the arithmetic, and LLVM. And whoever reads the statements: a proof says no more than its theorem does.

## Adding one

Write the promise from the documentation first, then the model of what the code does, and only then the proof. Give every update of a state a name of its own (`S.turn`, `S.settle`) and prove things about it for any state: Lean's kernel gives up on larger terms with a division in them. Add good lives, a way to break it to `BROKEN`, the events to `traces.blood` and `Check.lean`, and a line to `properties.json`.

In the core it helps most to keep a decision in a function of plain numbers without loops. `ir2lean.py` can take that as it is (`WANTED`), and then nobody has to believe that the model is the code.

## Why Lean, and what Blood can do itself

Measured on one machine with 4 cores that others used, too.

| | Size | Tried | |
|---|---|---|---|
| Lean 4.25.0 | 497 MB to fetch, 2.0 GB on disk, 20 s to install | all of this | A small kernel checks each proof. The same version is in the pinned nixpkgs |
| Dafny 4.11.0 | 65 MB, 148 MB | the budget with one call at a time, 7 of 7 in 2 s | Much less to write. Trusts Z3 and its own translation |
| Z3 5.5.0 | 40 MB | `changed` against numbers without an end, 0.4 s | No answer in 60 s on whether days are in order, which has a division in it. No induction |
| Apalache 0.63.0 | 192 MB, 372 MB with its archive | one yes, one step of the invariant, 6 s | Has no 64-bit numbers |
| TLC 1.7.4 | 2 MB | one yes, 20 states, 2 s | Only for finite models, which Blood can do itself |

There is no tool like Kani for Blood. What Blood 0.0.19 has:

- `requires` and `ensures` are checked while the program runs. `ensures { r => r <= limit }` on a function that adds without looking passes `blood check`, and traps in the test that goes past the limit.
- `type Percent = u64 where self <= 100` is proven where a value is compared on the way there, and refused where it isn't. It can't relate two values, such as what is spent and the limit.
- `blood profile ENTRY --prove` says which bounds checks aren't needed. It proves nothing else.
- `verify` visits every state of a finite model and calls the real functions, as `traces/whole_tests.blood` does. That is a proof if the states run out. Money and time don't, and there `core/model_tests.blood` gives a bound.
- What a package may touch is in its `caps`, and the compiler holds it to that. For "the core reads no clock" nothing else is needed.
