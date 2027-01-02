# How the best other harnesses really work

Read on 24 December 2026 from the published packages and source. I ran none of them, so there are no start times or memory figures of my own. What users say comes from web search and is
second-hand. "Not verified" marks what I couldn't check.

| System | Version read | Source | Licence, language |
| --- | --- | --- | --- |
| Pi | 1.11.0 (21 Dec 2026) | npm `@earendil-works/pi-coding-agent`; the old `@mariozechner` scope stopped at 0.73.1 | MIT, TypeScript |
| Hermes Agent | 1.0.6 | GitHub `NousResearch/hermes-agent`, main. PyPI is stale at 0.19.0 (July) | MIT, Python |
| OpenClaw | 2026.12.19 | npm `openclaw` | MIT, TypeScript |
| Claude Code | 2.1.357, Agent SDK 0.3.357 | npm `@anthropic-ai/claude-code`, `claude-agent-sdk`; docs at code.claude.com | Closed |
| Codex | 0.180.0 | npm `@openai/codex`; source tag `rust-v0.180.0` | Apache-2.0, Rust |
| OpenCode (the extra one) | 1.19.6 (17 Nov 2026) | npm `opencode-ai`, `@opencode-ai/plugin`. Types only, not the source | TypeScript |

Paths below start at each package or repository root.

## Weight

| | Installed, Linux x64 | Needs | Fixed cost per request |
| --- | --- | --- | --- |
| Pi | 125 MB in 123 npm packages, of which 25.7 MB its own | Node ≥ 22.19 | about 1,500 tokens (reported) |
| OpenClaw | 694 MB in 486 npm packages, of which 365 MB its own | Node ≥ 24.16 <25, or ≥ 26.1. Docs: 1 GB RAM minimum, 2 GB recommended | not found |
| Hermes | 401 MB as a checkout, before Python packages | Python ≥ 3.11; the installer adds Node, npm, pnpm, ripgrep, FFmpeg | 10,000 to 20,000 tokens (reported for older versions) |
| Claude Code | 326 MB, one binary | nothing | not found |
| Codex | 436 MB; the main binary is 317 MB | nothing (Node for the npm wrapper) | not found |
| OpenCode | 216 MB, one binary | nothing | about 5,100 tokens (reported) |

npm totals are added up from registry sizes with my own resolver, without installing. They are close, not exact. For Claude Code and OpenCode I count one binary; npm may fetch spare
variants as well. Reported tokens: Pi and OpenCode from bitdoze.com; Hermes from issue #4379 (13,900), a Reddit post (20,500) and a blog (10,400). A December test by Upstash is said to
have peaked at 141 MiB for Pi and 529 MiB for OpenCode on the same review. I only saw the search summary of the bitdoze and Upstash pages; both sites are blocked here.

## Pi

**Extension.** One TypeScript file that exports `(pi: ExtensionAPI) => void | Promise<void>`. It is loaded without a build step, inside the process, with all your rights. Found in
`~/.pi/agent/extensions/` (`*.ts`, `*/index.ts`, or a `package.json` with `pi.extensions`), in `.pi/extensions/` once you trust the project, in settings, or with `-e path|npm:|git:` for
one run. `/reload` picks up changes. Sources: `docs/extensions.md`, `dist/core/extensions/types.d.ts`.

**All 41 events.** The handler is `(event, ctx) => result | void`. What it may return follows the arrow.

| Group | Events |
| --- | --- |
| Start and resources | `project_trust` → trusted, remember · `resources_discover` → skill, prompt and theme paths · `mcp_servers_change` |
| Session | `session_start` · `session_info_changed` · `session_before_switch` → cancel · `session_before_fork` → cancel · `session_before_compact` → cancel or your own compaction · `session_compact` · `session_compact_failed` · `session_before_tree` → cancel, summary, instructions, label · `session_tree` · `session_shutdown` |
| Input | `input` → continue, transform, handled · `user_bash` → other operations, or a result |
| Run | `before_agent_start` → message, system prompt · `agent_start` · `agent_end` · `agent_before_settle` → entries, continue · `agent_settled` · `turn_start` · `turn_end` → entries, continue |
| Context and model | `context` → messages · `context_with_system` → messages · `cache_warming_decision` · `before_provider_request` → payload · `before_provider_headers` (edit in place) · `after_provider_response` · `provider_stream_event` · `model_select` · `thinking_level_select` |
| Messages | `message_start` · `message_update` · `message_end` → message |
| Tools | `tool_call` → block, reason, terminate; input can be edited · `tool_execution_start` · `tool_execution_update` · `tool_execution_end` · `tool_result` → content, details, structured content, error, usage |
| Interface | `ui_prompt_start` · `ui_prompt_end` |

