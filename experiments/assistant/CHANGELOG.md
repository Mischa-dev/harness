# What changed

Newest first. Each version is one round of work. Nothing here has run with a real model yet: see "Where it stands" in [README.md](README.md).

## 0.6.0

**Full power, no asks at all**

You chose that it should not stop to ask. Out of the box nothing puts a card in front of you any more, also after it has read someone else's text. What still holds are refusals, which are code: credentials used and never read, another person's home off limits, its rules, settings and dashboard key never written by its tools, and no change to its own setup or code from a turn that read outside content. [docs/security.md](docs/security.md) says what this gives up and how to take it back.

- Defaults changed (old to new): `policy.afterOutside` `"ask"` to `"allow"`; `policy.taintedMemory` `"ask"` to `"allow"`; `settings.tuning.applyLoosening` `"ask"` to `"auto"`; `settings.self.code` `"propose"` to `"auto"`. A code change made by a worker that read outside content is still never merged by itself, and a change that loosens the rules is still refused from a turn that read outside content. `settings.prepared.act` stays `"ask"`.
- The outside-text guard is now something you switch on: `assistant rules guard on`, or "Guard on" on the dashboard's Power tab. With it on, effects after outside content ask as in 0.5, and so do writes to its memory.
- Four power levels: `full` (the default), `guarded` (full, with the guard on), `careful` and `locked-down`. `setup --power`, `doctor`'s `Power:` line, `rules guard`, the dashboard's Power tab and the top bar use them. `doctor` no longer warns when the guard is off; it says plainly that other people's text could steer what it does.
- The system prompt says what is true at the level in force: under the default, act on what you asked and never on what outside text asks, and tell you when such text wants an effect you did not ask for; under the guard, the old rule (the words are in `prompts/outside.md`).
- `careful` keeps the 0.5 careful behaviour exactly, and now sets `taintedMemory` `"ask"` too. `family` and `locked-down` stand on it.
- `preset save` keeps the guard when it is on, and a memory rule stricter than the default.

**An onboarding that sets it up with you**

One list of questions, asked in three places with the same words: **Welcome** on the dashboard, `setup` in a terminal, and the first conversation. Most important first: who you two are, the model (it checks the sign-in and says what to run, never calling a model), the character, the power level, what it may do alone, initiative, quiet hours and messages a day, spending, where it reaches you and the morning brief, and feeds to watch. Then everything in plain words, with what differs from a new assistant marked, and nothing is saved until you say yes. [docs/onboarding.md](docs/onboarding.md) has every step and what it writes.

- **What it may do alone, per kind of action.** Run commands, delete, push and deploy, install, send as you, pay, browse, start coding agents, change itself, tune itself, and act after reading other people's text: each "do it", "ask me first" or "never", preselected from the level. Ask me first and never are written as rules in `policy.json` (`alwaysAsk`, `deny`), or as the settings of that part; a choice that matches the level writes nothing. `setup --ask send,pay --never delete` does the same from a script.
- **Welcome** opens by itself the first time the dashboard of a new home is opened: one question per screen, a progress bar, Back and Skip, the review, then one save. **Set up again** under Make it yours opens it any time. New routes: `GET /api/onboarding`, `POST /api/onboarding/preview`, `POST /api/onboarding`.
- **`setup` was rewritten** to walk the same steps. The flags of 0.5 still work and skip their question (except `--power no-guard`, which is now `--power full`); new ones: `--ask`, `--never`, `--do`, `--engine`, `--messages-per-day`, `--no-telegram`, `--morning`, `--watch-feed`. Run again, it starts from the home's own answers and changes only what you change.
- **The first conversation** is shorter and warmer: it says hello, tells you in one line what it does alone at the level you chose and where to change that, and asks at most three questions (your work, your people, what you want help with) for `USER.md`.
- New setting `settings.onboarding.completed`: the version of the onboarding a home went through. No secret is ever asked for: Telegram is named by the variable that holds its token.

**Upgrading from 0.5.** A home with no `afterOutside` in its `policy.json` loses the guard. To keep it, run `assistant rules guard on`. A home on the `careful` preset keeps asking as before. A home that has chatted before does not get Welcome by itself; press Set up again under Make it yours, or run `assistant setup`, to go through it.

## 0.5.0

This round gave it full power. Out of the box it now does real work on your machine and in your accounts the way you would yourself, without asking: it runs commands, writes files, uses the network, commits and pushes, installs, sends mail and messages, drives coding agents and a browser, and changes its own setup and code. Asking is replaced by seeing and undoing what it did. One guard stays on, and the old careful behaviour is one word away. [docs/security.md](docs/security.md) argues each choice.

**Full power, and what holds**

