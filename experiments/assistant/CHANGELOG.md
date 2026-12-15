# What changed

Newest first. Each version is one round of work. Nothing here has run with a real model yet: see "Where it stands" in [README.md](README.md).

## 0.4.0

This round made every part of it something you can change, so that one assistant can be a very different one for each person: chosen as a whole character, stacked with small changes, switched for a while, and told how to talk. [docs/personalising.md](docs/personalising.md) goes through it as one idea.

**A different assistant per person**

- **Presets.** A preset is a folder of settings, rules, prompt files, a character (`SOUL.md`), reworded sentences and skills that reshapes the assistant in one step. Twelve ship with it: the whole characters `quiet`, `chief-of-staff`, `autopilot`, `builder`, `researcher`, `coach`, `family` and `locked-down`, and the small ones `short-answers`, `thorough-answers`, `everyday-modes` and `lang-es` (Spanish, the worked example of a language). Name several and each lies over the one before; what you set yourself lies over all of them, and a preset's rules are added to yours, never put in their place. Your own go in the home's `presets/` folder. `assistant preset` lists, shows, uses, adds, removes, checks, makes and saves them, and `assistant preset diff` says how this home differs from a fresh one and where each difference comes from. See [docs/presets.md](docs/presets.md).
- **Modes.** A way of behaving switched on for a while (`focus`, `holiday`, `night`, or your own under `modes`), by you or by the clock. While it is on, its settings and presets lie over your own; it is kept across a restart. `/mode focus 2h` in chat, `assistant mode focus 2h` in a terminal. See [docs/modes.md](docs/modes.md).
- **Style.** How it writes to you, as settings: the language, the length, the tone, formatting, emoji, how much it explains, and words of your own; a channel or a lane can have its own. What each choice means is a block in `prompts/style.md`. See [docs/style.md](docs/style.md).
- **Words.** Every sentence its own code says (card titles, buttons, notices, the answers to chat commands) has a key and can be reworded in the home's `words.json` or a preset's. `assistant words` lists, sets, resets, checks, exports and imports them. See [docs/words.md](docs/words.md).
- **Proposals.** It can propose changes to its own settings and words, from what you keep correcting, as a card with the change before and after and the reason. Nothing changes until you say yes, and every change is kept in a log and can be undone. `/tune` in chat asks a few questions and ends in changes you can apply; `/changes` shows what changed and by whom. See [docs/tuning.md](docs/tuning.md).
- **A different character for each person in a household.** `assistant household add <name> --preset <names>` gives each person's assistant its own presets, and `household list` shows them.
- **More behaviour is a setting.** A digest of everything it tells you unasked at set times (`notify.digest.at`), which kinds of message each channel gets (`channels.<name>.gets`), lanes as ways of working with their own tools, prompt sections, initiative, system prompt and time limit, what an initiative level may not even be offered (`initiativeLevels`), when an unanswered idea is withdrawn, how much of the recent conversation a new one is shown, and many limits that were numbers in the code. The parts did the same: [docs/map.md](docs/map.md) names each place, and [docs/configuration.md](docs/configuration.md) lists every setting.

**Setting it up and finding your way**

- `setup` first asks what kind of assistant you want, listing the installed presets with a line each, and says what the one you chose changes. `--preset` answers it without the question, on `setup`, `init` and `household add`. A preset that is not installed is refused with the list of the ones that are, and the choice is checked with the real settings check before anything is written.
- `doctor` names a preset that is missing or broken, a mode whose presets are, a preset of yours that stands in for a built-in one, lines in `words.json` that will not be used, and prompt files in the home that hide a preset's, each with one next step.
- `status` shows the presets in use and the modes that are on. `prompt` says for every prompt file whether it comes from the home, a preset or the built-in ones. `config get` names the preset a value comes from.
- `mode` lists the modes, switches one on for a while or off, and `mode off` ends them all.
- The dashboard has a new view, **Make it yours**, with a tab each for the character, modes, how it talks, words, proposals and everything that differs from a fresh assistant. The modes that are on are shown in the top bar of every view. See [docs/dashboard.md](docs/dashboard.md).
- The exam can run as a character (`exam run --preset quiet`), side by side for several presets, and scenarios can expect different behaviour per preset. See [docs/exam.md](docs/exam.md).

**Pages**

- New: [making it yours](docs/personalising.md), with the table of what wins over what, and pages for [presets](docs/presets.md), [modes](docs/modes.md), [style](docs/style.md), [words](docs/words.md) and [proposals](docs/tuning.md).
- [map.md](docs/map.md) has rows for every new thing to change, and its generated half lists the built-in presets and the services parts offer each other. [extending.md](docs/extending.md) shows how an extension registers sentences, ships a preset, offers and uses services, and adds a signal for proposals.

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
