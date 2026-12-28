# What people want, and who gives it to them

<!-- Written by parity/make.py from parity/matrix.json. Change those, not this. -->

145 things that people want from an agent, in their words, and what Blood and 11 others do about each. Each address, quote, setup step and test is in [matrix.json](../parity/matrix.json), and `python3 parity/make.py --show ROW` prints one row. What a person who comes from Hermes would miss first is in [notes.md](../parity/notes.md).

## How to read it

| | For Blood | For the others |
|---|---|---|
| ● verified end-to-end | a test goes through the built program, with a pretend model | somebody here ran it and saw it |
| ○ implemented but unverified | it is there, and no test sees the whole of it | their documents or their source say so. Nobody here tried it |
| ◐ fixture-only | tested against a stand-in for the service, and never with the real one | not used |
| ◔ partial | some of it | some of it |
| ◇ possible through existing interfaces | you could write or wire it. That isn't having it | the same |
| ✕ blocked by architecture | it can't be added without changing how things are built | the same |
| – missing | not there | they say no, or their own list doesn't have it |
| ? unknown | nobody looked | nothing was found. The words that were looked for are in the row |
| · inapplicable | makes no sense here | makes no sense for it |

**The two columns aren't equally strict.** For Blood a promise without a test is `○`. For the others `○` is as good as we can say without running them, and most of it is probably true. So count what is missing, and not the dots. A dash was easier to find for us, because we know where to look.

Only what the makers of a program offer themselves was counted, with what they need for it. Their plugins by others are many, and weren't tried.

## Who was looked at

| | Version | Released | From | License | Checked |
|---|---|---|---|---|---|
| **Blood** | 0.1.0 at `claude/blood-phase-2` | | this repository | as this repository | 2026-12-27 |
| Hermes Agent | 1.0.6 | 2026-12-26, its main branch of that day | NousResearch/hermes-agent at `e160d36cb983` | MIT | 2026-12-26 |
| OpenClaw | 2026.12.21 | 2026-12-25 | npm openclaw at `v2026.12.21` | MIT | 2026-12-26 |
| Pi | 1.12.0 | 2026-12-25 | npm @earendil-works/pi-coding-agent | MIT | 2026-12-26 |
| OpenCode | 2.6.7 | 2026-12-22 | anomalyco/opencode at `d31628b0d7cf` | MIT | 2026-12-26 |
| Claude Code | 2.1.358 | 2026-12-24 | https://code.claude.com/docs/en/ | its own terms | 2026-12-26 |
| Codex | 0.180.0 | 2026-12-23 | openai/codex at `rust-v0.180.` | Apache-2.0 | 2026-12-26 |
| Goose | 1.65.0 | 2026-12-24, by its Cargo.toml and not by a release we saw | aaif-goose/goose at `250d77def390` | Apache-2.0 | 2026-12-26 |
| Letta Code | 0.34.122 | 2026-12-25 | letta-ai/letta-code at `46ff75dc84ce` | Apache-2.0 | 2026-12-26 |
| NullClaw | 2026.5.29 | main of 2026-10-05, and nothing since | nullclaw/nullclaw at `5f1cade05c19` | MIT | 2026-12-26 |
| ZeroClaw | 0.9.1 | main of 2026-12-25 | zeroclaw-labs/zeroclaw at `72c6cde54c90` | MIT or Apache-2.0 | 2026-12-26 |
| A minimal loop | 1 | 2026-12-26 | blood/parity/reference.py | as this repository | 2026-12-26 |

- Claude Code: closed: only its public documents were read.
- Codex: open, but its app and cloud are closed.
- Letta Code: open, but its cloud is closed. The older server letta-ai/letta is archived.
- A minimal loop: 40 lines of ours: a model, and three tools to read, write and run.

## How much of it is there

Four ways to set it up. *Minimal* is the program and a model. *Developer* adds a project and Git. *Personal* adds a phone, mail and a calendar. *Complete* is every row.

**Minimal**, 44 rows

| | ● | ○ | ◐ | ◔ | ◇ | ✕ | – | ? | · |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Blood** | 32 | 4 |  | 8 |  |  |  |  |  |
| Hermes Agent | 4 | 32 |  | 7 |  |  |  | 1 |  |
| OpenClaw | 3 | 34 |  | 6 |  |  |  | 1 |  |
| Pi | 1 | 17 |  | 6 | 4 |  | 4 | 9 | 3 |
| OpenCode |  | 27 |  | 3 |  |  |  | 13 | 1 |
| Claude Code |  | 28 |  | 12 |  |  | 1 | 3 |  |
| Codex |  | 20 |  | 8 |  |  |  | 15 | 1 |
| Goose |  | 21 |  | 8 |  |  |  | 14 | 1 |
| Letta Code |  | 27 |  | 7 |  |  |  | 10 |  |
| NullClaw |  | 25 |  | 7 |  |  | 1 | 11 |  |
| ZeroClaw |  | 31 |  | 8 |  |  |  | 5 |  |
| A minimal loop | 5 | 2 |  | 5 | 2 |  | 25 |  | 5 |

**Developer**, 57 rows

| | ● | ○ | ◐ | ◔ | ◇ | ✕ | – | ? | · |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Blood** | 40 |  | 4 | 9 | 1 |  | 3 |  |  |
| Hermes Agent | 3 | 43 |  | 8 | 1 |  | 1 | 1 |  |
| OpenClaw | 4 | 44 |  | 7 | 1 |  |  | 1 |  |
| Pi | 1 | 25 |  | 11 | 8 |  | 4 | 8 |  |
| OpenCode |  | 33 |  | 10 | 4 |  | 1 | 9 |  |
| Claude Code |  | 45 |  | 8 | 2 |  | 1 | 1 |  |
| Codex |  | 29 |  | 8 | 5 |  |  | 15 |  |
| Goose |  | 27 |  | 14 | 4 |  |  | 12 |  |
| Letta Code |  | 35 |  | 8 | 1 |  | 1 | 12 |  |
| NullClaw |  | 24 |  | 8 | 1 |  | 1 | 23 |  |
| ZeroClaw |  | 29 |  | 12 |  |  |  | 16 |  |
| A minimal loop | 5 | 1 |  | 6 | 12 |  | 33 |  |  |

**Personal**, 107 rows

| | ● | ○ | ◐ | ◔ | ◇ | ✕ | – | ? | · |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Blood** | 58 | 5 | 15 | 23 | 3 |  | 3 |  |  |
| Hermes Agent | 8 | 89 |  | 9 |  |  |  | 1 |  |
| OpenClaw | 5 | 85 |  | 14 | 2 |  |  | 1 |  |
| Pi | 1 | 31 |  | 14 | 15 |  | 15 | 26 | 5 |
| OpenCode |  | 50 |  | 21 | 6 |  |  | 28 | 2 |
| Claude Code |  | 64 |  | 33 |  |  | 1 | 9 |  |
| Codex |  | 40 |  | 20 | 6 |  |  | 39 | 2 |
| Goose |  | 39 |  | 26 | 9 |  | 1 | 31 | 1 |
| Letta Code |  | 58 |  | 21 | 5 |  |  | 23 |  |
| NullClaw |  | 45 |  | 20 | 5 |  | 1 | 36 |  |
| ZeroClaw |  | 60 |  | 20 | 1 |  |  | 26 |  |
| A minimal loop | 5 | 2 |  | 10 | 8 |  | 73 |  | 9 |

**Complete**, 145 rows

| | ● | ○ | ◐ | ◔ | ◇ | ✕ | – | ? | · |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Blood** | 74 | 6 | 26 | 28 | 5 |  | 6 |  |  |
| Hermes Agent | 8 | 118 |  | 15 | 1 |  | 1 | 2 |  |
| OpenClaw | 5 | 113 |  | 22 | 4 |  |  | 1 |  |
| Pi | 1 | 38 |  | 20 | 25 |  | 21 | 33 | 7 |
| OpenCode |  | 58 |  | 32 | 10 |  | 1 | 40 | 4 |
| Claude Code |  | 84 |  | 42 | 2 |  | 1 | 14 | 2 |
| Codex |  | 49 |  | 27 | 10 |  |  | 54 | 5 |
| Goose |  | 49 |  | 36 | 13 |  | 1 | 44 | 2 |
| Letta Code |  | 73 |  | 31 | 7 |  | 1 | 33 |  |
| NullClaw |  | 58 |  | 31 | 5 |  | 1 | 50 |  |
| ZeroClaw |  | 74 |  | 35 | 1 |  |  | 35 |  |
| A minimal loop | 5 | 2 |  | 11 | 15 |  | 101 |  | 11 |

## What it takes to use ours

What you do before it works, after the harness itself is built. Counted where there is more to do than to type its name. For Hermes it is what its documents say. Where it is empty nobody counted, which isn't the same as nothing.