**All methods on `pi`.**
- Register: `registerTool`, `registerCommand`, `registerShortcut`, `registerFlag`, `registerMessageRenderer`, `registerEntryRenderer`, `registerToolRenderer`,
  `registerMarkdownTransformer`, `registerProvider`, `registerMcpServer`, `registerVirtualModel` (picks a model per request), `registerPendingNamespace`; and `unregisterProvider`,
  `unregisterMcpServer`, `unregisterVirtualModel`.
- Act: `sendMessage` (steer, follow up or next turn), `sendUserMessage`, `appendEntry`, `appendUsage`, `setSessionName`, `setLabel`, `exec`, `setActiveTools`, `setModel`,
  `setThinkingLevel`.
- Read: `on`, `events`, `getFlag`, `getSessionName`, `getActiveTools`, `getAllTools`, `getPendingNamespaces`, `getSettings`, `getCommands`, `getThinkingLevel`, `getMcpServers`.

`ctx` adds the interface (dialogs, widgets, footer, header, editor, themes, a full custom view), the session tree, models, `compact`, `abort` and `getContextUsage`. Commands also get
`newSession`, `fork`, `navigateTree`, `switchSession` and `reload`.

**Can be replaced:** compaction, the messages in each request, provider and transport, model choice, any built-in tool (use the same name), the shell backend, the system prompt, most of
the interface. **Can't, from an extension:** the loop and the session format. With the SDK you can write your own loop around `agentLoop` from `pi-agent-core`.

**Install and share.** `pi install npm:…|git:…|./path`, `pi list`, `pi remove`, `pi update`. A package is a `package.json` with a `pi` key. The keyword `pi-package` puts it in the
gallery. Exact versions and tags stay pinned. No review and no permission limits.

**The rest**
- Context: compacts at window minus 16,384 tokens, keeps the last 20,000, and updates a structured summary. No memory built in.
- Sessions: a JSONL tree. `/tree`, `/fork`, `/clone`, resume, export. The best branching of the group.
- Skills: `SKILL.md` (agentskills.io). MCP and Code Mode (QuickJS in WebAssembly) are built in now.
- Not built in: approvals, sandbox, subagents, plan mode, schedule, channels, background tasks. The subagent example is about 1,400 lines and starts separate `pi` processes.
- Interfaces: terminal, print, JSON, RPC over stdio, SDK.

