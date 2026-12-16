# Where to change what

Everything the assistant does is decided in one of these places. This page starts from what you want to change and names the exact place. The presets you choose lie under all of the home's own files, and the modes that are on lie over them: [personalising.md](personalising.md) explains the layers as one idea, with the table of what wins over what.

| Place | What lives there | How to change it |
|---|---|---|
| `config.json` in the home | Settings: models, routines, limits, sources, channels, every part's own settings | `assistant config set <path> <value>`, `assistant config edit`, or the dashboard's Settings view. [configuration.md](configuration.md) lists every setting. |
| `policy.json` in the home | Rules: what runs without asking, what asks, what is refused | `assistant rules allow\|ask\|deny\|remove <rule>`, `assistant rules edit`. [security.md](security.md) explains them. |
| `prompts/` in the home | The words: how it behaves, what each routine is told | Copy a file from the checkout's `prompts/` into the home's `prompts/` and edit it. The home's copy wins and is read fresh for every turn. |
| `SOUL.md`, `areas/`, `state/` in the home | Its character, your direction per area, its memory | Edit the files. The dashboard's Memory view does the same. |
| `presets` in `config.json`, and `presets/` folders | Whole characters and small pieces, each a folder of settings, rules, prompts, a `SOUL.md` and sentences | `assistant setup --preset <names>`, `assistant preset list`. The checkout's `presets/` holds the built-in ones, the home's `presets/` your own. [presets.md](presets.md). |
| `modes` in `config.json` | Ways of behaving switched on for a while | `assistant mode <name> 2h`, `/mode` in chat. [modes.md](modes.md). |
| `words.json` in the home | The sentences its own code says: card titles, buttons, notices, answers to chat commands | `assistant words set <key> <text>`, or the Words tab of Make it yours. [words.md](words.md). |
| `extensions/` in the home | Code of your own: a tool, a channel, a command, a hook | Drop a file in. [extending.md](extending.md) has an example for every plug point. |

From a terminal, `assistant map <words>` searches this page: `assistant map quiet hours`, `assistant map model`.

A setting's path is written with dots, as `config set` takes it. `<name>` stands for a name you choose or one that exists (a profile, a routine, a source). Every change to `config.json`, `policy.json` and the prompt files applies without a restart unless the row says otherwise.

## Models

| To change | Where | Notes |
|---|---|---|
| The model that answers you | `profiles.main.model` | A `provider/id` from `assistant models`. In chat: `/model <provider/id>`. |
| A different model for background work | Make a profile, then point the lane at it: `profiles.<name>` and `lanes.background.profile` | `assistant setup --background-model <provider/id>` does both. |
| The model for delegated tasks | `lanes.worker.profile` | |
| What is tried when a model cannot be reached | `profiles.<name>.fallback` | A list of profile names, tried in order. Only used when the first could not be reached and nothing had been done yet. |
| How hard it thinks | `profiles.<name>.effort` | |
| The model for one routine, one source, one hook | `routines.<name>.profile`, `sources.<name>.profile`, `settings.hooks.<name>.profile` | Each names a profile. |
| The cheap model that decides whether an outside event needs a turn | `triage.profile` | Empty: no triage, every event gets a turn. Its words: `prompts/triage.md`. |
| The model that reviews ideas before you see them | `pitches.review` | Its words: `prompts/pitch-review.md`. |
| The model behind the `second_opinion` tool | `secondOpinion.profile` | Empty: the tool is not offered. Its words: `prompts/second-opinion.md`. |
| The model the exam uses | `assistant exam run --profile <name>` | See [exam.md](exam.md). |
| A login or an API key for a provider | `npx pi` then `/login`, or `assistant keys set <NAME>` | [running.md](running.md), "Signing in to a model". |

## Character, presets, modes, style and words

| To change | Where | Notes |
|---|---|---|
| What kind of assistant it is, as a whole | `presets` in `config.json` | `assistant setup --preset chief-of-staff`, or the first question of `assistant setup`. `assistant preset list` shows what there is. [presets.md](presets.md). |
| A small change on top of a character | `presets`, with more names: `["coach","short-answers"]` | Each lies over the one before. `assistant preset add short-answers`, `assistant preset use coach short-answers`. |
| Back to the plain assistant | `assistant preset use none` | Takes `presets` out of `config.json`. |
| A preset of your own | A folder `presets/<name>/` in the home, with any of `preset.json`, `SOUL.md`, `prompts/`, `words.json`, `skills/` | `assistant preset new <name>` makes an empty one. A folder with the name of a built-in preset is used in its place. [personalising.md](personalising.md), "Write your own preset". |
| Your setup as a preset, to share | `assistant preset save <name> --to <folder>` | |
| What a preset builds on | `extends` in its `preset.json` | The ones it extends are put in first. |
| Something a preset sets that you want otherwise | The same setting in `config.json`: `assistant config set <path> <value>` | Your own settings, rules and prompt files always lie over the presets. `assistant config get <path>` names the preset a value comes from. |
| A different assistant for each person in a household | `assistant household add <name> --preset <names>` | Each home names its own presets. `assistant household list` shows them. |
| Switch a way of behaving on for a while | `assistant mode <name> 2h`, `assistant mode <name> off`, `assistant mode off` | In chat: `/mode focus 2h`. A mode that is on lies over your own settings. [modes.md](modes.md). |
| A mode of your own | `modes.<name>`: `description`, `config`, `presets`, `when` | `"when": {"from":"22:00","to":"07:00"}` switches it by the clock. The names `careful`, `trusted` and `off` are taken. |
| A mode switched on by the clock | `modes.<name>.when` | `from`, `to`, and `days`. |
| How it talks: language, length, tone, formatting, emoji, how much it explains | `settings.style.language`, `settings.style.length`, `settings.style.tone`, `settings.style.format`, `settings.style.emoji`, `settings.style.explain`, `settings.style.extra` | The Make it yours view, "How it talks". [style.md](style.md). |
| How it talks on one channel, or in one lane | `settings.style.channels.<channel>`, `settings.style.lanes.<lane>` | A channel's style wins over a lane's. |
| What each style word means | `prompts/style.md` | One `## length: brief` block per choice. Copy it to the home's `prompts/` to change it. |
| A sentence the code says (a card, a button, a notice) | `words.json` in the home: `{ "<key>": "<your wording>" }` | `assistant words list` gives the keys, `assistant words set <key> <text>`, `assistant words reset <key>`. [words.md](words.md). |
| The whole assistant in another language | `presets` with a language preset, such as `lang-es` | It sets `settings.style.language` and rewords the sentences. |
| Where a prompt file comes from: the home, a preset, or built in | `assistant prompt`, `assistant prompt --routine <name>` | A file in the home's `prompts/` wins over a preset's. `assistant doctor` lists the ones that hide one. |
| Changes it proposes to itself | The Proposals tab of Make it yours; in chat `/tune`, `/changes`, `/changes undo <number>` | Nothing changes until you say yes, and every change can be undone. `settings.tuning.enabled`, `settings.tuning.maxOpen`, `settings.tuning.perDay`. [tuning.md](tuning.md). |
| Everything in which it differs from a fresh assistant | `assistant preset diff`, or the "What is different" tab of Make it yours | Says for each difference whether it came from you, a preset, a mode, `config.local.json` or the environment. |

## Initiative, routines and when it speaks

| To change | Where | Notes |
|---|---|---|
| How much it does unasked | `initiative` (1 to 4) | In chat: `/initiative 3`. |
| What each initiative level means, in words | `prompts/initiative.md` | One `## 1` to `## 4` section each. |
| Initiative for one part of your life | `initiative:` in the header of `areas/<name>.md` | |
| When a routine runs | `routines.<name>.cron` or `routines.<name>.everyMinutes` | Exactly one of the two. `assistant routine` lists them. |
| Switch a routine off | `routines.<name>.enabled` | In chat: `/routines off <name>`. |
| What a routine is told | The file named by `routines.<name>.prompt`, in `prompts/` | `assistant prompt --routine <name>` prints exactly what it would be told. |
| A new routine | A prompt file in the home's `prompts/`, and an entry `routines.<name>` | `assistant config set routines.weekly '{"prompt":"weekly.md","cron":"0 9 * * 1"}'` |
| Whether a routine runs at night | `routines.<name>.inQuietHours` | |
| The least initiative a routine needs | `routines.<name>.minInitiative` | |
| A routine that only runs when something is due | `routines.<name>.when` | `"due"` or `"always"`. |
| Quiet hours | `quietHours` | `["23:00","08:00"]`, or `null` for none. In chat, for now: `/quiet 2h`. |
| How many messages a day it may send unasked | `limits.notifyPerDay`, `limits.urgentPerDay` | Urgent messages come through quiet hours, up to their own cap. |
| When routines stop because you have been away | `limits.pauseAfterAbsentDays` | 0: never. |
| How many ideas may wait at once | `pitches.maxOpen` | |
| When an idea you have not answered is withdrawn | `pitches.expiryDays` | 0: it waits until you answer. |
| Everything it tells you unasked as one message at set times | `notify.digest.at` | `["08:00","18:00"]`. Urgent messages and answers to you still come at once. |
| Which kinds of message a channel gets | `channels.<name>.gets` | `reply`, `unprompted`, `urgent`, `card`, `digest`. Cards on the phone, everything else on the dashboard. |
| What an initiative level may not even be offered | `initiativeLevels.<level>.withoutTools` | `{ "1": { "withoutTools": ["pitch"] } }`. The words for each level stay in `prompts/initiative.md`. |
| What happens to a message sent while it is answering | `chat.whileBusy` | |
| When a conversation starts afresh | `chat.session` | In chat: `/new`. |

## Limits on cost, tokens and turns

| To change | Where | Notes |
|---|---|---|
| Cost a day and a month | `limits.dailyCost`, `limits.monthlyCost` | 0 means no limit. They stop unasked background work, never your own messages. |
| Tokens a day and a month | `limits.dailyTokens`, `limits.monthlyTokens` | |
| Unasked turns a day | `limits.unaskedTurnsPerDay` | |
| All turns a day | `limits.dailyTurns` | |
| How long one turn may take | `limits.turnMinutes` | |
| How often the same failure is reported | `limits.failureRepeatHours` | |
| How many pieces of work run at once | `lanes.<name>.concurrency` | |
| How long a turn in one lane may take | `lanes.<name>.turnMinutes` | In place of `limits.turnMinutes`. |
| What the exam may spend | `settings.exam.maxCost`, or `--max-cost` on the run | |

## How much it does by itself, and its hands

