# Assistant

A personal assistant that runs all day on your own machine, and whose point is initiative: it remembers, follows up on what it promised, watches the things you name, prepares work before you ask, and brings you ideas, while asking first before anything with an effect. One assistant serves one person: everything that is yours lives in one home folder, and a second person gets a home and an assistant of their own. Every part of it can be swapped or left out, and every behaviour that is a matter of words is a prompt file you can edit.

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

**2. Make your assistant.** This asks a few questions (what kind of assistant you want, its name, yours, your timezone, the model, quiet hours, how much it may do unasked) and makes the home folder, `~/.assistant`. Enter keeps what is shown in brackets.

```sh
node main.ts setup
```

To answer nothing and take the defaults: `node main.ts setup --yes --name Nyx --owner Sam`. To start from a character: add `--preset <name>`.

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

**It asks before it acts.** Every tool call passes a wall of rules before it runs. Reading is free, effects ask until you allow them, and some things are refused outright. A yes is for one exact action. Try a rule without running anything:

```sh
node main.ts rules test bash "git push"
node main.ts rules allow "Bash(git commit)"
```

**It works on a schedule.** Five routines ship: a heartbeat, a morning brief, a daily sweep for work nobody asked for, an evening reflection, and a weekly look at itself. See them, and see exactly what one would be told:

```sh
node main.ts routine
node main.ts prompt --routine morning
```

**You decide how forward it is.** Initiative goes from 1 (only answers) to 4 (acts wherever the rules allow, and reports afterwards). Quiet hours, a daily cap on messages and a cap on spend keep it from wearing you down:

```json config
{
  "initiative": 3,
  "quietHours": ["22:30", "07:30"],
  "limits": { "dailyCost": 5, "notifyPerDay": 6 }
}
```

That is a piece of `config.json` in your home. `node main.ts config set initiative 3` writes the same thing, and checks it first.

**It notices things.** A source is something it watches so you do not have to: a web page, a feed, a file, a mailbox, the output of a program. A webhook lets a service outside tell it something. Text from outside is never trusted to give instructions: after reading any, the turn asks before every action with an effect.

**It prepares.** When something comes in that you will have to deal with, it can get a draft or the right document ready and keep it under "Ready for you", quietly, until you look.

**Its words are yours to change.** How it behaves, what each routine is told and what each initiative level means are files in `prompts/`. Put a file of the same name in your home's `prompts/` folder and yours wins. The sentences its own code says (card titles, buttons, notices) can be reworded too, in the home's `words.json`.

**It changes with you.** Choose a character and stack small presets on it, tell it how to talk (language, length, tone), switch a mode on for an afternoon, and let it propose changes to itself that you accept or undo. [docs/personalising.md](docs/personalising.md) goes through each, in the order you meet them.

**The dashboard** shows what it is doing now, the conversation, every piece of work with each step it took, its memory, the settings and rules, usage, and the exam results. [docs/dashboard.md](docs/dashboard.md) walks through it.

## Where to change what

[docs/map.md](docs/map.md) starts from what you want to change (a model, a schedule, a limit, a rule, its character, a mode, a sentence, what it watches, how it reaches you) and names the exact setting, file or command. From a terminal: `node main.ts map quiet hours`.

## Where it stands

This is version 0.4.0, and it is honest to call it untried:

- **No run with a real model yet.** Everything here was built and tested with a scripted stand-in for the model. The loop, the rules, the queue, the presets and modes, and the dashboard are exercised by more than 500 tests; how well a real model behaves inside them is not known. That a preset changes the settings, rules and words is tested; how differently a real model then behaves is not. The exam ([docs/exam.md](docs/exam.md)) is how to find out, and it has not been run against a model either.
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
| [docs/personalising.md](docs/personalising.md) | Making it yours: presets, modes, style, words, proposals |
| [docs/map.md](docs/map.md) | Where to change what |
| [docs/configuration.md](docs/configuration.md) | Every setting |
| [docs/security.md](docs/security.md) | The rules, outside content, the sandbox, redaction |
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