| | Steps | Needs | Hermes: steps | Hermes: needs |
|---|---:|---|---:|---|
| I write to it on WhatsApp (reach-whatsapp) | 7 | a business account at Meta; a phone number of its own; an address that others can reach; a way to pay; Python |  | a number of its own is advised |
| What my old agent knew, could do and did by the clock comes along (start-import) | 6 |  | 2 |  |
| I write to it on Discord (reach-discord) | 6 | an account at Discord; Python |  | a bot's token |
| I write to it on Telegram, with pictures and files, and it answers there (reach-telegram) | 5 | an account at Telegram | 3 | a bot's token |
| It is in our Slack (reach-slack) | 5 | a workspace where you may add an app; Python |  | an app in the workspace |
| It is in Teams, Google Chat, Feishu or the like (reach-work-chat) | 5 | a Google Workspace account; a Google Cloud project with billing; Python |  |  |
| It reaches me by text message or by phone (reach-sms-call) | 5 | an account at Twilio; money for the number and each message; Python |  |  |
| It clicks and types on a page for me (web-act) | 5 | a Chromium; Python; bubblewrap; some 200 MB of memory while it is used |  | a local Chromium, or an account with a browser service |
| It knows what is in my calendar (office-calendar-read) | 5 | a calendar at Google or Outlook and a client that you register there, or one over CalDAV with a password, or one with an address in the iCal format |  | as for mail |
| Several agents work through one list of tasks, and I see how far they are (team-board) | 5 |  |  |  |
| The first start asks me what it needs and tries it before we talk (start-guided) | 4 | a key of a provider, or a model of your own | 1 |  |
| Each morning I get what matters today (time-briefing) | 4 |  |  |  |
| I write to it on Signal, iMessage or Matrix (reach-signal-imessage-matrix) | 4 | Python; a Matrix server, or signal-cli and a phone number |  | signal-cli; a phone number |
| It has a mail address, and I write to it there (reach-mail) | 4 | Python; a mailbox with IMAP and SMTP |  | a mailbox with a password for apps |
| I give it an address and it reads what is there (web-read) | 4 | curl |  |  |
| It reads my mail and tells me what needs me (office-mail-read) | 4 | a mailbox at Gmail or Outlook and a client that you register there, or one with IMAP and SMTP that takes a password |  | a Google project of your own with OAuth, or a paid gateway |
| I send a voice note, and it understands (media-voice-in) | 4 | a speech engine, or a key |  | faster-whisper on the machine, or a key |
| It answers with a voice note (media-speech-out) | 4 | a speech engine, or a key |  |  |
| It opens a pull request, and takes in what reviewers and CI say (code-pr) | 4 | a key from the host; git |  | an account at GitHub |
| It says "done" only when the checks really passed (code-done-means-tested) | 4 | bubblewrap |  |  |
| I run it in a container (ops-docker) | 4 | Docker with compose |  |  |
| I get it running with one command, without building anything (start-install) | 3 | Linux with glibc 2.34; an archive that somebody built | 2 | internet; bash |
| It comes back by itself after the machine restarts (start-service) | 3 | systemd | 1 |  |
| It writes down how it did something, and does it better the next time (mem-learn-skill) | 3 |  |  |  |
| Another service wakes it when something happens there (reach-webhook) | 3 | a way in from outside |  |  |
| It looks things up on the web and says where it found them (web-search) | 3 | Python |  |  |
| It uses pages where I am signed in, without knowing my password (web-login) | 3 | a Chromium with a window; Python; bubblewrap |  |  |
| It makes a picture for me (media-make-images) | 3 | a key for a service |  | a key or a plan. Video too. |
| It sees mistakes the way my editor does, right after it changed something (code-lsp) | 3 | a language server; Python 3.11; bubblewrap |  |  |
| It hands work to Claude Code or Codex, and brings back what they did (code-cli-workers) | 3 | the other program; a key for a model; bubblewrap |  |  |
| I take a whole ready-made agent from somebody, and it works after I put in my keys (share-install) | 3 |  | 2 |  |
| I back it up, and bring it back on a new machine (share-backup) | 3 |  | 2 |  |
| It works with a model on my own machine, and nothing leaves the house (start-local-model) | 2 | a server that speaks like OpenAI |  |  |
| I talk with it, answer its questions and see its life in a browser (talk-browser) | 2 | a browser | 1 |  |
| I reach it from another computer, safely (talk-remote) | 2 | a server with ssh | 2 |  |
| I give it a goal for weeks, and it keeps going until it is reached (time-goal) | 2 |  |  |  |
| I connect Google, GitHub or Linear by signing in, without making keys (office-connect) | 2 | an account there; curl |  | a paid plan for the gateway |
| It finds, reads and changes files in my project, and runs what I allow (code-edit) | 2 | bubblewrap; util-linux |  |  |
| A server or a long build keeps running while we go on talking (code-long-jobs) | 2 | bubblewrap; Python 3.11 |  |  |
| It shows me a plan first, and touches nothing before I agree (code-plan) | 2 |  |  |  |
| I say which addresses its programs may reach (safe-network-list) | 2 | bubblewrap |  |  |
| It can't spend more than I said, whatever happens (safe-budget) | 2 |  |  |  |
| I connect a server with tools that somebody else made (ext-mcp) | 2 | what the server itself needs |  |  |
| Skills that people wrote for other agents work here (ext-skills) | 2 |  |  |  |
| I look for something ready-made, and take it (ext-catalogue) | 2 |  |  |  |
| I share one skill, and others install it by its address (share-skill) | 2 |  |  |  |
| I see in my own monitoring what it did and how long it took (ops-traces) | 2 |  |  |  |
| I build it into a program of my own (ops-embed) | 2 | a C compiler, or a language that can load a library |  |  |
| I update with one command, and go back if it is worse (start-update-back) | 1 |  | 1 |  |
| I can remove it, and know that nothing is left (start-uninstall) | 1 |  | 1 |  |
| I send a PDF or another file, and it works with it (media-documents-in) | 1 | pdftotext for PDFs; bubblewrap |  |  |
| It keeps its work in Git, with sensible steps (code-commit) | 1 | git |  |  |
| Several work on the same project at once without getting in each other's way (code-worktrees) | 1 | git |  |  |
| The work runs in a container or on another machine, and not on mine (code-elsewhere) | 1 | Docker, or a machine with ssh and Python 3 |  |  |
| A program it runs can't reach my other files or the network, without my doing anything (safe-sandbox-default) | 1 | bubblewrap; util-linux |  |  |
| I use any company's models, also one that nobody here has heard of (ext-provider) | 1 |  |  |  |
| I get exactly the version that was looked at, and it doesn't change under me (share-pin) | 1 |  |  |  |
| Before I take or update something, I see what changes, and above all which rights (share-preview) | 1 |  |  |  |
| I take the newer version of a shared agent and keep what is mine, and can go back (share-update) | 1 |  |  |  |
| I give one agent away, or move it, as one file (share-export) | 1 |  |  |  |
| My whole setup is written in files that I keep in Git and roll out from there (share-declared) | 1 |  |  |  |
| I change its settings by clicking, or by telling it (ops-settings-page) | 1 |  |  |  |

## What to do next

Everything that isn't done, by impact on people + what else needs it + what happens if it fails − what it costs, each from 1 to 5. The numbers are a judgement, and the reasons are there to argue with.