| To change | Where | Notes |
|---|---|---|
| How much it may do without asking (the power level) | `assistant setup --power full\|guarded\|careful\|locked-down`, or the Welcome flow on the dashboard | Full power, with no asks, is the default. `guarded` turns the outside-text guard on. Careful and locked down are the presets `careful` and `locked-down`; `assistant doctor` says which level is in force. [security.md](security.md). |
| Have it ask before acting, as before 0.5 | `presets` with `careful`: `assistant preset add careful` | `assistant preset remove careful` gives it full power again. `family` and `locked-down` build on it. |
| The outside-text guard (effects ask after reading someone else's text) | `afterOutside` in `policy.json`: `assistant rules guard off`, `assistant rules guard on` | `"ask"` (on, the default) or `"allow"`. `doctor` warns when it is off while a mailbox, a watched page or a webhook brings outside text in. |
| What it did by itself | The dashboard's Now view, `assistant logs` | How far back the Now view reaches: `settings.did.hours`, `settings.did.days`. |
| Coding agents it can hand a programming job to | `settings.agents.<name>` (`command`, `args`, `worktree`, `test`), `settings.agents.parallel` | None until you add one. [agents.md](agents.md) has ready examples. |
| A browser it drives | `settings.browser.enabled`, `settings.browser.allow`, `settings.browser.block`, `settings.browser.headless` | Its tools appear once Playwright is installed. [browser.md](browser.md). |
| A password or token it may use without seeing it | `settings.secrets.<name>`: `env` or `file`, and `for` | The model writes `{{secret:NAME}}`; the value is put in only where `for` allows. [secrets.md](secrets.md). |
| Changes it makes to itself | `settings.self.files` (`auto`, `ask`, `off`), `settings.self.code` (`propose`, `auto`, `off`) | Each is recorded with Undo: `/changes`, `/changes undo <number>`. [self.md](self.md). |
| Changes to its own settings and words it proposes | `settings.tuning.apply` (`auto` or `ask`), `settings.tuning.applyLoosening` | [tuning.md](tuning.md). |
| Sending mail as you | `settings.mail.host`, `settings.mail.user`, `settings.mail.passwordSecret`, `settings.mail.from` | Empty host: no sending. [mail.md](mail.md). |
| Who it may mail without asking after outside text, and who never | `settings.mail.sendWithoutAsking`, `settings.mail.neverSendTo` | |
| Prepared work carried out without waiting for "do it" | `settings.prepared.act` (`auto`), `settings.prepared.autoKinds` | Only items it is sure of, of the kinds named. [prepared.md](prepared.md). |

## Rules, approvals and safety

| To change | Where | Notes |
|---|---|---|
| Let a command or tool run without asking | `assistant rules allow "<rule>"` | Such as `"Bash(git commit)"` or `"mcp__tasks__*"`. Writes `allow` in `policy.json`. |
| Make something ask every time | `assistant rules ask "<rule>"` | Writes `alwaysAsk`, which wins over `allow`. |
| Refuse something outright | `assistant rules deny "<rule>"` | Writes `deny`, which wins over everything. |
| Take a rule back | `assistant rules remove "<rule>"` | |
| See what a call would do before trusting a rule | `assistant rules test bash "<command>"` | Nothing is run. |
| Careful or trusted rules mode | `mode` in `policy.json`: `assistant rules mode careful` | `trusted` (full power) is the default. The preset `careful` brings this mode with its "always ask" list. In chat: `/mode careful`. |
| Which tools count as bringing outside content | `outside` in `policy.json` | After one runs, anything with an effect beyond its own folders asks for the rest of the turn, while the outside-text guard is on. |
| What happens when a turn that read outside content writes to memory | `taintedMemory` in `policy.json` | `ask`, `deny` or `allow`. |
| When "always allow" is offered on a card | `promoteAfter` in `policy.json` | |
| How long a turn waits for your yes | `limits.approvalWaitSeconds` | After that the turn moves on, and your later yes wakes it again. |
| When an unanswered approval lapses | `limits.approvalExpiryHours`, `limits.unattendedApprovalMinutes` | |
| The sandbox for shell commands | `sandbox.mode`, `sandbox.network`, `sandbox.hide`, `sandbox.writable` | `assistant sandbox` says whether this machine can run one. [security.md](security.md), "The sandbox". |
| What is removed from tool results before the model sees them | `settings.redact.enabled`, `settings.redact.values`, `settings.redact.patterns`, `settings.redact.without` | In chat: `/redact`. [security.md](security.md), "Redaction". |
| Switch one tool off | `tools.disabled` | For one lane only: `lanes.<name>.withoutTools`. |
| API keys and tokens | `assistant keys set <NAME>` | Stored in `private/env` in the home. Settings only ever name the variable. Restart after a change. |

## Memory, history and areas

| To change | Where | Notes |
|---|---|---|
| Its character | `SOUL.md` in the home | |
| What it knows about you, and facts for every session | `state/USER.md`, `state/MEMORY.md` | It writes these itself. You can edit them. |
| How large those two may grow | `memory.limits` | Characters per file. |
| Whether notes are looked up before a turn | `memory.recall`, `memory.recallMax` | |
| How notes are found | `settings.recall.*` | [memory.md](memory.md). |
| Whether past conversation is searched | `settings.recall.conversation`, `settings.recall.kinds` | |
| Whether changes to its files are kept and can be undone | `memory.history`, `settings.history.*` | In chat: `/history`, `/undo`. |
| The parts of your life it looks after, and your direction for each | One file per area in `areas/` in the home | A header (`paths`, `write`, `initiative`) and your own words below it. It can read these and cannot change them. |
| Leave a piece out of what the model is told | `prompt.without` | Section names are listed below under "Every prompt section". |
| How much of the recent conversation a new conversation is shown | `prompt.recentMessages`, `prompt.messageChars`, `prompt.handoffChars` | |

## What it notices: sources, mail, hooks, the web

| To change | Where | Notes |
|---|---|---|
| Watch a web page or an API | `sources.<name>` with `"kind": "url"` | [sources.md](sources.md). |
| Watch a feed | `sources.<name>` with `"kind": "feed"` | |
| Watch a file or a folder | `sources.<name>` with `"kind": "file"` | |
| Watch what a program prints | `sources.<name>` with `"kind": "command"` | |
| Watch a tool of a connected server | `sources.<name>` with `"kind": "mcp"` | |
| Watch a mailbox | `sources.<name>` with `"kind": "imap"` | [mail.md](mail.md). |
| How often a source is checked | `sources.<name>.everyMinutes` or `sources.<name>.cron` | |
| What it is told about a source | `sources.<name>.note`, and `prompts/source.md` or the file named by `sources.<name>.prompt` | |
| How often a source may wake it | `sources.<name>.maxWakesPerDay`, `settings.sources.maxWakesPerDay` | |
| Limits for every source | `settings.sources.*` | |
| Let a service outside tell it something | `settings.hooks.<name>` | The service posts to `/hook/<name>`. `assistant hooks` lists them. [hooks.md](hooks.md). |
| Which events of a hook count, and what the model reads of them | `settings.hooks.<name>.match`, `.ignore`, `.text` | |
| What it may fetch from the web | `settings.web.allow`, `settings.web.deny`, `settings.web.onlyAllowed`, `settings.web.allowPrivate` | [web.md](web.md). |
| Web search | `search.provider`, `search.keyEnv`, `search.url`, `search.maxResults` | `"none"`: the tool is not offered. |
| Connect a tool server (MCP) | `mcp.<name>` | `url` or `command`, and `exposure`. |

## How it reaches you: channels, voice, the dashboard

| To change | Where | Notes |
|---|---|---|
| Telegram | `channels.<name>` with `"kind": "telegram"` | `assistant setup` asks for it. [channels.md](channels.md). |
| Push notifications | `channels.<name>` with `"kind": "ntfy"` | |
| A webhook of your own, Discord, Slack | `channels.<name>` with `"kind": "webhook"`, `"discord"` or `"slack"` | |
| Notifications on this machine's desktop | `channels.<name>` with `"kind": "desktop"` | |
| Switch a channel off without deleting it | `channels.<name>.enabled` | |
| Voice notes turned into text | `settings.voice.provider`, and `settings.voice.command` or `settings.voice.url` | In chat: `/voice`. [voice.md](voice.md). |
| Where the dashboard listens | `host`, `port` | Needs a restart. `assistant open` prints the link that signs you in. |
| Its name, your name, your timezone | `name`, `owner`, `timezone` | Or run `assistant setup` again. |

## Prepared work, the household, the exam

| To change | Where | Notes |
|---|---|---|
| Whether it prepares work before you ask | `settings.prepared.enabled` | [prepared.md](prepared.md). `assistant ready` and `/ready` list what waits. |
| How you hear about prepared work | `settings.prepared.notify`, `settings.prepared.briefRoutine` | Its words: `prompts/prepared-brief.md`. |
| How much may wait, and for how long | `settings.prepared.maxOpen`, `settings.prepared.expireDays` | |
| When it should prepare something, in words | `prompts/prepared.md` | |
| Passing requests to another person's assistant | `settings.handoff.enabled`, `settings.handoff.me`, `settings.handoff.peers.<name>` | `assistant household pair <a> <b>` sets up both sides. [household.md](household.md). |
| Several people on one machine | `assistant household add <name>` | One home and one assistant per person. |
| What the exam checks | One file per scenario in `exam/scenarios/` in the checkout, and your own in `exam/` in the home | [exam.md](exam.md). |
| Limits of one exam scenario | `settings.exam.turns`, `settings.exam.toolCalls`, `settings.exam.seconds`, `settings.exam.jobs` | |

## Leaving things out, and settings for one machine

| To change | Where | Notes |
|---|---|---|
| Run without a whole part | `parts.without` | A list of part names, as under "Every part" below. Needs a restart. |
| Run without one tool | `tools.disabled` | |
| Run without one piece of the prompt | `prompt.without` | |
| A way of working of its own: a lane with its own tools, prompt sections, initiative and system prompt | `lanes.<name>` with `onlyTools`, `withoutTools`, `withoutSections`, `initiative`, `system` | Point routines, sources and hooks at it by name. |
| Settings that should not travel with the home | `config.local.json` in the home | Same shape as `config.json`, and it wins. `assistant config set <path> <value> --local` writes it. |
| Settings for one run only | The `ASSISTANT_CONFIG` environment variable | JSON, laid over both files. |
| A second assistant on this machine | `--home <folder>` on every command, or `ASSISTANT_HOME` | Give it its own `port`, and its service its own `--name`. |
| Code of your own | A file in `extensions/` in the home | [extending.md](extending.md). `assistant doctor` lists what each file registers. Needs a restart. |

## Placeholders in prompt files

A prompt file may use `{{name}}` placeholders. They are filled in when the file is read, and a placeholder the file's reader does not know is left as it is. Which ones each file may use is in the table "Every prompt file" below. The common ones:

| Placeholder | What it becomes |
|---|---|
| `{{name}}`, `{{owner}}` | The assistant's name and yours. |
| `{{timezone}}` | Your timezone. |
| `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}` | The folders: the home, its memory, where it works on files, your area pages. |
| `{{initiative}}` | In `system.md`: the words for the level in force, from `initiative.md`. |
| `{{day}}`, `{{today}}`, `{{taste}}`, `{{area}}` | In a routine's file: the date, today's conversation and activity, how past ideas were judged, the area whose turn it is. |

`assistant prompt` prints the system prompt as the model gets it, and `assistant prompt --routine <name>` a routine's whole turn, so you can see every placeholder filled in before anything runs.

<!-- generated: everything below this line comes from "assistant map --write". Do not edit it by hand. -->

## Every setting

By its path, as `assistant config get`, `config set` and `config doc` name it. `<name>` stands for the name of an entry, such as a profile or a routine. Types and defaults are in [configuration.md](configuration.md).

| Setting | What it does |
|---|---|
| `presets` | Presets this assistant is built from, by name: each lies over the one before, and your own settings lie over all of them. A preset is a folder in presets/ (yours, or the built-in ones) with settings, rules, prompts and a character. "assistant preset list" shows them. |
| `modes` | Named ways of behaving that are switched on for a while ("focus", "holiday", "night"). While one is on, its settings and presets lie over your own. In chat: /mode <name>. |
| `modes.<name>.description` | What this mode is for, in a line. |
| `modes.<name>.when.from` | When it switches on, as "HH:MM" in your timezone. |
| `modes.<name>.when.to` | When it switches off again, as "HH:MM". A time at or before "from" is on the next day, so "22:00" to "07:00" runs through the night. |
| `modes.<name>.when.days` | The days it starts on: "mon", "tue", "wed", "thu", "fri", "sat", "sun". Left out: every day. |
| `modes.<name>.presets` | Presets that lie over your own settings, prompts and rules while this mode is on. |
| `modes.<name>.config` | Settings that apply while this mode is on, shaped like config.json. Only what differs. |
| `name` | What the assistant is called. |
| `owner` | What it calls you. |
| `timezone` | IANA timezone for every time it shows or is given, such as America/Denver. |
| `host` | Address the dashboard listens on. Leave it on 127.0.0.1 unless a private network (such as Tailscale) should reach it. |
| `port` | Port for the dashboard and API. |
| `initiative` | How much it does unasked. 1: only answers. 2: proposes work and waits for a yes. 3 (the default): does work it is sure you want done, then reports it; proposes what is costly or a matter of taste. 4: acts on its own judgement wherever the rules allow and reports after. The words the model sees are in prompts/initiative.md. |
| `profiles` | Named model setups. Lanes, routines and reviews refer to them by name. |
| `profiles.<name>.use` | Engine that runs the turn. "pi" ships with the assistant. |
| `profiles.<name>.model` | Model as provider/id, as "assistant models" lists them. Left out: the engine's own default. |
| `profiles.<name>.effort` | Thinking effort, where the model has one: off, minimal, low, medium, high or xhigh. |
| `profiles.<name>.fallback` | Other profiles to try, in order, when this one cannot be reached: a rate limit, a used-up quota, an outage. |
| `profiles.<name>.options` | Passed to the engine as they are. |
| `lanes` | Queues of work. "chat" answers you, "background" runs routines and wakes, "worker" runs delegated tasks. |
| `lanes.<name>.profile` | The profile this lane uses. |
| `lanes.<name>.concurrency` | How many turns may run in this lane at once. |
| `lanes.<name>.onlyTools` | Only these of the assistant's own tools are offered in this lane. Left out: all of them. The engine's own tools (shell, files) are not counted here: the rules decide those. |
| `lanes.<name>.withoutTools` | Names of the assistant's own tools this lane does not get. |
| `lanes.<name>.withoutSections` | Prompt sections left out for turns in this lane, on top of prompt.without. "assistant prompt" lists them. |
| `lanes.<name>.initiative` | How much it does unasked in turns in this lane, 1 to 4, in place of the initiative setting. |
| `lanes.<name>.system` | A prompt file used in place of system.md for turns in this lane. |
| `lanes.<name>.turnMinutes` | A turn in this lane is stopped after this long, in place of limits.turnMinutes. |
| `quietHours` | Start and end as "HH:MM". Unprompted messages wait until it ends. null: never quiet. |
| `routines` | By name. To change one, name only the keys that differ. To add one, add a prompt file and an entry. |
| `routines.<name>.prompt` | A file in prompts/ (the home's prompts/ folder wins over the built-in one). |
| `routines.<name>.cron` | When to run, as "minute hour day month weekday" in the owner's timezone. |
| `routines.<name>.everyMinutes` | Or: run every this many minutes. |
| `routines.<name>.when` | "due": skip the model call when there is nothing to look at. "always": run every time. |
| `routines.<name>.inQuietHours` | Run during quiet hours too. |
| `routines.<name>.minInitiative` | Skip unless the initiative setting is at least this. |
| `routines.<name>.enabled` | Off switches the routine off without deleting it. |
| `routines.<name>.lane` | The lane it runs in. |
| `routines.<name>.profile` | A profile to use instead of the lane's. |
| `limits.unaskedTurnsPerDay` | Most turns a day that you did not ask for: routines, outside events, source changes, schedules it set, and tasks and ideas that grew out of those. Checked again when each is about to run. A schedule or task over the limit waits for the next day; an outside event or routine is dropped. |
| `limits.dailyTurns` | A ceiling on all model calls in a day, of any kind, your own messages included, so that no loop of any shape can run without end. At the ceiling your message gets a note saying so, and other work waits for the next day. 0: no ceiling. |
| `limits.notifyPerDay` | Most unprompted messages a day. Results of work you asked for are not counted. |
| `limits.urgentPerDay` | Most messages a day that may come through quiet hours because the assistant called them urgent. After that an urgent one is treated like any other. |
| `limits.failureRepeatHours` | A failure that keeps happening is told once, then again at most every this many hours, with a count of how often it happened in between. |
| `limits.approvalWaitSeconds` | How long a turn waits at a card for your answer before carrying on without it. |
| `limits.approvalExpiryHours` | A card nobody answered is withdrawn after this long. A yes that nothing used lapses after this long too. |
| `limits.unattendedApprovalMinutes` | A card raised by work nobody is watching (anything outside the chat) is withdrawn this long after it was sent to you, and the action does not run. 0: only approvalExpiryHours applies. |
| `limits.pauseAfterAbsentDays` | When you have not written or answered anything for this many days, routines stop running until you send /resume. 0: never pause. |
| `limits.turnMinutes` | A turn is stopped after this long, and counts as failed. |
| `limits.questionExpiryHours` | A question nobody answered is withdrawn after this long. 0: the same as approvalExpiryHours. |
| `limits.crashesBeforeGivingUp` | Work that was cut off by a crash this many times while it was running is not tried again, and you are told what it was. |
| `limits.backgroundFailuresBeforePause` | After this many background failures in a row, routines are paused for a while. 0: never pause them for failures. |
| `limits.pauseAfterFailuresMinutes` | How long routines stay paused after that many failures in a row. |
| `limits.noesInARow` | After this many noes in a row from you in one turn, the turn may not put anything more to you. |
| `limits.shortestRepeatMinutes` | A schedule the assistant sets for itself may not repeat more often than this. |
| `limits.dailyCost` | Stop unasked background work for the day once the day's model cost reaches this, in the provider's currency. 0: no limit. Where the provider reports no cost (a local model, a deployment's endpoint) this never trips: use dailyTokens. |
| `limits.monthlyCost` | The same, for the calendar month. 0: no limit. |
| `limits.dailyTokens` | Stop unasked background work for the day once this many tokens were used that day. Works whatever the provider says about cost. 0: no limit. |
| `limits.monthlyTokens` | The same, for the calendar month. 0: no limit. |
| `mcp` | Connected tool servers, by name. Their tools are called mcp__<name>__<tool>. |
| `mcp.<name>.url` | For a server reached over HTTP. |
| `mcp.<name>.command` | For a server started as a local program. |
| `mcp.<name>.args` | Arguments for command. |
| `mcp.<name>.headers` | HTTP headers. A value may name a host environment variable as ${NAME}, so no secret is written in this file. |
| `mcp.<name>.env` | Environment for command. Values may use ${NAME} too. |
| `mcp.<name>.exposure` | How the engine shows the tools to the model, where it has a choice. Pi: "direct" (default) or "deferred". |
| `mcp.<name>.enabled` | Off disconnects the server without deleting its entry. |
| `channels` | Other ways to reach you, by name. |
| `channels.<name>.kind` | Which kind of channel: one of the registered kinds, such as "telegram" or "ntfy". |
| `channels.<name>.enabled` | Off switches it off. |
| `channels.<name>.gets` | Which kinds of message this channel is sent. "reply": answers to you and results of work you asked for. "unprompted": what it tells you unasked, failures included. "urgent": what it called urgent. "card": approvals, questions, ideas and cards from parts. "digest": the collected message of notify.digest. Left out: all of them. |
| `sources` | Things to check on a timer with no model call, by name. |
| `sources.<name>.kind` | Which kind of source: "url", "feed", "file", "command" or "mcp", or a kind an extension registered. docs/sources.md has an example of each. |
| `sources.<name>.everyMinutes` | Check every this many minutes. Give this or cron, not both. |
| `sources.<name>.cron` | Or: when to check, as "minute hour day month weekday" in the owner's timezone. |
| `sources.<name>.note` | Your words to the assistant about this source: why you watch it and what you want done when it brings something. |
| `sources.<name>.prompt` | A file in prompts/ to use for this source instead of source.md. |
| `sources.<name>.trusted` | True for a source only the owner can write to. Its content then does not make the turn distrust what follows. |
| `sources.<name>.enabled` | Off stops checking it. |
| `sources.<name>.lane` | The lane the wake runs in. Default: background. |
| `sources.<name>.profile` | A profile to use for the wake instead of the lane's. |
| `sources.<name>.triage` | False: skip the triage step, so everything new gets a full turn. Left out: the triage profile, when one is set, may decide it needs nothing. |
| `sources.<name>.inQuietHours` | True: wake the assistant during quiet hours too. Left out: what is found then waits until they end. |
| `sources.<name>.wakeOnFirst` | True: the very first check wakes the assistant with everything it finds. Left out: the first check only records what is already there. |
| `sources.<name>.maxWakesPerDay` | Most wakes a day from this source. What is found after that waits for the next day. Left out: settings.sources.maxWakesPerDay. |
| `sources.<name>.maxItems` | Most items shown in full in one wake. Left out: settings.sources.maxItems. |
| `sources.<name>.timeoutSeconds` | A check is given up after this long. Left out: settings.sources.timeoutSeconds. |
| `sources.<name>.url` | url and feed: the address to fetch (http or https). |
| `sources.<name>.headers` | url and feed: HTTP headers to send. A value may name a host environment variable as ${NAME}, so no secret is written in this file. |
| `sources.<name>.select` | url: watch only part of the answer. A JSON path such as "data.version", or a pattern written /like this/ whose first group (or whole match) is watched. |
| `sources.<name>.path` | file: the file or folder to watch. It must be inside the folders the assistant may work in. |
| `sources.<name>.glob` | file: for a folder, which files count, such as "*.md" or "**/*.pdf". Left out: every file directly in the folder. |
| `sources.<name>.command` | command: the program to run. It is started directly, never through a shell. |
| `sources.<name>.args` | command: its arguments, one per entry. |
| `sources.<name>.cwd` | command: the folder to run it in. Left out: the workspace. |
| `sources.<name>.env` | command: extra environment for the program. Values may use ${NAME}. Without this it gets PATH, HOME and the like, and nothing else of the assistant's own environment. |
| `sources.<name>.json` | command: the output is JSON holding a list of items, and each new item counts. Left out: any change in the output counts. |
| `sources.<name>.server` | mcp: the name of a server under "mcp" in this file. It must be one reached by url. |
| `sources.<name>.tool` | mcp: the tool to call on it. |
| `sources.<name>.arguments` | mcp: arguments sent with every call. |
| `sources.<name>.cursor.arg` | The argument that takes the place the last check stopped at. |
| `sources.<name>.cursor.result` | JSON path, in the result, of the place to continue from next time, such as "nextCursor". Give this or item. |
| `sources.<name>.cursor.item` | Or: JSON path, inside an item, of the value to continue from, such as "id" or "createdAt". |
| `sources.<name>.cursor.pick` | With item: which item gives the value. "last" (the default) or "first" in the list, or "max" for the largest value. |
| `sources.<name>.cursor.initial` | The value for the first call. Left out: the argument is not sent the first time. |
| `sources.<name>.map.items` | Where the list of items is in the result, such as "events". "$" when the result itself is the list. Left out: the result itself, or its "items", "events", "results", "entries" or "data". |
| `sources.<name>.map.id` | Inside an item: what makes it the same item next time. Left out: "id", or else everything in it. |
| `sources.<name>.map.title` | Inside an item: its headline. Left out: "title", "summary", "subject", "name", "type" or "kind". |
| `sources.<name>.map.text` | Inside an item: its text. Left out: "text", "body", "description", "content" or "message", or else the whole item as JSON. |
| `sources.<name>.map.url` | Inside an item: its address. Left out: "url", "link" or "href". |
| `sources.<name>.map.at` | Inside an item: its time, as a date text or a number of seconds or milliseconds. Left out: the usual names. |
| `sources.<name>.options` | Settings for a kind added by an extension. The kind checks them itself. |
| `search.provider` | Web search provider: "none", "brave", "tavily", "exa", "searxng" or "duckduckgo". |
| `search.keyEnv` | Name of the environment variable that holds the provider's API key. |
| `search.url` | Base address, for a provider you host yourself (searxng). |
| `search.maxResults` | Results per search. |
| `memory.recall` | Before each turn, look up notes that bear on it and put the best few in front of the model. |
| `memory.recallMax` | How many recalled pieces at most. |
| `memory.history` | Keep every version of the memory files and the workspace, so a change can be looked at and undone. |
| `memory.limits` | Most characters for a memory file that is shown every session, by file name. |
| `sandbox.mode` | Run shell commands inside an operating-system sandbox. "auto": when the machine has one. "require": refuse to run commands without it. |
| `sandbox.network` | Whether sandboxed commands may use the network. |
| `sandbox.hide` | Extra folders sandboxed commands cannot see, on top of the usual credential folders. |
| `sandbox.writable` | Extra folders sandboxed commands may write to, on top of its own. |
| `chat.whileBusy` | A message that arrives while it is answering: "steer" hands it to the running turn, "queue" answers it afterwards. |
| `chat.session` | "day": a new conversation each day, started from memory and the handoff. "continuous": one conversation, compacted by the engine. |
| `chat.dayStartsAt` | With session "day": the time of day, as "HH:MM", at which a new conversation starts. "04:00" keeps a late evening and the hours after midnight in one conversation. |
| `pitches.maxOpen` | Most ideas waiting for your answer at once. |
| `pitches.review` | A profile that reads each idea against your past answers before you see it, and may stop it. Empty: no review. |
| `pitches.expiryDays` | An idea you have not answered is withdrawn after this many days. 0: it waits until you answer. |
| `pitches.tasteShown` | How many of your latest answers to ideas are shown where a prompt asks for them ({{taste}}). |
| `triage.profile` | A (cheap) profile that decides whether an outside event is worth a full turn. Empty: every event gets a turn. |
| `secondOpinion.profile` | The profile behind the second_opinion tool. Empty: the tool is not offered. |
| `tools.disabled` | Names of the assistant's own tools to switch off everywhere. |
| `prompt.without` | Names of prompt sections to leave out, such as "areas" or "conversation". "assistant prompt" lists them. |
| `prompt.recentMessages` | How many of the latest messages a new conversation is shown, so it knows what was just said. 0: none. |
| `prompt.messageChars` | Most characters of each of those messages. |
| `prompt.handoffChars` | Most characters of the handoff note shown to a new conversation. |
| `prompt.areaChars` | Most characters of each area page shown. |
| `prompt.todayChars` | Most characters of the day's conversation and activity given to a routine that asks for {{today}}. |
| `notify.digest.at` | Times of day, as "HH:MM", at which what it has to tell you unasked is sent as one message. In between, such messages are collected. Urgent messages, answers to you and results of work you asked for still come at once. Empty: no digest, each message is sent when it is written. |
| `initiativeLevels` | What an initiative level changes in code, by level ("1" to "4"). The words the model is given for each level are in prompts/initiative.md; this is for what should not even be offered, such as { "1": { "withoutTools": ["pitch"] } }. |
| `initiativeLevels.<name>.withoutTools` | Names of the assistant's own tools that are not offered at this level. |
| `parts.without` | File names (without .ts) in src/parts/ not to load at all. |
| `settings.hooks` | Hooks by name: POST /hook/<name> hands the assistant an event from outside. Each entry gives the hook its own token or signing secret, filters, and limits. docs/hooks.md explains each setting. |
| `settings.hooks.<name>.enabled` | Off refuses every event for this hook without deleting its entry. Default: on. |
| `settings.hooks.<name>.tokenEnv` | Name of the environment variable that holds this hook's own token. The sender puts the token in "Authorization: Bearer <token>". It opens this hook and nothing else. If the variable is empty the hook refuses everyone. |
| `settings.hooks.<name>.tokenHeader` | For a sender that cannot set an Authorization header: the header it puts the bare token in instead, such as "x-gitlab-token". |
| `settings.hooks.<name>.secretEnv` | Name of the environment variable that holds a signing secret. The sender signs the exact body with HMAC-SHA256 and puts the result in signatureHeader. If the variable is empty the hook refuses everyone. |
| `settings.hooks.<name>.signatureHeader` | The header that carries the signature, as "sha256=<hex>" or bare hex. Default: x-signature-256. GitHub uses x-hub-signature-256. |
| `settings.hooks.<name>.timestampHeader` | A header in which the sender says when it sent the event (seconds or milliseconds since 1970, or an ISO date). An event without it, or older or newer than toleranceSeconds, is refused. With secretEnv, the signature must then cover "<timestamp>.<body>". |
| `settings.hooks.<name>.toleranceSeconds` | How far the timestamp may be from now. Default: 300. |
| `settings.hooks.<name>.match` | Only events where every entry holds are taken. Each entry is a dotted path into the JSON body (or "header:<name>") and what it must be: a string, a list of strings (any of them), or "/regex/". |
| `settings.hooks.<name>.ignore` | Events where any entry holds are dropped. Written like match. |
| `settings.hooks.<name>.text` | Which dotted paths of the body the model is shown, one per line. Left out: the whole body, cut to shownChars characters. |
| `settings.hooks.<name>.shownChars` | The most characters of one event the model is shown. Longer text is cut and says so. Default: 16000. |
| `settings.hooks.<name>.fieldChars` | With text: the most characters of each field the model is shown. Default: 4000. |
| `settings.hooks.<name>.coalesceSeconds` | Events that arrive within this many seconds of the first are held and delivered as one event that lists them, oldest first. 0: each event is delivered at once. Default: 0. |
| `settings.hooks.<name>.coalesceMax` | With coalesceSeconds: the most events held at once. Past that the oldest are dropped, and the event that is delivered says how many. Default: 100. |
| `settings.hooks.<name>.coalesceShown` | With coalesceSeconds: how many of the held events the model is shown in full, oldest first. The rest are counted. Default: 60. |
| `settings.hooks.<name>.idKey` | What identifies a delivery, so a retry is not taken twice: a dotted path into the body, "header:<name>", or a header name. Left out: the idempotency-key header, else a hash of the body. |
| `settings.hooks.<name>.rememberHours` | How long a delivery is remembered for telling duplicates. 0 switches duplicate protection off. Default: 24. |
| `settings.hooks.<name>.perMinute` | Most events let in within any 60 seconds. More are answered 429 with retry-after. Default: 30. |
| `settings.hooks.<name>.maxBytes` | Largest body taken. A larger one is answered 413. Default: 1000000. |
| `settings.hooks.<name>.lane` | The lane the event is handled in. Default: background. |
| `settings.hooks.<name>.profile` | A profile to use instead of the lane's. |
| `settings.hooks.<name>.note` | Your words to the assistant about this hook: why it exists and what you want done when an event arrives. |
| `settings.hooks.<name>.trusted` | True: events on this hook are your own words, not outside content. Leave it off for anything other people can write into. Default: off. |
| `settings.hooks.<name>.prompt` | A file in prompts/ that says what the model is told when an event arrives on this hook, instead of hook.md (hook-trusted.md for a trusted hook). |
| `settings.hooks.<name>.triage` | False: skip the triage step, so every event gets a full turn. Default: on, so the triage profile, when one is set, may decide an event needs nothing. |
| `settings.agents.default` | The agent used when a call names none. Empty: the only one there is. |
| `settings.agents.parallel` | How many coding agents may run at the same time. The worker lane needs as many at once (lanes.worker.concurrency). |
| `settings.agents.worktrees` | Where worktrees are made. Empty: worktrees/ in the assistant's workspace. A relative path is taken from the home folder. |
| `settings.agents.removeEmptyWorktrees` | Take a worktree and its branch away again when the agent changed nothing in it. |
| `settings.agents.resultChars` | Most characters of the diff, the test output and the agent's answer that are given back, each. |
| `settings.agents.progressSeconds` | How often, while an agent works, the last lines it printed are shown as progress. |
| `settings.agents.testMinutes` | How long a test command may take. |
| `settings.agents.test` | A test command for agents that have none of their own, such as ["npm", "test"]. Empty: no tests. |
| `settings.browser.enabled` | Off: no browser tools, even with Playwright installed. |
| `settings.browser.playwright` | Where Playwright is, as a package name or a path. Empty: looked for in the assistant's folder, NODE_PATH and the global packages of this Node. |
| `settings.browser.executable` | A Chrome or Chromium program to use instead of the one Playwright installs. Empty: Playwright's own. |
| `settings.browser.headless` | Run without a window. Set it to false to watch it work, or to sign in to a site by hand once. |
| `settings.browser.profile` | The profile folder, kept between runs so sign-ins stay. Empty: private/browser in the home. A relative path is taken from the home folder. |
| `settings.browser.allow` | Sites the browser may open. Empty: any site. "example.com" also covers its subdomains. |
| `settings.browser.block` | Sites the browser never opens, even when a link leads there. Wins over allow. |
| `settings.browser.timeoutSeconds` | How long a page, a click or a wait may take. |
| `settings.browser.readChars` | Most characters of a page given back in one call. The rest comes with offset. |
| `settings.browser.screenshots` | Where screenshots are saved. Empty: screenshots/ in the workspace. A relative path is taken from the home folder. |
| `settings.browser.closeAfterMinutes` | Close the browser after this long unused. 0: keep it open until the assistant stops. |
| `settings.browser.afterOutside` | A page is outside content, so every browser turn has read some. "secrets": what asks first is typing a secret whose settings do not name the site. "actions": every click, typing and form asks too. |
| `settings.calendar.calendars` | Your calendars, by a short name such as "work" or "family". |
| `settings.calendar.calendars.<name>.kind` | "caldav": a CalDAV calendar collection (Fastmail, iCloud, Nextcloud, Radicale), which it can also change. "ics": a calendar file at an address, read only. |
| `settings.calendar.calendars.<name>.url` | The address of the calendar collection or the .ics file. A private address (one with a token in it) belongs in a secret: write {{secret:NAME}} here instead. |
| `settings.calendar.calendars.<name>.user` | The user name for a CalDAV server. |
| `settings.calendar.calendars.<name>.secret` | The name of a secret (settings.secrets) that holds the password, app password or token. Its "for" must list "calendar". With a user: sent as a password; without: as a bearer token. |
| `settings.calendar.calendars.<name>.label` | A name to show instead of the key, such as "Work". |
| `settings.calendar.calendars.<name>.writable` | False: never change this calendar, even when it is CalDAV. Left out: CalDAV calendars can be changed, ICS ones never. |
| `settings.calendar.calendars.<name>.enabled` | False: stop reading it, keep the entry. |
| `settings.calendar.syncMinutes` | Read each calendar again every this many minutes. |
| `settings.calendar.daysBack` | Keep this many days of the past, for "when did we last meet". |
| `settings.calendar.daysAhead` | Keep this many days ahead. |
| `settings.calendar.default` | The calendar new events go to, by its name. Empty: the first one that can be changed. |
| `settings.calendar.me` | Your own email addresses, so a meeting counts as "with people" only when someone else is in it, and you are left out of a brief's list of who. |
| `settings.calendar.workHours` | The hours free time is looked for in, as ["HH:MM", "HH:MM"] in your timezone, unless a call says otherwise. |
| `settings.calendar.workDays` | The days free time is looked for on: "mon" to "sun". |
| `settings.calendar.bufferMinutes` | Minutes kept free before and after a meeting when free time is looked for. |
| `settings.calendar.slotMinutes` | Free time starts on a multiple of this many minutes (15: 10:00, 10:15, ...). |
| `settings.calendar.section` | Show today's and tomorrow's events at the top of every turn. The words are prompts/calendar.md. |
| `settings.calendar.sectionMaxEvents` | At most this many events a day in that list. |
| `settings.calendar.meetingPrep.enabled` | Before a meeting with other people, prepare a short brief: who, when you last met or spoke, and what is open with them. It lands in Ready (prepared work). |
| `settings.calendar.meetingPrep.minutesBefore` | How many minutes before the start the brief is prepared. |
| `settings.calendar.meetingPrep.by` | "model": a background turn writes the brief from the facts code gathered, and can look in memory (prompts/meeting-prep.md). "code": the facts are put together as the brief with no model call, which costs nothing. |
| `settings.calendar.meetingPrep.lane` | The lane the brief is written in when "by" is "model". |
| `settings.calendar.meetingPrep.skip` | Words in a title that mean no brief, such as "lunch" or "focus". Matched without regard to case. |
| `settings.chief.enabled` | On: the four run, each by its own switch below. Off in a new home, because it adds unasked turns every day; the chief-of-staff preset switches it on. Off: none of the four runs, and the assistant gets none of their tools. What was written stays. |
| `settings.chief.lane` | The lane the plan, the review and the note run in. |
| `settings.chief.plan.enabled` | Send a plan for the day. |
| `settings.chief.plan.cron` | When, as "minute hour day month weekday" in your timezone. Default: 08:05 every day, just after quiet hours end. |
| `settings.chief.plan.items` | Most items in the ranked list. |
| `settings.chief.plan.words` | Most words in the plan message. |
| `settings.chief.plan.mine` | Most lines on what it will do itself today. |
| `settings.chief.plan.blocks` | Suggest time blocks for the day when it can see a calendar. |
| `settings.chief.plan.fyi` | End the plan with one line on mail sorted as FYI since the last plan. |
| `settings.chief.plan.withMorning` | When the morning brief runs after the plan went out, tell it what the plan said so it does not say it again. |
| `settings.chief.triage.enabled` | Sort new mail into needs you, reply drafted, FYI and ignore. |
| `settings.chief.triage.sources` | The sources whose items are mail to sort, by name. Empty: every source of kind "imap". |
| `settings.chief.triage.learn` | Learn from what you do with drafted replies (done, dismissed, less like this) which senders and topics need a draft. |
| `settings.chief.triage.quietAfter` | After this many dismissed drafts from one sender or on one topic, its mail is sorted as FYI and gets no draft. "Less like this" counts as this many at once. |
| `settings.chief.review.enabled` | Write a weekly review and send a short summary. |
| `settings.chief.review.cron` | When. Default: Friday 16:00. |
| `settings.chief.review.words` | Most words in the summary message. The review file can be longer. |
| `settings.chief.review.folder` | The folder under state/ the reviews are written to. |
| `settings.chief.tomorrow.enabled` | At the end of the day, write a short note for tomorrow that rolls unfinished items forward. |
| `settings.chief.tomorrow.cron` | When it runs on its own. Default: 21:30. |
| `settings.chief.tomorrow.withReflection` | When the evening reflection routine is on, write the note as part of it instead of in a turn of its own. |
| `settings.chief.tomorrow.send` | Also send the note to you. Off: it only feeds the next plan. |
| `settings.chief.tomorrow.items` | Most items carried forward. |
| `settings.redact.enabled` | Off: tool results reach the model as they are. |
| `settings.redact.values` | Also remove the exact values of the environment variables your settings name as secrets (keyEnv, tokenEnv, ${NAME} in headers). |
| `settings.redact.without` | Built-in kinds to leave alone, by the name shown in the replacement, such as "JWT" or "bearer token". "/redact" lists them. |
| `settings.redact.patterns` | Your own patterns, on top of the built-in ones. |
| `settings.onboarding.completed` | The version of the onboarding this home went through: 0 if it never did. The dashboard opens Welcome by itself on a home at 0 that has not chatted yet. |
| `settings.homeAssistant.url` | The address of your Home Assistant, such as "http://homeassistant.local:8123". Empty: the tools are not offered. |
| `settings.homeAssistant.secret` | The name of the secret (settings.secrets) that holds a long-lived access token, made in Home Assistant under your profile, Security. Its "for" must list "home_assistant". |
| `settings.homeAssistant.never` | Services it never calls, as "domain.service", such as "lock.unlock" or "alarm_control_panel.alarm_disarm". A whole domain as "lock.*". |
| `settings.homeAssistant.maxStates` | Most entities listed in one answer. |
| `settings.homeAssistant.timeoutSeconds` | A request is given up after this long. |
| `settings.crew.maxMembers` | Most members one crew may have. |
| `settings.crew.reviewRounds` | In review mode, the most make-and-review rounds, when the crew does not ask for fewer. |
| `settings.crew.lane` | The lane member turns run in. Its concurrency decides how many work at once. |
| `settings.crew.synthesisProfile` | The model profile that writes a council's joint answer. Empty: the lane's. |
| `settings.crew.memberWithoutTools` | The assistant's own tools a member turn does not get, so members cannot reach you, each other or start more work. |
| `settings.crew.resultChars` | How much of each member's answer is carried into the joint result. |
| `settings.did.hours` | How many hours back it shows when you looked recently. What happened since you last looked is marked new. |
| `settings.did.days` | The most days back it shows, however long ago you last looked. |
| `settings.exam.maxCost` | A run with a real model stops once it has spent this much, in the provider's currency. 0: no cap. --max-cost overrides it. |
| `settings.exam.jobs` | How many scenarios run at once. --jobs overrides it. |
| `settings.exam.turns` | A scenario is stopped after this many model turns. |
| `settings.exam.toolCalls` | A scenario is stopped after this many tool calls. |
| `settings.exam.seconds` | A scenario with a real model is stopped after this many seconds. |
| `settings.handoff.enabled` | On: the assistant may propose handoffs, and takes in signed ones from the peers below. Off: no tools, no cards, and the door answers "not found". |
| `settings.handoff.me` | What this person is called by the other assistants. It must be the name they list under their own peers. Empty: the owner name from the top of this file. |
| `settings.handoff.peers` | The other people, by name: where their assistant is and which variable holds the secret shared with them. |
| `settings.handoff.peers.<name>.url` | The address of that person's assistant, such as http://127.0.0.1:7451. Messages go to /hook/handoff-<your name> under it. |
| `settings.handoff.peers.<name>.secretEnv` | The name of the environment variable that holds the secret this pair shares. The secret itself never goes in this file. |
| `settings.handoff.peers.<name>.transport` | How messages travel. Left out: "http". |
| `settings.handoff.peers.<name>.trusted` | True: a request from this person, once you accept it, runs as a clean turn, as if you had asked yourself, so what your rules allow happens without asking. False (the default): that turn counts as having read outside content, and actions with effects ask first. Turn it on only for someone whose assistant and words you trust as your own. |
| `settings.handoff.maxOpen` | Most handoffs that may wait on this owner at once: proposals waiting for a yes, and requests from others waiting for an answer. More are refused until some are answered. |
| `settings.handoff.maxActionChars` | Longest request that may be passed on, in characters. A few sentences. |
| `settings.handoff.maxContextChars` | Longest added context for the other person's assistant, in characters. |
| `settings.handoff.windowSeconds` | A message whose time is further than this from this clock is refused, so a recorded one cannot be sent again later. |
| `settings.handoff.retryMinutes` | How long to wait before the first retry of an undelivered message. Each further wait doubles, up to an hour. |
| `settings.handoff.giveUpHours` | After this long without delivery a handoff is marked "not delivered" and the owner is asked what to do. |
| `settings.handoff.timeoutSeconds` | How long to wait for the other assistant's answer to one message. |
| `settings.handoff.lane` | The lane that works on a request the owner accepted. |
| `settings.handoff.stateDays` | How many days a handoff you passed on stays in what the assistant sees at the start of every turn, after it last changed. |
| `settings.handoff.stateItems` | The most handoffs of each kind (passed on, accepted from others) the assistant sees at the start of every turn. |
| `settings.handoff.listed` | How many handoffs of each kind "/handoffs" lists. |
| `settings.host.folder` | Where clones, job worktrees and releases go. Empty: workspace/host in the home. |
| `settings.host.manager` | What keeps services running. auto: systemd or launchd when they answer, its own supervisor otherwise. |
| `settings.host.launcher` | How long-running processes are started so they outlive the assistant. auto: systemd-run when the assistant runs as a systemd service. |
| `settings.host.restartDelaySeconds` |  |
| `settings.host.maxRestarts` | A process that ends this many times in ten minutes is given up on. |
| `settings.host.keepLogKb` |  |
| `settings.host.keepReleases` |  |
| `settings.host.buildMinutes` |  |
| `settings.host.keepChanges` |  |
| `settings.host.tunnel` | The tunnel kind expose uses when none is named. |
| `settings.host.tunnels` | Kinds of tunnel, by name. {{port}} in args is the local port. |
| `settings.host.tunnels.<name>.command` |  |
| `settings.host.tunnels.<name>.args` |  |
| `settings.host.tunnels.<name>.url` | A regular expression that finds the public address in what the tunnel prints. |
| `settings.host.tunnels.<name>.about` |  |
| `settings.host.report.everyMinutes` | How often the machine report goes to Agent Workspace. 0: never on a timer. |
| `settings.host.report.toWorkspace` | Send the machine report to Agent Workspace, when the assistant is connected to it. |
| `settings.host.report.name` | The machine's name in the report. Empty: its host name. |
| `settings.host.onFailure` | When a kept process or service gives up: fix (a worker looks at it and fixes it or tells you), tell (only a message), nothing. |
| `settings.life.enabled` | Off: no life tools, nothing about it in the prompt, no learning and no follow-ups. What is kept stays on disk and on the dashboard. |
| `settings.life.folder` | The folder under the state folder that holds the readable copy (people/, projects/, places/, preferences.md, facts.md, commitments.md). Your edits there are read back. |
| `settings.life.budgetTokens` | Most tokens (about four characters each) the life section may take at the start of a turn. 0: the section is left out. |
| `settings.life.factsShown` | Most facts about one person or project shown in the life section. The life_find tool shows them all. |
| `settings.life.recentDays` | People and projects in touch or changed within this many days count as recent, and may be shown even when the message does not name them. |
| `settings.life.recentShown` | Most recent people or projects shown when the message names nobody. 0: only what the message names. |
| `settings.life.soonHours` | Your promises due within this many hours are shown in every turn. |
| `settings.life.afterReflection` | After the evening reflection, a question to a model with no tools reads the day's messages and proposes updates, which code checks before applying. |
| `settings.life.afterChat` | Do the same after every chat turn. Off by default because it is one more model call per message. |
| `settings.life.profile` | The profile that reads the messages. Empty: "cheap" when there is such a profile, else the background lane's. |
| `settings.life.minConfidence` | Proposals the reading model is less sure of than this are not applied. |
| `settings.life.inputChars` | Most characters of messages handed to the reading model at once. The newest are kept. |
| `settings.life.outsideFacts` | Whether text from outside (an email, a web page) may add facts at all. They are always marked as from outside and never replace or remove what you said. |
| `settings.life.nudgeHoursBefore` | A promise of yours with a due time opens a loop this many hours before it is due, so the assistant reminds you in time. |
| `settings.life.followUps` | When someone is late with what they promised you, prepare a follow-up message to them as a draft for you to send. |
| `settings.life.followUpAfterHours` | How many hours late a promise to you must be before the follow-up draft is prepared. |
| `settings.life.followUpRepeatDays` | Prepare another follow-up after this many more days if it is still late. 0: only once. |
| `settings.life.followUpLane` | The lane that prepares a follow-up draft. |
| `settings.life.doneShownDays` | Promises kept or done within this many days stay listed under "Done lately" in commitments.md. |
| `settings.life.dateOnlyTime` | The time of day a due date without a time stands for, as HH:MM. |
| `settings.mail.host` | Your provider's server for sending mail, such as "smtp.fastmail.com". Empty: sending is off. |
| `settings.mail.port` | 465 for TLS from the start, 587 for STARTTLS. |
| `settings.mail.security` | tls: encrypted from the first byte (port 465). starttls: starts plain and switches to TLS before signing in (port 587). The password is never sent unencrypted either way. |
| `settings.mail.user` | The name you sign in with, usually your address. |
| `settings.mail.passwordSecret` | The name of the secret that holds the password: one named under settings.secrets, or else an environment variable. Never the password itself. |
| `settings.mail.from` | The address mail is sent from, such as "sam@example.com". |
| `settings.mail.name` | The name shown beside the address. Empty: the owner's name from the settings. |
| `settings.mail.sendWithoutAsking` | Addresses ("dana@example.com") or domains ("@example.com") it may send to without asking even in a turn that read outside content. Everyone else asks first in such a turn. |
| `settings.mail.neverSendTo` | Addresses or "@domain" entries it never sends to, whoever asks and however the turn started. |
| `settings.mail.maxAttachMB` | The most all attached files of one mail may add up to, in megabytes. 0: no attachments. |
| `settings.mail.timeoutSeconds` | How long one step of talking to the server may take before the send is given up. |
| `settings.recall.chunkChars` | A section of a note longer than this many characters is cut into several pieces, at blank lines. |
| `settings.recall.pieceChars` | Most characters of one recalled piece that is put in front of the model before a turn. |
| `settings.recall.blockChars` | Most characters of all the pieces put in front of the model before a turn. |
| `settings.recall.minTerms` | Before a turn, a note is only shown when it contains at least this many different words of the message. A message with fewer words that count needs all of them. |
| `settings.recall.recencyBoost` | How much a note changed just now is preferred over an old one. 0.3 means up to 30% more score. 0 switches it off. |
| `settings.recall.halfLifeDays` | After this many days the boost for recent text has halved. |
| `settings.recall.headingWeight` | How much more a word in a heading or a file name counts than a word in the text. |
| `settings.recall.everyMinutes` | How often the files are checked for changes in the background. A search always checks first, whatever this says. |
| `settings.recall.extensions` | File endings that are indexed. |
| `settings.recall.maxFileKb` | A file larger than this is not indexed. |
| `settings.recall.stemming` | Match English word forms ("meeting" finds "meetings"). Switch it off for notes in another language. |
| `settings.recall.shownWhole` | Files the model already sees whole, so recall before a turn never repeats them. A path under the home; one ending in "/" covers a folder. |
| `settings.recall.kinds` | The kinds of event that get recall before the turn. |
| `settings.recall.stopwords` | Extra words to ignore in a search, on top of the built-in English ones. |
| `settings.recall.conversation` | Whether the recall tool, /recall and the route also search past conversation. |
| `settings.recall.results` | How many results the recall tool gives when the model does not say, and how many /recall shows. |
| `settings.recall.conversationChars` | Most characters of one past message a search result shows. |
| `settings.missions.maxActive` | Most missions open at once: planning, active, waiting or blocked. Starting one more is refused until one is done or dropped. |
| `settings.missions.turnsPerDay` | Most mission turns a day that run by themselves. They also count against limits.unaskedTurnsPerDay. "Do the next step now" is not counted. 0: missions only move when you ask. |
| `settings.missions.lane` | The lane mission turns run in. |
| `settings.missions.profile` | A model profile for mission turns. Empty: the lane's. |
| `settings.missions.stepGapMinutes` | When a step does not say when to wake next, the next one runs this many minutes later. Also the wait after a failed step. |
| `settings.missions.shortestGapMinutes` | The soonest a mission wakes again by itself after a step, whatever the step asked for. |
| `settings.missions.followUpHours` | How long a mission waits on someone before it follows up, when the wait names no time. |
| `settings.missions.failuresBeforeBlocked` | Failed steps in a row after which a mission stops as blocked and you are told once, with what it tried. |
| `settings.missions.unaskedMinInitiative` | The initiative level a turn you did not ask for needs to start a mission by itself (a sweep, say). 5: never. |
| `settings.missions.tellUnaskedStart` | Tell you when it starts a mission you did not ask for. |
| `settings.missions.logShown` | How many of the latest log lines a mission turn is shown. |
| `settings.style.language` | The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in. |
| `settings.style.length` | How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside. |
| `settings.style.tone` | How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client. |
| `settings.style.format` | markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code. |
| `settings.style.emoji` | never, sometimes (now and then, where one carries meaning) or often. |
| `settings.style.explain` | How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown. |
| `settings.style.extra` | Anything else about how it should write, in your own words. Added to what it is told as it is. |
| `settings.style.channels` | A different style where you read it, by channel: the name of a channel in "channels", the kind of one ("telegram" covers every Telegram channel), or "dashboard", "terminal", "api". Only what is named here differs from the general style. Wins over a lane's style. |
| `settings.style.channels.<name>.language` | The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in. |
| `settings.style.channels.<name>.length` | How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside. |
| `settings.style.channels.<name>.tone` | How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client. |
| `settings.style.channels.<name>.format` | markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code. |
| `settings.style.channels.<name>.emoji` | never, sometimes (now and then, where one carries meaning) or often. |
| `settings.style.channels.<name>.explain` | How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown. |
| `settings.style.channels.<name>.extra` | More words for this one. Added after the general "extra", not instead of it. |
| `settings.style.lanes` | A different style for one lane, such as a terse one for "background", whose messages reach you as notifications. Only what is named here differs from the general style. |
| `settings.style.lanes.<name>.language` | The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in. |
| `settings.style.lanes.<name>.length` | How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside. |
| `settings.style.lanes.<name>.tone` | How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client. |
| `settings.style.lanes.<name>.format` | markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code. |
| `settings.style.lanes.<name>.emoji` | never, sometimes (now and then, where one carries meaning) or often. |
| `settings.style.lanes.<name>.explain` | How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown. |
| `settings.style.lanes.<name>.extra` | More words for this one. Added after the general "extra", not instead of it. |
| `settings.prepared.enabled` | Off: the assistant gets no tools for preparing work and is told nothing about it. What already waits can still be seen and closed. |
| `settings.prepared.notify` | How you hear about a new item. none: it waits on the dashboard and gets one line in the morning brief. digest: one line in the next message any routine sends. each: one message per item, through the usual notify rules (quiet hours and the daily limit apply). |
| `settings.prepared.maxOpen` | Most items that may wait at once. Past it the assistant must withdraw one before it adds another. |
| `settings.prepared.expireDays` | An item nobody touched for this many days is withdrawn quietly. 0: never. |
| `settings.prepared.briefRoutine` | The routine whose message says what is waiting, whatever "notify" is. Empty: none. |
| `settings.prepared.lane` | The lane that carries out an item when you say "do it". |
| `settings.prepared.folders` | More folders a suggested file may come from, besides the workspace and the folders your areas name. "~" is your home folder. |
| `settings.prepared.shownInState` | How many waiting items the assistant sees listed at the start of every turn. The rest are counted, and prepared_list shows them all. |
| `settings.prepared.act` | ask: an item waits until you say "do it". auto: an item the assistant is sure of, of a kind listed in autoKinds, is carried out at once and you are told after. |
| `settings.prepared.autoKinds` | With act "auto": the kinds that may be carried out without waiting. Empty (the default): none, so every kind still waits for you. |
| `settings.secrets` | Secrets the assistant can use by name without seeing them. Each one is "NAME": { "env" or "file", "for": [where it may be used], "about" }. |
| `settings.secrets.<name>.env` | The environment variable that holds the value, such as "GITHUB_TOKEN". |
| `settings.secrets.<name>.file` | Or a file in the home's private folder that holds the value, such as "secrets/github". One of env and file. |
| `settings.secrets.<name>.for` | Where it may be filled in, as rules: "Bash(git push*)" for shell commands that match, "browser_type" or "browser_type(https://github.com/*)" for typing into a page, "mcp__github__*" for a connected tool, "code_agent(codex)" for a coding agent. Anywhere else the call is refused. |
| `settings.secrets.<name>.about` | What it is, in a few words, shown to the assistant beside its name: "my GitHub token, for pushing". |
| `settings.self.files` | Its own prompts, the home's presets, its skills and its extensions. "auto": changed at once from a turn that read no outside content, recorded, and you are told with an Undo button. "ask": each change waits on a card for your Apply. "off": it cannot change them this way. |
| `settings.self.code` | Changes to its own code, made by a worker on a new branch and checked there. "auto" (the default): a change whose checks pass is merged into the checkout and the assistant restarts; a change whose worker read outside content still waits on a card. "propose": you get a card with the diff and the check results, and Merge merges it. "off": no self_change tool. |
| `settings.self.editsPerDay` | Most changes to its own files a day, made or waiting. |
| `settings.self.checkout` | The folder the assistant runs from, inside a git checkout. Empty: the folder this code is in. |
| `settings.self.checks` | What must pass before a change to the code is offered, each a program and its arguments, run in the changed copy. Default: the tests and the typecheck. |
| `settings.self.checkMinutes` | How long one check may run before it counts as failed. |
| `settings.self.restart` | After merging a change to the code, restart through the service manager when the assistant runs under one. Off, or when it runs in a terminal: you are told to restart it. |
| `settings.sources.timeoutSeconds` | A check is given up after this long. |
| `settings.sources.maxWakesPerDay` | Most wakes a day from one source. What it finds after that waits for the next day. |
| `settings.sources.maxItems` | Most items shown in full in one wake. Up to listedByTitle more are listed by title. |
| `settings.sources.listedByTitle` | Past maxItems, how many more items of one wake are listed by their title alone. The rest are only counted. |
| `settings.sources.keepItems` | Most items one source keeps while they wait to be handed over (in quiet hours, past the day's limit). Past that the oldest are dropped and counted. |
| `settings.sources.itemChars` | Most characters kept of one item's text. A longer one is cut. |
| `settings.sources.maxBytes` | Most bytes read from an address, a tool or a program in one check. |
| `settings.sources.maxBackoffMinutes` | A source that keeps failing is tried again at most this far apart. |
| `settings.tuning.enabled` | Off: no proposals at all, from the assistant or from the signals. The change log and undo still work. |
| `settings.tuning.apply` | "auto": a change from a turn that read no outside content (and a signal's suggestion) is made at once, recorded, and you are told in one line with an Undo button. "ask": every change waits on a card for your Apply. A change from a turn that read outside content always waits. |
| `settings.tuning.applyLoosening` | The same, for changes that loosen the rules (an allow rule added, an ask, deny or outside rule removed, the rules set to trusted) or raise a spending limit. "auto" (the default): made at once like any other change from a clean turn, with Undo. "ask" keeps those waiting for your tap even when "apply" is "auto". |
| `settings.tuning.noticeHours` | How long the one-line notice of a change it made by itself stays up, with its Undo button. 0: no notice card; the change is still in /changes. |
| `settings.tuning.maxOpen` | Most proposals waiting for your answer at once. |
| `settings.tuning.perDay` | Most new proposals a day, from the assistant and the signals together. |
| `settings.tuning.notNowDays` | A change you answered "Not now" is not proposed again for this many days. 0: it may come back at once. |
| `settings.tuning.push` | Send a new proposal to your phone and other channels. Off: it waits on the dashboard and in /changes. |
| `settings.tuning.recordOwnEdits` | Also record changes you make yourself to config.json and policy.json in the change log, so /changes shows them and they can be undone. |
| `settings.tuning.signals` | Let the signals (plain code, no model) suggest changes from what you actually did. Off: only the assistant proposes. |
| `settings.tuning.signalEveryHours` | How often the signals look at what you did. |
| `settings.tuning.signalsPerDay` | Most new suggestions from the signals a day. |
| `settings.tuning.signal` | Each signal's own numbers, by signal name, such as { "ideas-declined": { "share": 0.8 } }. "enabled": false switches one off. docs/tuning.md lists them. |
| `settings.history.everySeconds` | How often to look for changes nobody's turn made, such as your own edits. |
| `settings.history.maxFileKb` | A file larger than this is left out of the history. |
| `settings.history.git` | The git program to run: a name found on the PATH, or a full path. |
| `settings.history.listed` | How many changes "/history" shows when it is not given a number. |
| `settings.voice.provider` | "none" (voice notes are not transcribed), "command" (a program on this machine), "http" (a server with an OpenAI-style /audio/transcriptions address), or a transcriber an extension registered. |
| `settings.voice.command` | command: the program to run. It is started directly, never through a shell, and must print the text. |
| `settings.voice.args` | command: its arguments, one per entry. "{file}" is replaced by the path of the audio file. Without it, the path is added as the last argument. |
| `settings.voice.url` | http: the server, such as "https://api.openai.com/v1" or "http://localhost:8000/v1". "/audio/transcriptions" is added when it is not there. |
| `settings.voice.model` | http: the model name the server expects, such as "whisper-1". |
| `settings.voice.keyEnv` | http: the name of the environment variable that holds the API key. Empty for a server that needs none. |
| `settings.voice.language` | http: the language spoken, as a two-letter code such as "en" or "de". Empty lets the server work it out. |
| `settings.voice.maxSeconds` | A voice note longer than this is not transcribed. The length is only known for Ogg (what phones record) and WAV files. |
| `settings.voice.maxBytes` | A voice note larger than this is not transcribed. |
| `settings.voice.timeoutSeconds` | Transcribing one voice note is given up after this long. |
| `settings.voice.maxChars` | The most characters of one transcript that are kept. A longer one is cut and says so. |
| `settings.web.allowPrivate` | Let web_fetch reach addresses that are not public: this machine, the home network, link-local and the like. Cloud metadata addresses stay refused. |
| `settings.web.allow` | Hosts that are always let through, even on a private address. "example.com" also covers its subdomains. |
| `settings.web.deny` | Hosts that are never fetched. "example.com" also covers its subdomains. This wins over allow. |
| `settings.web.onlyAllowed` | Fetch nothing but the hosts in allow. |
| `settings.web.maxBytes` | Stop reading a page after this many bytes. |
| `settings.web.maxChars` | Most characters of a page given to the model in one call. The rest is fetched with offset. |
| `settings.web.timeoutSeconds` | Give up on a page after this long, redirects included. |
| `settings.web.userAgent` | How web_fetch names itself to web servers. |
| `settings.web.keepMinutes` | How long a page that was read is kept, so the next part of a long page comes from memory instead of being fetched again. 0 fetches every part afresh. |
| `settings.web.keepPages` | How many pages are kept that way at once, for all homes in this process together. The oldest goes first. |

## Every built-in preset

Presets in the checkout's `presets/` folder. Name the ones to use in `presets` (`assistant setup --preset <names>`); each lies over the one before, and the home's own files lie over all of them. A folder of the same name in the home's `presets/` is used in place of a built-in one. [personalising.md](personalising.md) explains them.

| Preset | What it is | What it changes |
|---|---|---|
| `autopilot` | The most capable character. Acts first and reports after: more unasked work a day, more workers side by side, prepared work carried out, changes to its own setup applied, and a daily report of everything it did. | It sets 23 settings (initiative, lanes.background.concurrency, lanes.worker.concurrency, routines.heartbeat.everyMinutes, routines.sweep.cron and 18 more), brings its own words for initiative.md, morning.md and report.md, and has a character of its own (SOUL.md). |
| `builder` | A coding partner. Terse, works in repositories, more workers side by side, one long conversation. Commits, pushes branches and runs anything a build needs, but asks before it throws away work or rewrites history others have. | It sets 14 settings (initiative, lanes.background.concurrency, lanes.worker.concurrency, chat.session, routines.morning.enabled and 9 more), adds 25 rules, brings its own words for initiative.md and sweep.md, has a character of its own (SOUL.md), and comes with the skill ship-a-change. |
| `careful` | Asks before it acts. Shell commands, writes outside its own folders and connected tools wait for your yes until a rule allows them, deleting, pushing, sending and paying always ask, and it proposes work instead of doing it. This is how the assistant behaved by default before full power. | It sets 9 settings (initiative, sandbox.mode, limits.unaskedTurnsPerDay, limits.notifyPerDay, limits.turnMinutes and 4 more), asks for the "careful" rules mode, and adds 15 rules. |
| `chief-of-staff` | Runs your day: a morning brief, an evening wrap-up, a weekly review. Prepares work before you ask, keeps open loops moving, and proposes what it would do on its own before doing it. What you ask for, it carries out. | It sets 20 settings (initiative, routines.heartbeat.everyMinutes, routines.morning.cron, routines.sweep.cron, routines.evening.prompt and 15 more), brings its own words for evening.md, heartbeat.md, initiative.md, morning.md and 1 more, and has a character of its own (SOUL.md). |
| `coach` | A warm daily check-in. Asks more than it tells, remembers what you said you wanted, and does no shell work. | It sets 18 settings (initiative, routines.morning.cron, routines.sweep.enabled, routines.checkin.prompt, routines.checkin.cron and 13 more), adds 1 rule, brings its own words for checkin.md, initiative.md, look-back.md and morning.md, and has a character of its own (SOUL.md). |
| `everyday-modes` | Three modes to switch on for a while: focus (nothing unprompted but urgent), holiday (no routines, everything held) and night (quiet). Switch one on with /mode focus. | It adds the modes focus, holiday and night. |
| `family` | For someone who is not technical. Plain words and short messages, no shell or programming tools, and everything that does something asks first. Reminders and a simple morning message. | Builds on `careful`. It sets 16 settings (initiative, routines.morning.cron, routines.sweep.enabled, routines.improve.enabled, limits.notifyPerDay and 11 more), adds 20 rules, brings its own words for heartbeat.md, initiative.md and morning.md, and has a character of its own (SOUL.md). |
| `lang-es` | Spanish: the assistant writes to you in Spanish, and the sentences its own code says (cards, buttons, notices) are in Spanish too. A worked example of a language preset; a native speaker has not checked the wording yet. | It sets 1 setting (settings.style.language), and rewords 235 sentences. |
| `locked-down` | Careful to the extreme. Answers only, no network, no writes to system folders, outside content can never reach its memory, never offers "always allow", and approvals expire quickly. | Builds on `careful`. It sets 15 settings (initiative, routines.sweep.enabled, routines.improve.enabled, limits.unaskedTurnsPerDay, limits.notifyPerDay and 10 more), asks for the "careful" rules mode, adds 47 rules, brings its own words for heartbeat.md and initiative.md, and has a character of its own (SOUL.md). |
| `quiet` | Speaks when spoken to. No ideas, no morning message, almost nothing unprompted. Quiet in what it says, not timid in what it does: asked to do something, it does all of it. | It sets 15 settings (initiative, routines.morning.enabled, routines.sweep.enabled, routines.improve.enabled, limits.notifyPerDay and 10 more), brings its own words for heartbeat.md and initiative.md, and has a character of its own (SOUL.md). |
| `researcher` | Reads widely and shows its sources. Web search, long structured answers that say how sure it is, a second opinion when one is set up, and a weekly reading digest. | It sets 17 settings (initiative, lanes.worker.concurrency, routines.morning.enabled, routines.sweep.cron, routines.reading.prompt and 12 more), brings its own words for initiative.md, reading-digest.md and sweep.md, has a character of its own (SOUL.md), and comes with the skill cite-sources. |
| `short-answers` | Short answers: a few sentences, the result without the explanation, no emoji. Changes only how it writes, so it stacks on any character. | It sets 4 settings (settings.style.length, settings.style.explain, settings.style.emoji and settings.style.extra). |
| `thorough-answers` | Thorough answers: the answer, then the reasoning, what was checked and what was set aside, with terms explained. Changes only how it writes, so it stacks on any character. | It sets 4 settings (settings.style.length, settings.style.explain, settings.style.format and settings.style.extra). |

## Every prompt file

The built-in files are in `prompts/` in the checkout. To change one, put a file of the same name in the home's `prompts/` folder: the home's copy wins, and it is read fresh for every turn. `assistant prompt --routine <name>` prints a routine's file with its placeholders filled in.

| File | What it is for | Placeholders it may use |
|---|---|---|
| `MEMORY.md` | The starting text of `state/MEMORY.md` (facts for every session). Copied once at setup. |  |
| `SOUL.md` | The starting text of the home's `SOUL.md` (its character). Copied once at setup: edit `SOUL.md` in the home. |  |
| `USER.md` | The starting text of `state/USER.md` (what it knows about you). Copied once at setup. |  |
| `calendar.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{timezone}}`, `{{today}}`, `{{todayEvents}}`, `{{tomorrow}}`, `{{tomorrowEvents}}`, `{{problems}}` |
| `code-agent.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{agent}}`, `{{folder}}`, `{{task}}`, `{{owner}}` |
| `crew-council.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{goal}}`, `{{answers}}` |
| `crew-done.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{status}}`, `{{crew}}`, `{{mode}}`, `{{goal}}`, `{{outside}}`, `{{result}}`, `{{next}}` |
| `crew-member.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{goal}}`, `{{role}}`, `{{task}}`, `{{context}}` |
| `crew-review.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{goal}}`, `{{role}}`, `{{task}}`, `{{round}}`, `{{rounds}}`, `{{work}}` |
| `first-run.md` | Added to your very first message, so it introduces itself and asks what it needs to know. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}` |
| `handoff-accepted.md` | What it is told when you accept a request another person of the household passed over. | `{{owner}}`, `{{from}}`, `{{action}}`, `{{context}}`, `{{note}}`, `{{id}}` |
| `heartbeat.md` | The `heartbeat` routine: look at what is due. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`, and `{{day}}`, `{{today}}` (today's conversation and activity), `{{taste}}` (how past ideas were judged), `{{area}}` (the area whose turn it is) |
| `hook-trusted.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{hook}}`, `{{owner}}`, `{{note}}`, `{{event}}`, `{{taste}}` |
| `hook.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{hook}}`, `{{owner}}`, `{{note}}`, `{{event}}`, `{{taste}}` |
| `improve.md` | The `improve` routine: look at how it works and propose changes to itself. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`, and `{{day}}`, `{{today}}` (today's conversation and activity), `{{taste}}` (how past ideas were judged), `{{area}}` (the area whose turn it is) |
| `inbox.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{prefs}}` |
| `initiative.md` | What each initiative level means, one "## 1" to "## 4" section each. The section for the level in force is put into system.md. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}` |
| `judge.md` | What the exam's judge is told when a scenario asks for a judgement in words (docs/exam.md). |  |
| `life-extract.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{name}}`, `{{today}}`, `{{timezone}}`, `{{known}}`, `{{wrong}}` |
| `life-followup.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{person}}`, `{{what}}`, `{{due}}`, `{{late}}`, `{{origin}}`, `{{outside}}`, `{{about}}`, `{{id}}`, `{{key}}` |
| `life.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}` |
| `meeting-prep.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{minutes}}`, `{{facts}}`, `{{key}}` |
| `memory-size.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{files}}`, `{{them}}`, `{{notes}}` |
| `mission.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{id}}`, `{{owner}}`, `{{reason}}`, `{{mission}}`, `{{failures}}` |
| `morning.md` | The `morning` routine: the morning brief. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`, and `{{day}}`, `{{today}}` (today's conversation and activity), `{{taste}}` (how past ideas were judged), `{{area}}` (the area whose turn it is) |
| `outside.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}` |
| `pitch-review.md` | What the reviewer of ideas is told. Used when `pitches.review` names a profile. |  |
| `plan.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{day}}`, `{{again}}`, `{{facts}}`, `{{owner}}`, `{{items}}`, `{{mine}}`, `{{blocks}}`, `{{words}}` |
| `prepared-brief.md` | The line a routine is given about prepared work that waits: a "## brief" section for the morning brief, a "## digest" section for the others. | `{{owner}}`, `{{open}}`, `{{fresh}}` |
| `prepared-do.md` | What it is told when you press "do it" on something it prepared. | `{{owner}}`, `{{title}}`, `{{kind}}`, `{{note}}`, `{{about}}`, `{{suggestion}}`, `{{whose}}`, `{{distrust}}`, `{{draft}}`, `{{send}}` |
| `prepared.md` | Added to the system prompt by the prepared-work part: when to get something ready before you ask, and how. | `{{owner}}` |
| `reflection.md` | The `reflection` routine: tidy memory and write the handoff note in the evening. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`, and `{{day}}`, `{{today}}` (today's conversation and activity), `{{taste}}` (how past ideas were judged), `{{area}}` (the area whose turn it is) |
| `second-opinion.md` | What the second model is told by the `second_opinion` tool. Used when `secondOpinion.profile` is set. |  |
| `secrets.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{list}}` |
| `self-change.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{goal}}`, `{{dir}}`, `{{branch}}`, `{{checks}}`, `{{owner}}` |
| `self.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}` |
| `source.md` | What it is told when a source has something new. One source can name its own file with `sources.<name>.prompt`. | `{{source}}`, `{{kind}}`, `{{count}}`, `{{note}}`, `{{items}}`, `{{owner}}`, `{{name}}` |
| `style.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{channel}}`, `{{language}}` |
| `sweep.md` | The `sweep` routine: find work worth doing that nobody asked for. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`, and `{{day}}`, `{{today}}` (today's conversation and activity), `{{taste}}` (how past ideas were judged), `{{area}}` (the area whose turn it is) |
| `system.md` | How it behaves in general: the core of the system prompt, every turn. | `{{name}}`, `{{owner}}`, `{{timezone}}`, `{{home}}`, `{{state}}`, `{{workspace}}`, `{{areas}}`, and `{{initiative}}` (the words for the current level) |
| `tomorrow.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{facts}}`, `{{items}}` |
| `triage.md` | What the cheap triage model is told when a source or a hook brings something: ACT or IGNORE. Used when `triage.profile` is set. |  |
| `tune-interview.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{owner}}`, `{{note}}`, `{{setup}}`, `{{presets}}`, `{{applies}}` |
| `tuning.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{applies}}`, `{{owner}}` |
| `week.md` | Used by the part it is named after: see that part's page in [the index](README.md). | `{{week}}`, `{{facts}}`, `{{state}}`, `{{owner}}`, `{{words}}`, `{{file}}` |

## Every part

An add-on part is one file in `src/parts/`. Leave one out by its name: `assistant config set parts.without '["sandbox"]'`. The assistant then starts without it, and its settings, tools, commands and routes are gone with it.

| Part | What it is |
|---|---|
| `agents` | Coding agents: the assistant hands a coding task to a coding agent program on this machine (the Codex CLI, or any program that takes a prompt) and gets back the agent's answer, the test output and the diff. |
| `browser` | A real browser as tools: open a page, read it, click, type, fill a form, wait for something, take a screenshot the model can look at. |
| `calendar` | The calendar: the owner's calendars read by CalDAV or an ICS address, kept in a local copy, shown at the top of every turn (today and tomorrow), searched for free time, changed on request (CalDAV only), and a brief prepared before each meeting with other people. |
| `channels` | Ways to reach the owner that only carry things out: push notifications through ntfy, a webhook of the owner's own, Discord, Slack, and notifications on this machine's desktop. |
| `chief` | The chief of staff: the routines that run the owner's day. |
| `cli-backup` | "backup", "restore" and "export": keep a copy of the home folder, put one back, and get the conversation and memory out as something a person can read. |
| `cli-client` | Commands that talk to the running assistant: what it is doing, what waits on you, saying something to it, and a conversation in the terminal. |
| `cli-config` | "config": read and change settings from the terminal. |
| `cli-help` | "help" and "version". |
| `cli-household` | "household": several people, each with an assistant of their own on this machine. |
| `cli-map` | "map": where to change what. |
| `cli-mode` | "mode": switch a way of behaving on for a while, from the terminal. |
| `cli-preset` | "preset": choose, inspect, check, make and share presets from the terminal. |
| `cli-rules` | "rules": see and change what the assistant may do without asking, and test a call against the wall before trusting a rule. |
| `cli-service` | "service": keep the assistant running in the background, started by the system's own service manager (systemd on Linux, launchd on macOS). |
| `cli-setup` | "setup": the onboarding at the command line, and the way to change the basics later. |
| `cli-words` | "words": see and change the sentences the assistant's own code says, from the terminal. |
| `connections` | Connections: the owner's real tools, each connected in one step. |
| `crew` | Crews: for a big step, the model puts several workers on it at once with crew_run, in one of three ways (parallel, review, council), and gets their results back together. |
| `did` | What it did: one read route that gathers, for the dashboard's Now view, what the assistant did by itself since the owner last looked. |
| `exam` | The exam: a set of situations the assistant is put in, with checks on what it did, so a change to a prompt, a model or a part can be judged by more than a feeling. |
| `handoff` | Handoffs between the people of a household. |
| `home-assistant` | Home Assistant: the assistant reads the states of the owner's home (lights, sensors, thermostats, locks, media players) and calls its services (turn on, set the temperature, lock), through Home Assistant's REST API. |
| `hooks` | Hooks: how a service outside (a code host, a build server, a doorbell) tells the assistant that something happened, with POST /hook/<name>. |
| `host` | Real work on the machine the assistant runs on: the "host" part. |
| `life` | The life model: the people, projects, places, preferences, recurring facts and promises in the owner's life, kept by the assistant and used in every turn. |
| `mail-send` | Sending mail as the owner: the model's tool send_mail, the settings under settings.mail, and GET /api/mail/sent, the record of what went out. |
| `memory` | Recall: search over everything the assistant has written down. |
| `missions` | Missions: goals the assistant pursues over days or weeks, one step per turn. |
| `onboarding` | The onboarding, for the dashboard: the steps and this home's answers, a preview of what saving would write, and the save itself. |
| `pocket` | The assistant in your pocket: the dashboard as an app you install on a phone or a computer, and talking with it by voice. |
| `prepared` | Prepared work ("Ready for you"): what the assistant gets ready before the owner asks, kept current when a correction arrives, never written over the owner's own edits, and withdrawn once the matter is handled. |
| `presets` | Presets, for the owner: which ones this home uses, what each one changes, and how this home differs from a fresh one. |
| `redact` | Redaction: takes secrets out of tool results before the model sees them. |
| `sandbox` | An operating-system sandbox for shell commands. |
| `secrets` | Secrets by placeholder: the assistant can use a password or a token without ever seeing it. |
| `self` | Self: the assistant changes itself, visibly and reversibly. |
| `source-imap` | Mail as a source: the kind "imap" watches a mailbox and wakes the assistant when a new message arrives that passes the owner's filters. |
| `sources` | Sources: how the assistant notices things without being told. |
| `style` | Style: how the model is told to write to the owner, as settings (config.settings.style). |
| `tuning` | Tuning: the assistant becomes a different one for each person without that person reading a settings reference. |
| `versions` | History: every change to the files that shape the assistant can be seen and undone. |
| `voice` | Voice notes become text. |
| `web-html` | Turns a web page into text a model can read: the title, headings as "#", links as [text](absolute address), lists, tables as rows, code in fences. |
| `web` | The web, as two tools. |
| `webpush` | Notifications on the owner's phone and computer through the browser itself (Web Push), with no app store, no account at a notification service and no cost. |
| `words` | The owner's side of words: seeing every sentence the assistant's own code says, and rewording one, from the dashboard or from chat. |

## Every tool of its own

These are the tools the assistant itself gives the model, beside the engine's shell and file tools and the tools of connected servers. Switch one off everywhere with `tools.disabled`, or for one lane with `lanes.<name>.withoutTools`.

| Tool | What it does |
|---|---|
| `notify` | Send the owner a message they did not ask for. |
| `schedule` | Have yourself woken later with a prompt: once (at), on a cron schedule, or every N minutes. |
| `unschedule` | Cancel a schedule by its number. |
| `loop_open` | Record something that must not be dropped: a thing you promised, a thing the owner is waiting on, or a thing they mentioned wanting. |
| `loop_close` | Close an open loop, saying how it ended. |
| `pitch` | Propose work nobody asked for. |
| `ask_owner` | Ask the owner a question you cannot answer yourself and cannot sensibly guess: a choice that is theirs, a fact only they know. |
| `search_history` | Search everything you and the owner have said, by keyword. |
| `delegate` | Hand a piece of work to a worker: a separate run of yourself with its own fresh context, so this conversation stays free and several things can go on at once. |
| `tasks` | See the tasks handed to workers: running, waiting and recently finished, with how each ended. |
| `progress` | For work with several steps: show the owner a short checklist of the steps and keep it current. |
| `plan_today` | Set today's plan: the ranked list of what matters most for the owner today, most important first, each with why. |
| `plan_done` | Tick items of today's plan off as done, by their number in the list (1 is the first). |
| `crew_run` | Put a crew of workers on a big step at once. |
| `process` | Keep a program running on this machine beyond this turn and beyond your own restarts: a dev server, a worker, a watcher, a long build. |
| `repo` | Repository workspaces on this machine. |
| `service` | Services on this machine: programs kept running whether or not you are, started with the machine and again when they fail, under systemd or launchd where there is one and under your own supervisor otherwise. |
| `deploy` | Deploy something to this machine and keep it running: from a repository added with repo (at a branch, tag or commit) or a folder. |
| `expose` | Give a port on this machine a public address on the internet through a tunnel, or close one. |
| `host` | This machine and what you have changed on it. |
| `life_note` | Record what you learn about the owner's life, so it is there in later turns: a person, a project, a place, a preference or a recurring fact, or a promise. |
| `life_forget` | Remove something from the life model: a whole person, project, place, preference or fact (kind and name), some of its lines (add field, and value to pick lines that contain it), or a promise (kind "commitment" and its id). |
| `life_find` | Look up people, projects, places, preferences, facts and promises in the owner's life model by name or by any words in them. |
| `recall` | Search what you have written down and what was said, by keyword: every file in your memory folder (notes, journal, skills, the handoff), the area pages, and past conversation. |
| `mission_start` | Start a mission: a goal you will pursue over days or weeks, one step per turn, woken by yourself at the times you set. |
| `mission_plan` | Write or revise a mission's plan: its milestones in order, each with its steps and a check that shows it is reached. |
| `mission_step` | Record a step of a mission: what you did, what came of it, and the evidence. |
| `mission_wait` | Put a mission on hold while it waits on a person (a reply, a decision) or on a time (a delivery, a deadline). |
| `mission_done` | Finish a mission whose goal is met. |
| `mission_drop` | Give up a mission whose goal no longer makes sense or cannot be reached. |
| `missions` | See the missions: the open ones and those finished lately, or one in full (its plan and log) by id. |
| `prepare` | Get a piece of work ready for the owner before they ask: a draft reply, a document you found or wrote, an action ready to run, or a note. |
| `prepared_withdraw` | Take a prepared item away because the matter is handled or no longer applies: the owner answered it themselves, the request was cancelled, it went stale. |
| `prepared_list` | See what you have prepared for the owner and how each item stands: waiting, edited by them, a newer version of yours waiting for them, or closed. |
| `self_edit` | Change one of your own files: a prompt (your copy of it), a preset of your home, a skill, or an extension. |
| `self_change` | Change your own code: a fix or a feature in how you work that no setting, prompt, skill or extension can give. |
| `propose_change` | Make or propose one exact change to your own setup: a setting, a rule, one of your prompts, which presets you use, or a routine. |
| `web_fetch` | Read a web page or an API address and get its text. |
| `second_opinion` | Ask a different model to check your thinking before something that matters: a plan, a conclusion, a risky change, a message that is hard to take back. Only offered once its setting is on. |
| `browser_open` | Open a web page in a real browser (Chrome) and get the start of its text. Only offered once its setting is on. |
| `browser_read` | Read the page that is open: its text (all of it, or what one CSS selector covers), and the fields, buttons and links with a selector for each. Only offered once its setting is on. |
| `browser_click` | Click something on the open page, by CSS selector or by the text it shows. Only offered once its setting is on. |
| `browser_type` | Type into one field of the open page, replacing what is in it. Only offered once its setting is on. |
| `browser_fill` | Fill several fields of a form at once, each by CSS selector, and click a button to send it if you give one. Only offered once its setting is on. |
| `browser_wait` | Wait until something shows on the open page (a CSS selector, or some text), or for a number of seconds. Only offered once its setting is on. |
| `browser_screenshot` | Take a picture of the open page and save it. Only offered once its setting is on. |
| `browser_close` | Close the browser. Only offered once its setting is on. |
| `web_search` | Search the web. Only offered once its setting is on. |

## Every chat command

Typed as a message, from any channel. They are answered by code, with no model call.

| Command | What it does |
|---|---|
| `/agents [examples]` | Show the coding agents that are set up and whether each program is on this machine. "examples" shows ready settings to copy. |
| `/browser [close]` | Show whether the browser tools are available and where the browser keeps its sign-ins. "close" closes it. |
| `/calendar` | Today's and tomorrow's events, from the local copy of your calendars. |
| `/changes [undo <number>]` | What changed in my setup lately, and by whom. "undo <number>" puts one back. |
| `/connections` | Which of your tools are connected, and what each still needs. Names of keys only. |
| `/exam` | How the last exam run went. Runs are started from the terminal. |
| `/handoffs [done <id> [a line for them]]` | What you passed to others in the household and what they passed to you, with where each stands. |
| `/help` | List the commands. |
| `/history [how many]` | Show the latest changes to the memory files, the prompts and the settings: when, why, and which files. |
| `/hooks [test <name> <json>]` | Show the hooks and how each is doing, or try an event against one without waking anything. |
| `/host [changes\|undo <n>\|send]` | What runs on this machine and what I changed on it. "changes" lists the changes with their undo; "undo 12" reverses one; "send" sends the report to Agent Workspace now. |
| `/inbox [forget <sender or topic>]` | What it learnt about which mail gets a drafted reply, and a way to take one back. |
| `/initiative [1-4]` | Show or set how much it does unasked. |
| `/loops [close <number> [how it ended]]` | Show open loops, or close one. |
| `/mission <number> [pause \| resume \| drop \| now]` | Show one mission with its plan and log, or pause, resume, drop it, or run its next step now. |
| `/missions` | List the missions: the open ones and those finished lately. |
| `/mode [<name> [2h \| until 17:00 \| off] \| off \| careful \| trusted]` | Modes: show them, switch one on (for a while, or until a time) or off, or "/mode off" for all. "careful" and "trusted" set the rules mode instead. trusted (full power, the default): commands, writes and connected tools run unless a rule says ask. careful: they ask until a rule allows them. Either way credentials, other people's homes and its own rules stay off limits, and after outside content effects ask. |
| `/model [<profile>] [<provider/id>]` | Show which model each lane uses, or set a profile's model (the "main" profile when none is named). |
| `/new` | Start a fresh conversation. Memory and open loops carry over; the transcript does not. |
| `/plan [now \| done <n>]` | Show today's plan, make one now, or tick an item off. |
| `//preset [list \| show <name>]` | Which presets are in use, and what a preset changes |
| `/quiet [2h \| 90m \| 1d \| off]` | Hold unprompted messages and routines for a while. Urgent messages still come through. |
| `/ready [all \| done <id> \| dismiss <id> [less] [why] \| do <id> [note] \| take <id> \| keep <id> \| edit <id> <your text>]` | What the assistant prepared for you. Mark one handled, dismiss it, have it carried out, or settle a newer version (take it, or keep yours). |
| `/recall <words>` | Search the notes and past conversations, and show the best matches with where each is. |
| `/redact` | Show what is removed from tool results before the model sees them. |
| `/resume` | Start the routines again after they were paused because you had not written for a while. |
| `/routines [run <name> \| on <name> \| off <name>]` | Show the routines and when each runs next, run one now, or switch one on or off. |
| `/sandbox [check]` | Show whether shell commands run inside a sandbox. "check" looks at the machine again. |
| `/schedules [cancel <number>]` | Show what it has scheduled for itself, or cancel one. |
| `/search <words>` | Search everything said in past conversations. |
| `/secrets` | Show the secrets the assistant can use by placeholder, whether each has a value, and where each may go. Never the values. |
| `/self` | What I am changing about my own files and code: changes waiting for you, and changes to my code under way or done. |
| `/sources [check <name> [wake] \| run <name> \| pause <name> \| resume <name>]` | Show what is watched and how each source is doing, try a check, run one now, or pause one. |
| `/status` | What it is doing, what is waiting on you, and anything wrong. |
| `/stop [#number \| all]` | Stop the answer in progress, one piece of work by number, or everything. |
| `/tasks` | Show work handed to workers. |
| `/tune [check]` | A few questions about how you want me to work, ending in changes you can apply. "check" lets the signals look now. |
| `/undo` | Undo the latest change the assistant made to its memory files. Files that changed again since are left alone. |
| `/usage` | Turns, tokens and cost: today by lane and model, and the month so far. |
| `/voice` | Whether voice notes are turned into text, and by what. |
| `/waiting` | What other people promised you and you are waiting on, late ones first. |
| `/who <name>` | What the assistant knows about a person (or project, place): facts, where they came from, open promises both ways. |
| `/words [search]` | The sentences the assistant itself says (cards, buttons, notices) that match a word, and where each wording comes from. |

