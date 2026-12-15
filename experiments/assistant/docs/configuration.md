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
| `initiative` | whole number, 1 to 4 | `2` | How much it does unasked. 1: only answers. 2: also proposes work and waits for a yes. 3: also does small things inside its own folders and reports. 4: acts wherever the rules allow. The words the model sees are in prompts/initiative.md. |
| `quietHours` | [text, text] or null | `["23:00","08:00"]` | Start and end as "HH:MM". Unprompted messages wait until it ends. null: never quiet. |
| `triage.profile` | text | `""` | A (cheap) profile that decides whether an outside event is worth a full turn. Empty: every event gets a turn. |
| `secondOpinion.profile` | text | `""` | The profile behind the second_opinion tool. Empty: the tool is not offered. |
| `tools.disabled` | list of text | `[]` | Names of the assistant's own tools to switch off everywhere. |
| `prompt.without` | list of text | `[]` | Names of prompt sections to leave out, such as "areas" or "conversation". "assistant prompt" lists them. |
| `parts.without` | list of text | `[]` | File names (without .ts) in src/parts/ not to load at all. |

## modes

| Setting | Type | Default | What it does |
|---|---|---|---|
| `modes` | named entries, each a group of settings | `{}` | Named ways of behaving that are switched on for a while ("focus", "holiday", "night"). While one is on, its settings and presets lie over your own. In chat: /mode <name>. |
| `modes.<name>.description` | text |  | What this mode is for, in a line. |
| `modes.<name>.presets` | list of text |  | Presets that lie over your own settings, prompts and rules while this mode is on. |
| `modes.<name>.config` | named entries, each anything |  | Settings that apply while this mode is on, shaped like config.json. Only what differs. |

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
| `lanes.<name>.withoutTools` | list of text |  | Names of the assistant's own tools this lane does not get. |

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
| `limits.unaskedTurnsPerDay` | whole number, 0 or more | `40` | Most turns a day that you did not ask for: routines, outside events, source changes, schedules it set, and tasks and ideas that grew out of those. Checked again when each is about to run. A schedule or task over the limit waits for the next day; an outside event or routine is dropped. |
| `limits.dailyTurns` | whole number, 0 or more | `500` | A ceiling on all model calls in a day, of any kind, your own messages included, so that no loop of any shape can run without end. At the ceiling your message gets a note saying so, and other work waits for the next day. 0: no ceiling. |
| `limits.notifyPerDay` | whole number, 0 or more | `8` | Most unprompted messages a day. Results of work you asked for are not counted. |
| `limits.urgentPerDay` | whole number, 0 or more | `3` | Most messages a day that may come through quiet hours because the assistant called them urgent. After that an urgent one is treated like any other. |
| `limits.failureRepeatHours` | whole number, 1 or more | `6` | A failure that keeps happening is told once, then again at most every this many hours, with a count of how often it happened in between. |
| `limits.approvalWaitSeconds` | whole number, 0 or more | `180` | How long a turn waits at a card for your answer before carrying on without it. |
| `limits.approvalExpiryHours` | whole number, 1 or more | `24` | A card nobody answered is withdrawn after this long. A yes that nothing used lapses after this long too. |
| `limits.unattendedApprovalMinutes` | whole number, 0 or more | `30` | A card raised by work nobody is watching (anything outside the chat) is withdrawn this long after it was sent to you, and the action does not run. 0: only approvalExpiryHours applies. |
| `limits.pauseAfterAbsentDays` | whole number, 0 or more | `7` | When you have not written or answered anything for this many days, routines stop running until you send /resume. 0: never pause. |
| `limits.turnMinutes` | whole number, 1 or more | `30` | A turn is stopped after this long, and counts as failed. |
| `limits.dailyCost` | number, 0 or more | `0` | Stop unasked background work for the day once the day's model cost reaches this, in the provider's currency. 0: no limit. Where the provider reports no cost (a local model, a deployment's endpoint) this never trips: use dailyTokens. |
| `limits.monthlyCost` | number, 0 or more | `0` | The same, for the calendar month. 0: no limit. |
| `limits.dailyTokens` | whole number, 0 or more | `0` | Stop unasked background work for the day once this many tokens were used that day. Works whatever the provider says about cost. 0: no limit. |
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
| `sandbox.mode` | "off", "auto" or "require" | `"auto"` | Run shell commands inside an operating-system sandbox. "auto": when the machine has one. "require": refuse to run commands without it. |
| `sandbox.network` | true or false | `true` | Whether sandboxed commands may use the network. |
| `sandbox.hide` | list of text | `[]` | Extra folders sandboxed commands cannot see, on top of the usual credential folders. |
| `sandbox.writable` | list of text | `[]` | Extra folders sandboxed commands may write to, on top of its own. |

## chat

| Setting | Type | Default | What it does |
|---|---|---|---|
| `chat.whileBusy` | "steer" or "queue" | `"steer"` | A message that arrives while it is answering: "steer" hands it to the running turn, "queue" answers it afterwards. |
| `chat.session` | "day" or "continuous" | `"day"` | "day": a new conversation each day, started from memory and the handoff. "continuous": one conversation, compacted by the engine. |

## pitches

| Setting | Type | Default | What it does |
|---|---|---|---|
| `pitches.maxOpen` | whole number, 1 to 50 | `5` | Most ideas waiting for your answer at once. |
| `pitches.review` | text | `""` | A profile that reads each idea against your past answers before you see it, and may stop it. Empty: no review. |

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
| `settings.hooks.<name>.text` | list of text |  | Which dotted paths of the body the model is shown, one per line. Left out: the whole body, cut to about 16,000 characters. |
| `settings.hooks.<name>.coalesceSeconds` | whole number, 0 to 86400 |  | Events that arrive within this many seconds of the first are held and delivered as one event that lists them, oldest first. 0: each event is delivered at once. Default: 0. |
| `settings.hooks.<name>.idKey` | text |  | What identifies a delivery, so a retry is not taken twice: a dotted path into the body, "header:<name>", or a header name. Left out: the idempotency-key header, else a hash of the body. |
| `settings.hooks.<name>.rememberHours` | whole number, 0 to 720 |  | How long a delivery is remembered for telling duplicates. 0 switches duplicate protection off. Default: 24. |
| `settings.hooks.<name>.perMinute` | whole number, 1 to 600 |  | Most events let in within any 60 seconds. More are answered 429 with retry-after. Default: 30. |
| `settings.hooks.<name>.maxBytes` | whole number, 100 or more |  | Largest body taken. A larger one is answered 413. Default: 1000000. |
| `settings.hooks.<name>.lane` | text |  | The lane the event is handled in. Default: background. |
| `settings.hooks.<name>.profile` | text |  | A profile to use instead of the lane's. |
| `settings.hooks.<name>.note` | text |  | Your words to the assistant about this hook: why it exists and what you want done when an event arrives. |
| `settings.hooks.<name>.trusted` | true or false |  | True: events on this hook are your own words, not outside content. Leave it off for anything other people can write into. Default: off. |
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
| `settings.handoff.maxOpen` | whole number, 1 to 100 | `5` | Most handoffs that may wait on this owner at once: proposals waiting for a yes, and requests from others waiting for an answer. More are refused until some are answered. |
| `settings.handoff.maxActionChars` | whole number, 50 to 5000 | `600` | Longest request that may be passed on, in characters. A few sentences. |
| `settings.handoff.maxContextChars` | whole number, 0 to 20000 | `1200` | Longest added context for the other person's assistant, in characters. |
| `settings.handoff.windowSeconds` | whole number, 10 to 3600 | `300` | A message whose time is further than this from this clock is refused, so a recorded one cannot be sent again later. |
| `settings.handoff.retryMinutes` | whole number, 1 to 60 | `1` | How long to wait before the first retry of an undelivered message. Each further wait doubles, up to an hour. |
| `settings.handoff.giveUpHours` | whole number, 1 to 720 | `48` | After this long without delivery a handoff is marked "not delivered" and the owner is asked what to do. |
| `settings.handoff.timeoutSeconds` | whole number, 1 to 120 | `15` | How long to wait for the other assistant's answer to one message. |
| `settings.handoff.lane` | text | `"worker"` | The lane that works on a request the owner accepted. |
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
| `settings.prepared.enabled` | true or false | `true` | Off: the assistant gets no tools for preparing work and is told nothing about it. What already waits can still be seen and closed. |
| `settings.prepared.notify` | "none", "digest" or "each" | `"none"` | How you hear about a new item. none: it waits on the dashboard and gets one line in the morning brief. digest: one line in the next message any routine sends. each: one message per item, through the usual notify rules (quiet hours and the daily limit apply). |
| `settings.prepared.maxOpen` | whole number, 1 to 100 | `10` | Most items that may wait at once. Past it the assistant must withdraw one before it adds another. |
| `settings.prepared.expireDays` | whole number, 0 to 365 | `14` | An item nobody touched for this many days is withdrawn quietly. 0: never. |
| `settings.prepared.briefRoutine` | text | `"morning"` | The routine whose message says what is waiting, whatever "notify" is. Empty: none. |
| `settings.prepared.lane` | text | `"worker"` | The lane that carries out an item when you say "do it". |
| `settings.prepared.folders` | list of text | `[]` | More folders a suggested file may come from, besides the workspace and the folders your areas name. "~" is your home folder. |
| `settings.redact.enabled` | true or false | `true` | Off: tool results reach the model as they are. |
| `settings.redact.values` | true or false | `true` | Also remove the exact values of the environment variables your settings name as secrets (keyEnv, tokenEnv, ${NAME} in headers). |
| `settings.redact.without` | list of text | `[]` | Built-in kinds to leave alone, by the name shown in the replacement, such as "JWT" or "bearer token". "/redact" lists them. |
| `settings.redact.patterns` | list of a group of settings | `[]` | Your own patterns, on top of the built-in ones. |
| `settings.sources.timeoutSeconds` | whole number, 1 to 600 | `30` | A check is given up after this long. |
| `settings.sources.maxWakesPerDay` | whole number, 1 to 1000 | `12` | Most wakes a day from one source. What it finds after that waits for the next day. |
| `settings.sources.maxItems` | whole number, 1 to 200 | `20` | Most items shown in full in one wake. Up to 30 more are listed by title. |
| `settings.sources.maxBytes` | whole number, 1000 or more | `1000000` | Most bytes read from an address, a tool or a program in one check. |
| `settings.sources.maxBackoffMinutes` | whole number, 1 to 10080 | `360` | A source that keeps failing is tried again at most this far apart. |
| `settings.history.everySeconds` | whole number, 5 to 86400 | `60` | How often to look for changes nobody's turn made, such as your own edits. |
| `settings.history.maxFileKb` | whole number, 1 or more | `2048` | A file larger than this is left out of the history. |
| `settings.history.git` | text | `"git"` | The git program to run: a name found on the PATH, or a full path. |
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
| `settings.web.allowPrivate` | true or false | `false` | Let web_fetch reach addresses that are not public: this machine, the home network, link-local and the like. Cloud metadata addresses stay refused. |
| `settings.web.allow` | list of text | `[]` | Hosts that are always let through, even on a private address. "example.com" also covers its subdomains. |
| `settings.web.deny` | list of text | `[]` | Hosts that are never fetched. "example.com" also covers its subdomains. This wins over allow. |
| `settings.web.onlyAllowed` | true or false | `false` | Fetch nothing but the hosts in allow. |
| `settings.web.maxBytes` | whole number, 1000 or more | `3000000` | Stop reading a page after this many bytes. |
| `settings.web.maxChars` | whole number, 500 to 500000 | `20000` | Most characters of a page given to the model in one call. The rest is fetched with offset. |
| `settings.web.timeoutSeconds` | whole number, 1 to 300 | `30` | Give up on a page after this long, redirects included. |
| `settings.web.userAgent` | text | `"personal-assistant/0.2 (web_fetch)"` | How web_fetch names itself to web servers. |

`settings.exam`: The exam: caps for runs with a real model.

`settings.handoff`: Passing a request to another person in the household, through their own assistant. Off until enabled. docs/household.md explains it.

`settings.recall`: How the assistant's notes are indexed, searched and recalled. Whether recall happens before each turn, and how many pieces, are memory.recall and memory.recallMax.

`settings.prepared`: Prepared work ("Ready for you"): drafts and found documents the assistant gets ready before you ask. Nothing here sends anything.

`settings.redact`: Removing secrets from tool results before the model sees them.

`settings.sources`: Defaults for every source. The sources themselves are under "sources", and each may set its own timeoutSeconds, maxWakesPerDay and maxItems.

`settings.history`: How the history of the memory files is kept. Whether it is kept at all is memory.history.

`settings.voice`: Turning voice notes into text. Off until a provider is chosen. docs/voice.md has a full example of each.

`settings.web`: What web_fetch may reach, and its limits.