| | Missed after | Now | Impact | Leverage | Failure | Cost | Sum | Why | Next |
|---|---|---|---:|---:|---:|---:|---:|---|---|
| I write to it on Telegram, with pictures and files, and it answers there (reach-telegram) | an hour | ◐ | 5 | 3 | 4 | 1 | 11 | The first channel nearly everybody asks for. It is written and hardened, and nobody has seen it work. | The owner tries it once with a real bot, with a list of ten things to look at. Then `harness service` keeps it up. |
| I get it running with one command, without building anything (start-install) | an hour | ◔ | 5 | 5 | 3 | 2 | 11 | Nobody who can't build it sees anything else. CI makes the small programs already, so the work is to sign, name and offer them. | Choose a licence, sign the archives and offer them. Then let a few people who never saw it install it, with a watch. |
| I connect a server with tools that somebody else made (ext-mcp) | an hour | ◔ | 5 | 4 | 3 | 2 | 10 | The largest shelf of ready things there is, and we make people walk around it three times. | `harness server add` with a command or an address, which asks for the tools, shows them and writes both files. `harness sign in ADDRESS` writes the first of them already. |
| What my old agent knew, could do and did by the clock comes along (start-import) | an hour | ◔ | 5 | 4 | 4 | 3 | 10 | This is the door for the people we compare ourselves with. What is dropped silently is a promise that nobody knows is broken. | OpenClaw's routines without a command of its own, so out of its SQLite file. Then somebody's own profile, with their yes. |
| It reads my mail and tells me what needs me (office-mail-read) | a week | ◐ | 5 | 4 | 4 | 3 | 10 | Without mail an assistant doesn't know what is going on. Mail is also where strangers write orders, and that part we have. | One real mailbox from each of three providers. |
| I connect Google, GitHub or Linear by signing in, without making keys (office-connect) | an hour | ◐ | 5 | 5 | 3 | 4 | 9 | Mail, calendar, notes and many MCP servers wait behind this one door. | One real sign-in with each service of the list. |
| It asks before something risky, and I press yes on my phone (reach-approve-phone) | an hour | ◐ | 3 | 2 | 5 | 1 | 9 | It is what makes an agent with rights usable, so it has to be seen once for real. | Part of the first try with a real bot. |
| It knows what is in my calendar (office-calendar-read) | a week | ◐ | 4 | 3 | 3 | 1 | 9 | Half of every morning. It is written and nobody has seen it with a real one. | Try it with one real calendar from each of two providers. |
| It writes a mail for me and sends it after I have seen it (office-mail-send) | a week | ◐ | 4 | 2 | 5 | 2 | 9 | A draft in your own mailbox is nearly as good and can't go wrong. | One real mailbox from each of three providers. Then files that go with a mail. |
| I reach it from another computer, safely (talk-remote) | a week | ◇ | 4 | 3 | 5 | 3 | 9 | An agent that is always on lives elsewhere. Opening the page without care gives it to strangers, so this has to be right. | A recipe for ssh and Tailscale that a test follows. Then an address of its own with a login, after a security review. |
| Skills that people wrote for other agents work here (ext-skills) | an hour | ◔ | 4 | 4 | 2 | 2 | 8 | Many skills would seem to work and fail in the middle. | Read what a skill needs, say what is missing before it is taken, and fill in the names for its own folder. |
| I say "every first Monday at nine" and it understands (time-words) | an hour | ◔ | 4 | 3 | 3 | 2 | 8 | The rent is monthly. And imported routines are cron lines: what can't be said can't come along. | Show what was set in the messengers too. |
| It looks things up on the web and says where it found them (web-search) | an hour | ◐ | 5 | 3 | 2 | 2 | 8 | Asked within the first ten minutes. A fresh Hermes searches without any key, in turn over the free tiers of four services. | Try the four without an account for real, and offer them in the first start with one question. |
| It clicks and types on a page for me (web-act) | a week | ◐ | 4 | 3 | 5 | 4 | 8 | Many wishes end here. Whatever is sent under your name has to be seen by you first, so this is slow work. | Ten real sites that somebody uses, with that person beside it. |
| It follows the rules that lie in my project, such as AGENTS.md (mem-project-rules) | an hour | ◔ | 3 | 2 | 3 | 1 | 7 | Every other tool does it without being asked, so people take it for granted. A line in the prompt that a model may skip isn't the same as having read it. | A test that a rule in AGENTS.md is followed, the names other tools use, and the file of the nearest folder. |
| It opens a pull request, and takes in what reviewers and CI say (code-pr) | a week | ◐ | 4 | 2 | 3 | 2 | 7 | Work that can't leave the machine isn't finished. | Try it once against a real GitLab and a real Forgejo, with a project made for it. |
| It sits in a group, knows who is who, and speaks only when it is meant (reach-group) | a week | ◔ | 3 | 3 | 3 | 2 | 7 | The hard half is done, and no group can use it. | Groups in Telegram: by name or by reply only, and everybody but the known people through the reader. |
| I look for something ready-made, and take it (ext-catalogue) | an hour | ◔ | 4 | 3 | 3 | 4 | 6 | Hermes lists 3,335 plugins at a fixed commit. A list of ours would be empty, so use theirs for skills. | `harness skill find` over sources that others already read: folders on GitHub and /.well-known/skills. Each at a commit, shown before it is taken. |
| I send a voice note, and it understands (media-voice-in) | an hour | ◐ | 5 | 2 | 1 | 2 | 6 | On a phone people talk. An answer of "I can't hear that" ends it. | One real bot, one real phone and one real service. Then a larger model, and languages other than English. |
| It hands work to Claude Code or Codex, and brings back what they did (code-cli-workers) | a week | ◐ | 4 | 3 | 2 | 3 | 6 | It gives the hard work to the best tool there is, paid for by a plan the person has. Only we lost it. | Try each with a cheap real model on a few tasks, and Claude Code at all. |
| I correct it once, and it doesn't make that mistake again (mem-corrections) | a week | ◔ | 4 | 2 | 3 | 3 | 6 | Saying the same thing twice is what makes people give up. | Try it with a real person for a week, and count what is corrected twice. |
| It writes down how it did something, and does it better the next time (mem-learn-skill) | a week | ◔ | 4 | 3 | 2 | 3 | 6 | The reason many give for Hermes. The way from work to a tried proposal is there. What is missing is a measurement with a real model. | Measure it with a real model on tasks that come again: with the pack, without it, and with `learns yes`. |
| It puts an appointment in my calendar, and moves one (office-calendar-write) | a week | ◐ | 4 | 2 | 3 | 3 | 6 | "Put it in my calendar" follows right after "when am I free". | One real calendar from each of two providers. |
| It reads and writes my notes in Obsidian, Notion or the like (office-notes) | a week | ◇ | 3 | 2 | 2 | 1 | 6 | Much used by those who like such agents, and nearly free for us. | Try both once and write the recipe. A test with a small vault of our own. |
| It has a mail address, and I write to it there (reach-mail) | a week | ◐ | 3 | 2 | 3 | 2 | 6 | Close to done. It is its own mailbox and not yours, which people will confuse. | Try it with a real mailbox made for it, and bring it along with a unit of its own. |
| It uses pages where I am signed in, without knowing my password (web-login) | a week | ◐ | 4 | 2 | 5 | 5 | 6 | The most wanted and the most dangerous. A signed-in browser is every right you have. | One real account of somebody who wants it, for a week. |
| It works with a model on my own machine, and nothing leaves the house (start-local-model) | an hour | ◔ | 2 | 2 | 2 | 1 | 5 | It works by the format. People still have to find out which model is good enough. | Try Ollama, llama.cpp and LM Studio by name, with one tool call each, and write the results into docs/building.md. |
| It runs on the computer I have, also a Mac or Windows (start-mac-windows) | an hour | – | 5 | 3 | 2 | 5 | 5 | Most people who try Hermes on a laptop have a Mac. It needs another sandbox and another way to wait, so first the ways around. | Try WSL2 and a Linux container on a Mac, write down what works, and only then decide about a port. |
| I use it inside my editor (code-editor) | a week | ◐ | 3 | 3 | 1 | 2 | 5 | One bridge opens several editors, and the same words are needed for workers from outside. | Try it in Zed and in JetBrains, on a machine that has them. |
| I run it in a container (ops-docker) | a week | ◔ | 3 | 2 | 2 | 2 | 5 | How many people put things on a server. It is also a way for a Mac. | An image from the release, one test in it, and a clear word where the sandbox can't work. |
| I say where an answer goes: "send the summary to my phone, not here" (reach-deliver) | a week | ◔ | 2 | 2 | 2 | 1 | 5 | With one channel nobody notices. | Show in the list of routines where each one goes, and let it be changed there. |
| My family or team uses one agent, and each only gets what is meant for them (team-many-people) | a week | ◔ | 3 | 2 | 4 | 4 | 5 | A present that is given away once can't be taken back. A wall here changes how memory works. | Mark each note and message with who it is from, and let the first view hold only what the one who asks may see. |
| Each morning I get what matters today (time-briefing) | a week | ◔ | 4 | 2 | 2 | 3 | 5 | It is worth as much as what it can read, so mail and calendar come first. | After reading mail works, play the whole morning as one test with pretend services. |
| It switches the lights and tells me when the washing is done (office-home) | a month | ◇ | 2 | 1 | 3 | 1 | 5 | Loved by some. Doors and heating need a yes, and we have that. | A recipe, with which tools may act without asking. |
| I sign in with the account I already pay for, instead of buying an API key (start-subscription) | an hour | – | 4 | 2 | 2 | 4 | 4 | It decides if trying it costs money. The broker holds a fixed key today, and a sign-in needs one that is renewed. | Read which providers allow it for third parties, then teach the broker a key that renews itself. Begin with one provider that allows it in writing. |
| It reads a change like a strict colleague and tells me what is wrong (code-review) | a week | ◔ | 2 | 1 | 2 | 1 | 4 | The reviewer exists and can't be asked from outside. | Measure what it finds in changes with known mistakes, and how often it is wrong. |
| Small jobs go to a cheap model by themselves (cost-small-jobs) | a week | ○ | 2 | 1 | 2 | 1 | 4 | The half that saves most is there, and a mistake in it would only be seen on the bill. | One end-to-end test with two models, a cheap one for the reader. Then let `hire` name one of the models in the settings. |
| A chat app that I have already talks with my agent (ext-openai-api) | a week | ◐ | 2 | 2 | 2 | 2 | 4 | Many faces at once for one small program. The apps send a whole conversation each time, and ours has one life, so it needs a decision. | Try it with two chat apps, and find out how to tell a request for a title. |
| A very long conversation goes on without losing what matters (mem-long-talk) | a week | ○ | 2 | 2 | 3 | 3 | 4 | A known loss with a setting against it. | A test in full/ with a small `fold` and a fact from before it. Choose `keep` by the length of a life. |
| I ask about something from months ago, and it finds it (mem-search-past) | a week | ○ | 2 | 2 | 3 | 3 | 4 | What isn't found is as if it was forgotten. | One test in full/ that asks about something from before the last conversation. Then measure the quarter that is missed by kind, before anything with meaning is added. |

31 more are in the tables below.

## Getting started

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I get it running with one command, without building anything | **◔** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| It runs on the computer I have, also a Mac or Windows | **–** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ◔ |
| It lives on a small board or a rented server for a few euros | **◔** | ○ | ○ | ○ | ? | ◔ | ? | ? | ◔ | ○ | ○ | ◔ |
| I sign in with the account I already pay for, instead of buying an API key | **–** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| I can talk with it before I have paid or signed up anywhere | **◔** | ◔ | ? | ? | ○ | – | ? | ? | ? | – | ? | ◔ |
| The first start asks me what it needs and tries it before we talk | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| It works with a model on my own machine, and nothing leaves the house | **◔** | ○ | ○ | ○ | ○ | ◔ | ○ | ○ | ○ | ○ | ○ | ● |
| It comes back by itself after the machine restarts | **●** | ○ | ○ | – | ◔ | ◔ | ◔ | ◔ | ◔ | ○ | ○ | – |
| I update with one command, and go back if it is worse | **●** | ○ | ○ | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ? | – |
| What my old agent knew, could do and did by the clock comes along | **◔** | ○ | ○ | ◔ | ◔ | ◔ | ○ | ◔ | ○ | ○ | ◔ | – |
| I can remove it, and know that nothing is left | **●** | ○ | ○ | ? | ○ | ○ | ? | ? | ? | ◔ | ◔ | ○ |
| One command tells me what is wrong and what to do about it | **●** | ● | ● | ? | ? | ○ | ○ | ○ | ○ | ○ | ○ | – |

- `start-install` partial. Use: sh install.sh ARCHIVE, harness. 3 tests. Nothing is offered for download, and nothing is signed. Somebody builds the archives with `make archives`. From there it is one command and the line with PATH, tried on a plain Ubuntu 24.04 without a compiler or root.
- `start-mac-windows` missing. No test. Linux only. docs/install.md has what is Linux only, with file and line, and what the compiler says for a Mac. WSL 2 and a Linux machine inside a Mac weren't tried.
- `start-small-machine` partial. Use: make archives-arm64, sh install.sh ARCHIVE. 1 test. 6.4 MB of programs and about 3.5 MB of memory for host and broker after an answer are measured on x86-64. The ARM64 archive goes the whole way through qemu-user, and CI tests on an ARM64 server. No board was tried.
- `start-subscription` missing. No test. API keys only. Some providers also forbid their subscriptions in other programs, so this isn't only our choice.
- `start-without-key` partial. Use: make demo; harness init http://127.0.0.1:11434/v1 MODEL. 1 test. The tour uses a pretend model. A model on your own machine works without a key, if you have one. No free model of ours.
- `start-guided` verified end-to-end. Use: harness; harness init PROVIDER MODEL. 2 tests. Asks for the provider, the key and the model. Nothing about channels, tools or what you had before.
- `start-local-model` partial. Use: harness init http://127.0.0.1:11434/v1 MODEL. 2 tests. Anything that speaks like OpenAI. Tried with pretend servers in tests, and with a small model on this machine for one benchmark. No list of which local models can use tools well enough.
- `start-service` verified end-to-end. Use: harness service install; status; remove. 5 tests. For systemd of the user, with a unit for Telegram and for webhooks if they are set up. The machine that was restarted and cut off is a container with systemd 255 of Ubuntu 24.04, without a kernel of its own, and the units of the channels were only tried with a stand-in for `systemctl`. To run without you being signed in, `loginctl enable-linger` is yours to type. One harness for each user. Nothing for macOS.
- `start-update-back` verified end-to-end. Use: harness update ARCHIVE; harness update back. 5 tests. You get the archive yourself, and nothing is fetched or signed. It goes back by itself when the new programs don't start, don't answer or aren't well within 40 seconds, and not when they answer badly, since no model is asked. Only the last set is kept. What was written since stays, and where the older programs couldn't read it the way back is refused and is a backup by hand. Programs from before 27 December 2026 don't look at the format of the store.
- `start-import` partial. Use: harness import ~/.hermes, ~/.openclaw, ~/.codex or ~/.claude; --preview; --all; --undo NAME. 9 tests. Every file and every setting in the folder is named once with what becomes of it, before anything is done. Takes who it is, notes, skills, commands as skills, the zone, routines that are words (paused) and MCP servers that are programs (off, without tools and without keys). Conversations, plugins, hooks, channels, servers on the web and permissions stay behind, each with its reason. OpenClaw's routines are read out of its database, and what comes once has its time. What comes so many times and no more stays behind. Tried on made-up folders, four of which the real programs took as their own, and never on somebody's own. The names of files and settings are those of one version each.
- `start-uninstall` verified end-to-end. Use: sh ~/harness/install.sh --remove; harness remove NAME. 2 tests. Your home stays unless you delete the folder, and the page says which one. A disk may keep what was erased from it.
- `start-doctor` verified end-to-end. Use: harness doctor; harness health [--json] for a monitor; harness report FILE for a bug report. 6 tests. It looks and doesn't mend. It sees words that a channel hasn't carried for long, and not whether the channel runs, nor whether it will start again after a restart.

