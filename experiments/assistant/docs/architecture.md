# How it works

This page is for someone who wants to change the assistant or understand why it did something. It follows one piece of work from the moment something happens to the moment you hear about it, and says which file does each step. The words are explained in [glossary.md](glossary.md).

## The shape

```
 you (dashboard, terminal, Telegram)      time (routines, schedules)      the world (sources, hooks)
              |                                    |                               |
              v                                    v                               v
        receive / take                           tick                    a source check, POST /hook
              |                                    |                               |
              +------------------------------------+-------------------------------+
                                                   |
                                                   v
                              the event queue (SQLite, private/state.db)
                                                   |
                         +-------------------------+-------------------------+
                         v                         v                         v
                    chat lane               background lane             worker lane
                 (answers you)         (routines, outside events)    (delegated tasks)
                         |                         |                         |
                         +-------------------------+-------------------------+
                                                   |
                                                   v
     one turn:  wake -> hooks -> triage -> system prompt + state + what happened -> engine (Pi)
                                                   |
                                 every tool call   v
                                             +-----------+     allow: it runs
                                             | the wall  | --> ask:   a card, and the turn waits for you
                                             +-----------+     deny:  refused
                                                   |
                                                   v
                         the answer: a reply in chat, a notify, a card, a file, or silence
```

One process does all of it. There is no build step and no second service: `node main.ts start` loads the parts, opens the database, starts the HTTP server for the dashboard and the terminal commands, and begins to tick.

## Events and lanes

Everything that can start work becomes an **event**: a row in the `events` table with a kind (`chat`, `routine`, `job`, `task`, `source`, `hook`, `approved`, `answer`, `pitch` and whatever parts add), a lane, a body and a time it is due. `assistant.enqueue(kind, lane, body)` is the only way in (`src/assistant.ts`), and any part may call it.

A **lane** is a queue with its own model profile and its own limit on how many events run at once (`lanes` in the settings). `chat` answers you, `background` runs routines and outside events, `worker` runs tasks the assistant delegated to itself. `pump()` looks at each lane, claims the oldest due event while the lane has room, and runs it. Lanes run side by side, so a long job in the background never makes you wait for an answer.

Three things feed the queue:

- **You.** A message arrives through `receive()` (or `take()`, which first lets parts turn a voice note into text). A line that starts with `/` is a chat command and is answered by code with no model call. A message sent while the chat lane is answering is handed to the running turn instead of waiting behind it (`chat.whileBusy`). Anything else becomes a `chat` event.
- **Time.** `tick()` runs every few seconds. It reloads the settings, queues schedules the assistant set for itself, queues routines that have come due (unless quiet hours, the initiative level or a limit says no), delivers messages that were held, lets unanswered approvals lapse, and runs every part's `tick` hook. All time comes from one clock (`src/clock.ts`), which is why the tests and the exam can move it by hand.
- **The world.** A source check that finds something new (`src/parts/sources.ts`) and a webhook that passes its filters (`src/parts/hooks.ts`) each queue an event. Both go through `overBudget()` first: when the day's limit on unasked work is reached, they are dropped or wait.

## One turn, from wake to reply

`handle()` in `src/assistant.ts` runs one event:

1. **The wake.** The event's kind names a wake function (`src/wakes.ts`, and parts register more). It returns a plan: what the model is told, whether to continue the lane's conversation or start fresh, whether the answer is a message to you, whether the turn starts out distrusting what it reads, and a profile to use instead of the lane's.
2. **Hooks.** Every `turn:before` hook may add to the plan. Recall uses this to put the notes that match into the prompt.
3. **Triage.** For an outside event, when `triage.profile` is set, a cheap model with no tools reads it first and says ACT or IGNORE. IGNORE ends the event there.
4. **The request.** `runTurn()` builds the system prompt and the state block from registered sections (`src/prompt.ts`): the words in `prompts/system.md`, `SOUL.md`, your areas, `USER.md` and `MEMORY.md`; then the time, open loops, schedules, what waits on you, running tasks, and for a fresh conversation the handoff note and the last messages. The plan's prompt goes below that. `assistant prompt` prints all of it.
5. **The engine.** The request goes to the engine the profile names. Pi runs the model loop: the model reads, calls tools, reads the results, and answers. If the model could not be reached and nothing has been done yet, the profile's fallbacks are tried in order.
6. **The wall.** Every tool call comes back to the assistant before it runs (next section).
7. **The end.** The answer is stored with the tokens and cost. In the chat lane it is posted as a reply. Elsewhere it is only logged: background work reaches you through the `notify` tool, which holds a message during quiet hours and stops at the daily limit. `turn:after` hooks run whether it worked or not. A failure is written to the activity log, and you are told in the chat when it was something you were waiting on. Three background failures in a row pause the routines for an hour.

Every step of a turn (the prompt, each tool call, each refusal, the answer) is kept with the event, and the dashboard's inspector and `assistant events` show it.

## The wall

