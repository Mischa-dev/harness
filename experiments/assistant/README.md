# Assistant

A personal assistant that runs all day on your own machine and does real work there, the way you would yourself. **Out of the box it acts without asking:** it runs commands, reads and writes your files, uses the network, commits and pushes with git, installs packages, starts and stops services, sends messages and email from your accounts, drives coding agents and a browser, and changes its own prompts and setup. Its point is initiative: it remembers, follows up on what it promised, watches the things you name, prepares work before you ask, and brings you ideas. One assistant serves one person: everything that is yours lives in one home folder, and a second person gets a home and an assistant of their own.

**No approval cards by default, also after it reads other people's text.** That is the trade-off you should know: anyone who can put text in front of it (an email to you, a web page it reads, a webhook) could try to steer what it does, and only the model's judgement stands in the way. Four things hold anyway and cost it no power, because they refuse rather than ask: it uses your keys and passwords without ever seeing them, it cannot read another person's home, it never writes its own rules, and it cannot change its own setup after reading outside text. Everything it does is in the activity log (`node main.ts logs`) and in "What it did" on the dashboard, and changes it makes to files are kept so they can be undone. To have it ask after reading someone else's text, switch on the outside-text guard: `node main.ts rules guard on`. [docs/security.md](docs/security.md) argues each of these.

**Want it to ask first?** The first question of `node main.ts setup` is how much it should do by itself: choose careful, and it asks before every command with an effect, every write outside its folders, every message it sends. Or at any time:

```sh
node main.ts preset add careful   # ask before acting, as versions before 0.5 did
```

**It becomes a different assistant for each person.** A quiet helper that only answers, a chief of staff that runs your day, a coach that checks in, a coding partner, an assistant for a grandparent where everything asks first: these are presets, whole characters you choose and stack, and nothing about them is fixed in code. Modes change how it behaves for a while, and every setting, rule, prompt and sentence it says can be changed on top. Three commands show it:

```sh
node main.ts setup --preset chief-of-staff,everyday-modes   # a character, with the modes focus, holiday and night on top
node main.ts preset list                                     # the characters there are, and what each changes
node main.ts mode focus 2h                                   # fewer interruptions for two hours, then back to normal
```

[docs/personalising.md](docs/personalising.md) is the guide to making it yours. Like everything else here, the presets have been tested with a scripted stand-in for the model, not with a real one: see "Where it stands".

You talk to it in a dashboard in your browser, from a terminal, or from Telegram.

## What it needs

