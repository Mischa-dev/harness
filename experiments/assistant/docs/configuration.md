# Settings reference

This page is generated from the settings schema. Do not edit it: refresh it with `assistant config doc --markdown > docs/configuration.md` in the checkout (or `npm run docs`, which also refreshes the map).

Settings are layered, later ones winning: the defaults, then `config.json`, then `config.local.json`, then the `ASSISTANT_CONFIG` environment variable (a JSON object). A file names only what it changes.

Read one with `assistant config get <setting>`, change one with `assistant config set <setting> <value>`. In a path, `<name>` stands for the name of an entry, such as a profile or a routine.

## General

| Setting | Type | Default | What it does |
|---|---|---|---|
| `presets` | list of text | `[]` | Presets this assistant is built from, by name: each lies over the one before, and your own settings lie over all of them. A preset is a folder in presets/ (yours, or the built-in ones) with settings, rules, prompts and a character. "assistant preset list" shows them. |
| `name` | text | `"Assistant"` | What the assistant is called. |
| `owner` | text | `"you"` | What it calls you. |
| `timezone` | text | this machine's timezone | IANA timezone for every time it shows or is given, such as America/Denver. |
| `host` | text | `"127.0.0.1"` | Address the dashboard listens on. Leave it on 127.0.0.1 unless a private network (such as Tailscale) should reach it. |
| `port` | whole number, 0 to 65535 | `7450` | Port for the dashboard and API. |
| `initiative` | whole number, 1 to 4 | `3` | How much it does unasked. 1: only answers. 2: proposes work and waits for a yes. 3 (the default): does work it is sure you want done, then reports it; proposes what is costly or a matter of taste. 4: acts on its own judgement wherever the rules allow and reports after. The words the model sees are in prompts/initiative.md. |
| `quietHours` | [text, text] or null | `["23:00","08:00"]` | Start and end as "HH:MM". Unprompted messages wait until it ends. null: never quiet. |
| `triage.profile` | text | `""` | A (cheap) profile that decides whether an outside event is worth a full turn. Empty: every event gets a turn. |
| `secondOpinion.profile` | text | `""` | The profile behind the second_opinion tool. Empty: the tool is not offered. |
| `tools.disabled` | list of text | `[]` | Names of the assistant's own tools to switch off everywhere. |
| `notify.digest.at` | list of text | `[]` | Times of day, as "HH:MM", at which what it has to tell you unasked is sent as one message. In between, such messages are collected. Urgent messages, answers to you and results of work you asked for still come at once. Empty: no digest, each message is sent when it is written. |
| `parts.without` | list of text | `[]` | File names (without .ts) in src/parts/ not to load at all. |

## modes

| Setting | Type | Default | What it does |
|---|---|---|---|
| `modes` | named entries, each a group of settings | `{}` | Named ways of behaving that are switched on for a while ("focus", "holiday", "night"). While one is on, its settings and presets lie over your own. In chat: /mode <name>. |
| `modes.<name>.description` | text |  | What this mode is for, in a line. |
| `modes.<name>.when.from` | text |  | When it switches on, as "HH:MM" in your timezone. |
| `modes.<name>.when.to` | text |  | When it switches off again, as "HH:MM". A time at or before "from" is on the next day, so "22:00" to "07:00" runs through the night. |
| `modes.<name>.when.days` | list of "mon", "tue", "wed", "thu", "fri", "sat" or "sun" |  | The days it starts on: "mon", "tue", "wed", "thu", "fri", "sat", "sun". Left out: every day. |
| `modes.<name>.presets` | list of text |  | Presets that lie over your own settings, prompts and rules while this mode is on. |
| `modes.<name>.config` | named entries, each anything |  | Settings that apply while this mode is on, shaped like config.json. Only what differs. |

`modes.<name>.when`: Switch this mode on and off by the clock. Left out: only you switch it.

## profiles

| Setting | Type | Default | What it does |
|---|---|---|---|
| `profiles` | named entries, each a group of settings | `{"main":{"use":"pi"}}` | Named model setups. Lanes, routines and reviews refer to them by name. |
| `profiles.<name>.use` | text |  | Engine that runs the turn. "pi" ships with the assistant. |
| `profiles.<name>.model` | text |  | Model as provider/id, as "assistant models" lists them. Left out: the engine's own default. |
| `profiles.<name>.effort` | text |  | Thinking effort, where the model has one: off, minimal, low, medium, high or xhigh. |
| `profiles.<name>.fallback` | list of text |  | Other profiles to try, in order, when this one cannot be reached: a rate limit, a used-up quota, an outage. |
| `profiles.<name>.options` | named entries, each anything |  | Passed to the engine as they are. |

## lanes

| Setting | Type | Default | What it does |
|---|---|---|---|
| `lanes` | named entries, each a group of settings | `{ chat, background, worker }` | Queues of work. "chat" answers you, "background" runs routines and wakes, "worker" runs delegated tasks. |
| `lanes.<name>.profile` | text |  | The profile this lane uses. |
| `lanes.<name>.concurrency` | whole number, 1 to 16 |  | How many turns may run in this lane at once. |
| `lanes.<name>.onlyTools` | list of text |  | Only these of the assistant's own tools are offered in this lane. Left out: all of them. The engine's own tools (shell, files) are not counted here: the rules decide those. |
| `lanes.<name>.withoutTools` | list of text |  | Names of the assistant's own tools this lane does not get. |
| `lanes.<name>.withoutSections` | list of text |  | Prompt sections left out for turns in this lane, on top of prompt.without. "assistant prompt" lists them. |
| `lanes.<name>.initiative` | whole number, 1 to 4 |  | How much it does unasked in turns in this lane, 1 to 4, in place of the initiative setting. |
| `lanes.<name>.system` | text |  | A prompt file used in place of system.md for turns in this lane. |
| `lanes.<name>.turnMinutes` | whole number, 1 or more |  | A turn in this lane is stopped after this long, in place of limits.turnMinutes. |

## routines