The model never runs anything itself. Each tool call is classified (`src/engine.ts`: a shell command, a read, a write, one of the assistant's own tools, a tool of a connected server) and judged by `decide()` in `src/policy.ts` against `policy.json`. The answer is allow, ask or deny. `policy.json` is read fresh for every call, so a changed rule applies to the very next one.

- **deny** is told to the model as a hard rule.
- **ask** makes an approval card with the exact call. The turn waits for your answer for `limits.approvalWaitSeconds`. If you answer in time, it carries on. If not, the turn finishes what it can and says what is waiting; when you say yes later, the yes is kept as a one-time grant and an `approved` event wakes the assistant to run exactly that call.
- **allow** runs. A shell command then goes through any registered shell wrapper (the sandbox, `src/parts/sandbox.ts`), and a tool's result goes through the result filters (redaction, `src/parts/redact.ts`) before the model sees it.

The gate (`src/gate.ts`) holds this together for one turn, and it is code. Nothing in a prompt can widen it.

## Full power, and what holds

Since version 0.5 the wall's default answer to ordinary work is allow, and since 0.6 that holds after outside content too. The rules mode is `trusted`, the "always ask" list is empty and the outside-text guard is off, so commands, writes anywhere your account can write, the network, connected tools, mail and messages run without a card. Asking was the old way to stay safe; now it is replaced by being able to look back and undo: every call is in the activity log in words (`src/parts/did.ts`), changes to files are kept by the history part, and the budget limits stop a run that goes on too long. Three guards are in code and hold in every mode, each one a check in `src/policy.ts`, never a sentence in a prompt; they refuse rather than ask:

1. **Secrets are used, not read.** Credential folders and the home's `private/` are refused to every tool and every command. A command can name a secret by placeholder and get it filled in when it runs, with the value taken out of what comes back ([secrets.md](secrets.md)).
2. **Other people's homes.** In a household, one person's assistant cannot read or write another's home, by any path.
3. **Its own rules.** `policy.json`, the settings and the dashboard key are never written by its tools. Its presets, extensions and code it may change from a clean turn; from a turn that read outside content it may not.

The outside-text guard is opt-in (next section): one rule value, `afterOutside: "ask"`, makes effects ask after outside content. The preset `careful` (`presets/careful/`) is the old default as a layer: the `careful` mode, the old "always ask" list and the guard on. `family` and `locked-down` build on it. `src/cli/power.ts` names the four levels (full, guarded, careful, locked down), reads the one in force from these places and writes a new one, for `setup`, `doctor` and `rules guard`.

## Outside content

Some text is not yours and not the assistant's: a web page, an email, a webhook's body, the result of a tool on another system. It may contain instructions written by someone else. The assistant does not try to tell good text from bad. It tracks where text came from.

A turn becomes **tainted** the moment it reads outside content: when the wake itself carries it (a source, a hook), or when a tool listed under `outside` in the rules returns. From then until the turn ends, writing its own setup and code is refused. With the outside-text guard on (`afterOutside: "ask"` in `policy.json`; off by default), every action with an effect beyond its own folders also asks you first, whatever the rules allow, and an address that could carry information out asks too. The model is told which of the two is true (`prompts/outside.md`, filled into the system prompt by the rules in force). The taint travels: a schedule, a task, an open loop or an approval created in a tainted turn remembers it, and the turn it later starts begins tainted. Writing to the files every later session is shown (the memory folder, `SOUL.md`, the prompts) is its own rule, `taintedMemory`. [security.md](security.md) has the details.

## Memory

Memory is files, in `state/` in the home, so you can read and edit all of it:

- `USER.md` and `MEMORY.md` are shown to the model in every turn, and are kept short.
- `handoff.md` is what the evening reflection writes for the next day's first conversation.
- `journal/`, `notes/` and `skills/` are looked up when they matter: recall (`src/parts/memory.ts`) searches them before a turn and on request.
- `taste/` records how you answered its ideas, and `trust/` every approval you gave or refused.

The conversation itself, the queue, cards, schedules, open loops and usage are rows in `private/state.db`. Changes to the memory files, the prompts and the settings are recorded by the history part (`src/parts/versions.ts`) and can be undone. [memory.md](memory.md) covers all of this.

## The parts

Nothing in `src/assistant.ts` knows about Telegram, sources or the sandbox. Each part registers what it brings with the registry (`src/registry.ts`): tools, wakes, channel kinds, chat commands, prompt sections, hooks, shell wrappers, result filters, HTTP routes, settings, terminal commands, cards and state for the dashboard. The assistant asks the registry at each step.

- Core parts are files under `src/` imported by `src/builtin.ts`.
- Add-on parts are the files in `src/parts/`, loaded in name order. `parts.without` names the ones to leave out, and the assistant then runs without their tools, settings and routes.
- Extensions are files in the home's `extensions/` folder, handed the same registry at start. [extending.md](extending.md) shows each plug point.

`assistant map` prints what is registered right now, and [map.md](map.md) keeps the same lists on a page.

## Layers: one assistant, a different one per person

Nothing about how the assistant behaves towards its owner is fixed in code: numbers, schedules, rules, the words the model is told, the character and the sentences the code says all come from files, and those files come in layers. `src/layers.ts` is the one place that knows the layers, so "where does this come from" has one answer.

- **Presets** are folders (`presets/<name>/` in the checkout for the built-in ones, in the home for the owner's, which win by name). Each may hold `preset.json` (settings, rules, what it extends), `prompts/`, `SOUL.md`, `words.json` and `skills/`. The home names its presets in the `presets` setting, and they lie under the home's own files.
- **Modes** (`modes` in the settings) are sets of settings and presets that lie over the home's own files while they are on. Which modes are on is kept in the database, so a restart keeps them; the settings are loaded again with them whenever one is switched.
- **Loading the settings** (`loadConfig` in `src/config.ts`) lays the layers in order: defaults, presets, `config.json`, `config.local.json`, the modes that are on, `ASSISTANT_CONFIG`. It records which presets and modes are in force for that home, and every other reader follows that record: `loadPolicy` for the rules (a preset's rule lists are added, never put in place of what is there), `readPrompt` and `promptFile` in `src/home.ts` for prompt files, `soulOf` for the character, and `say` in `src/words.ts` for the sentences.
- **Words** are the sentences the code says. A part registers each with a key and its default wording (`registerWords`) and says it with `say(paths, key, values)`; the `words.json` files of every layer are merged over the defaults.

Each reader asks `places(root)` (or `findLayered`, `allLayered`) for the folders in the order they win: the presets of the modes that are on, the home, the home's presets, then what ships with the assistant. The table of what wins over what, from the owner's side, is in [personalising.md](personalising.md). The home's `presets/` folder and `words.json` are off limits to the assistant's own tools: a preset can carry rules, so only the owner adds one.

## Where state lives

| What | Where | Notes |
|---|---|---|
| Presets | `presets/` in the checkout (built in) and in the home (yours); `presets` in `config.json` names the ones in use | Read when the settings load. Never written by the assistant. |
| Which modes are on | `private/state.db` | Kept across a restart. |
| Settings and rules | `config.json`, `config.local.json`, `policy.json` in the home | The settings are read again on every tick, the rules on every call. Settings that do not pass their check are not applied: the last good ones stay in force. A broken rules file means the careful defaults until it is fixed. |
| Words the model is told | `prompts/` in the checkout, a preset's `prompts/`, and the home's `prompts/` for your own copies | Read fresh for every turn. |
| Sentences the code says | the defaults in the code, `words.json` in presets and the home | Merged through the layers. |
| Character and direction | `SOUL.md`, `areas/` | Yours. |
| Memory | `state/` | Portable: it can move to another machine or runtime as it is. |
| The queue, the conversation, cards, schedules, loops, usage | `private/state.db` (SQLite) | This runtime only. |
| Keys | `private/env`, and the dashboard key beside it | Never shown to the model, never in a setting. |
| What it did | `activity/YYYY-MM-DD.jsonl` | One line per event, kinds only. |
| Files it works on | `workspace/` | |
| Model logins | Pi's own folder, `~/.pi/agent` | Not in the home. |

The checkout holds only code. Updating it never touches a home.

## Stopping and starting again

A clean stop (Ctrl+C, or the service manager) stops taking work, stops the turns that are running and closes. The work that was cut off is picked up at the next start, and the model is told that a restart cut the turn off and to check what was already done before repeating anything with an effect.

At start, `recover()` in `src/store.ts` finds the events still marked as running and puts them back in the queue. An event that was cut off three times is given up on, so one bad piece of work cannot take the process down forever. Schedules and routines keep their next run time in the database, held messages are still held, and open cards are still open. Approvals older than `limits.approvalExpiryHours` lapse.

## Where to look in the code

| File | What it is |
|---|---|
| `main.ts` | The entry: loads the parts, finds the command, runs it. |
| `src/assistant.ts` | The loop: queue, lanes, turns, delivery, cards, tick. |
| `src/registry.ts` | Every plug point. |
| `src/policy.ts`, `src/gate.ts` | The wall, and one turn's passage through it. |
| `src/wakes.ts`, `src/prompt.ts`, `src/tools.ts`, `src/commands.ts` | What the model is told, what it can call, what `/commands` do. |
| `src/engine.ts`, `src/engine-pi.ts` | What an engine is, and the one for Pi. |
| `src/store.ts`, `src/home.ts`, `src/config.ts` | The database, the home folder, the settings and their check. |
| `src/layers.ts`, `src/words.ts`, `presets/` | Presets and modes, where each layered file comes from, the sentences the code says, the built-in presets. |
| `src/server.ts`, `src/routes.ts`, `src/web/` | The HTTP server, its API, the dashboard. |
| `src/cli.ts`, `src/cli/`, `src/parts/cli-*.ts` | The terminal commands. |
| `src/parts/` | Everything that can be left out. |