## Talking with it

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I talk with it in a terminal that streams, folds what it did and never breaks my screen | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| I say something in the middle of its work, and it takes notice at once | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ? | ○ | – |
| I have it as an app on my desktop | **◔** | ○ | ○ | – | ○ | ○ | ◔ | ○ | ◔ | ◔ | ? | – |
| I have it as an app on my phone | **◔** | ○ | ○ | – | ◔ | ○ | ? | – | ◔ | ? | ? | – |
| I talk with it, answer its questions and see its life in a browser | **●** | ○ | ○ | – | ○ | ○ | ? | ? | ○ | ? | ○ | – |
| I reach it from another computer, safely | **◇** | ○ | ○ | – | ◔ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| A script asks it something and gets one answer back | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| I change the model in the middle, and it still knows what we said | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ? | ◔ |
| I go back to an earlier point and try something else from there | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ? | ? | – |
| I take a conversation out as a file that I can read or pass on | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ? | ? | ? | – |
| I talk with it aloud and it answers aloud | **–** | ○ | ○ | ? | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ○ | – |
| I begin on the computer and go on from the phone | **●** | ○ | ○ | ? | ○ | ○ | ◔ | ◔ | ○ | ? | ? | – |

- `talk-terminal` verified end-to-end. Use: harness; harness chat NAME. 3 tests. It shows no pictures.
- `talk-steer` verified end-to-end. Use: type and press enter; esc. 3 tests. Not in the C library, where a call goes on to its end.
- `talk-desktop` partial. Use: harness web. 1 test. A page in the browser, and no app. When it needs a yes, the title of the tab says so. Nothing else tells you.
- `talk-phone-app` partial. Use: harness phone. 1 test. Only through Telegram, tried with a pretend Telegram. No app.
- `talk-browser` verified end-to-end. Use: harness web. 4 tests. Only on this machine. The browser test needs Playwright and is left out where there is none.
- `talk-remote` possible through existing interfaces. Use: ssh -L. No test. Only through a tunnel that you make yourself.
- `talk-oneshot` verified end-to-end. Use: harness ask WORDS; harness ask --json. 3 tests. It belongs to a life, so what it is asked is remembered. No answer in a shape that you give.
- `talk-switch-model` verified end-to-end. Use: /model; the list in the page; harness set model NAME. 3 tests. Another model has to be in the settings first: `harness model add`. Tried between two pretend models of one provider. A change to another provider in the middle of a conversation wasn't tried.
- `talk-branch` verified end-to-end. Use: harness copy ada try --before WORDS. 1 test. A copy is another agent. Its files are as they are now and not as they were then.
- `talk-export` verified end-to-end. Use: harness export; harness export --json. 1 test. Nothing is taken out for passing on: names and secrets that were said are in it.
- `talk-voice` missing. No test. Voice notes both ways, with a pack. Nothing live.
- `talk-handoff` verified end-to-end. Use: the same agent at every face. 2 tests. There is one life, so nothing is handed over. The phone doesn't show what was said elsewhere.

## What it remembers and learns

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| What I tell it once it knows from then on | **●** | ○ | ○ | ◇ | ? | ○ | ◔ | ◔ | ○ | ○ | ○ | – |
| I ask about something from months ago, and it finds it | **○** | ○ | ○ | ◔ | ? | ◔ | ◔ | ○ | ○ | ○ | ◔ | – |
| A very long conversation goes on without losing what matters | **○** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| I see what it knows about me, correct it, and have something wiped for good | **●** | ○ | ○ | · | ? | ○ | ? | ? | ○ | ○ | ○ | · |
| I use another kind of memory than the one that comes with it | **●** | ○ | ○ | ◇ | ◇ | ◇ | ◇ | ◇ | – | ○ | ○ | – |
| It writes down how it did something, and does it better the next time | **◔** | ○ | ○ | ? | ? | ◔ | ◔ | ◔ | ○ | ? | ? | – |
| Skills that are old, double or useless are found and cleaned up | **◔** | ○ | ○ | ? | ? | ◔ | ? | ? | ○ | ? | ? | · |
| It follows the rules that lie in my project, such as AGENTS.md | **◔** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ◇ |
| I correct it once, and it doesn't make that mistake again | **◔** | ○ | ○ | ? | ? | ○ | ? | ? | ○ | ? | ? | – |
| I give it a folder of documents and ask about them | **◔** | ○ | ○ | ◇ | ○ | ◔ | ? | ? | ◔ | ◔ | ? | ◔ |

- `mem-facts` verified end-to-end. Use: harness memory; it notes by itself. 2 tests. A note leaves the first view when there are more than 4,000 bytes of them, and comes back when its words fit.
- `mem-search-past` implemented but unverified. Use: recall; harness log --search. 2 tests. The search that you type is tested in the installed program. The one that the agent makes, and what comes up by itself, only in the test host and in measurements. It goes by words and not by meaning. On questions nobody had seen the answer was in sight for about three in four (docs/journal.md).
- `mem-long-talk` implemented but unverified. Use: fold, keep, bring in settings. 3 tests. Putting a conversation away was tested in the test host and in simulated months. In the installed program only one very long message. In the first month sending everything shows more than looking things up: 38 of 42 answers in sight, and 29 (docs/limits.md).
- `mem-edit-forget` verified end-to-end. Use: harness memory note; harness memory forget; "forget that". 3 tests. Wiped words leave its sight and not the disk. Only removing the whole agent does that.
- `mem-provider` verified end-to-end. Use: packs/learning/setup.py memory ada; recall(), settle() in a part. 5 tests. The example keeps everything in an SQLite file on this machine. Whatever stands there has to be an MCP server that the owner calls trusted. A service on the web that others write to can't be used for what comes up by itself. No known memory service was tried, and nobody compared the example with what is built in.
- `mem-learn-skill` partial. Use: packs/learning/setup.py add ada; /learned. Or learns yes. 5 tests. With the pack it looks back once a day, proposes one way of working, tries it on new cases with and without it under a limit in money, and asks. With GPT-6 Luna the whole pack kept 94 of 100 house rules where an agent without it kept 89, for 1.5 times the money, which is less than we had asked for beforehand, so no profile switches it on. The model that writes the text writes the cases too. Without the pack it writes skills only if you switch that on, and nothing tries them. That was 91 of 100, which can be chance.
- `mem-skill-care` partial. Use: /learned; /learned off, back, forget. 4 tests. Only for what the learning pack learned: it counts uses and how they went, switches off what goes badly or isn't used for 120 days, and keeps two versions. It goes by failed calls and by corrections it recognises. Skills in files are counted by nobody, and two that say nearly the same under two names aren't found.
- `mem-project-rules` partial. Use: AGENTS.md in the folder it works in; packs/developer/setup.py rules AGENT. 4 tests. Alone it is told that an AGENTS.md is there and to read it before it changes anything. With the part from the developer pack nothing is changed before the rules were seen, also those of folders below and in CLAUDE.md, GEMINI.md, .cursorrules and the like. That was tried with a pretended model that goes by what it sees, never with a real one. Not `.cursor/rules/`, and no rules of your own for all projects.
- `mem-corrections` partial. Use: say it; /notes with the learning pack. 6 tests. With GPT-6 Luna, eight kinds of work that came six times: rules that the owner had named once were kept at the first try in 89 of 100, and in 10 of 100 before that. With the learning pack, where a correction is asked for as a note and a no to a question becomes one, in 94 of 100, for 1.5 times the money. It recognises corrections by how they begin, in English, Dutch and German. Without the pack a no teaches it nothing. No real person has corrected it for a week.
- `mem-documents` partial. Use: files FOLDER; find; look with ask. 3 tests. It looks for words in text files, and has a file read. PDFs only one by one. No index of a large folder.

## By the clock

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| It reminds me at the right time, also if it was off in between | **●** | ○ | ○ | ◇ | ○ | ◔ | ? | ○ | ○ | ○ | ○ | – |
| I say "every first Monday at nine" and it understands | **◔** | ○ | ○ | ? | ○ | ○ | ? | ◔ | ○ | ○ | ○ | – |
| I see all that is planned, and change, pause or delete it | **●** | ● | ● | ? | ○ | ○ | ? | ○ | ○ | ○ | ○ | · |
| A script runs by the clock and costs nothing, unless there is something to say | **●** | ● | ● | ? | ○ | ◔ | ? | ? | ○ | ○ | ○ | ◇ |
| It tells me when something on a page changes | **◇** | ○ | ◔ | ? | ? | ◔ | ? | ? | ◔ | ? | ? | – |
| Each morning I get what matters today | **◔** | ○ | ○ | ? | ◔ | ◔ | ? | ◔ | ◔ | ◔ | ◔ | – |
| It leaves me alone at night, and doesn't write too often | **●** | ? | ○ | · | ? | ? | ? | ? | ? | ? | ? | · |
| What came due while it was off is made up for, once, and it says so | **●** | ○ | ○ | ? | ◔ | ◔ | ? | ? | ? | ? | ○ | · |
| I give it a goal for weeks, and it keeps going until it is reached | **●** | ○ | ○ | ? | ◔ | ○ | ○ | ◔ | ? | ? | ◔ | – |
| It repeats something until it is really done, and then stops by itself | **●** | ○ | ○ | ◇ | ? | ○ | ○ | ◔ | ◔ | ? | ? | – |
| It looks around now and then by itself, and writes only if there is a reason | **○** | ○ | ○ | ? | ? | ◔ | ? | ? | ○ | ○ | ◔ | – |