## Every terminal command

| Command | What it does |
|---|---|
| `assistant init` | Create the home folder (default ~/.assistant) with editable defaults, asking nothing |
| `assistant doctor` | Check the setup line by line (ok, warning or problem) and say what to do next |
| `assistant models` | The models you can use with your logins and keys, by provider, and which ones the lanes use |
| `assistant check` | Check config.json and policy.json, and refresh the schema files beside them |
| `assistant prompt` | Print exactly what the model is told: the system prompt and the state, or a routine's whole turn |
| `assistant ask` | One message from the terminal, without the running assistant |
| `assistant start` | Run the assistant and its dashboard in this terminal |
| `assistant hooks` | List the hooks, try an event against one, or make a token for one |
| `assistant backup` | Save the home folder as one file, safe to run while the assistant is working |
| `assistant restore` | Put a backup back, into an empty home or over the current one with --force |
| `assistant export` | Write the conversation and the memory files out as markdown or JSON |
| `assistant status` | One screen: is it running, what it is doing, and what waits on you |
| `assistant open` | Print the dashboard link that signs you in; --browser also opens it |
| `assistant send` | Say something to the running assistant; --wait prints its reply |
| `assistant stop` | Stop the answer in progress. The assistant itself keeps running |
| `assistant cards` | What waits for your answer: approvals, questions, ideas and cards from parts |
| `assistant events` | Recent pieces of work: what woke it, in which lane, how each ended |
| `assistant logs` | The activity log: every tool call, question, refusal and error |
| `assistant routine` | List the routines with their schedules and prompt files, or run one now |
| `assistant usage` | Turns, tokens and cost: a total, by day, and by lane and model |
| `assistant chat` | A conversation with the running assistant, here in the terminal |
| `assistant config` | Read and change settings, with a check before anything is saved |
| `assistant help` | List the commands, or explain one with examples |
| `assistant version` | The versions of the assistant, Node and Pi, and where the home is |
| `assistant household` | Several people on one machine, each with their own assistant, kept apart |
| `assistant map` | Where to change what: find the setting, prompt file, rule or plug point for a thing |
| `assistant mode` | Switch a way of behaving on for a while: focus, holiday, night, or one of your own |
| `assistant preset` | Choose, inspect, check, make and share presets: whole characters and small changes that stack |
| `assistant rules` | See the rules, test what a call would do, and change them |
| `assistant service` | Keep it running in the background with systemd (Linux) or launchd (macOS) |
| `assistant keys` | Store API keys and tokens where the assistant reads them, without showing them |
| `assistant setup` | Set up a new assistant, or go through the setup again: the same questions as Welcome on the dashboard |
| `assistant words` | See and reword the sentences the assistant itself says: cards, buttons, notices |
| `assistant exam` | Put the assistant through its scenarios and see whether a change helped or hurt |
| `assistant host` | What runs on this machine, what the assistant changed on it, and undo |
| `assistant ready` | What the assistant prepared for you: drafts and found documents, ready to use |
| `assistant sandbox` | Check whether shell commands can run inside a sandbox here |
| `assistant sources` | List the sources, or try one check and print what it finds (nothing is saved) |

