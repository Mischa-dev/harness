# nib

A personal assistant that lives on your computer, built on pieces small enough to replace one at a time. "nib" is a working name.

```bash
cargo build --release -p nib -p nib-code
```
```bash
target/release/nib
```

The first run asks which model to use. You can choose "offline" to look around: that uses fixed rules, contacts nobody and is not a language model.

## Using it

| You want to | Do this |
|---|---|
| Talk | `nib`, or `nib ask "..."` for one answer. Ctrl-C stops an answer. |
| Keep nothing | `nib temp` |
| See what it remembers | `nib notes`. Edit with `nib notes edit n3 ...`, erase with `nib forget n3`. |
| Know why it said that | `nib trace` shows what was sent and what it cost. `nib explain choir` says why something was used or left out. |
| Let it use more notes at once | `nib set context roomy`. For more than about 40 notes. Whether answers improve depends on the model. `nib set context standard` goes back. |
| Be reminded | "Remind me tomorrow at 9 to call the dentist", then leave `nib up` running. |
| Use it from Telegram | `nib on telegram`, then `nib telegram pair` |
| Switch things off | `nib features`, `nib off NAME`. Something that is off adds nothing to a request and does no work. |
| Limit what it may do | `nib tools`, `nib allow send ask` |
| Take your data | `nib data`, `nib backup FILE`. It is one SQLite file and a few text files in `~/.nib`. |

Everything is stored unencrypted in `~/.nib`, readable by your user account. If you choose a hosted model, each message goes to that provider with the notes and history chosen for it.

## What is where

| Crate | What it does | Needs |
|---|---|---|
| `crates/model` | The shape of a request and a streamed answer | nothing |
| `crates/provider` | Talks to OpenAI, Anthropic, Gemini, Ollama and compatible servers | model |
| `crates/turn` | Tools, choosing context, and the loop. Three separate modules | model |
| `crates/gate` | The decisions about permission, as pure functions. Checked with Kani | nothing |
| `crates/nib` | The assistant: storage, terminal, reminders, sending, packs | all of the above |
| `crates/code` | Code Mode's sandbox, a separate program | optional |
| `crates/mcp`, `crates/web` | MCP servers, and a page on this computer | optional |
| `crates/lab` | Demos, measurements and experiments | not shipped |
| `editions/hearth` | A much richer assistant made only from public parts | optional |

`examples/ask-once` streams one model answer in 63 lines without any of the assistant.

## Changing it

From smallest to largest. None of these needs a fork.

- **Its manner:** `nib set instructions "Be terse."`
- **A procedure:** a folder with a `SKILL.md`, then `nib skills add FOLDER` and `nib skills on NAME`.
- **A whole agent to share:** `nib pack export FOLDER`. A pack can ask for features. Only you can switch them on, and an update cannot bring back something you removed.
- **What the model sees, in one file:** copy `editions/hearth/context.example.js` to `~/.nib/context.js` and run `hearth set context own`.
- **A tool:** one function. See `crates/turn/examples/calculator.rs`.
- **How context is chosen, or the loop itself:** implement `Context` or `Driver`. See `examples/passages` and `crates/turn/examples/other_loop.rs`.
- **A feature with tools, storage and background work:** implement `Part`. See `editions/hearth/src/board.rs`.
- **Your own assistant:** compose an `Edition`. The official one is composed the same way, in `crates/nib/src/main.rs`:

```rust
fn main() -> std::process::ExitCode {
    nib::cli::main(nib::Edition::standard().without("telegram").part(MyPart))
}
```

## Hearth

Hearth adds a task board, briefs at set times, folders it can read and edit with approval, a research helper, MCP servers and a web page. Take out a line in `editions/hearth/src/lib.rs` and that part is gone.

```bash
cargo run --release -p nib-hearth -- pack use packs/hearth
```

## Checks

| Command | What it establishes |
|---|---|
| `cargo test --workspace` | Behaviour, through the real assistant and the real program |
| `scripts/prove.sh` | The permission rules hold for every input within small bounds (Kani) |
| `scripts/mutants.sh` | Those proofs notice nine deliberate mistakes |
| `cargo run --release -p nib-lab -- demo` | The demonstrations, which check themselves |
| `cargo run --release -p nib-lab -- bench` | Timings on your computer |
| `nib guarantees` | Which of this applies to the configuration you are running |