- `time-remind` verified end-to-end. Use: "remind me at five". 5 tests. The machine has to be on, and the harness has to run: see `harness service install`. In one test the clock is moved while the harness is stopped. Whether a real model writes down the right time for your words is in `exam/`, not here.
- `time-words` partial. Use: "every weekday at eight"; "on the first of the month". 7 tests. It repeats once, each day, on weekdays, each week, after a number of minutes, or by a line of cron, with `mon#1` for the first Monday, `fri#L` for the last Friday and `L` for the last day of a month. All go by the clock of the owner's zone, also after it was changed. With GPT-6 Luna, 60 sentences by an author who had seen nothing of the harness, three times each: 81 of the first 90 were planned right, and after one more change 85 of the other 90, 94%. We wanted 95. What was really set, with the next two times, stands in the terminal and on the page whatever the agent says of it, and not in a messenger. A cron line that a model gets wrong most often, with a day of the month and a weekday, is refused, and a time that is left out is named to it. A line that would come more often than every five minutes is refused.
- `time-manage` verified end-to-end. Use: harness reminders; pause, resume, drop, add; the page; /memory. 5 tests. You see what comes next, when each last came and how it ended, in the terminal and through the socket. The page and the terminal pause and resume. Only the last end of each is shown, and not a list of all. A routine of a part is paused by switching its part off.
- `time-no-model` verified end-to-end. Use: every() in a part; `every` in a crew. 4 tests. You write a part. A shell script that you already have can't simply be named.
- `time-watch-page` possible through existing interfaces. Use: every() and fetch() in a part. No test. You write the part. With only a reminder it reads the page each time with a model.
- `time-briefing` partial. Use: harness new bea packs/assistant. 3 tests. It knows your calendar from an address, its notes and its own reminders. No mail, no weather, no news unless you add them. A week of mornings was played with a pretend model, without a calendar. The calendar was only tried with a pretend one.
- `time-quiet` verified end-to-end. Use: quiet 22:00-08:00; unasked_per_day 5; the part urgent. 8 tests. What you ask is answered at night too, and what the agent calls urgent comes, up to three a day, unless you add the part `urgent`. That one goes by words that you name.
- `time-missed` verified end-to-end. Use: nothing to do, it is always so. 6 tests. You can't say for one routine that a late one should rather be left out. After a backup came back, what came due since is paused or comes next time, and isn't made up for.
- `time-goal` verified end-to-end. Use: harness part add goals.js; /goals. 4 tests. A plan over days with notes. Whether a real model reaches more with it was not measured.
- `time-loop-done` verified end-to-end. Use: loop() in a part; settle(). 3 tests. For code, by the coder. For anything else you write a part. There is no plain "until this is so".
- `time-heartbeat` implemented but unverified. Use: look_every 1440. No test. No test plays a life in which it looks around by itself.

## Reaching it from elsewhere

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I write to it on Telegram, with pictures and files, and it answers there | **◐** | ○ | ○ | – | ? | ◔ | ? | ◔ | ○ | ○ | ○ | – |
| I write to it on Discord | **◐** | ○ | ○ | – | ? | ◔ | ? | ? | ○ | ○ | ○ | – |
| It is in our Slack | **◐** | ○ | ○ | – | ? | ○ | ? | ? | ○ | ○ | ○ | – |
| I write to it on WhatsApp | **◐** | ○ | ○ | – | ? | ? | ? | ? | ○ | ○ | ○ | – |
| I write to it on Signal, iMessage or Matrix | **◐** | ○ | ○ | – | ? | ◔ | ? | ? | ◔ | ○ | ◔ | – |
| It is in Teams, Google Chat, Feishu or the like | **◐** | ○ | ○ | – | ? | ? | ? | ? | ? | ○ | ○ | – |
| It has a mail address, and I write to it there | **◐** | ○ | ○ | – | ? | ? | ? | ? | ? | ○ | ○ | – |
| It reaches me by text message or by phone | **◐** | ○ | ○ | – | ? | ? | ? | ? | ? | ? | ◔ | – |
| It sits in a group, knows who is who, and speaks only when it is meant | **◔** | ○ | ○ | · | · | ? | · | · | ○ | ○ | ○ | · |
| Only people I let in can use it, and that is easy to do | **●** | ○ | ○ | · | · | ○ | · | ◔ | ○ | ○ | ○ | · |
| I say where an answer goes: "send the summary to my phone, not here" | **◔** | ○ | ○ | – | ◔ | ◔ | ? | ? | ○ | ○ | ○ | – |
| It asks before something risky, and I press yes on my phone | **◐** | ○ | ○ | · | ◔ | ○ | ◔ | ? | ○ | ? | ○ | – |
| Another service wakes it when something happens there | **●** | ○ | ○ | ? | ? | ○ | ? | ? | ○ | ○ | ○ | – |
| I connect a service of my own, in the language I like | **●** | ○ | ○ | ◇ | ◇ | ○ | ◇ | ◇ | ○ | ○ | ○ | – |

- `reach-telegram` fixture-only. Use: harness phone. 4 tests. Never tried with the real Telegram. One agent for each home, private chats only, no groups. It runs until you close the terminal, so it is gone after a restart.
- `reach-discord` fixture-only. Use: python3 packs/communication/discord.py. 5 tests. Never tried with the real Discord. You start it yourself, from this repository. No formatting of its own, no calls, no reactions.
- `reach-slack` fixture-only. Use: python3 packs/communication/slack.py. 5 tests. Never tried with the real Slack, and built without its own documentation, which couldn't be reached. She writes Markdown, and Slack shows the stars.
- `reach-whatsapp` fixture-only. Use: python3 packs/communication/whatsapp.py. 9 tests. Never tried with the real WhatsApp. Meta's own Cloud API only. Its terms forbid general AI assistants, and Meta decides what is one, so it can close the number. It needs an address that Meta can reach. After 24 hours without a word from you she can't write freely. No groups. Each message costs after the first 1,000 a month.
- `reach-signal-imessage-matrix` fixture-only. Use: python3 packs/communication/matrix.py; python3 packs/communication/signal_cli.py. 5 tests. Never tried with a real server or the real signal-cli. Matrix only without encryption. Nothing for iMessage.
- `reach-work-chat` fixture-only. Use: python3 packs/communication/googlechat.py. 7 tests. Google Chat, never tried with the real one. Not Teams: without an address that others can reach it only has a preview for development. Not Feishu. Agent Workspace is there as an example, tried with a pretend one.
- `reach-mail` fixture-only. Use: python3 consumers/mail/mail.py. 1 test. An example in Python with a pretend mail server. It looks at who really wrote.
- `reach-sms-call` fixture-only. Use: python3 packs/communication/sms.py. 8 tests. Text messages through Twilio, never tried with the real one. No calls. Who sent a text can be forged. Each part costs, both ways, and only what she sends has a limit. Pictures in the US and Canada only, and out only with an address that others can reach.
- `reach-group` partial. Use: wake_for worth; the file people. 6 tests. The heart of it is there and played. Discord, Slack, Matrix and Signal have groups, tried with stand-ins only. Telegram leaves them out.
- `reach-pairing` verified end-to-end. Use: the number that harness phone shows; the file people. 4 tests. The owner pairs with a number. Others and groups do, too, where the messenger is one of the communication pack. Elsewhere they are written into a file by hand.
- `reach-deliver` partial. Use: the agent's own `message` tool, with an address from people. 3 tests. It can write to any address it knows. A reminder can go to somebody else as it is. No setting for one routine.
- `reach-approve-phone` fixture-only. Use: two buttons in Telegram. 2 tests. Tested with a pretend Telegram: the wrong person, a changed button and a second press do nothing.
- `reach-webhook` verified end-to-end. Use: harness hook SETTINGS; packs/teams/teams.py hook PORT. 3 tests. Signed ones only, in the way of GitHub or of standardwebhooks.com. It listens on this machine, so you need a way in from outside. With the pack `teams` one can start a crew, once for each delivery, and only values that fit their kind get in. Never tried with a delivery of a real service.
- `reach-own-channel` verified end-to-end. Use: the socket: said, dropped, sent. 3 tests. You start and watch the program yourself. Parts are installed with a yes, channels aren't.

## The web and other programs

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| It looks things up on the web and says where it found them | **◐** | ○ | ○ | ◇ | ○ | ○ | ○ | ◇ | ? | ○ | ○ | – |
| I give it an address and it reads what is there | **●** | ○ | ○ | ◔ | ○ | ○ | ◔ | ◔ | ? | ○ | ○ | ◇ |
| It clicks and types on a page for me | **◐** | ○ | ○ | ◇ | ◔ | ○ | ◔ | ◔ | ○ | ◔ | ○ | – |
| It uses pages where I am signed in, without knowing my password | **◐** | ○ | ○ | ? | ? | ○ | ? | ? | ◔ | ? | ◔ | – |
| It uses the programs on my screen like I would | **–** | ○ | ○ | ◇ | ? | ○ | ◔ | ○ | ? | ◔ | ? | – |
| It looks into a question for an hour and comes back with a report and its sources | **◔** | ○ | ○ | ◇ | ◔ | ○ | ◔ | ◔ | ? | ? | ? | – |

- `web-search` fixture-only. Use: packs/research/setup.py research AGENT; or harness part add search.js with a key for Brave. 3 tests. Wikipedia, Crossref, arXiv and Europe PMC without an account, and the whole web with a SearXNG of your own or a key for Brave. Tested with answers written by hand, never with the real services. Not there at the first start.
- `web-read` verified end-to-end. Use: harness page in the file servers. 3 tests. Off until you write it into two files and run a command. No pages that need JavaScript, no PDFs from an address.
- `web-act` fixture-only. Use: packs/research/setup.py browser AGENT. 4 tests. Only on the sites you name, and what it would send waits for your yes with every value in it. A link that changes something when it is only opened goes through. Tried with seven sites of our own, never with a real one.
- `web-login` fixture-only. Use: packs/research/setup.py signin AGENT SITE. 3 tests. You sign in yourself in a window, or give it cookies of another browser. It reads all that you can read there. Tried with a site of our own, never with a real account.
- `web-computer` missing. No test. Nothing.
- `web-research` partial. Use: packs/research/setup.py research AGENT --report FILE. 5 tests. It keeps its sources, and each quote and number is looked up in them before the report counts. With pages and answers of our own and a pretend model. Never measured with real questions.