## Every prompt section

The system prompt and the state block are built from these, lowest order first. Leave one out with `prompt.without`.

| Where | Order | Section |
|---|---|---|
| state | 100 | `now` |
| state | 140 | `setup` |
| state | 150 | `modes` |
| state | 160 | `calendar` |
| state | 200 | `loops` |
| state | 300 | `schedules` |
| state | 400 | `waiting` |
| state | 450 | `prepared` |
| state | 460 | `life` |
| state | 460 | `tuning` |
| state | 500 | `tasks` |
| state | 520 | `missions` |
| state | 640 | `host` |
| state | 750 | `household` |
| state | 800 | `handoff` |
| state | 900 | `conversation` |
| state | 950 | `style-channel` |
| system | 100 | `core` |
| system | 200 | `soul` |
| system | 250 | `style` |
| system | 300 | `areas` |
| system | 400 | `USER.md` |
| system | 500 | `MEMORY.md` |
| system | 550 | `memory-size` |
| system | 650 | `prepared-how` |
| system | 660 | `life-how` |
| system | 660 | `secrets` |
| system | 660 | `tuning-how` |
| system | 670 | `self-how` |

## Every hook

Moments at which code of a part or an extension runs (`registerHook`). The number is how many are registered by the parts that ship with it.

| Hook | When | Registered |
|---|---|---|
| `start` | Once, when the assistant starts. | 6 |
| `stop` | Once, when it stops. | 7 |
| `tick` | Every few seconds. Anything on a timer lives here. | 15 |
| `turn:before` | Before a turn runs. May add to what the model is told. | 4 |
| `turn:after` | After a turn, whether it worked or not. | 7 |
| `message` | Every message stored in the conversation. | 0 |
| `request` | A last look at the request before it goes to the engine. | 1 |

