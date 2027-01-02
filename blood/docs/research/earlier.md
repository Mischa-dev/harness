# What the earlier harnesses teach about being extensible

Read from the code, not run: I built nothing and ran no tests here. Statements about test results and measurements come from each branch's
own files. Feature comparisons are in [capabilities.md](../capabilities.md) and [experiments.md](../experiments.md) and aren't repeated.

| Name here | Where | Commit |
| --- | --- | --- |
| Tern | PR 39, `tern/` | 462dec4 |
| Nib | PR 40, `nib/` | 693c37b |
| Assistant | PRs 36, 37, 38, `experiments/assistant/` | f6e3648, 5660434, 13e4732 |
| Personal agent | PR 35, `experiments/personal-agent/`, and its Codex variant | 22c3cbd, 0cafd22 |
| Rust runtime | `crates/` on this branch, plus PR 34 (memory) | 6060bf3 for PR 34 |

Paths below start at that folder. For Tern, `turn/` means `crates/turn/src/`, and so on.

## The best evidence: what a big addition had to touch

| Addition | New lines | What had to change in the existing core |
| --- | --- | --- |
| Assistant, PR 38: processes, services, deploys, undo | 2,723 | 8 lines: a fixed list that puts tool names into words (`src/parts/did.ts`) |
| Assistant, PR 37: Agent Workspace channel, wakes, knowledge, module | 3,026 | 40 lines in `server.ts`: a route couldn't bring its own way of checking who calls |
| Rust runtime, PR 34: evening turn, search of past days, taste | 2,194 | 22 files, among them the closed `WakeReason` enum, the state view, the daemon's wiring, the simulator and the prompts |
| Personal agent: Pi swapped for Codex | 559 for 196 | Host untouched, but the prompt, tool wrapper and quarantine were copied into the new engine and have drifted |
| Nib: Hearth edition (7d0749b) | about 950 | New public API: `Desk::infer` in `part.rs` (12 lines), `starts_calls` on tools (5), and changes to reminders and `assistant.rs`. The commit did other things too |

The Rust runtime took new *tools* easily. A new *moment* and a new *piece of state* is what spread over 22 files. The Assistant has a plug
point for both, and nearly nothing had to move.

## Tern: a small foundation you can swap parts of

| Extension point | Signature | Where |
| --- | --- | --- |
| Context | `ContextStrategy { name; build(&self, &dyn SourceView, &ContextInput) -> Result<ContextPlan, String> }` | `turn/context.rs:104` |
| Loop | `Driver { name; run(&self, Start, &mut dyn Host) -> End }` | `turn/driver.rs:73` |
| What a loop may do | `Host { model, call, stopped, status }` | `turn/driver.rs:19` |
| Tool | `Tool { spec; call(&ToolCtx, Value) -> ToolResult }`, or `tool(name, text, schema, closure)` | `turn/tools.rs:30`, `:42` |
| Model | `Provider { destination; stream(req, cancel, sink) -> Outcome }` | `model/lib.rs:241` |
| Outgoing channel | `Channel { name; send(target, text, key); lookup(key) -> Option<bool> }` | `assistant/outbox.rs:18` |
| Putting it together | `Builder.provider/context/driver/tool/clock/edition`, `cli::main_with(customize)` | `assistant/lib.rs:151`, `assistant/cli.rs:46` |

**Really replaced.** `editions/dated` (499 lines) brings its own context strategy and its own loop. The loop answers "list my reminders"
with no model call. Hooking them in takes 5 lines, and `main` 3; the commands and the data stay the same. `examples/ask` (54 lines) uses
only the model crate.

**What was left over.** `editions/dated/tests/replace.rs` wraps the old strategy in a counter and shows it did no work at all after the
swap. But the host plans context before *every* loop (`assistant/lib.rs:437`), so a loop that needs none still pays.

**What forces people inside**
- No `channel()` on the builder. Channels are made in `build()` (`lib.rs:196`), and Telegram is started by name in the CLI (`cli.rs:569`).
- Approval is for one tool by name: `PROTECTED = &["send_message"]` (`lib.rs:277`), and `protected()` (`:805`) only understands a recipient
  and a text. Your own tool can't ask for a yes.
