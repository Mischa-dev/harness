# Good morning: tern

```bash
cd tern && cargo build --release --workspace && ./target/release/tern
```

That opens a terminal chat on the **offline model**. No key and no network are needed, and nothing leaves the process. Your data lives in `~/.local/share/tern`; set `TERN_HOME=/tmp/x` to play in a throwaway home. Use `tern setup` to pick a real model (Anthropic, OpenAI or Ollama through the genai adapter), and `tern help` for the full list of commands.

Each claim below is labelled **proved** (Kani), **tested** (automated test), **measured** (a number from a run), **proposed** (design not yet exercised) or **unknown**.

## Commands

| what | command |
|---|---|
| All five demonstrations, offline, on fresh temporary state | `./scripts/demo.sh` |
| Full test suite (48 tests) | `cargo test --workspace --all-features` |
| Minimal-edition tests | `cargo test -p tern --no-default-features` |
| Lint and format | `cargo clippy --workspace --all-targets --all-features -- -D warnings && cargo fmt --check` |
| Formal check of the one-use grant decision | `./scripts/prove.sh` (needs `cargo install kani-verifier && cargo kani setup`, already done here) |
| Context experiment | `./target/release/tern-lab context lab/cases/training.json lab/cases/fresh.json lab/cases/fresh2.json` |
| Code Mode experiment | `./target/release/tern-lab codemode` |
| Costs and performance | `./target/release/tern-lab bench` |
| The other edition | `./target/release/tern-dated` (same CLI, adds the `dated` strategy and the `direct` loop) |

The Code Mode tests need the release worker: `cargo build --release -p tern-codemode`.

## What is in the box

All of this is in its own Cargo workspace under `tern/`. The repository's existing teammate-runtime crates are untouched.

| crate | role | runtime deps |
|---|---|---|
| `tern-model` | the inference vocabulary (`Request`, `Event`, `Outcome`, `Provider`, `Cancel`) plus the offline `Scripted` and `Reader` models | 12 crates |
| `tern-genai` | one provider adapter (genai 0.7) with a pinned destination; provider JSON stays here | |
| `tern-turn` | tools (schema validation, 16 KiB result bound), context strategies with a host-side plan audit, the turn loop (`Driver`/`Host`) | |
| `tern-approval` | the pure one-use grant `decide()`, with its Kani harnesses | none |
| `tern` | the assistant library and the `tern` binary: SQLite store, notes, reminders, journaled delivery, Telegram, packs, skills, setup, Code Mode host, optional MCP | |
| `tern-codemode` | the separate sandbox worker (QuickJS inside Wasmtime, via modebox-core) | |
| `tern-dated` | an edition composed **from outside** through public extension points | |
| `tern-ask` | an independent consumer of `tern-model` + `tern-genai` that knows nothing about the assistant | |
| `tern-lab` | the experiments | |

## The five demonstrations

### 1. Terminal chat: tested
- Streaming, plus Stop in under 400 ms with partial text marked `[interrupted]` (**tested**, `tests/assistant.rs`). In the terminal, Ctrl-C stops the answer; pressing it twice at the prompt quits.
- Restart keeps notes. Notes can be edited with history kept, and "forget" erases the text, history included (**tested**).
- A temporary chat (`--temp`, `/temp`) writes nothing and is not offered the note or reminder tools (**tested**).
- One real provider adapter is tested against recorded SSE wire traffic (Anthropic and OpenAI shapes, a cut-off stream, auth failure, unreachable host, cancel): 7 tests (**tested**). **No live model was called**: there were no credentials, and the brief did not authorize a budget. Real-model behavior is **unknown**.
- The deterministic offline route: `tern ask hello` → `Hello.` (**tested**).
- An independent consumer: `tern-ask --offline hello` (**tested** by the demo script).
- More clients: `tern ask --json`, `tern rpc` (JSON lines; manually checked, streaming events plus a done report), and Telegram.

### 2. Replace the context strategy: tested and measured
`tern-dated` installs a `dated` strategy without touching the standard turn. The model, conversation, protections and client stay fixed:

| | April 3 | April 10 |
|---|---|---|
| standard | North Hall ✗ | North Hall ✓ |
| dated | **Library** ✓ | North Hall ✓ |
| back to standard | North Hall ✗ | North Hall ✓ |

- The displaced strategy did **zero** work. This is asserted with a call counter wrapped around it (**tested**, `editions/dated/tests/replace.rs`). The trace also shows `0 summaries made` for dated turns.
- Switching back preserves history: every message and every turn record is still there, each labelled with the strategy that produced it (**tested**).
- Evidence for each date is inspectable without calling the model: `tern-dated context dated --preview "Where am I going tonight?"`.

### 3. Code Mode: tested and measured
It is off by default. With it off there is no `code_run` tool, no prompt text and no worker (**tested**). With it on, the per-request prompt grows by about 94 est. tokens of system text plus the tool description (**measured**: 910 vs 562 est. tokens with the calendar source).

| | correct answer | rounds | est. tokens | names/titles disclosed to model |
|---|---|---|---|---|
| direct tool calls | yes | 4 | 2,772 | 11 |
| Code Mode | yes | 2 | 2,071 | 0 |
| aggregate tool (cheap baseline) | yes | 2 | 1,071 | 0 |

These model turns are **scripted fixtures**. They test the host, the worker and the costs, **not** whether a model would write that script; that remains **unknown**.

**Tested:**
- Expected answer `{"nights":[{"date":"2031-04-08","conflicts":1},{"date":"2031-04-10","conflicts":1}]}`.
- A failed page 2 makes the run `complete:false` even when the script swallows the error and returns ok.
- An empty calendar counts as complete.
- Operations outside the grant are simply undefined. So are `fetch`, `require` and `process`.
- Stop takes under 1.5 s, including cold start.
- Memory, output and malformed-input cutoffs work, and no state carries over between runs.

**Measured:**
- Worker cold start is about 1.0 s. A warm run takes 10–15 ms. Peak RSS is 20 MB warm and 114 MB cold (compiling).
- The aggregate tool beats Code Mode on this task. An honest reading is that a purpose-built tool is the better answer for a fixed question.
- On the easy task ("when are my rehearsals"), Code Mode loses: 1,784 vs 1,021 est. tokens.
- With 400 irrelevant events, the direct path showed the model **4 results cut at 16 KiB**, which is silent data loss for a real model. Code Mode stayed at about 2.1k tokens and got it right.

### 4. Survive a bad evening: tested and proved
Delivery is journaled: reserved → dispatching → delivered/failed/unknown. The real `tern` binary is aborted with `TERN_CRASH` and then restarted (**tested**, `tests/crash.rs`, and reproduced by `scripts/demo.sh`):
- **Killed before the destination accepted:** the restart sees `interrupted before sending`, sends once, and the inbox has exactly 1 line.
- **Killed after the destination acted**, on a channel that can look up by idempotency key: reconciled as delivered and not resent.
- **Same, on a channel that cannot look up:** marked **unresolved**, with "may or may not have arrived … Not resent." Two more restarts still produce 1 line. The owner resolves it with `tern reminders resolve ID sent|resend`.

One-use approvals (messaging other people) work as follows:
- `decide()` is a pure function, serialized by an SQLite `BEGIN IMMEDIATE`.
- Approve, Stop and Revoke contend for a single use. Refusal sends 0, approval sends exactly 1, and Stop before approval sends 0 (**tested**).
- 40 rounds of real-connection contention, plus restart, mismatch and expiry (**tested**).
- **Proved** with Kani on the real `decide()`:
  - `one_use_grant_vs_stop`: 203 checks, 0 failed, 0.5 s.
  - `valid_uncontested_acceptance_proceeds`: 115 checks, 0 failed.
  - A deliberately broken variant **fails** with "a one-use grant was used twice", which shows the harness can catch the bug it targets.
  - The bound is at most 4 events per run (unwind 6).

### 5. One improvement: measured, with losses reported
Candidates were standard, standard with a 40-message window (the "include more history" option), newest-first (cheap baseline), dated as first written (`dated-r1`), and dated after one round of changes.