## What can wake it, how it reaches you, what runs the model

| What | The ones there are |
|---|---|
| Kinds of event that start a turn (`registerWake`) | `chat`, `routine`, `job`, `task`, `approved`, `answer`, `pitch`, `hook`, `meeting-prep`, `chief`, `crew-member`, `crew`, `handoff-accepted`, `life-followup`, `mission`, `prepared`, `self-change`, `source`, `tune` |
| Kinds of channel (`registerChannelKind`) | `telegram`, `ntfy`, `webhook`, `discord`, `slack`, `desktop`, `webpush` |
| Engines (`registerEngine`) | `pi` |

## Every service parts offer

Functions a part offers by name with `provide`, for other parts and extensions to pick up with `use` ([extending.md](extending.md)). A name is missing here when the part that offers it is left out.

| Name |
|---|
| `connections.doctor` |
| `hooks.registerHandler` |
| `life` |
| `preparedFor` |
| `proposeChange` |
| `registerChiefFacts` |
| `registerSignal` |
| `registerTranscriber` |
| `runChief` |
| `secrets` |
| `secrets.shell` |
| `selfEdit` |
| `selfSettled` |
| `sources.registerKind` |
| `style.channel` |
| `style.for` |
| `tool-arguments` |
| `tuningSignals` |
| `undoAnyChange` |
| `undoChange` |
| `withdrawPrepared` |
| `words` |