- Built-in tools are added after yours, into a map. One with the same name replaces yours in silence.
- `ContextStrategy::build` isn't async, so a strategy can't ask a model. The "summary" is a list of keywords.
- Context is planned once a turn. A long turn has no way to shrink.
- A loop hands its messages back only at the end. A crash halfway loses the tool results.
- The docs say the host keeps the budget. I found no spending limit in the code.

**Developer experience.** Tool: about 10 lines. Strategy: about 60 for a small one. Channel: a fork. All of it needs a crate of your own and
a rebuild.

**Carry over**
- The host checks what a strategy returns (`check_plan`, `context.rs:174`): each cited passage must have been handed out, the size must fit,
  and the user's own words must end the request unchanged.
- Every turn records which strategy built it, so two can be compared on the same history.
- A pack that needs a strategy this program lacks is refused. It doesn't quietly fall back.

## Nib: parts put together into editions

| Extension point | Signature | Where |
| --- | --- | --- |
| Part | `Part { name; about; tools(&Arc<Desk>); offer(&Desk, question) -> Option<String>; destination; command; run(Arc<Assistant>, stop) }` | `nib/part.rs:25` |
| What a part may use | `Desk`: `decide(Question)`, `infer(Request, purpose)`, `call_from_script`, `store`, `config` | `nib/part.rs:58`, `:87`, `:127` |
| Putting it together | `Edition::bare/standard().context().driver().part().without().provider()` | `nib/part.rs:204` |
| Context | `Context { async select(&Brief, &dyn Material) -> Result<Selection, String> }` | `turn/context.rs:133` |
| Loop | `Driver { async run(&dyn Host, &mut Vec<Message>) -> Result<Stop, Halt> }` | `turn/driver.rs:38` |
| What a loop may do | `Host { question, context, infer, call, say }` | `turn/driver.rs:11` |
| Tool | `Tool { spec; effect; returns; starts_calls; call }`, or `function(…)` | `turn/tool.rs:95`, `:113` |
| Delivery | `Destination { name; deliver -> Delivered, NotSent or Unknown; has(key) }` | `nib/outbox.rs:30` |

**Really replaced or added.** Hearth is 34 lines that add two context strategies and six parts to the standard edition. Its Research part is
a subagent in 106 lines: the ordinary `Loop` with a different `Host` (`editions/hearth/src/research.rs:33`). Its briefs are an ordinary turn
started by an ordinary reminder. Its `OwnContext` (99 lines) lets the owner write a strategy as one 15-line `context.js`, run in the sandbox
for 13 ms a message. MCP and the web page are parts too, each added with one line.

**What was left over.** `edition.rs:73` compares request sizes: parts that are installed but off add exactly 0 bytes. Context is something
the loop asks for, so a loop that doesn't ask pays nothing.

**What forces people inside**
- **The official edition cheats.** `part.rs:201` says it "gets nothing the others cannot have". But the official Telegram part writes its
  own table through `pub(crate) Store::db()` and `write()` (`store.rs:239`, used in `parts/telegram/links.rs`). Outsiders get pairs of
  strings. So Board and Briefs each wrote their own lock file and file format, and a review then found bugs in both (a7bf68b).
- The core knows parts by name: `"terminal"` (`assistant.rs:206`), `feature("notes")` (`:777`), the `STARTING` list (`config.rs:247`).
- A part can't act before or after another part's tool or a turn, change a result, or hear of events.
- Passage kinds are a closed enum, `Note`, `Said`, `Replied` (`turn/context.rs:29`). A part can only offer text.
- When a turn outgrows `input_bytes` it ends with "Nothing was sent" (`assistant.rs:585`). Nothing shrinks it.
- A `Desk` can't be made outside the crate, so a part's tools can't be tested without a whole assistant.

**Developer experience.** Tool: about 10 lines. Strategy: about 60. A strategy wrapping another: 72, mostly passing methods through.
Outgoing channel: small. Two-way channel: 1,432 lines for Telegram, and an outsider can't copy its storage. A crate and a rebuild, except
for `context.js`.