| strategy | training (6) | held-out #1 (14) | held-out #2 (16, never tuned on) | mean est. tokens |
|---|---|---|---|---|
| standard (live) | 4 | 3 | 2 | 363 |
| standard-wide | 4 | 3 | 2 | 385 |
| newest-first | 5 | 7 | 7 | 367 |
| dated-r1 | 6 | 8 | 6 | 414 |
| dated (r2) | 6 | 11\* | **9** | 422 |

\* **Contaminated**: r2's two changes (month-less ordinals like "the 11th", and "from now on" counting as a standing arrangement) were made **after** looking at held-out #1's failures. Held-out #2 was then written by an independent agent that read no code, frozen at `lab/cases/fresh2.frozen.json`, and run once. Nothing was tuned on it afterwards.

**Honest reading:**
- dated beats standard clearly.
- dated-r1 did *not* beat the cheap newest-first baseline on held-out #2 (6 vs 7). r2 does (9 vs 7).
- All strategies still fail most of held-out #2. The cases cover cancelled exceptions, two activities on one day, gaps, time-of-day changes, and "next Thursday".

All of this runs on the offline `Reader`, a deterministic stand-in that quotes the first evidence line sharing a word with the question. A real model may do better or worse with the same evidence; that is **unknown**.

**The live version is unchanged:** `tern` still uses `standard`. Switching is the owner's call: `tern-dated context dated`, or apply `packs/rehearsal-keeper`.

Reports: `lab/results/context.md` (all three sets), `context-baseline.md` (before any change), `context-heldout-v1.md` and `context-heldout-v2.md` (first runs).

## Beyond the demos

| | status |
|---|---|
| **Easy setup**: `tern setup --describe "Use Ollama, turn off Telegram, keep everything else" [--apply]` previews accounts, always-on needs, data destination and stranded reminders | tested (local keyword parser, no model) |
| **Reliable reminders**: "in 20 minutes", "18:30", "tomorrow 9:00", ISO; missed-while-off policy (`deliver_late`/`skip`); a missing channel **pauses** instead of falling back | tested |
| **Paired Telegram**: 6-digit single-use pairing code, 10-minute expiry; unpaired chats refused; groups get identity `room:telegram:<chat>` and cannot see private notes; update dedupe | tested via the handler; **never run against the real Bot API** (no token, not authorized) |
| **Identity separation**: owner vs room identities, no private notes in a room's request | tested |
| **Agent packs**: `tern pack inspect DIR` is passive; access is granted only by `apply --grant X` and only if the pack asked; executables are listed but never installed; owner removals survive updates; an edition without the needed strategy refuses (no fallback) | tested (`editions/dated/tests/pack.rs`) |
| **Skills**: SKILL.md folders; only *selected* skills cost anything; 100 installed but unselected skills add **0 bytes** | measured |
| **Optional MCP** (`--features mcp`, rmcp 3): only servers marked `trusted` start, only owner-selected tools appear (`mcp_<server>_<tool>`), the env is cleared (a parent secret is not inherited), results are labelled outside content, arguments are validated before sending | tested against a scripted stdio server |
| **Minimal vs richer edition** | measured: minimal 12.2 MB / 162 crates, default (+Telegram) 15.3 MB / 187, +MCP 17.9 MB / 197 |
| **Performance** | measured (release): `tern status` 3.5 ms; offline `ask` 6.6 ms and 13 MB peak RSS; harness work per turn before the model request: median 0.37 ms, p95 0.56 ms; whole turn incl. fsync 0.6 ms; startup unaffected by 2,000 notes |
| **Release artifacts** | see the end of this file |

## Decisions to revisit
1. **Offline Reader as the judge.** It is deterministic and free, but crude. It matches exact words, so "Where is choir tonight?" makes it skip the Library line, which lacks the word "choir" (see the reproduced failure below). A paid real-model run of `tern-lab context` is the next step, and it needs your budget.
2. **genai as the adapter.** It covers many providers with one crate, but pulls in about 180 crates. A hand-written Anthropic/OpenAI adapter would be smaller.
3. **Code Mode's worker is 19 MB and cold-starts in about 1 s.** For fixed questions an aggregate tool wins. I would keep Code Mode opt-in, as now.
4. **dated r2's changes were made with sight of held-out #1.** Anything further needs a third fresh set.
5. **The 16 KiB model-facing result cap** silently truncates large direct tool results (the model sees `[truncated]`). Paging or summarizing at the source would be better.
6. **Setup parses descriptions with keywords, not a model.** That is predictable, but narrow.

