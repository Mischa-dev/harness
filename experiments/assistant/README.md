# Assistant

A personal assistant that runs all day on your own machine and works on its own: it keeps
memory, follows up on what it promised, checks things on a schedule, brings you ideas, and asks
before anything with an effect. You talk to it in a dashboard, or from Telegram.

The model loop is [Pi](https://github.com/earendil-works/pi), so it uses whatever Pi is signed in
to: a ChatGPT/Codex login, API keys, or a local model. Everything around the loop is in this
folder, about 3,000 lines of TypeScript with no build step, and is meant to be changed.

This is a new start. It shares no code with `experiments/personal-agent`.

## Run it

Needs Node 22.18 or newer.

```sh
cd experiments/assistant
npm install
node main.ts init --name Nyx --owner Mischa      # makes ~/.assistant with editable defaults
npx pi                                           # once: type /login and pick your provider (or set an API key)
node main.ts models                              # what you can use; put one in ~/.assistant/config.json
node main.ts doctor
node main.ts start                               # prints the dashboard link
```

Choose a model per lane in `config.json`. Chat and background work can use different ones:

```json
"engines": {
  "chat":       { "use": "pi", "model": "<provider/id>", "effort": "medium" },
  "background": { "use": "pi", "model": "<provider/id>" }
}
```

`node main.ts ask "..."` sends one message from the terminal without the dashboard.

## What it does

- **Chat** that keeps one conversation per day and starts each new one from its memory files,
  last night's handoff and the tail of the conversation.
- **Memory** as plain files it edits itself: `USER.md`, `MEMORY.md`, `notes/`, skills it writes
  when it works out a procedure, a journal and a handoff note written by an evening reflection.
  Past conversations are searchable.
- **Open loops**: anything promised or waiting is recorded and put in front of it every turn
  until closed.
- **Schedules** it sets for itself (once, cron, every N minutes) and **routines** that ship
  with it: a heartbeat, a morning brief, a daily sweep for work nobody asked for, the reflection.
  A heartbeat with nothing to look at makes no model call.
- **Ideas**: it proposes work on a card; you answer do it, later, no or less like this, and
  every answer is kept and shown to the next sweep.
- **Initiative** from 1 (only answers) to 4 (acts wherever the rules allow), one setting.
- **Rules in code**, not in the prompt: every tool call is judged before it runs. Reading is
  free, effects ask until you allow them, credentials and its own rules are refused outright.
  An approval is for one exact call. After it reads outside content (the web, a connected tool,
  a hook), effects ask for the rest of that turn even where a rule allowed them.
- **Attention limits**: unprompted messages wait for morning during quiet hours and have a
  daily cap, as does unasked background work.
- **Restart recovery**: work cut off by a restart is picked up once, with a warning to check
  what was already done.
- **Hooks**: `POST /hook/<name>` wakes it with an outside event, which it never trusts to give
  instructions.

## Where to change what

Most changes are a file in the home folder (`~/.assistant`), not code.

| To change | Edit |
|---|---|
| Its character | `~/.assistant/SOUL.md` |
| How it behaves in general | copy `prompts/system.md` to `~/.assistant/prompts/` and edit (the home copy wins) |
| What a routine does | the same, for `heartbeat.md`, `morning.md`, `sweep.md`, `reflection.md` |
| What each initiative level means | `prompts/initiative.md` |
| When routines run, add or remove one | `routines` in `config.json`: a name, a prompt file, a cron line or minutes |
| Model and effort per lane | `engines` in `config.json` |
| Quiet hours, daily limits, how long a turn waits for a yes | `quietHours` and `limits` in `config.json` |
| What it may do without asking | `policy.json`: `mode`, `allow`, `alwaysAsk`, `deny`, `outside`, `promoteAfter` |
| Connected tool servers (MCP) | `mcp` in `config.json` |
| Telegram | `telegram` in `config.json`: `{ "tokenEnv": "TELEGRAM_BOT_TOKEN", "chatId": "..." }` |
| Add a tool, a kind of wake, a channel or an engine without touching this repo | a file in `~/.assistant/extensions/` (below) |

`config.json` and `policy.json` are read again on every tick and every tool call, so edits
apply without a restart. Prompts are read every turn.

In the code, each part is small and has one job:

| File | Job | The seam |
|---|---|---|
| `src/assistant.ts` | The queue, the two lanes, routines, approvals, ideas, notifications | `registerWake(kind, fn)`: what the model is told for a kind of event |
| `src/tools.ts` | Its own tools: notify, schedule, loops, pitch, search, delegate, web fetch | `registerTool(factory)` |
| `src/engine.ts` | What an engine is, and a scripted one for tests | `registerEngine(name, factory)` |
| `src/engine-pi.ts` | The Pi adapter, 200 lines | swap or copy for another engine |
| `src/policy.ts` | The rules: allow, ask or deny for every call | pure functions, rules are data |
| `src/gate.ts` | Approvals: one exact call, late answers become a one-time grant | |
| `src/prompt.ts` | Builds the system prompt and the state block from files | |
| `src/home.ts` | Folder layout, settings, defaults | |
| `src/store.ts` | SQLite: events, messages, schedules, loops, approvals, ideas | |
| `src/server.ts`, `src/dashboard.html` | Dashboard, hook, Agent OS control API | |
| `src/telegram.ts` | Telegram channel | the `Channel` type |

An extension is a file whose default export gets the registration functions:

```ts
// ~/.assistant/extensions/weather.ts
export default (api) => {
  api.registerTool(() => ({
    name: 'weather',
    description: 'Current weather for a city.',
    parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
    run: async ({ city }) => (await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=3`)).text(),
  }))
}
```

## The rules, in short

`policy.json` starts in `careful` mode:

- Reading files and read-only commands run freely.
- Writing inside its workspace and memory folder runs freely; anywhere else asks.
- Other shell commands ask until a rule allows that kind (`Bash(git commit)`). After the same
  kind has been approved `promoteAfter` times in a row, the card offers "Always allow", which
  writes the rule to `learned`. Only your answer on a card writes there.
- `alwaysAsk` (deleting, pushing, sudo, ssh, sending, paying, sharing, shell too complex to
  check) asks every time and is never offered as "always".
- Credential paths, `policy.json`, `config.json`, the extensions folder and its database are
  refused, in any mode.
- Shell commands run without environment variables that look like secrets.
- After outside content, a web address with a query string or a very long path asks first,
  because it could carry your information out.

`"mode": "trusted"` lets shell commands and writes run unless a rule says ask. The `outside` list
names what counts as outside content; it defaults to the web tool and every connected tool
server. Take a server you trust as much as yourself off that list by narrowing the pattern.

## Limits to know about

- **It has not been run with a real model here.** The tests script the model, three of them
  through the real Pi loop. The prompts are a first version and will need tuning once you use it.
- The rules are a check on tool calls, not a sandbox. A script the assistant writes and then runs
  can do what your user can do, and a program can read the network without the rules noticing.
  Run it on a machine and account where that is acceptable.
- Telegram is tested against a stand-in for its API, not the real one.
- Nothing polls connected tools without a model call yet: outside events arrive by hook, or the
  heartbeat checks its watchlist.
- No embeddings: history search is keyword search.

## Under Agent OS

It follows the harness contract (`Agentos/docs/HARNESS.md`) with a light touch: it reads
`AGENTOS_DEFINITION` for the name, model endpoint and tool servers, keeps memory in the portable
state layout, writes the activity report, serves `/agentos/v1/health` and the `turns` endpoints,
honours `control/drain.json`, and stops on SIGTERM. `share/agentos/harness.json` is the
manifest and `bin/assistant` the entry. It has not been run against the conformance kit.

## Tests

```sh
npm test          # 44 tests, about a second, no network and no model
npm run typecheck
node test/demo.ts # a dashboard with made-up content to look at
```