**Carry over**
- `Desk::decide`: any tool can put a question to the person, and the time they take doesn't count.
- `Desk::infer`: a part's model calls count against the same limits and show in the trace with a purpose.
- `Output { data, view, complete }`: programs get the data, the model gets the short view, and a cut result says so.
- A tool that was stopped while acting is *uncertain*; one that only read has just failed (`assistant.rs:559`).
- `agent.toml` can only ask; `local.toml` holds what the owner granted. `nib explain` says why something is on.
- `Tools::add` refuses a second tool with the same name (`tool.rs:168`).

**Measured, and humbling.** Simply allowing 16 KB of notes beat three cleverer strategies: 23 of 23 against 20 of 23. With a real 4B model
the gain in answers was only 18 against 17 of 24. One tool made for the job got 4 of 4 calendar questions right; plain calls and Code Mode
got 0 of 4.

## Assistant: a registry and a folder to drop files in

All in `src/registry.ts` (460 lines). Each built-in part uses the same functions as an extension.

| Extension point | Signature | Line |
| --- | --- | --- |
| Engine, the whole loop | `registerEngine(name, factory)`; `Engine.run(TurnRequest) -> TurnResult` in `engine.ts:76` | 19 |
| Tool | `registerTool((ctx) => ToolSpec, ToolSpec[] or undefined)` | 55 |
| Reason to wake | `registerWake(kind, (assistant, event, body) => Plan)` | 77 |
| Channel | `registerChannelKind(kind, (settings, name) => { name, start, stop, message, card })` | 97 |
| Prompt | `registerSection({ name, where: 'system' or 'state', order, render })` | 131 |
| Hooks | `registerHook('start', 'stop', 'tick', 'turn:before', 'turn:after', 'message' or 'request', fn)` | 173 |
| Results | `registerResultFilter((tool, text, ctx) => text)` | 212 |
| The rest | shell wrapper 201, route 236, settings with schema 272, `provide` and `use` 300, terminal command 335, incoming reader 352, cards 392 | |

**Really replaced.** The engine (Pi, or a scripted one). About 49 parts are registered this way, and `parts.without` removes one. Context
belongs to Pi: there is **no** plug point for it.

**What forces people inside**
- The registry is honest but the real API isn't it. Only about 3 of the 49 parts import nothing else; 28 import `assistant.ts`, a class of
  1,836 lines. Docs tell authors to import by the path of the checkout.
- The registry is global, so there is one assistant per process.
- A tool can't say what it does to the world. `policy.ts:1357` allows every own or extension tool as "One of my own tools". An extension
  runs with full power, and nothing isolates it.
- A tool can't say in plain words what a call did, hence the edit to `did.ts`.

**Developer experience: the best here.** One file in `~/.assistant/extensions/`, no build.

Write the file and restart: a tool is about 17 lines, a prompt section 8, a send-only channel 20 to 35 plus one entry in the settings. A
context strategy isn't possible.

- `assistant doctor` loads each file against a stand-in registry that only takes notes, and says what it adds or `weather.ts:12` where it
  fails (`src/cli/extensions.ts`). A new plug point shows up there by itself.
- `test/docs.test.ts` takes every extension example out of the docs, loads it, and fails if one of the 15 plug points or 7 hooks has no
  working example.
- A hook that throws is logged and skipped, and a broken section is left out.

## Personal agent: one file as the only seam

`assistant.mjs:7` imports `think`, `tool`, `provider` and `quarantine` from `harness.mjs`. Replacing that file replaced Pi with Codex, and
identity, approvals, memory, schedules and the policy process stayed. But the seam was drawn around too much: the prompt, the tool wrapper
and the quarantine sat on the engine's side and had to be written twice. Codex also kept offering a tool of its own, so an adapter rewrites
every request. **Lesson:** an engine gets a finished prompt and a finished tool list, and owns neither.

## Rust runtime: the best idea about safety, no way in

- `Tool { spec; effects(&args) -> Result<Vec<Effect>, ToolError>; run }` (`crates/tools/src/tool.rs:70`). Effects are worked out for *each
  call* and judged in one place (`executor.rs:102`). Nib has one effect per tool, Tern none, the Assistant none.