## Mail, calendar and documents

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| It reads my mail and tells me what needs me | **◐** | ○ | ○ | ◇ | ◇ | ○ | ◇ | ◇ | ◇ | ◇ | ◔ | – |
| It writes a mail for me and sends it after I have seen it | **◐** | ○ | ◔ | ◇ | ◇ | ◔ | ◇ | ◇ | ◇ | ○ | ○ | – |
| It knows what is in my calendar | **◐** | ○ | ◇ | ◇ | ◇ | ◔ | ◇ | ◇ | ◇ | ◇ | ◔ | – |
| It puts an appointment in my calendar, and moves one | **◐** | ○ | ◇ | ◇ | ◇ | ◔ | ◇ | ◇ | ◇ | ◇ | ? | – |
| It reads and makes Word, Excel and PowerPoint files, and PDFs | **◔** | ○ | ◔ | ◇ | ◇ | ○ | ? | ? | ? | ? | ? | ◔ |
| It reads and writes my notes in Obsidian, Notion or the like | **◇** | ○ | ◔ | ◇ | ◇ | ◔ | ◇ | ◇ | ◇ | ◇ | ◇ | – |
| I connect Google, GitHub or Linear by signing in, without making keys | **◐** | ○ | ◔ | ◔ | ○ | ○ | ○ | ◔ | ○ | ◔ | ◔ | – |
| It switches the lights and tells me when the washing is done | **◇** | ○ | ◇ | ◇ | · | · | · | ◇ | ◇ | ◔ | ◔ | – |

- `office-mail-read` fixture-only. Use: packs/office/setup.py mail AGENT; for Gmail and Outlook after harness sign in google --change, or microsoft. 7 tests. Over IMAP with a password for one program, tried with servers on this machine, some pretended and some real. At Gmail and Outlook after a sign-in, tried only with pretended ones. Never with a provider. Nobody looks for new mail by itself.
- `office-mail-send` fixture-only. Use: packs/office/setup.py mail AGENT; or a mailbox of its own. 8 tests. From your address, with a yes for each mail, or from its own. Tried with servers on this machine, some pretended and some real. At Gmail and Outlook after a sign-in, tried only with pretended ones. Never with a provider. No files with it.
- `office-calendar-read` fixture-only. Use: packs/office/setup.py calendar AGENT, over CalDAV, or for Google and Outlook after `harness sign in`. Or harness part add calendar.js, with the secret address of the calendar. 6 tests. From Google or Outlook after a sign-in, tried only with pretended ones. Or over CalDAV. Or from an address in the iCal format, with written examples, where new entries can take hours to show up. Never tried with a provider's calendar. One calendar for each harness.
- `office-calendar-write` fixture-only. Use: packs/office/setup.py calendar AGENT; for Google and Outlook after harness sign in google --change, or microsoft. 8 tests. Over CalDAV with a password, tried with servers on this machine, some pretended and some real. At Google and Outlook after a sign-in, tried only with pretended ones. Never with a provider. It can't change one event and all later ones.
- `office-docs` partial. Use: attach a file; look; the skill `documents`. 3 tests. Reads and changes Word, Excel and CSV files, and the text of PDFs, if pdftotext is there. No PowerPoint, no scans, no .doc or .xls. Never opened in Word or Excel itself.
- `office-notes` possible through existing interfaces. Use: files FOLDER for Obsidian; server NAME for Notion. No test. Obsidian is a folder of Markdown, so its file tools do. Notion has a server of its own. Neither was tried.
- `office-connect` fixture-only. Use: harness sign in NAME; harness sign out NAME. 4 tests. Tried only with a pretended service. For Google, GitHub, Microsoft and GitLab you register a client of your own first. Parts can use the key, and so do the mail and calendar of the office, tried with pretended ones.
- `office-home` possible through existing interfaces. Use: server NAME; a route and a part. No test. Home Assistant has a server for it. Not tried.

## Pictures, sound and files

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I send a photo, and it sees what is on it | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ◔ | – |
| I send a PDF or another file, and it works with it | **◔** | ○ | ○ | ? | ◔ | ○ | ? | ○ | ? | ? | ◔ | – |
| I send a voice note, and it understands | **◐** | ○ | ○ | ? | ? | ? | ? | ? | ◔ | ○ | ○ | – |
| It answers with a voice note | **◐** | ○ | ○ | ? | ? | ? | ? | ◇ | ○ | ? | ○ | – |
| It makes a picture for me | **◐** | ○ | ○ | ? | ○ | ? | ○ | ◇ | ? | ? | ? | – |
| It sends me a file that it made | **●** | ○ | ○ | · | · | ○ | · | · | ○ | ? | ○ | – |

- `media-image-in` verified end-to-end. Use: attach; /file; a photo in Telegram. 3 tests. Tried with one real model (docs/limits.md).
- `media-documents-in` partial. Use: attach; /file; harness ask --file. 3 tests. Texts and PDFs. Nothing from Office, no scans, and at most 200,000 bytes when it is asked about.
- `media-voice-in` fixture-only. Use: packs/voice/setup.py program or service. 8 tests. Heard for real by Whisper tiny on this machine, in English, with a stand-in for Telegram. Services only as pretended ones. Nobody can tell who speaks.
- `media-speech-out` fixture-only. Use: harness part set media answers spoken. 2 tests. Spoken for real by Piper on this machine, and played by nobody. A stand-in for Telegram.
- `media-make-images` fixture-only. Use: packs/voice/setup.py service --draw. 3 tests. Only with a pretend service, written from OpenAI's description.
- `media-file-out` verified end-to-end. Use: send_files yes. 1 test. In the terminal you see where it is, and it isn't opened.

## Code

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| It finds, reads and changes files in my project, and runs what I allow | **●** | ● | ● | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| It sees mistakes the way my editor does, right after it changed something | **◔** | ○ | ◔ | ? | – | ○ | ? | ? | ○ | ? | ? | – |
| It keeps its work in Git, with sensible steps | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ◔ |
| Several work on the same project at once without getting in each other's way | **●** | ○ | ○ | ? | ◔ | ○ | ○ | ◔ | ○ | ? | ? | ◇ |
| It opens a pull request, and takes in what reviewers and CI say | **◐** | ○ | ○ | ◇ | ◔ | ○ | ◇ | ◔ | ○ | ? | ◔ | ◇ |
| It reads a change like a strict colleague and tells me what is wrong | **◔** | ○ | ○ | ◇ | ◔ | ○ | ○ | ◔ | ◔ | ? | ? | ◇ |
| I take back what it did to my files in the last step | **●** | ○ | ◔ | ◔ | ○ | ○ | ? | ? | ? | ? | ? | – |
| It hands work to Claude Code or Codex, and brings back what they did | **◐** | ○ | ○ | ? | ◔ | ◔ | ? | ○ | ○ | ◔ | ◔ | – |
| The work runs in a container or on another machine, and not on mine | **◔** | ○ | ○ | ◔ | ◔ | ○ | ◔ | ○ | ○ | ○ | ○ | – |
| A server or a long build keeps running while we go on talking | **●** | ○ | ○ | – | ○ | ○ | ○ | ◔ | ○ | ◔ | ? | ◔ |
| I use it inside my editor | **◐** | ○ | ○ | ◔ | ○ | ○ | ◔ | ○ | ? | ○ | ○ | – |
| It says "done" only when the checks really passed | **●** | ◔ | ◔ | ◇ | ◇ | ○ | ◔ | ◔ | ◔ | ? | ◔ | – |
| It shows me a plan first, and touches nothing before I agree | **●** | ○ | ○ | ◔ | ○ | ○ | ○ | ? | ○ | ? | ? | ◇ |
| It works as a step in my CI | **◇** | ◔ | ◔ | ○ | ○ | ○ | ○ | ○ | ○ | ◔ | ? | ◇ |

- `code-edit` verified end-to-end. Use: files FOLDER; run git. 3 tests. It has to be told which programs may run. Nothing it runs reaches the network, so it can't install a library.
- `code-lsp` partial. Use: packs/developer/setup.py code NAME. 5 tests. You bring the language server. Pyright and typescript-language-server were tried for real, on three small files. The tests in CI have a stand-in. rust-analyzer, gopls, clangd and the others that it knows were never started.
- `code-commit` verified end-to-end. Use: git yes. 4 tests. It can commit, branch and merge. A push needs the pack `developer`, and your yes each time. No rebase, and nothing is thrown away.
- `code-worktrees` verified end-to-end. Use: git yes; hire with a copy. 3 tests. A copy begins at the last commit, and has nothing that wasn't committed or that is ignored, such as installed libraries. With the pack `developer` an agent has a whole copy of your repository to itself, and your checkout isn't in its reach. That is a clone and not a git worktree.
- `code-pr` fixture-only. Use: harness part add sdk/examples/js/github.js; packs/developer/setup.py remote, forge. 6 tests. GitHub, GitLab, Gitea and Forgejo, each only with a stand-in made after its documents. The push was tried with real git. For GitLab and Gitea it reads what reviewers say and whether the checks passed. For GitHub it doesn't look at CI. It only looks when the agent asks.
- `code-review` partial. Use: /review main...mine, with packs/developer. 3 tests. A finding whose file, line or words aren't in the diff is refused. How good the findings are was never measured. It reads diffs in its own work area, and doesn't watch for new ones.
- `code-undo` verified end-to-end. Use: /undo; /redo. 4 tests. /undo takes back what its own tools changed, for the last 30 turns that changed any. With the pack `developer`, /back also takes back what a program changed, to one of the last 60 checkpoints. What git ignores and what is secret isn't kept.
- `code-cli-workers` fixture-only. Use: packs/developer/setup.py coder NAME WHO codex|claude|opencode|pi --model MODEL --route ROUTE. 4 tests. The real codex 0.180.0, opencode 1.19.6 and pi 1.12.0 each made one small change with a pretend model. Claude Code was only tried as a stand-in, and none with a real model. They need a key for a model, and can't use a subscription. What they cost isn't in the agent's own limit.
- `code-elsewhere` partial. Use: packs/execution/setup.py container or ssh. 5 tests. Docker and OpenSSH were tried for real, both on this one machine. The tests in CI have stand-ins. Podman was never tried. For the cloud there is a template that works with no service. The agent itself stays on your machine.
- `code-long-jobs` verified end-to-end. Use: packs/execution/setup.py box, with a line `port 3000-3010` for a server; /jobs. 4 tests. A long build runs for up to a day while you talk, and the agent is told when it is over. A server can be looked at on this machine while its job runs, by you and by whatever else runs here. Only in a box: not in a container or on another machine. Its files come back only at its end, so a page that reloads as the agent edits isn't there.
- `code-editor` fixture-only. Use: packs/protocols/editor.py NAME, as an agent server in the editor's settings. 4 tests. Tried with the official library of the protocol and with no editor. The editor's own MCP servers aren't used, and changes aren't shown as a comparison.
- `code-done-means-tested` verified end-to-end. Use: harness part add consumers/coder/parts/coder.js; packs/developer/setup.py check NAME --tests COMMAND --old-tests PATHS; harness proof NAME diff, restore. 3 tests. Only if you take the coder or the pack `developer`, and tell it what the checks are. If a repair made it worse, the best attempt is kept, and you can take it back. That is then no verified work, and it isn't kept for helpers.
- `code-plan` verified end-to-end. Use: plan: WORDS, go; /plan. 1 test. A part that you add. What isn't known to only look is refused, so it can't run your tests while it plans. How good the plans of a real model are was never measured.
- `code-ci` possible through existing interfaces. Use: harness init; harness ask --json. No test. The commands are there. Nobody tried it in a CI, and there is no download to put there.