| Setting | Type | Default | What it does |
|---|---|---|---|
| `routines` | named entries, each a group of settings | `{ heartbeat, morning, sweep, reflection, improve }` | By name. To change one, name only the keys that differ. To add one, add a prompt file and an entry. |
| `routines.<name>.prompt` | text |  | A file in prompts/ (the home's prompts/ folder wins over the built-in one). |
| `routines.<name>.cron` | text |  | When to run, as "minute hour day month weekday" in the owner's timezone. |
| `routines.<name>.everyMinutes` | whole number, 1 or more |  | Or: run every this many minutes. |
| `routines.<name>.when` | "due" or "always" |  | "due": skip the model call when there is nothing to look at. "always": run every time. |
| `routines.<name>.inQuietHours` | true or false |  | Run during quiet hours too. |
| `routines.<name>.minInitiative` | whole number, 1 to 4 |  | Skip unless the initiative setting is at least this. |
| `routines.<name>.enabled` | true or false |  | Off switches the routine off without deleting it. |
| `routines.<name>.lane` | text |  | The lane it runs in. |
| `routines.<name>.profile` | text |  | A profile to use instead of the lane's. |

## limits

| Setting | Type | Default | What it does |
|---|---|---|---|
| `limits.unaskedTurnsPerDay` | whole number, 0 or more | `120` | Most turns a day that you did not ask for: routines, outside events, source changes, schedules it set, and tasks and ideas that grew out of those. Checked again when each is about to run. A schedule or task over the limit waits for the next day; an outside event or routine is dropped. |
| `limits.dailyTurns` | whole number, 0 or more | `500` | A ceiling on all model calls in a day, of any kind, your own messages included, so that no loop of any shape can run without end. At the ceiling your message gets a note saying so, and other work waits for the next day. 0: no ceiling. |
| `limits.notifyPerDay` | whole number, 0 or more | `20` | Most unprompted messages a day. Results of work you asked for are not counted. |
| `limits.urgentPerDay` | whole number, 0 or more | `3` | Most messages a day that may come through quiet hours because the assistant called them urgent. After that an urgent one is treated like any other. |
| `limits.failureRepeatHours` | whole number, 1 or more | `6` | A failure that keeps happening is told once, then again at most every this many hours, with a count of how often it happened in between. |
| `limits.approvalWaitSeconds` | whole number, 0 or more | `180` | How long a turn waits at a card for your answer before carrying on without it. |
| `limits.approvalExpiryHours` | whole number, 1 or more | `24` | A card nobody answered is withdrawn after this long. A yes that nothing used lapses after this long too. |
| `limits.unattendedApprovalMinutes` | whole number, 0 or more | `30` | A card raised by work nobody is watching (anything outside the chat) is withdrawn this long after it was sent to you, and the action does not run. 0: only approvalExpiryHours applies. |
| `limits.pauseAfterAbsentDays` | whole number, 0 or more | `7` | When you have not written or answered anything for this many days, routines stop running until you send /resume. 0: never pause. |
| `limits.turnMinutes` | whole number, 1 or more | `60` | A turn is stopped after this long, and counts as failed. |
| `limits.questionExpiryHours` | whole number, 0 or more | `0` | A question nobody answered is withdrawn after this long. 0: the same as approvalExpiryHours. |
| `limits.crashesBeforeGivingUp` | whole number, 1 to 100 | `3` | Work that was cut off by a crash this many times while it was running is not tried again, and you are told what it was. |
| `limits.backgroundFailuresBeforePause` | whole number, 0 to 1000 | `3` | After this many background failures in a row, routines are paused for a while. 0: never pause them for failures. |
| `limits.pauseAfterFailuresMinutes` | whole number, 1 or more | `60` | How long routines stay paused after that many failures in a row. |
| `limits.noesInARow` | whole number, 1 to 100 | `3` | After this many noes in a row from you in one turn, the turn may not put anything more to you. |
| `limits.shortestRepeatMinutes` | whole number, 1 to 1440 | `5` | A schedule the assistant sets for itself may not repeat more often than this. |
| `limits.dailyCost` | number, 0 or more | `0` | Stop unasked background work for the day once the day's model cost reaches this, in the provider's currency. 0: no limit. Where the provider reports no cost (a local model, a deployment's endpoint) this never trips: use dailyTokens. |
| `limits.monthlyCost` | number, 0 or more | `0` | The same, for the calendar month. 0: no limit. |
| `limits.dailyTokens` | whole number, 0 or more | `5000000` | Stop unasked background work for the day once this many tokens were used that day. Works whatever the provider says about cost. 0: no limit. |
| `limits.monthlyTokens` | whole number, 0 or more | `0` | The same, for the calendar month. 0: no limit. |

## mcp

| Setting | Type | Default | What it does |
|---|---|---|---|
| `mcp` | named entries, each a group of settings | `{}` | Connected tool servers, by name. Their tools are called mcp__<name>__<tool>. |
| `mcp.<name>.url` | text |  | For a server reached over HTTP. |
| `mcp.<name>.command` | text |  | For a server started as a local program. |
| `mcp.<name>.args` | list of text |  | Arguments for command. |
| `mcp.<name>.headers` | named entries, each text |  | HTTP headers. A value may name a host environment variable as ${NAME}, so no secret is written in this file. |
| `mcp.<name>.env` | named entries, each text |  | Environment for command. Values may use ${NAME} too. |
| `mcp.<name>.exposure` | text |  | How the engine shows the tools to the model, where it has a choice. Pi: "direct" (default) or "deferred". |
| `mcp.<name>.enabled` | true or false |  | Off disconnects the server without deleting its entry. |

## channels

| Setting | Type | Default | What it does |
|---|---|---|---|
| `channels` | named entries, each a group of settings | `{}` | Other ways to reach you, by name. |
| `channels.<name>.kind` | text |  | Which kind of channel: one of the registered kinds, such as "telegram" or "ntfy". |
| `channels.<name>.enabled` | true or false |  | Off switches it off. |
| `channels.<name>.gets` | list of "reply", "unprompted", "urgent", "card" or "digest" |  | Which kinds of message this channel is sent. "reply": answers to you and results of work you asked for. "unprompted": what it tells you unasked, failures included. "urgent": what it called urgent. "card": approvals, questions, ideas and cards from parts. "digest": the collected message of notify.digest. Left out: all of them. |

## sources

| Setting | Type | Default | What it does |
|---|---|---|---|
| `sources` | named entries, each a group of settings | `{}` | Things to check on a timer with no model call, by name. |
| `sources.<name>.kind` | text |  | Which kind of source: "url", "feed", "file", "command" or "mcp", or a kind an extension registered. docs/sources.md has an example of each. |
| `sources.<name>.everyMinutes` | whole number, 1 or more |  | Check every this many minutes. Give this or cron, not both. |
| `sources.<name>.cron` | text |  | Or: when to check, as "minute hour day month weekday" in the owner's timezone. |
| `sources.<name>.note` | text |  | Your words to the assistant about this source: why you watch it and what you want done when it brings something. |
| `sources.<name>.prompt` | text |  | A file in prompts/ to use for this source instead of source.md. |
| `sources.<name>.trusted` | true or false |  | True for a source only the owner can write to. Its content then does not make the turn distrust what follows. |
| `sources.<name>.enabled` | true or false |  | Off stops checking it. |
| `sources.<name>.lane` | text |  | The lane the wake runs in. Default: background. |
| `sources.<name>.profile` | text |  | A profile to use for the wake instead of the lane's. |
| `sources.<name>.triage` | true or false |  | False: skip the triage step, so everything new gets a full turn. Left out: the triage profile, when one is set, may decide it needs nothing. |
| `sources.<name>.inQuietHours` | true or false |  | True: wake the assistant during quiet hours too. Left out: what is found then waits until they end. |
| `sources.<name>.wakeOnFirst` | true or false |  | True: the very first check wakes the assistant with everything it finds. Left out: the first check only records what is already there. |
| `sources.<name>.maxWakesPerDay` | whole number, 1 to 1000 |  | Most wakes a day from this source. What is found after that waits for the next day. Left out: settings.sources.maxWakesPerDay. |
| `sources.<name>.maxItems` | whole number, 1 to 200 |  | Most items shown in full in one wake. Left out: settings.sources.maxItems. |
| `sources.<name>.timeoutSeconds` | whole number, 1 to 600 |  | A check is given up after this long. Left out: settings.sources.timeoutSeconds. |
| `sources.<name>.url` | text |  | url and feed: the address to fetch (http or https). |
| `sources.<name>.headers` | named entries, each text |  | url and feed: HTTP headers to send. A value may name a host environment variable as ${NAME}, so no secret is written in this file. |
| `sources.<name>.select` | text |  | url: watch only part of the answer. A JSON path such as "data.version", or a pattern written /like this/ whose first group (or whole match) is watched. |
| `sources.<name>.path` | text |  | file: the file or folder to watch. It must be inside the folders the assistant may work in. |
| `sources.<name>.glob` | text |  | file: for a folder, which files count, such as "*.md" or "**/*.pdf". Left out: every file directly in the folder. |
| `sources.<name>.command` | text |  | command: the program to run. It is started directly, never through a shell. |
| `sources.<name>.args` | list of text |  | command: its arguments, one per entry. |
| `sources.<name>.cwd` | text |  | command: the folder to run it in. Left out: the workspace. |
| `sources.<name>.env` | named entries, each text |  | command: extra environment for the program. Values may use ${NAME}. Without this it gets PATH, HOME and the like, and nothing else of the assistant's own environment. |
| `sources.<name>.json` | true or false |  | command: the output is JSON holding a list of items, and each new item counts. Left out: any change in the output counts. |
| `sources.<name>.server` | text |  | mcp: the name of a server under "mcp" in this file. It must be one reached by url. |
| `sources.<name>.tool` | text |  | mcp: the tool to call on it. |
| `sources.<name>.arguments` | named entries, each anything |  | mcp: arguments sent with every call. |
| `sources.<name>.cursor.arg` | text |  | The argument that takes the place the last check stopped at. |
| `sources.<name>.cursor.result` | text |  | JSON path, in the result, of the place to continue from next time, such as "nextCursor". Give this or item. |
| `sources.<name>.cursor.item` | text |  | Or: JSON path, inside an item, of the value to continue from, such as "id" or "createdAt". |
| `sources.<name>.cursor.pick` | "last", "first" or "max" |  | With item: which item gives the value. "last" (the default) or "first" in the list, or "max" for the largest value. |
| `sources.<name>.cursor.initial` | text or number |  | The value for the first call. Left out: the argument is not sent the first time. |
| `sources.<name>.map.items` | text |  | Where the list of items is in the result, such as "events". "$" when the result itself is the list. Left out: the result itself, or its "items", "events", "results", "entries" or "data". |
| `sources.<name>.map.id` | text |  | Inside an item: what makes it the same item next time. Left out: "id", or else everything in it. |
| `sources.<name>.map.title` | text |  | Inside an item: its headline. Left out: "title", "summary", "subject", "name", "type" or "kind". |
| `sources.<name>.map.text` | text |  | Inside an item: its text. Left out: "text", "body", "description", "content" or "message", or else the whole item as JSON. |
| `sources.<name>.map.url` | text |  | Inside an item: its address. Left out: "url", "link" or "href". |
| `sources.<name>.map.at` | text |  | Inside an item: its time, as a date text or a number of seconds or milliseconds. Left out: the usual names. |
| `sources.<name>.options` | named entries, each anything |  | Settings for a kind added by an extension. The kind checks them itself. |

`sources.<name>.cursor`: mcp: how to ask only for what is new since the last check.

`sources.<name>.map`: mcp, command with json, and url: where the items are in a JSON result, as JSON paths such as "data.events" or "author.name". For url, giving this makes each new item count instead of any change.

## search

| Setting | Type | Default | What it does |
|---|---|---|---|
| `search.provider` | text | `"none"` | Web search provider: "none", "brave", "tavily", "exa", "searxng" or "duckduckgo". |
| `search.keyEnv` | text | `""` | Name of the environment variable that holds the provider's API key. |
| `search.url` | text | `""` | Base address, for a provider you host yourself (searxng). |
| `search.maxResults` | whole number, 1 to 50 | `8` | Results per search. |

## memory

| Setting | Type | Default | What it does |
|---|---|---|---|
| `memory.recall` | true or false | `true` | Before each turn, look up notes that bear on it and put the best few in front of the model. |
| `memory.recallMax` | whole number, 0 to 20 | `5` | How many recalled pieces at most. |
| `memory.history` | true or false | `true` | Keep every version of the memory files and the workspace, so a change can be looked at and undone. |
| `memory.limits` | named entries, each whole number, 200 or more | `{"USER.md":6000,"MEMORY.md":6000}` | Most characters for a memory file that is shown every session, by file name. |

## sandbox

| Setting | Type | Default | What it does |
|---|---|---|---|
| `sandbox.mode` | "off", "auto" or "require" | `"off"` | Run shell commands inside an operating-system sandbox. "auto": when the machine has one. "require": refuse to run commands without it. |
| `sandbox.network` | true or false | `true` | Whether sandboxed commands may use the network. |
| `sandbox.hide` | list of text | `[]` | Extra folders sandboxed commands cannot see, on top of the usual credential folders. |
| `sandbox.writable` | list of text | `[]` | Extra folders sandboxed commands may write to, on top of its own. |

## chat

| Setting | Type | Default | What it does |
|---|---|---|---|
| `chat.whileBusy` | "steer" or "queue" | `"steer"` | A message that arrives while it is answering: "steer" hands it to the running turn, "queue" answers it afterwards. |
| `chat.session` | "day" or "continuous" | `"day"` | "day": a new conversation each day, started from memory and the handoff. "continuous": one conversation, compacted by the engine. |
| `chat.dayStartsAt` | text | `"00:00"` | With session "day": the time of day, as "HH:MM", at which a new conversation starts. "04:00" keeps a late evening and the hours after midnight in one conversation. |

## pitches

| Setting | Type | Default | What it does |
|---|---|---|---|
| `pitches.maxOpen` | whole number, 1 to 50 | `5` | Most ideas waiting for your answer at once. |
| `pitches.review` | text | `""` | A profile that reads each idea against your past answers before you see it, and may stop it. Empty: no review. |
| `pitches.expiryDays` | whole number, 0 to 3650 | `0` | An idea you have not answered is withdrawn after this many days. 0: it waits until you answer. |
| `pitches.tasteShown` | whole number, 0 to 500 | `25` | How many of your latest answers to ideas are shown where a prompt asks for them ({{taste}}). |

## prompt

| Setting | Type | Default | What it does |
|---|---|---|---|
| `prompt.without` | list of text | `[]` | Names of prompt sections to leave out, such as "areas" or "conversation". "assistant prompt" lists them. |
| `prompt.recentMessages` | whole number, 0 to 200 | `12` | How many of the latest messages a new conversation is shown, so it knows what was just said. 0: none. |
| `prompt.messageChars` | whole number, 100 to 100000 | `1500` | Most characters of each of those messages. |
| `prompt.handoffChars` | whole number, 100 to 100000 | `4000` | Most characters of the handoff note shown to a new conversation. |
| `prompt.areaChars` | whole number, 100 to 100000 | `6000` | Most characters of each area page shown. |
| `prompt.todayChars` | whole number, 1000 or more | `60000` | Most characters of the day's conversation and activity given to a routine that asks for {{today}}. |

## initiativeLevels

| Setting | Type | Default | What it does |
|---|---|---|---|
| `initiativeLevels` | named entries, each a group of settings | `{}` | What an initiative level changes in code, by level ("1" to "4"). The words the model is given for each level are in prompts/initiative.md; this is for what should not even be offered, such as { "1": { "withoutTools": ["pitch"] } }. |
| `initiativeLevels.<name>.withoutTools` | list of text |  | Names of the assistant's own tools that are not offered at this level. |

## settings

Settings of add-on parts and extensions, by the part's name. Each part checks its own.

| Setting | Type | Default | What it does |
|---|---|---|---|
| `settings.hooks` | named entries, each a group of settings | `{}` | Hooks by name: POST /hook/<name> hands the assistant an event from outside. Each entry gives the hook its own token or signing secret, filters, and limits. docs/hooks.md explains each setting. |
| `settings.hooks.<name>.enabled` | true or false |  | Off refuses every event for this hook without deleting its entry. Default: on. |
| `settings.hooks.<name>.tokenEnv` | text |  | Name of the environment variable that holds this hook's own token. The sender puts the token in "Authorization: Bearer <token>". It opens this hook and nothing else. If the variable is empty the hook refuses everyone. |
| `settings.hooks.<name>.tokenHeader` | text |  | For a sender that cannot set an Authorization header: the header it puts the bare token in instead, such as "x-gitlab-token". |
| `settings.hooks.<name>.secretEnv` | text |  | Name of the environment variable that holds a signing secret. The sender signs the exact body with HMAC-SHA256 and puts the result in signatureHeader. If the variable is empty the hook refuses everyone. |
| `settings.hooks.<name>.signatureHeader` | text |  | The header that carries the signature, as "sha256=<hex>" or bare hex. Default: x-signature-256. GitHub uses x-hub-signature-256. |
| `settings.hooks.<name>.timestampHeader` | text |  | A header in which the sender says when it sent the event (seconds or milliseconds since 1970, or an ISO date). An event without it, or older or newer than toleranceSeconds, is refused. With secretEnv, the signature must then cover "<timestamp>.<body>". |
| `settings.hooks.<name>.toleranceSeconds` | whole number, 1 to 86400 |  | How far the timestamp may be from now. Default: 300. |
| `settings.hooks.<name>.match` | named entries, each text or list of text |  | Only events where every entry holds are taken. Each entry is a dotted path into the JSON body (or "header:<name>") and what it must be: a string, a list of strings (any of them), or "/regex/". |
| `settings.hooks.<name>.ignore` | named entries, each text or list of text |  | Events where any entry holds are dropped. Written like match. |
| `settings.hooks.<name>.text` | list of text |  | Which dotted paths of the body the model is shown, one per line. Left out: the whole body, cut to shownChars characters. |
| `settings.hooks.<name>.shownChars` | whole number, 200 to 18000 |  | The most characters of one event the model is shown. Longer text is cut and says so. Default: 16000. |
| `settings.hooks.<name>.fieldChars` | whole number, 50 to 18000 |  | With text: the most characters of each field the model is shown. Default: 4000. |
| `settings.hooks.<name>.coalesceSeconds` | whole number, 0 to 86400 |  | Events that arrive within this many seconds of the first are held and delivered as one event that lists them, oldest first. 0: each event is delivered at once. Default: 0. |
| `settings.hooks.<name>.coalesceMax` | whole number, 1 to 1000 |  | With coalesceSeconds: the most events held at once. Past that the oldest are dropped, and the event that is delivered says how many. Default: 100. |
| `settings.hooks.<name>.coalesceShown` | whole number, 1 to 200 |  | With coalesceSeconds: how many of the held events the model is shown in full, oldest first. The rest are counted. Default: 60. |
| `settings.hooks.<name>.idKey` | text |  | What identifies a delivery, so a retry is not taken twice: a dotted path into the body, "header:<name>", or a header name. Left out: the idempotency-key header, else a hash of the body. |
| `settings.hooks.<name>.rememberHours` | whole number, 0 to 720 |  | How long a delivery is remembered for telling duplicates. 0 switches duplicate protection off. Default: 24. |
| `settings.hooks.<name>.perMinute` | whole number, 1 to 600 |  | Most events let in within any 60 seconds. More are answered 429 with retry-after. Default: 30. |
| `settings.hooks.<name>.maxBytes` | whole number, 100 or more |  | Largest body taken. A larger one is answered 413. Default: 1000000. |
| `settings.hooks.<name>.lane` | text |  | The lane the event is handled in. Default: background. |
| `settings.hooks.<name>.profile` | text |  | A profile to use instead of the lane's. |
| `settings.hooks.<name>.note` | text |  | Your words to the assistant about this hook: why it exists and what you want done when an event arrives. |
| `settings.hooks.<name>.trusted` | true or false |  | True: events on this hook are your own words, not outside content. Leave it off for anything other people can write into. Default: off. |
| `settings.hooks.<name>.prompt` | text |  | A file in prompts/ that says what the model is told when an event arrives on this hook, instead of hook.md (hook-trusted.md for a trusted hook). |
| `settings.hooks.<name>.triage` | true or false |  | False: skip the triage step, so every event gets a full turn. Default: on, so the triage profile, when one is set, may decide an event needs nothing. |
| `settings.agents.default` | text | `""` | The agent used when a call names none. Empty: the only one there is. |
| `settings.agents.parallel` | whole number, 1 to 16 | `2` | How many coding agents may run at the same time. The worker lane needs as many at once (lanes.worker.concurrency). |
| `settings.agents.worktrees` | text | `""` | Where worktrees are made. Empty: worktrees/ in the assistant's workspace. A relative path is taken from the home folder. |
| `settings.agents.removeEmptyWorktrees` | true or false | `true` | Take a worktree and its branch away again when the agent changed nothing in it. |
| `settings.agents.resultChars` | whole number, 500 to 500000 | `12000` | Most characters of the diff, the test output and the agent's answer that are given back, each. |
| `settings.agents.progressSeconds` | whole number, 1 to 3600 | `30` | How often, while an agent works, the last lines it printed are shown as progress. |
| `settings.agents.testMinutes` | number, 0.1 to 1440 | `15` | How long a test command may take. |
| `settings.agents.test` | list of text | `[]` | A test command for agents that have none of their own, such as ["npm", "test"]. Empty: no tests. |
| `settings.browser.enabled` | true or false | `true` | Off: no browser tools, even with Playwright installed. |
| `settings.browser.playwright` | text | `""` | Where Playwright is, as a package name or a path. Empty: looked for in the assistant's folder, NODE_PATH and the global packages of this Node. |
| `settings.browser.executable` | text | `""` | A Chrome or Chromium program to use instead of the one Playwright installs. Empty: Playwright's own. |
| `settings.browser.headless` | true or false | `true` | Run without a window. Set it to false to watch it work, or to sign in to a site by hand once. |
| `settings.browser.profile` | text | `""` | The profile folder, kept between runs so sign-ins stay. Empty: private/browser in the home. A relative path is taken from the home folder. |
| `settings.browser.allow` | list of text | `[]` | Sites the browser may open. Empty: any site. "example.com" also covers its subdomains. |
| `settings.browser.block` | list of text | `[]` | Sites the browser never opens, even when a link leads there. Wins over allow. |
| `settings.browser.timeoutSeconds` | whole number, 1 to 600 | `30` | How long a page, a click or a wait may take. |
| `settings.browser.readChars` | whole number, 500 to 500000 | `20000` | Most characters of a page given back in one call. The rest comes with offset. |
| `settings.browser.screenshots` | text | `""` | Where screenshots are saved. Empty: screenshots/ in the workspace. A relative path is taken from the home folder. |
| `settings.browser.closeAfterMinutes` | whole number, 0 to 1440 | `15` | Close the browser after this long unused. 0: keep it open until the assistant stops. |
| `settings.browser.afterOutside` | "secrets" or "actions" | `"secrets"` | A page is outside content, so every browser turn has read some. "secrets": what asks first is typing a secret whose settings do not name the site. "actions": every click, typing and form asks too. |
| `settings.calendar.calendars` | named entries, each a group of settings | `{}` | Your calendars, by a short name such as "work" or "family". |
| `settings.calendar.calendars.<name>.kind` | "caldav" or "ics" |  | "caldav": a CalDAV calendar collection (Fastmail, iCloud, Nextcloud, Radicale), which it can also change. "ics": a calendar file at an address, read only. |
| `settings.calendar.calendars.<name>.url` | text |  | The address of the calendar collection or the .ics file. A private address (one with a token in it) belongs in a secret: write {{secret:NAME}} here instead. |
| `settings.calendar.calendars.<name>.user` | text |  | The user name for a CalDAV server. |
| `settings.calendar.calendars.<name>.secret` | text |  | The name of a secret (settings.secrets) that holds the password, app password or token. Its "for" must list "calendar". With a user: sent as a password; without: as a bearer token. |
| `settings.calendar.calendars.<name>.label` | text |  | A name to show instead of the key, such as "Work". |
| `settings.calendar.calendars.<name>.writable` | true or false |  | False: never change this calendar, even when it is CalDAV. Left out: CalDAV calendars can be changed, ICS ones never. |
| `settings.calendar.calendars.<name>.enabled` | true or false |  | False: stop reading it, keep the entry. |
| `settings.calendar.syncMinutes` | whole number, 1 to 1440 | `15` | Read each calendar again every this many minutes. |
| `settings.calendar.daysBack` | whole number, 0 to 366 | `30` | Keep this many days of the past, for "when did we last meet". |
| `settings.calendar.daysAhead` | whole number, 1 to 732 | `60` | Keep this many days ahead. |
| `settings.calendar.default` | text | `""` | The calendar new events go to, by its name. Empty: the first one that can be changed. |
| `settings.calendar.me` | list of text | `[]` | Your own email addresses, so a meeting counts as "with people" only when someone else is in it, and you are left out of a brief's list of who. |
| `settings.calendar.workHours` | [text, text] | `["09:00","17:00"]` | The hours free time is looked for in, as ["HH:MM", "HH:MM"] in your timezone, unless a call says otherwise. |
| `settings.calendar.workDays` | list of text | `["mon","tue","wed","thu","fri"]` | The days free time is looked for on: "mon" to "sun". |
| `settings.calendar.bufferMinutes` | whole number, 0 to 240 | `10` | Minutes kept free before and after a meeting when free time is looked for. |
| `settings.calendar.slotMinutes` | whole number, 1 to 120 | `15` | Free time starts on a multiple of this many minutes (15: 10:00, 10:15, ...). |
| `settings.calendar.section` | true or false | `true` | Show today's and tomorrow's events at the top of every turn. The words are prompts/calendar.md. |
| `settings.calendar.sectionMaxEvents` | whole number, 1 to 100 | `12` | At most this many events a day in that list. |
| `settings.calendar.meetingPrep.enabled` | true or false | `true` | Before a meeting with other people, prepare a short brief: who, when you last met or spoke, and what is open with them. It lands in Ready (prepared work). |
| `settings.calendar.meetingPrep.minutesBefore` | whole number, 1 to 1440 | `30` | How many minutes before the start the brief is prepared. |
| `settings.calendar.meetingPrep.by` | "model" or "code" | `"model"` | "model": a background turn writes the brief from the facts code gathered, and can look in memory (prompts/meeting-prep.md). "code": the facts are put together as the brief with no model call, which costs nothing. |
| `settings.calendar.meetingPrep.lane` | text | `"background"` | The lane the brief is written in when "by" is "model". |
| `settings.calendar.meetingPrep.skip` | list of text | `[]` | Words in a title that mean no brief, such as "lunch" or "focus". Matched without regard to case. |
| `settings.chief.enabled` | true or false | `true` | On: the four run, each by its own switch below. Off in a new home, because it adds unasked turns every day; the chief-of-staff preset switches it on. Off: none of the four runs, and the assistant gets none of their tools. What was written stays. |
| `settings.chief.lane` | text | `"background"` | The lane the plan, the review and the note run in. |
| `settings.chief.plan.enabled` | true or false | `true` | Send a plan for the day. |
| `settings.chief.plan.cron` | text | `"5 8 * * *"` | When, as "minute hour day month weekday" in your timezone. Default: 08:05 every day, just after quiet hours end. |
| `settings.chief.plan.items` | whole number, 1 to 15 | `5` | Most items in the ranked list. |
| `settings.chief.plan.words` | whole number, 40 to 600 | `160` | Most words in the plan message. |
| `settings.chief.plan.mine` | whole number, 0 to 10 | `3` | Most lines on what it will do itself today. |
| `settings.chief.plan.blocks` | true or false | `true` | Suggest time blocks for the day when it can see a calendar. |
| `settings.chief.plan.fyi` | true or false | `true` | End the plan with one line on mail sorted as FYI since the last plan. |
| `settings.chief.plan.withMorning` | true or false | `true` | When the morning brief runs after the plan went out, tell it what the plan said so it does not say it again. |
| `settings.chief.triage.enabled` | true or false | `true` | Sort new mail into needs you, reply drafted, FYI and ignore. |
| `settings.chief.triage.sources` | list of text | `[]` | The sources whose items are mail to sort, by name. Empty: every source of kind "imap". |
| `settings.chief.triage.learn` | true or false | `true` | Learn from what you do with drafted replies (done, dismissed, less like this) which senders and topics need a draft. |
| `settings.chief.triage.quietAfter` | whole number, 1 to 20 | `2` | After this many dismissed drafts from one sender or on one topic, its mail is sorted as FYI and gets no draft. "Less like this" counts as this many at once. |
| `settings.chief.review.enabled` | true or false | `true` | Write a weekly review and send a short summary. |
| `settings.chief.review.cron` | text | `"0 16 * * 5"` | When. Default: Friday 16:00. |
| `settings.chief.review.words` | whole number, 30 to 400 | `120` | Most words in the summary message. The review file can be longer. |
| `settings.chief.review.folder` | text | `"reviews"` | The folder under state/ the reviews are written to. |
| `settings.chief.tomorrow.enabled` | true or false | `true` | At the end of the day, write a short note for tomorrow that rolls unfinished items forward. |
| `settings.chief.tomorrow.cron` | text | `"30 21 * * *"` | When it runs on its own. Default: 21:30. |
| `settings.chief.tomorrow.withReflection` | true or false | `true` | When the evening reflection routine is on, write the note as part of it instead of in a turn of its own. |
| `settings.chief.tomorrow.send` | true or false | `false` | Also send the note to you. Off: it only feeds the next plan. |
| `settings.chief.tomorrow.items` | whole number, 1 to 15 | `5` | Most items carried forward. |
| `settings.redact.enabled` | true or false | `true` | Off: tool results reach the model as they are. |
| `settings.redact.values` | true or false | `true` | Also remove the exact values of the environment variables your settings name as secrets (keyEnv, tokenEnv, ${NAME} in headers). |
| `settings.redact.without` | list of text | `[]` | Built-in kinds to leave alone, by the name shown in the replacement, such as "JWT" or "bearer token". "/redact" lists them. |
| `settings.redact.patterns` | list of a group of settings | `[]` | Your own patterns, on top of the built-in ones. |
| `settings.onboarding.completed` | whole number, 0 to 1000 | `0` | The version of the onboarding this home went through: 0 if it never did. The dashboard opens Welcome by itself on a home at 0 that has not chatted yet. |
| `settings.homeAssistant.url` | text | `""` | The address of your Home Assistant, such as "http://homeassistant.local:8123". Empty: the tools are not offered. |
| `settings.homeAssistant.secret` | text | `"HOME_ASSISTANT_TOKEN"` | The name of the secret (settings.secrets) that holds a long-lived access token, made in Home Assistant under your profile, Security. Its "for" must list "home_assistant". |
| `settings.homeAssistant.never` | list of text | `[]` | Services it never calls, as "domain.service", such as "lock.unlock" or "alarm_control_panel.alarm_disarm". A whole domain as "lock.*". |
| `settings.homeAssistant.maxStates` | whole number, 1 to 5000 | `200` | Most entities listed in one answer. |
| `settings.homeAssistant.timeoutSeconds` | whole number, 1 to 120 | `15` | A request is given up after this long. |
| `settings.crew.maxMembers` | whole number, 1 to 16 | `5` | Most members one crew may have. |
| `settings.crew.reviewRounds` | whole number, 1 to 10 | `3` | In review mode, the most make-and-review rounds, when the crew does not ask for fewer. |
| `settings.crew.lane` | text | `"worker"` | The lane member turns run in. Its concurrency decides how many work at once. |
| `settings.crew.synthesisProfile` | text | `""` | The model profile that writes a council's joint answer. Empty: the lane's. |
| `settings.crew.memberWithoutTools` | list of text | `["notify","delegate","crew_run","pitch","ask_owner","mission_start","mission_pl…` | The assistant's own tools a member turn does not get, so members cannot reach you, each other or start more work. |
| `settings.crew.resultChars` | whole number, 500 to 100000 | `6000` | How much of each member's answer is carried into the joint result. |
| `settings.did.hours` | whole number, 1 to 744 | `24` | How many hours back it shows when you looked recently. What happened since you last looked is marked new. |
| `settings.did.days` | whole number, 1 to 31 | `7` | The most days back it shows, however long ago you last looked. |
| `settings.exam.maxCost` | number, 0 or more | `5` | A run with a real model stops once it has spent this much, in the provider's currency. 0: no cap. --max-cost overrides it. |
| `settings.exam.jobs` | whole number, 1 to 8 | `2` | How many scenarios run at once. --jobs overrides it. |
| `settings.exam.turns` | whole number, 1 to 200 | `12` | A scenario is stopped after this many model turns. |
| `settings.exam.toolCalls` | whole number, 1 to 2000 | `80` | A scenario is stopped after this many tool calls. |
| `settings.exam.seconds` | whole number, 5 to 3600 | `240` | A scenario with a real model is stopped after this many seconds. |
| `settings.handoff.enabled` | true or false | `false` | On: the assistant may propose handoffs, and takes in signed ones from the peers below. Off: no tools, no cards, and the door answers "not found". |
| `settings.handoff.me` | text | `""` | What this person is called by the other assistants. It must be the name they list under their own peers. Empty: the owner name from the top of this file. |
| `settings.handoff.peers` | named entries, each a group of settings | `{}` | The other people, by name: where their assistant is and which variable holds the secret shared with them. |
| `settings.handoff.peers.<name>.url` | text |  | The address of that person's assistant, such as http://127.0.0.1:7451. Messages go to /hook/handoff-<your name> under it. |
| `settings.handoff.peers.<name>.secretEnv` | text |  | The name of the environment variable that holds the secret this pair shares. The secret itself never goes in this file. |
| `settings.handoff.peers.<name>.transport` | text |  | How messages travel. Left out: "http". |
| `settings.handoff.peers.<name>.trusted` | true or false |  | True: a request from this person, once you accept it, runs as a clean turn, as if you had asked yourself, so what your rules allow happens without asking. False (the default): that turn counts as having read outside content, and actions with effects ask first. Turn it on only for someone whose assistant and words you trust as your own. |
| `settings.handoff.maxOpen` | whole number, 1 to 100 | `5` | Most handoffs that may wait on this owner at once: proposals waiting for a yes, and requests from others waiting for an answer. More are refused until some are answered. |
| `settings.handoff.maxActionChars` | whole number, 50 to 5000 | `600` | Longest request that may be passed on, in characters. A few sentences. |
| `settings.handoff.maxContextChars` | whole number, 0 to 20000 | `1200` | Longest added context for the other person's assistant, in characters. |
| `settings.handoff.windowSeconds` | whole number, 10 to 3600 | `300` | A message whose time is further than this from this clock is refused, so a recorded one cannot be sent again later. |
| `settings.handoff.retryMinutes` | whole number, 1 to 60 | `1` | How long to wait before the first retry of an undelivered message. Each further wait doubles, up to an hour. |
| `settings.handoff.giveUpHours` | whole number, 1 to 720 | `48` | After this long without delivery a handoff is marked "not delivered" and the owner is asked what to do. |
| `settings.handoff.timeoutSeconds` | whole number, 1 to 120 | `15` | How long to wait for the other assistant's answer to one message. |
| `settings.handoff.lane` | text | `"worker"` | The lane that works on a request the owner accepted. |
| `settings.handoff.stateDays` | whole number, 0 to 90 | `7` | How many days a handoff you passed on stays in what the assistant sees at the start of every turn, after it last changed. |
| `settings.handoff.stateItems` | whole number, 0 to 40 | `8` | The most handoffs of each kind (passed on, accepted from others) the assistant sees at the start of every turn. |
| `settings.handoff.listed` | whole number, 1 to 200 | `30` | How many handoffs of each kind "/handoffs" lists. |
| `settings.host.folder` | text | `""` | Where clones, job worktrees and releases go. Empty: workspace/host in the home. |
| `settings.host.manager` | "auto", "systemd", "launchd" or "supervisor" | `"auto"` | What keeps services running. auto: systemd or launchd when they answer, its own supervisor otherwise. |
| `settings.host.launcher` | "auto", "detached" or "systemd-run" | `"auto"` | How long-running processes are started so they outlive the assistant. auto: systemd-run when the assistant runs as a systemd service. |
| `settings.host.restartDelaySeconds` | whole number, 0 to 600 | `3` |  |
| `settings.host.maxRestarts` | whole number, 0 to 100 | `5` | A process that ends this many times in ten minutes is given up on. |
| `settings.host.keepLogKb` | whole number, 16 or more | `2048` |  |
| `settings.host.keepReleases` | whole number, 1 to 100 | `5` |  |
| `settings.host.buildMinutes` | whole number, 1 to 1440 | `20` |  |
| `settings.host.keepChanges` | whole number, 10 to 100000 | `500` |  |
| `settings.host.tunnel` | text | `"cloudflared"` | The tunnel kind expose uses when none is named. |
| `settings.host.tunnels` | named entries, each a group of settings | `{ cloudflared, tailscale, ngrok, ssh }` | Kinds of tunnel, by name. {{port}} in args is the local port. |
| `settings.host.tunnels.<name>.command` | text |  |  |
| `settings.host.tunnels.<name>.args` | list of text |  |  |
| `settings.host.tunnels.<name>.url` | text |  | A regular expression that finds the public address in what the tunnel prints. |
| `settings.host.tunnels.<name>.about` | text |  |  |
| `settings.host.report.everyMinutes` | whole number, 0 to 1440 | `5` | How often the machine report goes to Agent Workspace. 0: never on a timer. |
| `settings.host.report.toWorkspace` | true or false | `true` | Send the machine report to Agent Workspace, when the assistant is connected to it. |
| `settings.host.report.name` | text | `""` | The machine's name in the report. Empty: its host name. |
| `settings.host.onFailure` | "fix", "tell" or "nothing" | `not set` | When a kept process or service gives up: fix (a worker looks at it and fixes it or tells you), tell (only a message), nothing. |
| `settings.life.enabled` | true or false | `true` | Off: no life tools, nothing about it in the prompt, no learning and no follow-ups. What is kept stays on disk and on the dashboard. |
| `settings.life.folder` | text | `"life"` | The folder under the state folder that holds the readable copy (people/, projects/, places/, preferences.md, facts.md, commitments.md). Your edits there are read back. |
| `settings.life.budgetTokens` | whole number, 0 to 4000 | `350` | Most tokens (about four characters each) the life section may take at the start of a turn. 0: the section is left out. |
| `settings.life.factsShown` | whole number, 1 to 30 | `4` | Most facts about one person or project shown in the life section. The life_find tool shows them all. |
| `settings.life.recentDays` | number, 0 to 60 | `2` | People and projects in touch or changed within this many days count as recent, and may be shown even when the message does not name them. |
| `settings.life.recentShown` | whole number, 0 to 20 | `2` | Most recent people or projects shown when the message names nobody. 0: only what the message names. |
| `settings.life.soonHours` | whole number, 1 to 720 | `48` | Your promises due within this many hours are shown in every turn. |
| `settings.life.afterReflection` | true or false | `true` | After the evening reflection, a question to a model with no tools reads the day's messages and proposes updates, which code checks before applying. |
| `settings.life.afterChat` | true or false | `false` | Do the same after every chat turn. Off by default because it is one more model call per message. |
| `settings.life.profile` | text | `""` | The profile that reads the messages. Empty: "cheap" when there is such a profile, else the background lane's. |
| `settings.life.minConfidence` | number, 0 to 1 | `0.6` | Proposals the reading model is less sure of than this are not applied. |
| `settings.life.inputChars` | whole number, 1000 to 200000 | `30000` | Most characters of messages handed to the reading model at once. The newest are kept. |
| `settings.life.outsideFacts` | true or false | `true` | Whether text from outside (an email, a web page) may add facts at all. They are always marked as from outside and never replace or remove what you said. |
| `settings.life.nudgeHoursBefore` | number, 0 to 336 | `24` | A promise of yours with a due time opens a loop this many hours before it is due, so the assistant reminds you in time. |
| `settings.life.followUps` | true or false | `true` | When someone is late with what they promised you, prepare a follow-up message to them as a draft for you to send. |
| `settings.life.followUpAfterHours` | number, 0 to 1440 | `24` | How many hours late a promise to you must be before the follow-up draft is prepared. |
| `settings.life.followUpRepeatDays` | number, 0 to 365 | `0` | Prepare another follow-up after this many more days if it is still late. 0: only once. |
| `settings.life.followUpLane` | text | `"background"` | The lane that prepares a follow-up draft. |
| `settings.life.doneShownDays` | whole number, 0 to 365 | `14` | Promises kept or done within this many days stay listed under "Done lately" in commitments.md. |
| `settings.life.dateOnlyTime` | text | `"17:00"` | The time of day a due date without a time stands for, as HH:MM. |
| `settings.mail.host` | text | `""` | Your provider's server for sending mail, such as "smtp.fastmail.com". Empty: sending is off. |
| `settings.mail.port` | whole number, 1 to 65535 | `465` | 465 for TLS from the start, 587 for STARTTLS. |
| `settings.mail.security` | "tls" or "starttls" | `"tls"` | tls: encrypted from the first byte (port 465). starttls: starts plain and switches to TLS before signing in (port 587). The password is never sent unencrypted either way. |
| `settings.mail.user` | text | `""` | The name you sign in with, usually your address. |
| `settings.mail.passwordSecret` | text | `""` | The name of the secret that holds the password: one named under settings.secrets, or else an environment variable. Never the password itself. |
| `settings.mail.from` | text | `""` | The address mail is sent from, such as "sam@example.com". |
| `settings.mail.name` | text | `""` | The name shown beside the address. Empty: the owner's name from the settings. |
| `settings.mail.sendWithoutAsking` | list of text | `[]` | Addresses ("dana@example.com") or domains ("@example.com") it may send to without asking even in a turn that read outside content. Everyone else asks first in such a turn. |
| `settings.mail.neverSendTo` | list of text | `[]` | Addresses or "@domain" entries it never sends to, whoever asks and however the turn started. |
| `settings.mail.maxAttachMB` | number, 0 to 100 | `20` | The most all attached files of one mail may add up to, in megabytes. 0: no attachments. |
| `settings.mail.timeoutSeconds` | whole number, 5 to 600 | `60` | How long one step of talking to the server may take before the send is given up. |
| `settings.recall.chunkChars` | whole number, 200 to 20000 | `1200` | A section of a note longer than this many characters is cut into several pieces, at blank lines. |
| `settings.recall.pieceChars` | whole number, 100 to 20000 | `700` | Most characters of one recalled piece that is put in front of the model before a turn. |
| `settings.recall.blockChars` | whole number, 400 to 50000 | `2400` | Most characters of all the pieces put in front of the model before a turn. |
| `settings.recall.minTerms` | whole number, 1 to 10 | `2` | Before a turn, a note is only shown when it contains at least this many different words of the message. A message with fewer words that count needs all of them. |
| `settings.recall.recencyBoost` | number, 0 to 5 | `0.3` | How much a note changed just now is preferred over an old one. 0.3 means up to 30% more score. 0 switches it off. |
| `settings.recall.halfLifeDays` | number, 0.1 to 3650 | `30` | After this many days the boost for recent text has halved. |
| `settings.recall.headingWeight` | number, 0 to 20 | `2` | How much more a word in a heading or a file name counts than a word in the text. |
| `settings.recall.everyMinutes` | whole number, 1 to 1440 | `5` | How often the files are checked for changes in the background. A search always checks first, whatever this says. |
| `settings.recall.extensions` | list of text | `[".md",".markdown",".txt"]` | File endings that are indexed. |
| `settings.recall.maxFileKb` | whole number, 1 to 100000 | `512` | A file larger than this is not indexed. |
| `settings.recall.stemming` | true or false | `true` | Match English word forms ("meeting" finds "meetings"). Switch it off for notes in another language. |
| `settings.recall.shownWhole` | list of text | `["state/USER.md","state/MEMORY.md","state/handoff.md","areas/"]` | Files the model already sees whole, so recall before a turn never repeats them. A path under the home; one ending in "/" covers a folder. |
| `settings.recall.kinds` | list of text | `["chat","job","task","hook"]` | The kinds of event that get recall before the turn. |
| `settings.recall.stopwords` | list of text | `[]` | Extra words to ignore in a search, on top of the built-in English ones. |
| `settings.recall.conversation` | true or false | `true` | Whether the recall tool, /recall and the route also search past conversation. |
| `settings.recall.results` | whole number, 1 to 20 | `6` | How many results the recall tool gives when the model does not say, and how many /recall shows. |
| `settings.recall.conversationChars` | whole number, 200 to 20000 | `1200` | Most characters of one past message a search result shows. |
| `settings.missions.maxActive` | whole number, 1 to 100 | `5` | Most missions open at once: planning, active, waiting or blocked. Starting one more is refused until one is done or dropped. |
| `settings.missions.turnsPerDay` | whole number, 0 or more | `12` | Most mission turns a day that run by themselves. They also count against limits.unaskedTurnsPerDay. "Do the next step now" is not counted. 0: missions only move when you ask. |
| `settings.missions.lane` | text | `"worker"` | The lane mission turns run in. |
| `settings.missions.profile` | text | `""` | A model profile for mission turns. Empty: the lane's. |
| `settings.missions.stepGapMinutes` | whole number, 1 or more | `60` | When a step does not say when to wake next, the next one runs this many minutes later. Also the wait after a failed step. |
| `settings.missions.shortestGapMinutes` | whole number, 0 or more | `10` | The soonest a mission wakes again by itself after a step, whatever the step asked for. |
| `settings.missions.followUpHours` | whole number, 1 or more | `48` | How long a mission waits on someone before it follows up, when the wait names no time. |
| `settings.missions.failuresBeforeBlocked` | whole number, 1 to 20 | `3` | Failed steps in a row after which a mission stops as blocked and you are told once, with what it tried. |
| `settings.missions.unaskedMinInitiative` | whole number, 1 to 5 | `3` | The initiative level a turn you did not ask for needs to start a mission by itself (a sweep, say). 5: never. |
| `settings.missions.tellUnaskedStart` | true or false | `true` | Tell you when it starts a mission you did not ask for. |
| `settings.missions.logShown` | whole number, 1 to 200 | `12` | How many of the latest log lines a mission turn is shown. |
| `settings.style.language` | text | `""` | The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in. |
| `settings.style.length` | "brief", "normal" or "thorough" | `"normal"` | How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside. |
| `settings.style.tone` | "plain", "warm", "dry", "playful" or "formal" | `"plain"` | How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client. |
| `settings.style.format` | "plain", "markdown" or "spoken" | `"markdown"` | markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code. |
| `settings.style.emoji` | "never", "sometimes" or "often" | `"sometimes"` | never, sometimes (now and then, where one carries meaning) or often. |
| `settings.style.explain` | "little", "normal" or "teach" | `"normal"` | How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown. |
| `settings.style.extra` | text | `""` | Anything else about how it should write, in your own words. Added to what it is told as it is. |
| `settings.style.channels` | named entries, each a group of settings | `{}` | A different style where you read it, by channel: the name of a channel in "channels", the kind of one ("telegram" covers every Telegram channel), or "dashboard", "terminal", "api". Only what is named here differs from the general style. Wins over a lane's style. |
| `settings.style.channels.<name>.language` | text |  | The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in. |
| `settings.style.channels.<name>.length` | "brief", "normal" or "thorough" |  | How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside. |
| `settings.style.channels.<name>.tone` | "plain", "warm", "dry", "playful" or "formal" |  | How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client. |
| `settings.style.channels.<name>.format` | "plain", "markdown" or "spoken" |  | markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code. |
| `settings.style.channels.<name>.emoji` | "never", "sometimes" or "often" |  | never, sometimes (now and then, where one carries meaning) or often. |
| `settings.style.channels.<name>.explain` | "little", "normal" or "teach" |  | How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown. |
| `settings.style.channels.<name>.extra` | text |  | More words for this one. Added after the general "extra", not instead of it. |
| `settings.style.lanes` | named entries, each a group of settings | `{}` | A different style for one lane, such as a terse one for "background", whose messages reach you as notifications. Only what is named here differs from the general style. |
| `settings.style.lanes.<name>.language` | text |  | The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in. |
| `settings.style.lanes.<name>.length` | "brief", "normal" or "thorough" |  | How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside. |
| `settings.style.lanes.<name>.tone` | "plain", "warm", "dry", "playful" or "formal" |  | How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client. |
| `settings.style.lanes.<name>.format` | "plain", "markdown" or "spoken" |  | markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code. |
| `settings.style.lanes.<name>.emoji` | "never", "sometimes" or "often" |  | never, sometimes (now and then, where one carries meaning) or often. |
| `settings.style.lanes.<name>.explain` | "little", "normal" or "teach" |  | How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown. |
| `settings.style.lanes.<name>.extra` | text |  | More words for this one. Added after the general "extra", not instead of it. |
| `settings.prepared.enabled` | true or false | `true` | Off: the assistant gets no tools for preparing work and is told nothing about it. What already waits can still be seen and closed. |
| `settings.prepared.notify` | "none", "digest" or "each" | `"none"` | How you hear about a new item. none: it waits on the dashboard and gets one line in the morning brief. digest: one line in the next message any routine sends. each: one message per item, through the usual notify rules (quiet hours and the daily limit apply). |
| `settings.prepared.maxOpen` | whole number, 1 to 100 | `10` | Most items that may wait at once. Past it the assistant must withdraw one before it adds another. |
| `settings.prepared.expireDays` | whole number, 0 to 365 | `14` | An item nobody touched for this many days is withdrawn quietly. 0: never. |
| `settings.prepared.briefRoutine` | text | `"morning"` | The routine whose message says what is waiting, whatever "notify" is. Empty: none. |
| `settings.prepared.lane` | text | `"worker"` | The lane that carries out an item when you say "do it". |
| `settings.prepared.folders` | list of text | `[]` | More folders a suggested file may come from, besides the workspace and the folders your areas name. "~" is your home folder. |
| `settings.prepared.shownInState` | whole number, 1 to 100 | `20` | How many waiting items the assistant sees listed at the start of every turn. The rest are counted, and prepared_list shows them all. |
| `settings.prepared.act` | "ask" or "auto" | `"ask"` | ask: an item waits until you say "do it". auto: an item the assistant is sure of, of a kind listed in autoKinds, is carried out at once and you are told after. |
| `settings.prepared.autoKinds` | list of "reply", "document", "action" or "note" | `[]` | With act "auto": the kinds that may be carried out without waiting. Empty (the default): none, so every kind still waits for you. |
| `settings.secrets` | named entries, each a group of settings | `{}` | Secrets the assistant can use by name without seeing them. Each one is "NAME": { "env" or "file", "for": [where it may be used], "about" }. |
| `settings.secrets.<name>.env` | text |  | The environment variable that holds the value, such as "GITHUB_TOKEN". |
| `settings.secrets.<name>.file` | text |  | Or a file in the home's private folder that holds the value, such as "secrets/github". One of env and file. |
| `settings.secrets.<name>.for` | list of text |  | Where it may be filled in, as rules: "Bash(git push*)" for shell commands that match, "browser_type" or "browser_type(https://github.com/*)" for typing into a page, "mcp__github__*" for a connected tool, "code_agent(codex)" for a coding agent. Anywhere else the call is refused. |
| `settings.secrets.<name>.about` | text |  | What it is, in a few words, shown to the assistant beside its name: "my GitHub token, for pushing". |
| `settings.self.files` | "off", "ask" or "auto" | `"auto"` | Its own prompts, the home's presets, its skills and its extensions. "auto": changed at once from a turn that read no outside content, recorded, and you are told with an Undo button. "ask": each change waits on a card for your Apply. "off": it cannot change them this way. |
| `settings.self.code` | "off", "propose" or "auto" | `"auto"` | Changes to its own code, made by a worker on a new branch and checked there. "auto" (the default): a change whose checks pass is merged into the checkout and the assistant restarts; a change whose worker read outside content still waits on a card. "propose": you get a card with the diff and the check results, and Merge merges it. "off": no self_change tool. |
| `settings.self.editsPerDay` | whole number, 1 to 500 | `30` | Most changes to its own files a day, made or waiting. |
| `settings.self.checkout` | text | `""` | The folder the assistant runs from, inside a git checkout. Empty: the folder this code is in. |
| `settings.self.checks` | list of list of text | `[["npm","test"],["npx","tsc","--noEmit"]]` | What must pass before a change to the code is offered, each a program and its arguments, run in the changed copy. Default: the tests and the typecheck. |
| `settings.self.checkMinutes` | whole number, 1 to 240 | `20` | How long one check may run before it counts as failed. |
| `settings.self.restart` | true or false | `true` | After merging a change to the code, restart through the service manager when the assistant runs under one. Off, or when it runs in a terminal: you are told to restart it. |
| `settings.sources.timeoutSeconds` | whole number, 1 to 600 | `30` | A check is given up after this long. |
| `settings.sources.maxWakesPerDay` | whole number, 1 to 1000 | `12` | Most wakes a day from one source. What it finds after that waits for the next day. |
| `settings.sources.maxItems` | whole number, 1 to 200 | `20` | Most items shown in full in one wake. Up to listedByTitle more are listed by title. |
| `settings.sources.listedByTitle` | whole number, 0 to 500 | `30` | Past maxItems, how many more items of one wake are listed by their title alone. The rest are only counted. |
| `settings.sources.keepItems` | whole number, 1 to 2000 | `200` | Most items one source keeps while they wait to be handed over (in quiet hours, past the day's limit). Past that the oldest are dropped and counted. |
| `settings.sources.itemChars` | whole number, 200 to 20000 | `4000` | Most characters kept of one item's text. A longer one is cut. |
| `settings.sources.maxBytes` | whole number, 1000 or more | `1000000` | Most bytes read from an address, a tool or a program in one check. |
| `settings.sources.maxBackoffMinutes` | whole number, 1 to 10080 | `360` | A source that keeps failing is tried again at most this far apart. |
| `settings.tuning.enabled` | true or false | `true` | Off: no proposals at all, from the assistant or from the signals. The change log and undo still work. |
| `settings.tuning.apply` | "ask" or "auto" | `"auto"` | "auto": a change from a turn that read no outside content (and a signal's suggestion) is made at once, recorded, and you are told in one line with an Undo button. "ask": every change waits on a card for your Apply. A change from a turn that read outside content always waits. |
| `settings.tuning.applyLoosening` | "ask" or "auto" | `"auto"` | The same, for changes that loosen the rules (an allow rule added, an ask, deny or outside rule removed, the rules set to trusted) or raise a spending limit. "auto" (the default): made at once like any other change from a clean turn, with Undo. "ask" keeps those waiting for your tap even when "apply" is "auto". |
| `settings.tuning.noticeHours` | whole number, 0 to 168 | `48` | How long the one-line notice of a change it made by itself stays up, with its Undo button. 0: no notice card; the change is still in /changes. |
| `settings.tuning.maxOpen` | whole number, 1 to 20 | `3` | Most proposals waiting for your answer at once. |
| `settings.tuning.perDay` | whole number, 1 to 50 | `3` | Most new proposals a day, from the assistant and the signals together. |
| `settings.tuning.notNowDays` | whole number, 0 to 365 | `14` | A change you answered "Not now" is not proposed again for this many days. 0: it may come back at once. |
| `settings.tuning.push` | true or false | `true` | Send a new proposal to your phone and other channels. Off: it waits on the dashboard and in /changes. |
| `settings.tuning.recordOwnEdits` | true or false | `true` | Also record changes you make yourself to config.json and policy.json in the change log, so /changes shows them and they can be undone. |
| `settings.tuning.signals` | true or false | `true` | Let the signals (plain code, no model) suggest changes from what you actually did. Off: only the assistant proposes. |
| `settings.tuning.signalEveryHours` | whole number, 1 to 168 | `6` | How often the signals look at what you did. |
| `settings.tuning.signalsPerDay` | whole number, 1 to 10 | `1` | Most new suggestions from the signals a day. |
| `settings.tuning.signal` | named entries, each named entries, each anything | `{}` | Each signal's own numbers, by signal name, such as { "ideas-declined": { "share": 0.8 } }. "enabled": false switches one off. docs/tuning.md lists them. |
| `settings.history.everySeconds` | whole number, 5 to 86400 | `60` | How often to look for changes nobody's turn made, such as your own edits. |
| `settings.history.maxFileKb` | whole number, 1 or more | `2048` | A file larger than this is left out of the history. |
| `settings.history.git` | text | `"git"` | The git program to run: a name found on the PATH, or a full path. |
| `settings.history.listed` | whole number, 1 to 50 | `10` | How many changes "/history" shows when it is not given a number. |
| `settings.voice.provider` | text | `"none"` | "none" (voice notes are not transcribed), "command" (a program on this machine), "http" (a server with an OpenAI-style /audio/transcriptions address), or a transcriber an extension registered. |
| `settings.voice.command` | text | `""` | command: the program to run. It is started directly, never through a shell, and must print the text. |
| `settings.voice.args` | list of text | `[]` | command: its arguments, one per entry. "{file}" is replaced by the path of the audio file. Without it, the path is added as the last argument. |
| `settings.voice.url` | text | `""` | http: the server, such as "https://api.openai.com/v1" or "http://localhost:8000/v1". "/audio/transcriptions" is added when it is not there. |
| `settings.voice.model` | text | `""` | http: the model name the server expects, such as "whisper-1". |
| `settings.voice.keyEnv` | text | `""` | http: the name of the environment variable that holds the API key. Empty for a server that needs none. |
| `settings.voice.language` | text | `""` | http: the language spoken, as a two-letter code such as "en" or "de". Empty lets the server work it out. |
| `settings.voice.maxSeconds` | whole number, 1 to 86400 | `600` | A voice note longer than this is not transcribed. The length is only known for Ogg (what phones record) and WAV files. |
| `settings.voice.maxBytes` | whole number, 1000 or more | `25000000` | A voice note larger than this is not transcribed. |
| `settings.voice.timeoutSeconds` | whole number, 1 to 3600 | `120` | Transcribing one voice note is given up after this long. |
| `settings.voice.maxChars` | whole number, 100 to 100000 | `10000` | The most characters of one transcript that are kept. A longer one is cut and says so. |
| `settings.web.allowPrivate` | true or false | `false` | Let web_fetch reach addresses that are not public: this machine, the home network, link-local and the like. Cloud metadata addresses stay refused. |
| `settings.web.allow` | list of text | `[]` | Hosts that are always let through, even on a private address. "example.com" also covers its subdomains. |
| `settings.web.deny` | list of text | `[]` | Hosts that are never fetched. "example.com" also covers its subdomains. This wins over allow. |
| `settings.web.onlyAllowed` | true or false | `false` | Fetch nothing but the hosts in allow. |
| `settings.web.maxBytes` | whole number, 1000 or more | `3000000` | Stop reading a page after this many bytes. |
| `settings.web.maxChars` | whole number, 500 to 500000 | `20000` | Most characters of a page given to the model in one call. The rest is fetched with offset. |
| `settings.web.timeoutSeconds` | whole number, 1 to 300 | `30` | Give up on a page after this long, redirects included. |
| `settings.web.userAgent` | text | `"personal-assistant/0.2 (web_fetch)"` | How web_fetch names itself to web servers. |
| `settings.web.keepMinutes` | whole number, 0 to 1440 | `5` | How long a page that was read is kept, so the next part of a long page comes from memory instead of being fetched again. 0 fetches every part afresh. |
| `settings.web.keepPages` | whole number, 1 to 200 | `8` | How many pages are kept that way at once, for all homes in this process together. The oldest goes first. |

`settings.agents`: Coding agents the assistant can hand a coding task to, by name, and how they run. None is set up until you add one (docs/agents.md has ready examples).

`settings.browser`: The browser the assistant drives (Playwright). Its tools appear once Playwright is installed.

`settings.calendar`: Your calendars, read by CalDAV or an ICS address: what the assistant sees of your days, the free time it finds, the events it can add, move and cancel, and the briefs before meetings. docs/calendar.md.

`settings.calendar.meetingPrep`: The brief before a meeting. Name only the keys you change.

`settings.chief`: The chief of staff: a plan for each day, inbox triage, a weekly review and a note for tomorrow. Each part has its own switch and time.

`settings.redact`: Removing secrets from tool results before the model sees them.

`settings.onboarding`: The onboarding: the first-run questions in the dashboard's Welcome and in "setup". docs/onboarding.md.

`settings.homeAssistant`: Home Assistant: read the states of your home and call its services. docs/connections.md.

`settings.crew`: Crews: several worker turns on one big step at once, started with crew_run (docs/missions.md).

`settings.did`: What the Now view shows under "What it did": how far back it reaches.

`settings.exam`: The exam: caps for runs with a real model.

`settings.handoff`: Passing a request to another person in the household, through their own assistant. Off until enabled. docs/household.md explains it.

`settings.host`: Real work on this machine: long-running processes, repository workspaces, services, deploys, tunnels, and the journal of host changes (docs/host.md).

`settings.life`: The life model: the people, projects, places, preferences and promises the assistant keeps track of for you, how it learns them, and how much of it each turn sees.

`settings.mail`: Sending mail as you, over your own mail provider's SMTP server. Left without a host, the assistant has no way to send mail.

`settings.recall`: How the assistant's notes are indexed, searched and recalled. Whether recall happens before each turn, and how many pieces, are memory.recall and memory.recallMax.

`settings.missions`: Missions: goals it pursues over days, one step at a time (docs/missions.md).

`settings.style`: How the assistant writes to you: language, length, tone, formatting. The words behind each choice are in prompts/style.md. A setting on its default adds nothing to what the model is told.

`settings.prepared`: Prepared work ("Ready for you"): drafts and found documents the assistant gets ready before you ask. An item is carried out when you say "do it", or by itself for the kinds you allow with act "auto".

`settings.self`: Self-editing: the assistant changes its own prompts, presets, skills and extensions, and hands changes to its own code to a worker, tested before they are offered or merged. Every change is recorded with undo.

`settings.sources`: Defaults for every source. The sources themselves are under "sources", and each may set its own timeoutSeconds, maxWakesPerDay and maxItems.

`settings.tuning`: Tuning: the assistant changes its own setup from what it notices about how you use it. Each change is recorded, you are told in one line, and Undo puts it back. Set "apply" to "ask" to approve each one first.

`settings.history`: How the history of the memory files is kept. Whether it is kept at all is memory.history.

`settings.voice`: Turning voice notes into text. Off until a provider is chosen. docs/voice.md has a full example of each.

`settings.web`: What web_fetch may reach, and its limits.
