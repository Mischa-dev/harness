# What changed

Newest first. Each version is one round of work. Nothing here has run with a real model yet: see "Where it stands" in [README.md](README.md).

## 0.3.0

This round made it something a new person can set up and understand, and added the parts that let it work ahead of you.

**New things it can do**

- **Prepared work.** When something comes in that you will have to deal with, it can get a draft, a found document or an action ready and keep it under "Ready for you". Your own edits are never written over, and an item is withdrawn once the matter is handled. See [docs/prepared.md](docs/prepared.md).
- **Webhooks.** A service outside (a code host, a build server, a doorbell) can tell it that something happened with `POST /hook/<name>`. Each hook has its own token or signing secret, filters, and protection against duplicates and bursts. See [docs/hooks.md](docs/hooks.md).
- **Mail as a source.** It can watch a mailbox, read-only, and wake when a message passes your filters. See [docs/mail.md](docs/mail.md).
- **Voice notes.** A voice message is turned into text by a program on your machine or a service you name, and handled like a typed one. See [docs/voice.md](docs/voice.md).
- **A household.** Several people on one machine each get an assistant and a home of their own, kept apart. One person's assistant can pass a request to another's, after both people say yes. See [docs/household.md](docs/household.md).
- **Cards from parts.** Prepared work and handoffs put their own cards in front of you, with their own buttons, on the dashboard, in Telegram and in the terminal.

**Setting it up and finding your way**

- `doctor` now says `ok`, `warning` or `problem` on every line, ends with the one most useful next step, and exits with an error when something will not work. A model that is not chosen, not known, or has no login is no longer reported as fine.
- `setup` checks the model you name and says so when it cannot be used yet.
- `models` groups by provider, takes part of a name as a filter, shows which models can be used with your logins, and marks the ones your settings use.
- `map` and [docs/map.md](docs/map.md): one place that says where to change anything.
- `prompt --routine <name>` prints exactly what a routine would be told, without the assistant running. `routine` lists the routines from the settings, running or not.
- `config set` suggests the nearest setting for a typo, says plainly when a list or a group is needed and shows the line that works, and gives a whole example when a required piece is missing.
- Every hint that tells you what to type next keeps the `--home` you gave.
- `cards press` answers a card from a part. `chat` with piped input sends every line as a message and only lists the cards that wait.
- `rules allow` tells you when the new rule changes nothing because another rule still asks. `policy.json` keeps only what differs from the defaults.
- `usage` leads with the total, then one line per day and one per lane and model.
- `doctor` loads your extensions without starting anything and lists what each one adds, or the file and line where it fails. An extension can now add a terminal command of its own.
- A second home is told to give its background service its own name.

**Pages**

- A new README, written from what is real, with a quick start that was run.
- New pages: [where to change what](docs/map.md), [every setting](docs/configuration.md) (generated, and checked by a test), [how it works](docs/architecture.md), [adding code of your own](docs/extending.md) with an example for every plug point, and [the words used](docs/glossary.md).
- Examples in the pages are checked: settings examples pass the settings check, and extension examples are loaded by a test.

**Under the surface**

- Work that a crash cuts off is tried again, and given up on after the third time.
- More limits you can set: tokens a day and a month, turns a day, and a pause when you have been away.
- The exam can be run with the initiative machinery switched off to compare against, can replay a file of events to count what would have reached you, and can prove that its checks catch a wrong answer. See [docs/exam.md](docs/exam.md).

## 0.2.0

This round added most of what surrounds the core.

- **Safety.** A sandbox for shell commands, and redaction of secrets from tool results before the model sees them. See [docs/security.md](docs/security.md).
- **Memory.** Recall searches its notes and past conversations before a turn and on request. Every change to its memory files, prompts and settings is recorded and can be undone. See [docs/memory.md](docs/memory.md).
- **Sources.** It watches a web page, a feed, a file, the output of a program or a tool of a connected server, and wakes when there is something new. See [docs/sources.md](docs/sources.md).
- **The web.** Tools to read a page and to search, with rules about what may be fetched. See [docs/web.md](docs/web.md).
- **Channels.** Push notifications, a webhook of your own, Discord, Slack and desktop notifications, beside Telegram. See [docs/channels.md](docs/channels.md).
- **The exam.** Scenarios that put it in a situation and check what it did, so a change can be judged by more than a feeling.
- **The command line.** Setup, settings, rules, keys, the background service, a client for the running assistant, backup and restore. See [docs/cli.md](docs/cli.md).
- **A new dashboard**, with a view for each of the above. See [docs/dashboard.md](docs/dashboard.md).

## 0.1.0

The first build.

- An always-on assistant on the Pi model loop: a queue of events, lanes for chat, background work and delegated tasks.
- Memory as plain files it edits itself, a handoff note from each evening's reflection, and a searchable conversation.
- Open loops, so nothing promised is dropped. Schedules it sets for itself. Routines: a heartbeat, a morning brief, a sweep for work nobody asked for, a reflection.
- Ideas it proposes on a card, and your answers kept as taste.
- Initiative from 1 to 4, in one setting.
- Rules in code: every tool call is judged before it runs, an approval is for one exact action, and outside content makes the rest of the turn ask.
- Quiet hours and daily caps on messages and unasked work.
- A dashboard and Telegram.
- Every part registered through one registry, so any of them can be replaced or left out, and settings that are checked before they are used.