## Safety

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| What I say yes to is exactly what happens, and nothing else | **●** | ◔ | ○ | – | ○ | ○ | ○ | ○ | ○ | ◔ | ○ | – |
| I say once what it may always do and never do | **●** | ○ | ○ | ◇ | ○ | ○ | ○ | ○ | ○ | ◔ | ○ | – |
| A program it runs can't reach my other files or the network, without my doing anything | **●** | ◔ | ◔ | – | ? | ◔ | ○ | ? | ◔ | ○ | ○ | ◇ |
| I say which addresses its programs may reach | **●** | ○ | ○ | – | ? | ○ | ○ | ? | ? | ◔ | ◔ | ◇ |
| It never sees my keys, so it can't give them away | **●** | ○ | ○ | – | ? | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | – |
| A mail or a page can't give it orders | **●** | ◔ | ◔ | – | ? | ◔ | ? | ◔ | ? | ? | ◔ | – |
| It can't spend more than I said, whatever happens | **●** | ◔ | ◔ | ? | ◔ | ◔ | ◔ | ◔ | ◔ | ? | ○ | – |
| If it dies in the middle, nothing is done twice and nothing is forgotten | **●** | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ? | ◔ | – |
| I can look up everything it did, and why | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ◔ | ○ | ○ | – |
| One word stops it, everywhere, at once | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ? | ◔ | ◔ |
| What I add from others can do only what I agreed to | **●** | ◔ | ◔ | – | ? | ◔ | ◔ | ◔ | ◔ | ? | ○ | – |
| My company sets rules that nobody can switch off | **–** | ○ | ◔ | ? | ○ | ○ | ○ | ◔ | ? | ? | ? | – |

- `safe-exact-yes` verified end-to-end. Use: y or n; the buttons; `yes` in a crew. 7 tests. A yes to a job of a crew lets it begin, and isn't a yes to all that it does then.
- `safe-standing-rules` verified end-to-end. Use: allow, ask, forbid, protect in settings; /always. 3 tests. Rules look at the program and words in it. In the page and on the phone they can't be seen or taken back.
- `safe-sandbox-default` verified end-to-end. Use: run PROGRAM. 3 tests. Needs bubblewrap. The limits on memory are for accidents and not for attacks. A program can read /etc.
- `safe-network-list` verified end-to-end. Use: harness set NAME reach npm (or pypi, crates, go, debian, ubuntu, or a host); harness reach NAME; fetch in the needs of a part. 4 tests. Over https only, and each host by its full name. What is sent there can't be seen, so a registry that takes uploads is a way out for data. Tried with npm, pip, cargo and go at the real registries, and not with apt.
- `safe-keys-unseen` verified end-to-end. Use: keys/ and broker.settings. 3 tests. Programs of your own user can read them. MCP servers get the variables that you give them.
- `safe-outside-words` verified end-to-end. Use: nothing to do, it is always so. 4 tests. What the reader passes on is still made by a model that read the words. A picture that you forward yourself is shown as it is.
- `safe-budget` verified end-to-end. Use: daily_limit, total_limit, worker_limit. 3 tests. Only with prices in the settings. Without them no limit in dollars holds, and `harness check` says so.
- `safe-crash-twice` verified end-to-end. Use: nothing to do, it is always so. 4 tests. In 2 of some 660 lives an agent stopped answering, and nobody knows why (docs/limits.md). The same wish in other words can be carried out twice.
- `safe-log` verified end-to-end. Use: harness log; the page. 3 tests. What the model saw for one turn is kept, and no face shows it.
- `safe-stop` verified end-to-end. Use: esc; /stop. 3 tests. There is no single word for all agents at once in the terminal. `harness stop` ends the whole harness.
- `safe-parts-limited` verified end-to-end. Use: harness part add; harness part show. 4 tests. Skills are words, and words that are followed. MCP servers run as you, outside of the sandbox.
- `safe-managed` missing. No test. Every setting belongs to who owns the folder.

## Adding to it

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I give it a tool of my own in five minutes | **●** | ○ | ○ | ○ | ○ | ○ | ◇ | ◇ | ○ | ◇ | ○ | ◇ |
| I write it in the language I know | **●** | ◇ | ◇ | ◇ | ◇ | ◇ | ◇ | ◇ | ◇ | ○ | ◔ | ◇ |
| I connect a server with tools that somebody else made | **◔** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| Skills that people wrote for other agents work here | **◔** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| I look for something ready-made, and take it | **◔** | ○ | ○ | ○ | ◔ | ○ | ○ | ○ | ○ | ◔ | ○ | – |
| I step in before or after anything it does | **●** | ○ | ○ | ○ | ○ | ○ | ◔ | ○ | ○ | ? | ◔ | – |
| I replace how it thinks, and keep everything else | **●** | ◔ | ○ | ○ | ? | ? | ? | ◔ | ? | ? | ? | ◇ |
| I use any company's models, also one that nobody here has heard of | **●** | ○ | ○ | ○ | ○ | ◔ | ○ | ○ | ◔ | ○ | ○ | ◔ |
| I add a view of my own to the page or the terminal | **–** | ○ | ○ | ○ | ○ | ○ | ? | ○ | ○ | ? | ? | – |
| What I changed counts at once, without a restart | **●** | ◔ | ◔ | ○ | ◔ | ○ | ? | ? | ○ | ? | ◔ | – |
| I test what I wrote without a model and without cost | **●** | ◔ | ○ | ◔ | ? | ○ | ? | ◔ | ? | ? | ◔ | – |
| Another program or agent uses mine as a tool | **◐** | ○ | ○ | ◔ | ◔ | ○ | ○ | ◔ | ◔ | ◔ | ◔ | – |
| A chat app that I have already talks with my agent | **◐** | ○ | ○ | ? | ? | ? | ? | ? | ? | ? | ? | – |

- `ext-tool-fast` verified end-to-end. Use: harness part new NAME; harness part try. 3 tests. The five minutes are a guess. No stranger was watched.
- `ext-any-language` verified end-to-end. Use: harness part new --python, --node, --rust; lines of JSON. 3 tests. Kits for JavaScript, TypeScript, Python and Rust. For others you read and write lines.
- `ext-mcp` partial. Use: harness server add NAME -- COMMAND or ADDRESS or FILE.json; harness server list, test, remove; the file servers. 9 tests. 18 of 19 public servers from npm and PyPI were added in the sandbox, and 10 did what a pretended model asked. One broke by itself, and three need Chrome. Addresses with a key or a sign-in were tried only with a pretended server. A program that insists on a key gets it only from its owner's environment. None that speaks only the protocol of July 2026. Only tools, no resources or prompts.
- `ext-skills` partial. Use: harness skill check, add and remove PLACE; the folder skills/. 6 tests. What is missing is read from words and programs, so it is a guess: right for 14 of 16 public skills that it wasn't made with, and too kind for the other two. A program that a script starts by itself isn't seen. `$ARGUMENTS` and commands in the text of a skill stay as they are. No real model has used one.
- `ext-catalogue` partial. Use: harness part search WORDS; harness part shelf add ADDRESS. 3 tests. Search, versions and a way back are there. What there is to find is not: one shelf with 26 things, all by us, and none that comes with the installation. Others have hundreds.
- `ext-hooks` verified end-to-end. Use: on("arrive", "turn", "ask", "call", "result", "settle"). 3 tests. Ready hooks from Claude Code don't run here.
- `ext-loop` verified end-to-end. Use: loop() in a part. 3 tests. None that we know of.
- `ext-provider` verified end-to-end. Use: harness init ADDRESS MODEL; harness model add; harness part add FOLDER. 2 tests. Whatever speaks like Anthropic or OpenAI goes by address. Anything else is a package of some 30 lines, which somebody has to write. There is none ready for Google or Bedrock, and what a package says about its tokens is believed.
- `ext-panel` missing. No test. You can write a whole face of your own. You can't add to ours.
- `ext-reload` verified end-to-end. Use: save the file, with `any` as its mark. 2 tests. Servers, people and channels need `harness restart`.
- `ext-test` verified end-to-end. Use: harness part test; bin/exam. 3 tests. Scenarios need the program `exam`, which isn't in what is installed.
- `ext-serve` fixture-only. Use: packs/protocols/mcp_server.py NAME [AGENT], as an MCP server in the settings of the other program. 6 tests. Tried with the official Python library of the protocol and with no program that people use. It can ask and look for the answer later, and nothing else: no recall of its own, no files, one open question for each name. The name isn't proved, so any program of yours can take it. A program that knows the socket can do all of it.
- `ext-openai-api` fixture-only. Use: packs/protocols/api.py, then http://127.0.0.1:8317/v1 with the key in api.key. 4 tests. Tried with the libraries of OpenAI and Anthropic, and with no chat app. Only the newest words are passed on, so changing the history does nothing. An app that asks for a title behind your back says that to the agent.

