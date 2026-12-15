# Built-in presets

Each folder here is a preset: a set of settings, rules, prompts, a character and wording that
turns the assistant into a different one. A home names the presets it uses in its
`config.json`, each over the one before:

```json
{ "presets": ["chief-of-staff", "short-answers"] }
```

or from the terminal: `assistant preset use chief-of-staff short-answers`.
`docs/presets.md` explains the whole system; this file is about the folder.

## What is here

The plain assistant, with no preset, has full power with no asks at all: it runs commands,
writes files, uses the network and your accounts without asking, also after reading someone
else's text. Every preset here is a character on top of that. `careful` is the way back to
asking before every effect, with the outside-text guard on.

Whole characters (pick one):

| Preset | For |
|---|---|
| `quiet` | Speaks when spoken to. No ideas, no morning message, almost nothing unprompted. Does all of what it is asked. |
| `chief-of-staff` | Runs your day: morning brief, evening wrap-up, weekly review, work prepared before you ask. |
| `autopilot` | The most capable: acts first and reports after, carries out prepared work, applies changes to itself, with a daily report. |
| `builder` | A terse coding partner. Commits and pushes branches; asks before it throws work away or releases. |
| `researcher` | Reads widely and shows its sources. Web search, long structured answers, a weekly reading digest. |
| `coach` | A warm daily check-in that asks more than it tells, and no shell work. |
| `careful` | Asks before every action with an effect, as the assistant did before version 0.5. |
| `family` | For someone who is not technical. Builds on `careful`: plain words, no shell, everything that does something asks. |
| `locked-down` | Builds on `careful`, to the extreme. No network, outside content never reaches memory, approvals expire fast. |

Small ones that stack on any character:

| Preset | Changes |
|---|---|
| `short-answers` | How it writes: brief, little explanation, no emoji. |
| `thorough-answers` | How it writes: the answer, then the reasoning, with terms explained. |
| `everyday-modes` | Adds the modes `focus`, `holiday` and `night`. Switch one on with `/mode focus`. |
| `lang-es` | Spanish, for what the model writes and for what the code says. |

## What a preset folder holds

```
<name>/
  preset.json      { "description", "extends": [names], "config": {...}, "policy": {...} }
  prompts/*.md     prompt files that replace the built-in ones of the same name, or new ones its routines use
  SOUL.md          the character, used while the home's own SOUL.md is untouched
  words.json       sentences the assistant's own code says, reworded
  skills/<n>/SKILL.md   skills that come with it
```

Every part is optional. `config` is shaped like `config.json` and names only what differs.
`policy` is shaped like `policy.json`; its lists (`allow`, `alwaysAsk`, `deny`, `outside`) are
added to the rules in force and can never take one away.

## Making one

- `assistant preset new <name>` makes an empty one in the home's `presets/` folder.
- `assistant preset save <name>` turns a home's own setup into one, to hand to someone else.
- Or copy a folder from here into the home's `presets/` folder and change it. One there with
  the same name as a built-in one is used in its place.

Then `assistant preset check <name>`, and `assistant preset add <name>`.

## Rules for the built-in ones

- Every preset passes `preset check`, and `test/presets.test.ts` holds each one to it.
- No preset here lets the assistant read a credential. `careful`, `family` and `locked-down`
  have the outside-text guard on, and still ask before a push, `sudo`, `rm`, `ssh`, `scp`,
  `rsync` or an upload. The test tries each against the real rules.
- Prompts and SOUL files are product code: plain, direct sentences, no hype, no em-dashes.
- None of these characters has been run against a real model yet. The prompts are a first
  version to tune.