## One before/after trace (April 3, "Where am I going tonight?")

**Before** (standard): 17 passages read, 1 summary made. The summarizer kept the standing statement and dropped the one-off "For April 3 only…" because it reads as non-standing. The model received:
```
Notes the user asked you to keep:
- [note:1] Choir rehearses Thursdays at North Hall at seven.
Earlier in this conversation (summary):
- [msg:1] Remember that choir rehearses Thursdays at North Hall at seven.
```
→ "North Hall" (wrong).

**After** (dated): 9 passages read, 0 summaries. 14 older messages were not read at all. The model received:
```
This question is about thursday 2031-04-03 (today).
- [msg:7] For April 3 only, we're rehearsing at the Library instead. Same time. (about this date; said 2031-04-01)
- [msg:1] Remember that choir rehearses Thursdays at North Hall at seven. (recurring thursday; said 2031-03-28)
```
→ "Library" (right). On April 10 the same strategy leaves msg:7 out, because it is about another date.

## Reproduced failures
1. **Code Mode child calls were cut at the model-facing 16 KiB limit.** I reproduced this in `tern-lab codemode`: with 100-event pages, the script got a truncated value and threw a `TypeError`. The host correctly reported `complete:false`, but the run failed.
   - **Fix:** script child calls now use the script value limit of 64 KB (`Toolbox::dispatch_within`).
   - **Before and after:** see commit `d603c19`.
2. **An open failure.** With dated selected, "Where is choir tonight?" on April 3 returns North Hall, because the offline Reader skips the Library line, which never says "choir". Repro: `scripts/demo.sh`, section 2, with that question substituted. A real model probably handles this, but that is **unknown**.

## What is incomplete or simulated
- **No live model, Telegram or MCP server was contacted.** Everything was tested against local fakes: recorded SSE, a handler-level Telegram test, and a scripted MCP server.
- **Code Mode scripts are fixtures,** not model-written.
- **The "sim" message channel is a file** (`sim/outbox.jsonl`), so nobody real is messaged.
- **Reminders are delivered only while `tern serve` or a chat is running.** There is no OS-level service install.
- **The one-file TypeScript edition** was optional, and I dropped it early.
- **Nothing was pushed or published,** per the brief. The commits are on the local branch `claude/sweet-thompson-vs74bg`. Pushing and opening a PR are left for your approval.

## Where data lives
- `$TERN_HOME`, else `$XDG_DATA_HOME/tern`, else `~/.local/share/tern`:
  - `tern.db` (SQLite, WAL, mode 600)
  - `config.toml`
  - `inbox.jsonl`
  - `sim/outbox.jsonl`
  - `skills/`
  - `codemode-cache/` (mode 700)
- Model keys are read only from the environment variable named in config. They are never stored in the database, traces or prompts.
- `tern where` prints all of this, plus where model requests go.

## Release artifacts (cargo-dist 0.34)
`dist build --artifacts=local --target x86_64-unknown-linux-gnu` builds `target/distrib/`:
- `tern-…tar.xz` (4.6 MB)
- `tern-dated-…tar.xz` (4.7 MB)
- `tern-codemode-…tar.xz` (4.7 MB)
- `.sha256` checksums, which verify

I unpacked the `tern` archive and ran `tern ask hello` on fresh state: **tested**. For Code Mode, put `tern-codemode` next to `tern` (or set `TERN_CODEMODE_WORKER`).

The config is `dist-workspace.toml`:
- Targets: Linux and macOS on x86_64 and arm64. Windows is excluded because the Code Mode worker supports only Linux and macOS.
- Only the Linux x86_64 build was run here.
- No CI workflow and no installer script were generated. Both need a hosting URL and your approval to publish.