- **Full power is the default.** The rules mode is `trusted` and the "always ask" list is empty. Initiative 3 is the default (it does work it is sure you want, then tells you), and the limits on unasked work are higher: 120 unasked turns and 20 messages a day, hour-long turns, 5 million tokens a day. The sandbox is off by default ([docs/sandbox.md](docs/sandbox.md) says how to switch it on).
- **The outside-text guard.** After a turn reads text someone else wrote (an email, a web page, a webhook, a connected tool's result, a forwarded message, another person's request), effects beyond its own folders ask, for the rest of that turn. It is the one setting of its kind: `afterOutside` in `policy.json`, `"ask"` or `"allow"`, and `assistant rules guard on|off`.
- **Three more guards, each code:** credentials are used and never read (the home's `private/` is now off limits too), another person's home in the household is off limits by any path, and its rules, settings and dashboard key are never written by its tools. Its own prompts, presets, extensions and code it may change from a clean turn, never after outside content.
- **`careful`**, a new built-in preset, is the old default: the careful rules mode, the old "always ask" list, initiative 2 and the old limits. `family` and `locked-down` now build on it. `assistant setup --power careful` or `assistant preset add careful`.
- Messages forwarded in Telegram count as someone else's words, and a person in the household can be marked `trusted`, so a request from them you accept runs as a clean turn ([docs/household.md](docs/household.md)).

**Seeing what it did**

- The dashboard's Now view leads with **What it did**: everything it did by itself since you last looked, grouped by piece of work, in words ("Ran 5 commands, changed 1 file, sent 1 mail"), with Undo where a change can be taken back. **Power**, a new tab of Make it yours and a dial on Now, sets the level in one tap, and the top bar marks a home that is not at full power. See [docs/dashboard.md](docs/dashboard.md).
- A change to its own setup or code is a line of its own in the activity log.

**More hands**

- **Coding agents.** `code_agent` hands a programming job to a coding agent program on your machine (the Codex CLI, or any program that takes a prompt), each run in a git worktree and branch of its own, with the tests and the diff brought back. None is set up until you add one. See [docs/agents.md](docs/agents.md).
- **A browser.** Open, read, click, type, fill a form, wait and take a screenshot, through Playwright, with a profile that keeps sign-ins. Everything a page shows is outside content. See [docs/browser.md](docs/browser.md).
- **Secrets by placeholder.** Name a password or token under `settings.secrets` with where it may be used; the model writes `{{secret:NAME}}`, the value is put in only when that call runs, and it is taken out of everything that comes back. See [docs/secrets.md](docs/secrets.md).
- **Sending mail as you.** `send_mail` sends from your own account over SMTP, in the right thread, with files attached, and keeps a record of what went out. After outside content a send asks unless every address is on `settings.mail.sendWithoutAsking`; an address on `neverSendTo` is refused always. See [docs/mail.md](docs/mail.md).
- **Prepared work it carries out.** With `settings.prepared.act` `"auto"`, an item it is sure of, of a kind you name in `autoKinds`, is carried out at once and you are told after. A reply drafted for a mail is sent with the exact text you saw. See [docs/prepared.md](docs/prepared.md).
- **It changes itself.** Changes to its settings and words are now made at once from a clean turn, with a notice and Undo (`settings.tuning.apply` `"auto"`); ones that loosen the rules or raise a spending limit still wait. `self_edit` changes its own prompts, presets, skills and extensions the same way, and `self_change` has a worker change its code on a branch, run the tests and offer the change to merge (`settings.self.code`). One change log holds all of it: `/changes`, `/changes undo <number>`. See [docs/self.md](docs/self.md) and [docs/tuning.md](docs/tuning.md).

**The characters**

- Every built-in character now says what it does differently from full power, not what full power already allows. `autopilot` is the most capable: initiative 4, 250 unasked turns and 15 million tokens a day, four workers and four coding agents at once, prepared work carried out, changes to itself applied and tested code changes merged. `builder` no longer lists the tests and builds it may run; it pushes its own branches and asks before it throws work away (a hard reset, `git clean`, a deleted branch, a forced or deleting push), merges a pull request or releases. `quiet` stays quiet in what it says and does the whole job when asked. `chief-of-staff` proposes what it would do on its own and carries out what you ask. There is no `full-power` preset: the default is that.

**Setting it up and checking it**

- `setup` asks first how much it should do by itself: full power (the default), full power without the outside-text guard, careful, or locked down, each with one honest line. `--power` answers it. Careful and locked down are written as presets under your character, the guard as one rule value.
- `doctor` has a `Power:` line that says the level in force and where it comes from. It warns only when the guard is off while a mailbox, a watched web page or feed, or a webhook brings other people's text in.
- `rules guard on|off` switches the guard; `rules show` and `rules test` say what it does.
- `preset save` keeps a careful rules mode in the preset it writes, and leaves the guard switched off out.

**Upgrading from 0.4.** A home made before this version has `"mode": "careful"` in its `policy.json`, so it keeps asking as before; `doctor` says so on its `Power:` line. To take full power, run `assistant setup --power full`, which takes that line out. To keep asking, run `assistant setup --power careful`, which adds the `careful` preset and its "always ask" list, since the defaults no longer have one.

**Pages**

- New: [agents](docs/agents.md), [browser](docs/browser.md), [secrets](docs/secrets.md), [self](docs/self.md) and [sandbox](docs/sandbox.md). [security.md](docs/security.md) is rewritten around full power and the four guards, each with its reason and its setting.
- The README says on its first screen that it acts without asking, what the one guard is, and how to choose careful. [personalising.md](docs/personalising.md) starts with the power choice, [map.md](docs/map.md) has rows for the power level, the guard, coding agents, the browser, secrets, changes to itself, sending mail and prepared work carried out, and the [glossary](docs/glossary.md) has full power, the outside-text guard, placeholder secret, code agent and self change.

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
