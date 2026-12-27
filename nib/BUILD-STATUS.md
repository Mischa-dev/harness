# Build status

Working name: `nib`. Its own Cargo workspace inside `nib/`. Nothing outside this folder was changed. Start with `MORNING.md`. How to use and change it is in `README.md`.

## Done
- **Foundation:** model interface, provider adapter, context strategies, loop and tools as separate crates. `scripts/boundaries.sh` checks that none pulls in what it should not.
- **Assistant:** terminal chat, notes with dates, reminders, approvals and sending, Telegram, packs, skills, cost limits, backup and restore.
- **Optional:** Code Mode (separate program), MCP, web page, one-file JavaScript context.
- **Hearth:** the larger edition, made only from public parts.
- **Evidence:** Kani proofs of the permission rules, crash tests on the real program, two experiments, benchmarks.

## Checks
- `scripts/check.sh` runs everything except the proofs. `scripts/prove.sh` runs the proofs and `scripts/mutants.sh` shows they notice mistakes.
- `scripts/dist.sh` builds the downloads for this kind of computer.

## Not done
- Never run on macOS. It compiles for Apple silicon there. Windows is untried.
- Telegram has only talked to an imitation of its server. Hosted models have only been tested against recorded and invented responses.
- No automatic release pipeline, signing or updates.
- The comparison with Hermes in section 8 of the brief was not attempted.
- No licence file. `Cargo.toml` says MIT.

## Open defects and limits
- A small local model (Qwen3 4B) ignored the calendar and guessed with ordinary calls and with Code Mode. See `MORNING.md`.
- The work nib does in a small turn is at the edge of the 2 ms goal when the disk is included.
- MCP: approval of a server started through `node` or `npx` covers the command and not the script it runs. `pattern` and `oneOf` in schemas are refused.
- Code Mode: the memory limit covers the program's heap and not the whole helper. The helper has no kernel sandbox of its own.
- Confined experiments need Linux. They can limit the network to one port number and not to one host.
- `summary` requests stop after six portions of about 60 KB, so a very long conversation without a summary loses its earliest part from context. `recall` still finds it.