- Node 22.18 or newer. There is no build step: Node runs the TypeScript as it is.
- `tar`, for backups only.
- A model. The model loop is [Pi](https://github.com/earendil-works/pi), so the assistant uses whatever Pi can reach: your ChatGPT/Codex login, or an API key for a provider. Setting it up is step 3 below.
- Linux or macOS. It was built and tested on Linux.

## Quick start

The commands here were run in a throwaway home while this page was written, with three exceptions: `npm install` (the packages were already there), and `npx pi` and `start`, which need your login. The commands of step 6 were run against the demo, which has a script in place of the model.

**1. Install.**

```sh
cd experiments/assistant
npm install
```

**2. Make your assistant.** This asks ten short questions, most important first: who you two are, the model, what kind of assistant you want, how much it does by itself, what it may do alone (each kind of action: do it, ask me first, or never), how much it starts on its own, quiet hours, spending, where it reaches you, and anything to watch. Each comes preselected; Enter keeps what is shown in brackets. Then it shows everything in plain words and saves nothing until you say yes. It makes the home folder, `~/.assistant`.

```sh
node main.ts setup
```

To answer nothing and take the defaults (full power, nothing asks): `node main.ts setup --yes --name Nyx --owner Sam`. To start from a character: add `--preset <name>`. To have it ask first: add `--power careful`, or only for some kinds of action: `--ask send,pay --never delete`. You can also skip this step: the dashboard asks the same questions the first time you open it (Welcome), and both can be run again at any time ([docs/onboarding.md](docs/onboarding.md)).

**3. Give it a model.** One of these two. You do this yourself: nothing in this folder can sign in for you.

- Your ChatGPT/Codex login. Run Pi once, type `/login`, pick the provider and follow what it says, then leave with Ctrl+C:

  ```sh
  npx pi
  ```

- Or an API key. This asks for the value without showing it and keeps it in the home, readable by you only:

  ```sh
  node main.ts keys set OPENAI_API_KEY
  ```

Then see what you can use, and choose:

```sh
node main.ts models                                         # by provider; "models gpt" lists the ones that match
node main.ts config set profiles.main.model <provider/id>   # for example the id that "models" marked as usable
```

**4. Check.** One line per thing, each `ok`, `warning` or `problem`, and one next step at the end. It calls no model.

```sh
node main.ts doctor
```

**5. Start it.** It prints the dashboard link, which signs your browser in. Ctrl+C stops it, and what it was doing is picked up at the next start. (This step was not run for this page: see "Where it stands".)

```sh
node main.ts start
```

**6. From another terminal:**

```sh
node main.ts chat        # talk to it here
node main.ts status      # what it is doing and what waits for you
node main.ts cards       # approvals, questions and ideas that wait for your answer
node main.ts open        # the dashboard link again
```

To keep it running in the background, started with the machine: `node main.ts service install --now` ([docs/running.md](docs/running.md)). To type `assistant` instead of `node main.ts` from any folder, link `bin/assistant` into your PATH (same page). The other pages write commands as `assistant <command>`.

## A short tour

**It acts, and shows you what it did.** Every tool call still passes a wall of rules in code before it runs, but by default the wall lets ordinary work through: commands, files, the network, your accounts. It refuses to read credentials or touch its own rules, and after outside text it may not change its own setup; with the outside-text guard on, it also asks before anything with an effect. Asking is replaced by being able to look back: `node main.ts logs` lists everything it did, and file changes can be undone. Make one thing ask every time, or see what a call would do, without running anything:

```sh
node main.ts rules test bash "git push"
node main.ts rules ask "Bash(git push*)"
```

**It works on a schedule.** Five routines ship: a heartbeat, a morning brief, a daily sweep for work nobody asked for, an evening reflection, and a weekly look at itself. See them, and see exactly what one would be told:

```sh
node main.ts routine
node main.ts prompt --routine morning
```

**You decide how forward it is.** How much it may do (full power, careful, locked down) is one choice; how much it does unasked is another. Initiative goes from 1 (only answers) to 4 (acts on its own judgement, and reports afterwards). Quiet hours, a daily cap on messages and a cap on spend keep it from wearing you down:

```json config
{
  "initiative": 3,
  "quietHours": ["22:30", "07:30"],
  "limits": { "dailyCost": 5, "notifyPerDay": 6 }
}
```

That is a piece of `config.json` in your home. `node main.ts config set initiative 3` writes the same thing, and checks it first.

**It notices things.** A source is something it watches so you do not have to: a web page, a feed, a file, a mailbox, the output of a program. A webhook lets a service outside tell it something. Text from outside is never trusted to give instructions: the model is told it is information, the turn is marked, and with the outside-text guard on it asks before every action with an effect beyond its own folders.

**It prepares, and carries out.** When something comes in that you will have to deal with, it can get a draft or the right document ready and keep it under "Ready for you", quietly, until you say "do it". For the kinds you allow, it carries out what it is sure of at once and tells you after.

**It has hands.** It can hand a programming job to a coding agent on your machine, drive a browser, send mail from your account, and use passwords and tokens by placeholder without ever seeing them ([docs/agents.md](docs/agents.md), [docs/browser.md](docs/browser.md), [docs/mail.md](docs/mail.md), [docs/secrets.md](docs/secrets.md)). On its own machine it keeps programs running across restarts, works in a worktree per job, installs services, deploys with automatic rollback and opens tunnels, and every change it makes there is written down with how to undo it ([docs/host.md](docs/host.md)).

**Its words are yours to change.** How it behaves, what each routine is told and what each initiative level means are files in `prompts/`. Put a file of the same name in your home's `prompts/` folder and yours wins. The sentences its own code says (card titles, buttons, notices) can be reworded too, in the home's `words.json`.

**It changes with you.** Choose a character and stack small presets on it, tell it how to talk (language, length, tone), switch a mode on for an afternoon, and let it change its own settings, words, prompts and even its code to fit you, each change with Undo. [docs/personalising.md](docs/personalising.md) goes through each, in the order you meet them.

**The dashboard** leads with what it did by itself since you last looked, with Undo where a change can be taken back, then shows what is waiting for you, what it is doing now, the conversation, every piece of work with each step it took, its memory, the settings and rules, usage, and the exam results. [docs/dashboard.md](docs/dashboard.md) walks through it.

## Where to change what

[docs/map.md](docs/map.md) starts from what you want to change (a model, a schedule, a limit, a rule, its character, a mode, a sentence, what it watches, how it reaches you) and names the exact setting, file or command. From a terminal: `node main.ts map quiet hours`.

## Where it stands

This is version 0.5.0, and it is honest to call it untried:

- **No run with a real model yet.** Everything here was built and tested with a scripted stand-in for the model. The loop, the rules, the queue, the presets and modes, and the dashboard are exercised by more than 700 tests; how well a real model behaves inside them is not known. That a preset changes the settings, rules and words is tested; how differently a real model then behaves is not. The exam ([docs/exam.md](docs/exam.md)) is how to find out, and it has not been run against a model either.
- **Full power has not met a real model.** That the rules let ordinary work through, refuse credentials and, with the guard on, ask after outside text is tested call by call. What a real model then does with that freedom on your machine, including with a planted instruction in a mail it reads, is not known. Until you have watched it for a while, read `node main.ts logs` at the end of the day, or start with `--power careful` and take it away later.
- **The sandbox has never run.** The code that wraps shell commands in an operating-system sandbox is written and its command lines are tested, but no machine it was built on could run one.
- **Live services are untested.** Telegram, the other channels, mail, web search providers and voice transcription are tested against recorded or made-up answers, never against the real service.
- **The background service files** for systemd and launchd are generated and checked as text. They were not installed on a real machine.

Expect rough edges at each of these the first time. `node main.ts doctor` and the activity log (`node main.ts logs`) are the places to look.

## The pages

[docs/README.md](docs/README.md) lists every page in reading order. The ones most people want:

| Page | What it is for |
|---|---|
| [docs/running.md](docs/running.md) | Install, sign in to a model, run it as a service, update, back up, move it |
| [docs/cli.md](docs/cli.md) | Every terminal command |
| [docs/personalising.md](docs/personalising.md) | Making it yours: how much it may do, presets, modes, style, words, proposals |
| [docs/map.md](docs/map.md) | Where to change what |
| [docs/configuration.md](docs/configuration.md) | Every setting |
| [docs/security.md](docs/security.md) | Full power, the guards that refuse, the outside-text guard you can switch on, the rules, secrets, the sandbox, redaction |
| [docs/architecture.md](docs/architecture.md) | How it works inside |
| [docs/extending.md](docs/extending.md) | Adding a tool, a channel, a command or a part of your own |
| [docs/glossary.md](docs/glossary.md) | The words used here |
| [CHANGELOG.md](CHANGELOG.md) | What each round of work brought |

## Working on it

```sh
npm test             # every test, with a scripted model; none calls a real one
npm run typecheck
npm run docs         # refresh the generated pages after adding a setting, a tool or a part
```

The code is in `src/`, the prompts in `prompts/`, the exam's scenarios in `exam/scenarios/`. [docs/architecture.md](docs/architecture.md) is the place to start reading.
