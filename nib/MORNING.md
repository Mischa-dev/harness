# Good morning

```bash
cd nib && cargo build --release -p nib -p nib-code && target/release/nib
```

Type `offline` when it asks for a model, to look around without a key. That mode uses fixed rules and is not a language model. The build takes several minutes. On Linux with glibc 2.39 or newer (Ubuntu 24.04) you can skip it: unpack `nib-0.1.0-x86_64-unknown-linux-gnu.tar.gz` and run `./nib`.

You have a working assistant, a much richer one ("Hearth") made only from its public parts, proofs of its permission rules, and two finished experiments. It has not been used with a hosted model, a real Telegram bot or a Mac. `nib` is a working name.

## Try this

| To see | Run in `nib/` |
|---|---|
| It remember an exception | Type `Remember that choir rehearses Thursdays at North Hall at seven`, then `For April 3 only, we're rehearsing at the Library instead`. Quit, start it again, type `/notes` |
| Why it said something | `target/release/nib explain choir` |
| Context replacement, Code Mode and crashes, in one demo that checks itself | `cargo build --release -p nib-lab`, then `target/release/nib-lab demo` |
| The richer assistant | `cargo run --release -p nib-hearth -- pack use packs/hearth`, then `cargo run --release -p nib-hearth` |
| All tests | `scripts/check.sh` |
| The benchmarks | `cargo build --release --workspace`, then `target/release/nib-lab bench` |
| The proofs, and that they notice mistakes | `scripts/prove.sh`, then `scripts/mutants.sh` (needs Kani 0.68) |

Your data is in `~/.nib`: one SQLite file and a few text files, not encrypted. `nib data` lists it and says what leaves the computer.

## What is established

| Claim | How it is known |
|---|---|
| One approval lets at most one send start, whatever the order of cancel, restart and late reply | **Proved** with Kani on the code that runs, for up to 4 events and texts up to 2 bytes. Assumes the database keeps what it saved and the clock is right. `nib guarantees` shows this for your settings |
| After a crash in the middle of sending, it says it does not know and does not send again | **Tested** by killing the real program at three points |
| The recipient got exactly one message | **Unknown.** Only the other side could tell you |
| The terminal, offline setup, Code Mode's sandbox, and backup and restore work on a bare Linux | **Tested**, with no network and only basic tools installed |
| 194 tests pass, with no lint warnings | **Tested** on the final code |
| Hosted models and Telegram | **Simulated.** Tested against recorded or invented responses |
| macOS | **Unknown.** It compiles for Apple silicon and has never run there |

## Speed

**Measured** on a 4-core cloud Linux machine with a stand-in for the model. 95th percentile, two runs.

| | Measured | Your target |
|---|---|---|
| Start until the first model request | 9.8 and 10.1 ms | 50 ms, met |
| nib's own work in a small turn | 1.9 and 2.2 ms | 2 ms, **borderline** |
| The same with the data in memory, so without waiting for the disk | 0.9 ms | |
| The same with 100,000 old messages | 6.6 and 5.5 ms | |
| Passing on a piece of text | 0.2 ms | 10 ms, met |
| Stopping | 1.8 and 2.1 ms | 20 ms, met |
| 100 extra features installed and off | Nothing added to the request | Met |
| Code Mode's first program, then later ones | 0.95 s, then about 10 ms | |

## One improvement, before and after

Invented data: 92 notes, asked on April 3 "Where am I going tonight?"

- **Before:** "I have nothing saved about that." `nib explain Library` said why: the note "was considered and left out by the context strategy", and rewording it would not help.
- **After `nib set context roomy`:** "For April 3 only, rehearsal is at the Library instead."
- **On 49 new cases** written by someone who had not seen the candidates, the needed notes reached the model in 49, up from 44. None got worse. It costs about 500 to 800 more tokens a question.
- Three cleverer ideas did no better than this. One halved the cost and lost five cases.

This shows the right notes arrive, not that answers improve (see the next section), so it is not the default. The write-ups are in `experiments/`.

## With a real model

I ran a small local model, Qwen3 4B, on the CPU.

- **Calendar question:** it was right in all four situations with one purpose-built tool, and in none with ordinary calls or Code Mode. There it never opened the calendar, and answered "one conflict each" even when the calendar was empty. The 80-fold token saving in the demo comes from stand-in rules, so treat it as the mechanics and not as evidence about models.
- **Memory:** the improvement above did not clearly help this model. It answered 18 of 24 new cases correctly with `roomy` and 17 without, one run each. In the three cases where `roomy` delivered a missing note, the answer was still wrong.

## Decisions for you

1. **The name.** `nib` is mine, and I have not checked whether it is taken.
2. **Make `roomy` the default?** Not yet. First repeat the live comparison with the model you mean to use.
3. **Licence.** `Cargo.toml` says MIT. There is no licence file yet.
4. **Where it lives.** It is a self-contained folder in the teammate runtime's repository and nothing else there changed. I did not track it in Agent Workspace, because those rules are for the runtime.

The rest of what is missing is in `BUILD-STATUS.md`. The comparison with Hermes was not attempted.

## The question worth most

Do capable hosted models use the plain tools correctly, or do they also guess? That decides whether Code Mode earns its place or whether nib should favour purpose-built tools. With a key, this answers it in a few minutes on invented data:

```bash
read -rsp "Key: " NIB_MODEL_KEY && export NIB_MODEL_KEY
```
```bash
target/release/nib-lab calendar --live https://openrouter.ai/api/v1/ MODEL
```

Any server that speaks the OpenAI protocol works in place of OpenRouter. It makes about 20 short requests or more, which the provider charges for.
