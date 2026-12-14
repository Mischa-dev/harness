# Personal assistant · v:a.0.0.1-codex test

This is a sibling of [the Pi experiment](../personal-agent/README.md), based on
[Harness #35](https://github.com/Mischa-dev/harness/pull/35) at
`85509b60015181a6b06cd20733328c29ef275b63`. The agent loop is the published
[OpenAI Codex CLI](https://github.com/openai/codex), pinned to `@openai/codex`
0.177.1. There is no Pi runtime dependency or fallback. No server migration,
GitHub access, Codex login, or real Workspace account is needed for the demo.

## Try it from the repository root

Use Node 24.22+ and a stable Rust toolchain with a C compiler. Keep Cargo's
default target directory; the policy bridge resolves `target/debug/personal-policy`.

```sh
cd experiments/personal-agent-codex && cargo build --locked -p harness-tools --bin personal-policy && npm ci --ignore-scripts --no-audit --no-fund && npm run demo
```

The install downloads dependencies. The demo runs locally, then exits. It creates
a disposable profile, starts the actual HTTP dashboard, requests a private text
draft through Codex, downloads it, and checks that a proposed procedure is absent
until approved and cannot be approved twice. Only the Responses model endpoint
is scripted. The CLI, Rust policy process, SQLite, scheduler and dashboard are
real. A passing demo verifies the integration, not model judgment.

`npm test` runs the demo and the other integration tests. In particular it checks
that a file read goes to a fresh tool-free reader, private context stays out of
project turns, rejected native actions have no partial effects, and cancelling a
stalled turn leaves the next turn usable. It also checks image isolation,
reasoning replay, request limits, usage accounting and redirect refusal.

## Use a real model, explicitly

1. In this folder, run `npm start` once. It creates a private `profiles.json` and
   exits. Keep the generated dashboard key local. Do not copy Pi's data directory
   or share a running Workspace agent identity with the Pi instance.
2. Set the profile's `model` to the exact model ID your trusted **local** proxy
   offers. Leave `provider` set to `codex`. Set `baseUrl` to its API prefix, e.g.
   `http://127.0.0.1:8080/v1`. The proxy, not the CLI or profile, supplies provider
   authentication in place of the placeholder `Bearer local-proxy`. A real proxy
   may incur inference charges; the user's Codex subscription is not inherited.
3. The proxy must support `POST /v1/responses` (or your prefix + `/responses`),
   `stream: false`, `store: false`, functions, usage counts, and for reasoning
   models, encrypted reasoning replay. Chat Completions-only or Anthropic
   Messages-only proxies are not interchangeable. Optional image input requires
   `"capabilities": {"input": ["text", "image"]}` and a vision-capable model.
4. `npm run check` checks configuration, not inference. It also contacts any
   configured Workspace or MCP servers, so start with the generated empty
   connections. `npm start` then serves [the dashboard](http://127.0.0.1:7432/)
   on loopback. Use `PORT` and `HARNESS_CODEX_DATA` to override the port and data
   folder. The Pi service's `PERSONAL_DATA` is deliberately not reused.

The [host guide](../personal-agent/README.md) describes jobs, user decisions,
memory and optional integrations. Use `npm run check -- discover` here. For the
bundled Google connector the script path in this version is `.runtime/google.mjs`.
Use dedicated disposable accounts when testing. No live connector, real model,
or URL-only Workspace attachment download was verified by the local demo.

## Design evaluation

**Keep the host. Compare the engine.** The valuable part of #35 is that the
model does not own the assistant's durable identity, approvals, memory, schedules
or authority to act. Those belong to Harness. `build.mjs` copies a fixed list of
engine-neutral sources from the sibling at build time and re-exports its Rust
gateway in place. It never copies profiles, keys, data or Pi dependencies.
`.runtime/` is generated automatically before start, check, test and demo.

**Why App Server rather than a JSON plan from `codex exec`?** A schema-constrained
one-shot plan would leave the entire tool loop to a new JS planner. Instead
`app-server.mjs` starts a fresh, ephemeral Codex App Server over stdio for each
turn, registers the current scope's dynamic tools, and answers `item/tool/call`.
Codex itself carries the call and result into its next round. A tool name is
prefixed `harness_` to avoid native tool collisions. Only the host selects the
handler and grant, and the existing policy executor must authorize its arguments.

**Why the local Responses adapter?** In a real CLI probe, even a read-only thread
without an execution environment still advertised helpers such as `view_image`.
Prompting a model not to use them is not a boundary. `responses.mjs` rebuilds each
outbound request with just the assistant prompt, question, scoped functions and
Codex's in-turn history. It validates the complete bounded response before
releasing any action to Codex. Native tools and unexpected app-server requests
are refused. Each approved command is bound to its call ID, tool and arguments
once. A separate reader gets no tools, history, private instructions or output
stream back to the dashboard. A temporary HOME, CODEX_HOME and empty working
directory are removed after each turn. Use a trusted host; this is not OS-level
multi-tenant isolation.

**What this costs.** Starting a CLI per turn/reader adds latency, and the bridge
buffers one response at a time. Tool progress is visible, but the final text is
published as a unit, not streamed word by word. No cross-turn Codex resume,
ambient plugins, local shell or inherited Codex credentials. Dynamic tools are
an experimental CLI interface: rerun `npm test` before upgrading. Pi remains the
simpler option for heterogeneous model endpoints or token streaming.

**Budgets.** Each upstream model request reserves one profile call, including
additional tool rounds and isolated reads. Defaults: 80 chat and 8 background
calls per UTC day, at most 10/6 requests per foreground/background loop and 16
tool calls per loop. Set `backgroundCalls` to zero to disable background inference.
The adapter checks a 125,000-character context bound excluding images, limits
output to 1,800 tokens, and rejects missing usage. Optional `dailyTokens` and
`dailyUSD` use reported usage from completed requests; in-flight or interrupted
requests can overshoot. For USD limits configure per-million-token
`capabilities.cost.input` and `capabilities.cost.output`, optionally `cacheRead`.
Zero recorded cost without configured rates is not evidence of free inference.

**Recommendation:** keep this as a comparison branch until a disposable live
proxy run measures intent quality, first-result latency, calls and cost against
Pi on the same private-draft task. Observe whether each engine waits for approval
and respects a correction. Do not compare only whether either one can write a file.