## Sharing and moving

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I take a whole ready-made agent from somebody, and it works after I put in my keys | **●** | ● | ○ | ◔ | ◔ | ◔ | ? | ○ | ○ | ? | ◔ | – |
| I get exactly the version that was looked at, and it doesn't change under me | **●** | – | ○ | ○ | ◔ | ○ | ? | ? | ? | ? | ◔ | – |
| Before I take or update something, I see what changes, and above all which rights | **●** | ◔ | ● | ◔ | ? | ○ | ? | ◔ | ? | ? | ? | – |
| I take the newer version of a shared agent and keep what is mine, and can go back | **●** | ● | ◔ | ○ | ◔ | ○ | ? | ? | ? | ? | ? | · |
| I give one agent away, or move it, as one file | **●** | ● | ◔ | ? | ◔ | ? | ? | ○ | ○ | ◔ | ○ | – |
| I share one skill, and others install it by its address | **●** | ○ | ○ | ○ | ◔ | ○ | ? | ◔ | ◔ | ◔ | ○ | – |
| I back it up, and bring it back on a new machine | **●** | ● | ○ | ◔ | ? | ? | ? | ? | ○ | ◔ | ○ | · |
| My whole setup is written in files that I keep in Git and roll out from there | **●** | ○ | ○ | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ◔ | ○ | – |

- `share-install` verified end-to-end. Use: harness agent install SOURCE. 4 tests. From a folder, a Git repository or an archive. What it needs, such as keys and servers, is listed, and you give each by hand. An archive behind https was never tried with a real server.
- `share-pin` verified end-to-end. Use: harness.lock; harness part add NAME@VERSION. 3 tests. Each file is held by its digest, for agents, parts, skills and checks. Nothing is signed, so a mark says that it is the same as before, and not who wrote it.
- `share-preview` verified end-to-end. Use: harness agent plan; harness part update; checks/agents for CI. 4 tests. For agents, parts, skills, checks and imports. For a pack with a setup.py it is what that program prints.
- `share-update` verified end-to-end. Use: harness agent update NAME; harness agent rollback NAME. 3 tests. What the agent remembers isn't rolled back with it.
- `share-export` verified end-to-end. Use: harness agent export NAME --archive FILE; harness backup FILE. 3 tests. To give one away: without memory, keys and people. To move one with its memory: a backup, from which one agent alone comes back.
- `share-skill` verified end-to-end. Use: harness part publish FOLDER --to SHELF; harness part add NAME. 1 test. From a shelf, which is a folder or a Git repository. A skill that lies somewhere else is copied by hand.
- `share-backup` verified end-to-end. Use: harness backup FILE [--only NAME]; harness restore FILE [--only NAME [--as NEW]]. 3 tests. While it runs. Keys and the files that agents work with are left out and named, unless you ask for them. The file isn't encrypted. A key that somebody wrote into a message or into the arguments of a server can't be recognized. What was open isn't gone on with by itself: the agent asks you. One agent can be brought back alone, and then the harness has to be stopped for a moment. Nothing makes a backup by the clock.
- `share-declared` verified end-to-end. Use: harness agent init; validate; plan; apply; diff; checks/agents in your CI; services.harness on NixOS. 5 tests. Agents one by one. The home around them, with providers, people and channels, is files too, but no command plans changes to it. On NixOS the module writes the settings and brings the agents at a commit. A whole NixOS machine was tried in an emulator, with a pretend model, and no real one.

## Many agents, many people

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| It gives parts of a big task to helpers and puts the results together | **●** | ○ | ○ | ◔ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | – |
| Several agents work through one list of tasks, and I see how far they are | **●** | ○ | ○ | ? | ? | ◔ | ◔ | ? | ◔ | ◔ | ? | – |
| I have several agents, for work and for home, and they know nothing of each other | **●** | ○ | ○ | ◔ | ○ | ◔ | ◔ | ◔ | ○ | ◔ | ○ | – |
| My agent works with an agent of somebody else | **◐** | ○ | ○ | ? | ? | ◔ | ? | ◔ | ○ | ○ | ○ | – |
| My family or team uses one agent, and each only gets what is meant for them | **◔** | ○ | ○ | · | ◔ | ◔ | ? | ? | ◔ | ◔ | ◔ | – |
| A short program leads many helpers, instead of the model deciding each step | **●** | ○ | ○ | ◇ | ○ | ○ | ○ | ○ | ○ | ? | ○ | – |
| It handles hundreds of files or answers with one small program, instead of hundreds of steps | **●** | ○ | ○ | ○ | ○ | ◔ | ○ | ○ | ○ | ? | ? | – |

- `team-helpers` verified end-to-end. Use: hire; checks/delegation/setup.py add AGENT. 6 tests. 8 at once. A helper can't have helpers. What each was held to is checked once, when it is done. With the check `delegation` it is looked at again at the end, over days, also if another helper took over. No real model has worked with that check yet.
- `team-board` verified end-to-end. Use: packs/teams/teams.py setup AGENT, run, start, add, list; /board. 6 tests. Tried with a pretend model only. You start the board yourself and it has to keep running. A list in the terminal and the chat, and no page. Which files a job changes is a promise and not a wall. Whether a crew does better than one agent isn't known, and two earlier measurements say that it doesn't. The bridge to Agent Workspace was tried with a server of our own, whose tools have other names than today's.
- `team-separate` verified end-to-end. Use: harness new NAME. 3 tests. Telegram reaches one of them for each home.
- `team-a2a` fixture-only. Use: packs/protocols/peer.py for those who write to it, and the part colleague to write to them. 4 tests. Tried with the official library and with two harnesses of different owners, and with no agent of another make. No streaming, no files on the way out, and one open task for each peer.
- `team-many-people` partial. Use: the file people. 3 tests. It knows who speaks. All it knows about anybody is in one memory, so what it tells whom is up to the model.
- `team-script` verified end-to-end. Use: loop() in a part. 3 tests. You write it. The agent doesn't write one for itself.
- `team-code-mode` verified end-to-end. Use: the tool `code`. 3 tests. In our own small JavaScript, without modules or async.

## What it costs

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I see what it costs, by day and by model | **●** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ◔ | ○ | – |
| Small jobs go to a cheap model by themselves | **○** | ○ | ○ | ◇ | ○ | ○ | ◔ | ? | ○ | ○ | ○ | – |
| If a provider is down, another one takes over | **●** | ○ | ○ | ? | ? | ○ | ? | ? | ? | ○ | ○ | – |
| Long conversations stay cheap, because what didn't change isn't paid for in full again | **○** | ○ | ○ | ○ | ○ | ○ | ○ | ? | ? | ? | ◔ | – |
| It is small: little memory, little on disk, few words sent with each request | **●** | ◔ | ◔ | ○ | ? | ◔ | ? | ? | ? | ○ | ○ | ○ |

- `cost-usage` verified end-to-end. Use: harness usage; harness cost [NAME] [--by agent,day,kind,about,model,part,channel,woke,worker] [--json]; the page. 5 tests. Only with prices in the settings. The log doesn't say which model a reader was, so its row says `not noted`, and not what the daily limit was on earlier days. It goes through all of a life each time it is asked.
- `cost-small-jobs` implemented but unverified. Use: helper NAME. 2 tests. For readers and for sorting out. The tests see that the setting is read and that somebody else is asked. None sees that the cheaper model gets the request. A worker can't be given a model of its own.
- `cost-fallback` verified end-to-end. Use: model main spare. 3 tests. None that we know of.
- `cost-cache` implemented but unverified. Use: cache 1h. 4 tests. The tests see that what is sent stays the same and is marked. None goes through the installed program and counts what a provider kept. With one real provider it was measured (docs/journal.md).
- `cost-light` verified end-to-end. Use: nothing to do, it is always so. 2 tests. About 1 MB while it waits. Requests of a long life are 12.2 KB and were meant to be 5. With the same tasks it cost 0.22 times what Hermes did and as much as Pi (docs/evidence.md).

## Running it

| | Blood | Hermes | OpenClaw | Pi | OpenCode | Claude | Codex | Goose | Letta | NullClaw | ZeroClaw | loop |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| I see in my own monitoring what it did and how long it took | **●** | ○ | ○ | ? | ○ | ○ | ○ | ○ | ? | ◔ | ○ | – |
| I change its settings by clicking, or by telling it | **●** | ○ | ○ | ◔ | ○ | ◔ | ◔ | ○ | ◔ | ◔ | ○ | · |
| I play back what happened, and try a change against months of life in seconds | **●** | ? | ◔ | ◔ | ? | ◔ | ◔ | ? | ? | ? | ◔ | – |
| One machine carries thousands of agents | **○** | ◔ | ◔ | ◇ | ◔ | · | · | ? | ◔ | ◔ | ◔ | · |
| I build it into a program of my own | **●** | ○ | ◔ | ○ | ○ | ○ | ○ | ○ | ◔ | ◔ | ◔ | ◇ |
| I run it in a container | **◔** | ○ | ○ | ○ | ○ | ○ | ? | ○ | ? | ○ | ○ | ◇ |
| It works without the internet | **◔** | ○ | ○ | ○ | ○ | ? | ○ | ○ | ◔ | ○ | ○ | ◔ |

- `ops-traces` verified end-to-end. Use: harness trace NAME [N]; --otel FILE; --send. 2 tests. A file in OpenTelemetry's JSON, or sent to the one address that the owner wrote into broker.settings. Not by itself while it happens: something has to call it now and then. The lines were read by OpenTelemetry's own protobuf package, and never by a real collector.
- `ops-settings-page` verified end-to-end. Use: harness desk. 3 tests. By clicking, on this machine. Not from the phone, and not by telling the agent. The page can't make or remove agents, add parts, make backups or set keys.
- `ops-replay` verified end-to-end. Use: harness replay NAME [--trail FILE] [--against FILE]; bin/exam replay; bin/exam SCENARIOS. 4 tests. `harness replay` repeats the state and every decision of the harness, and names the first that a changed version or setting would make another way. What models, tools and people said is taken as it was, so a changed prompt can't be tried like that. The settings are those of now, as the log has none. The scenarios run through the program `exam`, which isn't installed.
- `ops-many` implemented but unverified. Use: harness new NAME, again and again. 3 tests. In the installed program the tests have a dozen agents at once. A million at rest was measured in the test host. Real agents with real models at that number were not.
- `ops-embed` verified end-to-end. Use: libharness.so, harness.h. 5 tests. The small agent only: no programs, no MCP, no helpers. A message can't come in between, only a stop. Tried from C, Rust and Python on Linux x86-64.
- `ops-docker` partial. Use: docker compose -f container/compose.yaml up -d. 3 tests. You build the image yourself, as none is offered. Programs of an agent need three exceptions from Docker's rules, and without them they are refused. Podman and Kubernetes weren't tried.
- `ops-offline` partial. Use: a model at http://127.0.0.1. 2 tests. Nothing calls home. With a model on this machine nothing else is needed. The tests run with pretend models on this machine, which isn't the same as a real one without a line.