- `Checkpoint` (`crates/loop/src/wake.rs:81`) saves results within a batch, which Tern and Nib don't.
- No extension API. Every tool is wired by hand in `crates/daemon/src/agent.rs:301` to `:451`.
- Effects can lie. A review (branch `codex/harness-findings-20261111`, H07, open) found that `memory_write` declares a file write and also
  runs git. Nothing checks a declaration against what happens.

## Where Blood stands against this

`Toolbox` already has the Rust idea (`walls/tool.blood`), and `examples/shop` is a real outside consumer in 44 lines. But `full/staff.blood`
has the Rust problem too: `Toolbox.All` lists each source of tools by hand in `specs`, `effects` and `run`, so a tool for the full agent is
an edit in three places. I found no public way in `docs/building.md` to add a moment, a prompt section or storage. I read its docs and these
files, not all of its code.

## The ten lessons, most valuable first

1. **Built-in features must use the public door, and a check must enforce it.** Nib promised this and broke it in its own Telegram part; the
   Assistant's parts lean on a 1,836-line class. *For Blood:* move Workspace, MCP and crew onto the extension API (`full/phone.blood`
   already stands outside), and fail the build if one reaches past it.
2. **Open moments, state and events, not only tools.** PR 34 touched 22 files for one new moment and one new piece of state. With hooks and
   sections, PRs 37 and 38 changed 40 and 8 lines of core. *For Blood:* reasons to wake, prompt sections and before/after hooks are
   registered, never a closed enum.
3. **The host keeps the authority; everything else can be swapped around it.** Tern's and Nib's loops reach the world only through `Host`,
   and the Codex swap left approvals and memory alone. *For Blood:* context, loop and model are replaceable; the log, walls, budget and
   delivery aren't. One path for every call and request.
4. **Judge effects per call, and let any tool ask for a yes.** Tern's approval knows one tool name. The Assistant lets every extension tool
   through. The Rust `effects(args)` is right, but H07 shows it can lie. *For Blood:* keep `effects`, and enforce it where it can be (files,
   programs, network), not just declare it.
5. **Give extensions real storage.** Transactions, keys against doing things twice, and deletion that follows the source. Nib offered string
   pairs, so two parts invented lock files and both had bugs. *For Blood:* a named space in the same store and the same flush, so it stays
   cheap.
6. **What is off or replaced must cost nothing, and a test must say so.** Tern counts calls to the old strategy; Nib compares bytes. Tern
   still plans context for loops that ignore it. *For Blood:* add "installed and off" and "replaced" to the performance checks: bytes,
   memory, CPU, wakeups.
7. **One file, no build, a doctor, and docs that are tests.** The Assistant needs 17 lines and a restart, Tern and Nib a crate and a
   compiler. *For Blood:* compiled layers for what must be fast, plus a file or a small program for the rest, like Nib's 15-line
   `context.js`. This matters most in a language few people know.
8. **A context strategy needs more than a function from history to text.** Async, a metered way to ask a model, bounded views with ids, open
   kinds of passages, a check by the host, and a second call when a turn grows. Tern lacks async, Nib dies at the limit, the Assistant has
   no such plug point at all.
9. **A tool describes all of itself, and names never collide in silence.** Schema, effects, limits, words for the log and the approval, data
   and view, whether the result is complete. PR 38 had to edit `did.ts`; Tern overwrites your tool; Nib refuses the second. *For Blood:* put
   all of it in the tool's own value.
10. **Compose before adding a system, and measure before adding cleverness.** Nib's subagent is the same loop with another host, and its
    briefs are a turn plus a reminder. More room beat three clever strategies. *For Blood:* build each consumer from what exists, and add to
    the core only what a consumer proved missing, as Hearth did with `Desk::infer`.

Smaller ones: routes and channels must bring their own check of who is calling (PR 37). Save each tool result as it arrives. Keep no global
registry, since many agents share a process. Packs ask and owners grant.

## What this evidence can't show

Tern never ran against a hosted model, Telegram or MCP, and Nib ran only against small local ones. The consumers came with their harness, in
the same branch. I found none written by an outsider.