**A new tool:** one file, about 26 lines (`examples/extensions/hello.ts`), then `/reload`. There are about 70 examples, and Pi will write one if you ask. **Praise:** small core,
extensions that keep state in the session ([Armin Ronacher](https://lucumr.pocoo.org/2026/1/31/pi)). **Complaints:** never asks permission; several competing packages for the same gap;
you assemble it yourself. **Match:** idea to working extension in one file and one reload. **Annoys:** all or nothing trust, and the basics are left to you.

## Hermes Agent

**Extension.** A folder in `~/.hermes/plugins/<name>/` with `plugin.yaml` and `__init__.py`. There are two Python APIs:
- Old: `register(ctx)` with about 70 methods. Deprecated for new plugins.
- New: `hermes_sdk`, API version `0.1.0-beta`. Decorators: `@plugin.tool`, `on`, `middleware`, `command`, `cli_command`, `rpc`, `skill`, `setup`, `idle_task`, `http_route`, `button`,
  `platform`, `provider`, `memory`, `model_provider`, `speech`, `blueprint`, `system_prompt_section`, `approval_transport`, `redaction_patterns`, `session_env`.

Beside those: shell hooks in `config.yaml`, gateway hooks with `HOOK.yaml`, a separate desktop plugin SDK, and dashboard extensions.

**All 54 hooks** (`VALID_HOOKS`, `hermes_cli/plugins.py`)

| Group | Hooks |
| --- | --- |
| Tools | `pre_tool_call` (edit, block, ask) · `on_tool_start` · `post_tool_call` · `transform_tool_result` · `transform_terminal_output` |
| Model | `pre_llm_call` (add context, block) · `post_llm_call` · `transform_llm_output` · `pre_api_request` · `post_api_request` · `api_request_error` · `llm_http_response` · `transform_api_error_classification` · `pre_auxiliary_call` · `post_auxiliary_call` · `on_stream_start` · `on_stream_delta` · `on_stream_end` · `on_interim_message` |
| Loop | `pre_verify` (continue) · `on_steer_drained` · `agent_loop_stopped` · `post_compaction` · `pre_background_review` · `post_curator_run` · `on_skill_lifecycle` · `subagent_start` · `subagent_stop` |
| Session | `on_session_start` · `_open` · `_end` · `_finalize` · `_reset` · `_delete` · `_prompt` · `_prompt_settled` |
| People | `pre_approval_request` · `post_approval_response` · `on_human_input_request` · `on_human_input_resolved` · `pre_command` |
| Gateway | `pre_gateway_dispatch` (skip, rewrite) · `post_gateway_admission` · `gateway_platform_event` · `on_room_member_activity` · `pre_transcription` |
| Kanban | `kanban_task_claimed` · `_completed` · `_blocked` · `on_kanban_task_updated` · `on_kanban_dispatch_tick` · `on_kanban_worker_spawned` · `_exited` · `_stale_claim` |

Middleware wraps four things: `tool_request`, `tool_execution`, `llm_request`, `llm_execution`.

**Can be replaced:** context engine, memory, model provider, terminal backend, browser, channels, how approvals are shown, media and search. **Can't by plugin:** the loop. Project
plugins aren't loaded by the gateway, and plugin changes need a restart.

**Install and share.** `hermes plugins install <name>`. The catalogue in `plugin-catalog/` holds about 3,330 entries: 29 official, 23 verified, the rest community. People merge each
entry, a full commit hash is mandatory, code that updates itself is refused, declared capabilities must match, and a scanner runs on install. The best supply chain I saw. Plugins still
run in-process by default. `plugins.isolation: host` moves them to a separate Python process, which contains crashes; it is a sandbox only if you add a launcher for one.

**The rest**
- Context: the gateway compacts at 85% of the window, the loop at 50%. `ContextEngine` is a public base class.
- Memory: `MEMORY.md` (2,200 characters) and `USER.md` (1,375), frozen at session start; full-text search over old sessions; outside providers.
- Skills: 185 shipped (43 active, 142 optional). The agent writes its own, a curator archives stale ones, each is also a slash command.
- Work: `delegate_task` in the background, a Kanban board with worker processes, cron, webhook jobs, `/loop`, `/goal`.
- Reach: about 30 channels, voice, desktop and phone apps, dashboard.
- Approvals: `smart` (a small model judges, the default), `manual`, `off`. Terminals: local, Docker, SSH, Modal, Daytona, Vercel Sandbox.

**A new tool:** six lines of Python and three of YAML. The schema comes from type hints and the description from the docstring
(`apps/docs/content/en/developer-guide/plugins/sdk-guide.md`). The shortest of the group. **Praise:** learns by itself, easy setup, steadier than OpenClaw. **Complaints:** token cost,
slow cold start (15 to 25 s in [one roundup](https://www.betterclaw.io/blog/hermes-agent-bugs-fixes), not verified), tiny memory, leaks in long runs. **Match:** the tool decorator and
the pinned catalogue. **Annoys:** too many surfaces, and an API replaced within its first year.

## OpenClaw

**Extension.** Three hook systems: typed `api.on(…)`, `HOOK.md` folders, and HTTP webhooks. A plugin needs `package.json` with `openclaw.extensions`, an `openclaw.plugin.json` with a
config schema, and `definePluginEntry({ id, name, description, register(api) })`. It runs inside the gateway, without a sandbox. Config gates a few powers (`allowConversationAccess`,
`allowPromptModification`, `allowModelRequest`). Sources: `docs/plugins/`.

**Typed hooks:** `before_model_resolve`, `agent_turn_prepare`, `before_prompt_build`, `before_agent_run`, `before_model_request`, `before_agent_reply`, `before_agent_finalize`,
`agent_end`, `heartbeat_prompt_contribution`, `model_call_started`, `model_call_ended`, `llm_input`, `llm_output`, `before_tool_call` (block, ask, rewrite), `after_tool_call`,
`resolve_exec_env`, `tool_result_persist`, `before_message_write`, `before_channel_ingress`, `inbound_claim`, `channel_pairing_requested`, `message_received`, `message_sending`,
`reply_payload_sending`, `message_sent`, `before_dispatch`, `reply_dispatch`, `session_start`, `session_end`, `before_compaction`, `after_compaction`, `before_reset`, `run_stopped`,
`gateway_start`, `gateway_stop`, `cron_reconciled`, `cron_changed`, `before_install`, `skill_changed`. The docs warn that not every runtime fires every hook. The two compaction hooks
only watch.

**Can be replaced:** nearly everything, through about 60 `register…` calls: channels, model, speech, image, search and storage providers, HTTP routes, services, policies. Two single
slots matter most: `ContextEngine` (ingest, assemble, compact, after turn, subagents) and memory. `registerAgentHarness` replaces the executor of a turn. All of it is labelled
experimental.

**The rest**
- Context: compacts at 85% or window minus reserve, and saves memory first. Memory: daily files, `MEMORY.md`, `USER.md`, nightly "dreaming".
- Work: subagents with their own or forked context, swarms, workflows, cron, webhooks, IMAP, standing orders.
- Reach: about 30 channels. Quick start reuses a Claude Code or Codex login.
- Approvals bind to the exact command and folder, but an unconfigured install runs `full` with asking `off`. Sandboxes: Docker, Podman, SSH and more.

**A new tool:** `openclaw plugins init` writes six files; then install packages, build, make the manifest, validate, link. About 35 lines are yours. **Praise:** reach and ecosystem.
**Complaints:** updates break config and plugins (several blogs, anecdotal). **Match:** channels, and approval bound to the exact command. **Annoys:** size, churn, no stable API.

## Claude Code

**Three layers that overlap**
1. **Settings hooks**: a shell command, HTTP call, MCP tool, prompt or agent (experimental) run on an event. JSON in, JSON or an exit code out. Exit 2 blocks. Other failures let the
   action through unless `onFailure: "block"`.
2. **Plugins**: a folder that bundles parts.
3. **Mods**: JavaScript or TypeScript handlers inside the process, on by default since 2.1.287.

**All 35 hook events** (`sdk.d.ts`, `HOOK_EVENTS`): `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `Notification`, `UserPromptSubmit`, `UserPromptExpansion`,
`SessionStart`, `SessionEnd`, `Stop`, `StopFailure`, `Interrupt`, `SubagentStart`, `SubagentStop`, `PreCompact`, `PostCompact`, `PreModelSwitch`, `PostModelSwitch`, `PermissionRequest`,
`PermissionDenied`, `Setup`, `TeammateIdle`, `TaskCreated`, `TaskCompleted`, `Elicitation`, `ElicitationResult`, `ConfigChange`, `WorktreeCreate`, `WorktreeRemove`,
`InstructionsLoaded`, `CwdChanged`, `FileChanged`, `DirectoryAdded`, `MessageDisplay`, `PreSkillShellCommand`. `PreToolUse` answers allow, deny, ask or defer, and can change the input.
`PostToolUse` can change the output.

**Plugin parts:** `.claude-plugin/plugin.json` (optional; only `name` is required), `skills/`, `commands/`, `agents/`, `hooks/hooks.json`, `.mcp.json`, `.lsp.json`, `output-styles/`,
`workflows/`, `themes/`, `monitors/`, `bin/`, mods, channels, user settings with secret values, and dependencies. Shared through marketplaces, which are git repositories. `claude plugin
validate`, `test`, `eval`, `tag`, `publish`. ([plugin reference](https://code.claude.com/docs/en/plugins-reference.md))

**Mods are the best hook design I found** ([overview](https://code.claude.com/docs/en/plugins/mods/overview.md)). There is one shape:

```js
export function register(on) {
  on('tool.call', async ($, e, next) => next(e))
}
```

Call `next(e)` to watch, `next({...e, x})` to rewrite, or return without `next` to answer. Every call on `$` (files, HTTP, model, session) is itself an event another mod can wrap. Code
reaches the outside only through `$`, so `validate` can list what a mod does before you install it. It isn't a sandbox: a mod has your full rights. Guards can fail closed. A thread's
sent prefix stays fixed, which protects the cache. Interface trees draw in the terminal, desktop app and VS Code. Several built-in features are mods themselves.

**Can be replaced:** tool behaviour, prompts, sections of the system prompt, single model requests, the interface. **Can't:** the loop as a whole.

**The rest:** compaction, `CLAUDE.md` and automatic memory, skills, subagents, agent teams, background tasks, `/loop`, worktrees, a shell sandbox, six permission modes, resume, fork and
file checkpoints. The SDK adds a session store, budgets and `canUseTool`.

**A new tool:** an MCP server, an SDK tool, or a mod of three small files. **Complaints:** memory on start, from about 700 MB to several GB in GitHub issues (second-hand; recent
releases claim to cut it). I didn't search for praise. **Match:** the one hook shape, and tests for extensions. **Annoys:** closed, tied to one maker's models, three layers to choose
from.

## Codex

**Extension.** A folder with `.codex-plugin/plugin.json`, holding skills, MCP servers, apps and hooks (`codex-rs/plugin/src/manifest.rs`). No code of yours runs in the process. It also
reads `.claude-plugin/marketplace.json`.

**All 14 hook events** (`codex-rs/protocol/src/protocol.rs`): `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreCompact`, `PostCompact`, `SessionStart`, `SessionEnd`,
`UserPromptSubmit`, `SubagentStart`, `SubagentStop`, `Stop`, `Interrupt`, `PreModelRequest`, `PostModelRequest`. Names and JSON follow Claude Code. Commands and MCP tools work. Prompt
and agent hooks parse, then are skipped as "not supported yet" (`hooks/src/engine/discovery.rs`). Approval pins a hash of the plugin's contents, checked on every run: change a file and
you approve again.

A richer Rust API (`codex-rs/ext/extension-api`) has contributors for context, threads, turns, tools, model requests and approval review. OpenAI's own features use it. It is chosen at
compile time, so for others it means a fork.

**The rest**
- Context: compacts at 90% of the window at the latest; the prompt can be replaced. Memory: written in the background from old sessions, off by default.
- Sandbox: `read-only`, `workspace-write` or `danger-full-access`, enforced by the operating system. Approvals: `untrusted`, `on-request`, `granular`, `never`; a reviewer agent can
  answer. The strongest default safety of the group.
- Subagents: six threads, one level deep by default. Resume and fork. No schedule or chat channels found in the CLI.
- `app-server` speaks JSON-RPC. The SDK starts the CLI and reads JSONL.
- The source holds about 250 feature flags, some of them removed ones.

**A new tool:** an MCP server; no lighter way. **Complaints:** hard to share plugins with hooks (community posts, thin evidence). **Match:** sandbox on by default and trust by content
hash. **Annoys:** extensions can only sit at the edges.

## OpenCode

**Extension.** A function `(input, options) => Promise<Hooks>`, listed under `plugin` in the config. All hooks in the current API (`dist/index.d.ts`): `dispose`, `event`, `config`,
`tool`, `auth`, `provider`, `chat.message`, `chat.params`, `chat.headers`, `permission.ask`, `command.execute.before`, `tool.execute.before`, `tool.execute.after`, `tool.definition`,
`shell.env`, and seven marked experimental: `chat.messages.transform`, `chat.system.transform`, `provider.small_model`, `session.compacting`, `compaction.autocontinue`, `text.complete`,
and workspace adapters. Each edits an `output` object in place. A second API sits beside it in `dist/v2`, so a change is under way. **A new tool:** about 15 lines. **Match:** a client
and server split with a full typed client in every plugin. **Annoys:** the useful hooks are experimental. The rest (sandbox, memory, start time) I did not verify.

## 1. Capabilities by system

Yes = built in. Ext = only by an extension or example. ? = not verified.

| | Pi | Hermes | OpenClaw | Claude Code | Codex | OpenCode |
| --- | --- | --- | --- | --- | --- | --- |
| Your code in the process | Yes | Yes | Yes | Yes, mods | No | Yes |
| Extensions limited to what they declare | No | Checked on listing, not enforced | A few gates | Listed, not enforced | Hash trust | No |
| Hook points | 41 | 54 + 4 | about 39 | 35, plus mods | 14 | about 20 |
| Replace the loop | SDK only | No | Experimental | No | Fork | ? |
| Replace context or compaction | Yes | Yes | Yes | In part | Prompt only | In part |
| Own model provider | Yes | Yes | Yes | No | Config | Yes |
| Lines for a tool | 26 | 9 | about 35 | MCP or mod | MCP | about 15 |
| Reload without restart | Yes | No | Yes | Yes | ? | ? |
| Memory | Ext | Yes | Yes | Yes | Yes, off | ? |
| Skills | Yes | Yes, writes its own | Yes, writes its own | Yes | Yes | Yes |
| Subagents | Ext | Yes | Yes | Yes | Yes | ? |
| Branch a session | Tree | ? | Fork | Fork | Fork | ? |
| Schedule | No | Yes | Yes | Yes | Not found | ? |
| Chat channels | No | about 30 | about 30 | Through plugins | Not found | ? |
| Approvals | No | Yes | Yes, off by default | Yes | Yes | Yes |
| Sandbox | Ext | Backends | Backends | Shell only | Yes, default | ? |
| Many agents in one process | No | Gateway | Gateway | No | Threads | ? |
| Installed size | 125 MB | 401 MB + | 694 MB | 326 MB | 436 MB | 216 MB |

## 2. The smallest set of hook points

Use one shape, as mods do: `(host, event, next)`. Watch, rewrite, answer or refuse. Each hook says whether a failure stops the action or is skipped. Ten moments cover the extensions I
saw:

| Moment | Around what | Covers |
| --- | --- | --- |
| `arrive` | anything coming in, before it is stored | input, commands, webhooks, pairing, transcription |
| `compose` | the fixed front of a thread: instructions, tools, skills | system prompt, tool lists, output styles |
| `recall` | what goes into this request | context engines, compaction, memory |
| `ask` | one model request, its stream and its answer | providers, routing, retries, caching, spend |
| `call` | one tool call, before and after | blocking, editing, approval, sandbox, result changes |
| `decide` | a question to a person | approval by phone, a reviewer model, rules |
| `keep` | an event about to be written | redaction, labels, audit |
| `settle` | a run about to stop | tests first, goals, continue |
| `send` | anything going out | channels, formatting, streaming, voice |
| `life` | start, fork, stop, timer, worker, settings changed | watching only: telemetry, Kanban, learning |

Beside the moments, eight things to register: tool, command, channel, model provider, memory, skill, schedule, setting. And a small host: model, tools, state, timer, files, HTTP, send,
ask a person, secrets by name. Drawing needs its own `render` later; most agents don't need it.

My judgement, not tested: Blood's log makes this stronger than any of them. If each hook's answer is an event, a life with extensions replays exactly. Blood's `Mind`, `Toolbox`, `Door`
and `Outlet` already match `ask`, `call`, `arrive` and `send`.

## 3. The five biggest openings

1. **One way to extend.** OpenClaw has three hook systems, Claude Code three layers, Hermes at least five surfaces. One shape for all ten moments is easier to learn, document and test.
2. **Extensions that are really confined.** Pi, OpenClaw, Hermes and mods give an extension your full rights by default. Blood's declared `caps` could be enforced, and shown in plain
   words at install. Blood can only do this at compile time today; loading extensions at run time is the hard part.
3. **Extensions that survive a crash and can be replayed.** I found no system that records what an extension decided and replays it. Test an extension against a recorded life, with no
   model and no cost.
4. **A small contract that stays.** OpenClaw's API is experimental, Hermes' is beta after a deprecation, OpenCode has two. Ten moments with a version and a promise would be new. Add
   Hermes' pinned hashes and Codex' re-approval when contents change.
5. **Light enough to forget.** 0.7 to 2 MB against 125 to 694 MB, and about 1,500 fixed tokens against 10,000 or more in Hermes. Only Pi is close on tokens. An extension should cost
   nothing while it sleeps, so thousands of agents can each have their own.

The gap to close first: Blood has no way to add an extension without building a program, apart from MCP servers, skills and scripts. Five of the six load your code directly, and Codex at least runs hook scripts.

## 4. What someone coming from Hermes misses first

1. Their channels. About 30, against Telegram, terminal, web and webhooks in Blood.
2. Desktop and phone apps.
3. The catalogue: about 3,330 plugins and 185 skills.
4. Skills the agent writes and tidies by itself.
5. Voice, images, browser and computer use.
6. A tool in six lines of Python.
7. Running commands in Docker, over SSH or in a cloud sandbox.
8. Many model providers, including subscription logins.
9. The Kanban board for several agents.
10. An import that brings memory, skills and settings along. OpenClaw already imports from Hermes, so switchers will expect it.

Items 1, 4, 6 and 10 matter most in week one. Blood already has MCP and `SKILL.md` skills, which softens 3.

## Not verified

- Start times and memory use: no figures of my own for any of them.
- developers.openai.com, upstash.com, thenewstack.io and bitdoze.com are blocked here.
- Hermes with its Python packages installed is larger than 401 MB. I don't know by how much.
- User opinions are a handful of posts per system, not a survey. Several come from vendors of competing products.