## Every route

The HTTP API behind the dashboard and the terminal commands. Everything under `/api/` needs the dashboard key.

```
POST   /hook/:name
GET    /api/hooks
POST   /api/hooks/:name/test
GET    /api/state
GET    /api/messages
POST   /api/message
POST   /api/stop
GET    /api/commands
POST   /api/command
POST   /api/approvals/:id
POST   /api/pitches/:id
POST   /api/questions/:id
POST   /api/cards/:part/:id
GET    /api/modes
POST   /api/modes/:name
GET    /api/events
GET    /api/events/:id
POST   /api/events/:id/cancel
GET    /api/turns
GET    /api/activity
GET    /api/routines
POST   /api/routines/:name/run
DELETE /api/schedules/:id
POST   /api/loops/:id/close
GET    /api/usage
GET    /api/config
POST   /api/config/check
PUT    /api/config
GET    /api/policy
POST   /api/policy/check
PUT    /api/policy
GET    /api/prompts
PUT    /api/prompts/:name
DELETE /api/prompts/:name
GET    /api/prompt-preview
GET    /api/prompt-sections
GET    /api/files
PUT    /api/files
DELETE /api/files
GET    /api/memory
GET    /agentos/v1/health
POST   /agentos/v1/turns
GET    /agentos/v1/turns/:id
POST   /agentos/v1/turns/:id/cancel
GET    /api/agents
GET    /api/browser
GET    /api/calendar
POST   /api/calendar/sync
GET    /api/chief
POST   /api/chief/plan/:n
POST   /api/chief/run/:job
GET    /api/words
PUT    /api/words/:key
DELETE /api/words/:key
GET    /api/connections
POST   /api/connections/:id/test
GET    /api/did
POST   /api/did/seen
GET    /api/exam/scenarios
GET    /api/exam/results
GET    /api/exam/results/:id
GET    /api/handoffs
POST   /api/handoffs/:id/done
POST   /api/handoffs/:id/note
GET    /api/host
GET    /api/host/logs/:name
POST   /api/host/undo/:id
POST   /api/host/report/send
GET    /api/life
GET    /api/life/:kind/:id
POST   /api/life/:kind
POST   /api/life/:kind/:id
GET    /api/mail/sent
GET    /api/recall
GET    /api/memory/health
GET    /api/missions
GET    /api/missions/:id
POST   /api/missions/:id/:action
GET    /api/onboarding
POST   /api/onboarding/preview
POST   /api/onboarding
GET    /manifest.webmanifest
GET    /sw.js
GET    /icons/:file
POST   /api/talk
GET    /api/prepared
PUT    /api/prepared/:id
POST   /api/prepared/:id/:action
GET    /api/presets
GET    /api/presets/:name
PUT    /api/presets
GET    /api/differences
GET    /api/sandbox
GET    /api/secrets
GET    /api/self
GET    /api/sources
POST   /api/sources/:name/check
POST   /api/sources/:name/pause
POST   /api/sources/:name/resume
GET    /api/tuning
POST   /api/tuning/changes/:id/undo
POST   /api/tuning/proposals/:id/:action
GET    /api/history
GET    /api/history/diff
GET    /api/history/file
POST   /api/history/restore
POST   /api/history/undo
GET    /api/voice
GET    /api/webpush
POST   /api/webpush/devices
DELETE /api/webpush/devices/:id
POST   /api/webpush/test
GET    /api/webpush/notices/:id
POST   /api/webpush/notices/:id/act
```

<!-- end of the generated part -->
