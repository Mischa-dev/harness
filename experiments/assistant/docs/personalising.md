# Making it yours

One assistant can be a very different one for each person: a quiet helper that only answers, a chief of staff that runs your day, a coach that checks in, a coding partner. None of that is fixed in code. It is all one idea: **layers**. Each layer can say something about the settings, the rules, the words the model is told, the character and the sentences the assistant says itself, and a higher layer wins over a lower one.

This page goes through the layers in the order you meet them, from the biggest change to the smallest. Each step says what it is, the command, the place on the dashboard, and the page with the details. Everything on the dashboard is under **Make it yours**.

| Step | What you change | Command | Details |
|---|---|---|---|
| 1 | How much it may do by itself | `assistant setup --power <level>` | [security.md](security.md) |
| 2 | Its whole character | `assistant setup --preset <name>` | [presets.md](presets.md) |
| 3 | A small piece on top | `assistant preset add <name>` | [presets.md](presets.md) |
| 4 | One setting | `assistant config set <path> <value>` | [configuration.md](configuration.md) |
| 5 | How it talks | `assistant config set settings.style.<what> <value>` | [style.md](style.md) |
| 6 | How it behaves for a while | `assistant mode focus 2h` | [modes.md](modes.md) |
| 7 | Its words | the home's `prompts/` and `words.json` | [words.md](words.md) |
| 8 | Changes it makes to itself | `/tune` and `/changes` in chat, and Undo | [tuning.md](tuning.md) |
| 9 | A preset of your own | `assistant preset save <name>` | [presets.md](presets.md) |

## 1. Choose how much it may do by itself

This is the first question `setup` asks, because it decides more than any other. There are four answers:

| Level | What it means | How it is written |
|---|---|---|
| Full power (the default) | It runs commands, writes files, uses the network and your accounts, sends messages and mail, and changes its own setup, with no approval cards at all. That includes after it reads text someone else wrote, so anyone who can put text in front of it (an email to you, a web page it reads) could steer what it does. Undo and "What it did" on the dashboard are how you see and reverse it. | Nothing: this is what a fresh home does. |
| Full power, with the outside-text guard | The same, except after it reads text someone else wrote (an email, a web page, a webhook): then anything with an effect beyond its own folders, and any write to its memory, asks, for the rest of that turn. | Two rule values in `policy.json`: `"afterOutside": "ask"` and `"taintedMemory": "ask"`, written by `assistant rules guard on`. |
| Careful | It asks before every command with an effect, every write outside its own folders, every message it sends, every push and every delete, until you allow that kind of thing. This is how the assistant worked before version 0.5. | The preset `careful`. |
| Locked down | Careful, and no network at all, outside text never reaches its memory, and approvals expire within the hour. | The preset `locked-down`. |

```sh
assistant setup --power careful          # or full, guarded, locked-down; the rest of setup asks as usual
assistant preset add careful             # the same, without setup
assistant preset remove careful          # back to full power
```

`assistant doctor` says which level is in force on its first lines. Whatever the level, these hold, because they refuse rather than ask: credentials are used but never read, another person's home is never read, its own rules are never written by its tools, its own setup cannot be changed from a turn that read outside text, and everything it does is in the activity log. [security.md](security.md) argues each of them, and says what the guard does and does not catch.

## 2. Choose a character

A preset is a folder that reshapes the assistant: settings, rules, the words the model is told, a character (`SOUL.md`) and reworded sentences, in one. Choosing one is the biggest change you can make in one step, and the easiest to take back, because it never writes over anything of yours.

```sh
assistant setup                          # the first question is "What kind of assistant do you want?"
assistant setup --preset chief-of-staff  # the same, without the question
assistant preset list                    # the presets there are, with a line each
assistant preset show coach              # what one changes, in words
assistant preset use coach               # make it the one in use
```

These ship with it, as whole characters: `quiet`, `chief-of-staff`, `autopilot`, `builder`, `researcher`, `coach`, `family` and `locked-down`, and `careful`, which only changes how much it asks. "The plain one" is no preset at all: the defaults, full power, and what you set yourself. Every character keeps the power level you chose, except `family` and `locked-down`, which build on `careful`. `setup` says in a few lines what the preset you chose changes, and `assistant doctor` says which presets are in force.

On the dashboard: **Make it yours**, the **Character** tab, which shows the presets side by side and, before you switch, exactly what would change.

## 3. Stack small ones on top

Some presets are small on purpose, made to lie over a character: `short-answers`, `thorough-answers`, `everyday-modes` (which brings the modes `focus`, `holiday` and `night`) and `lang-es` (the assistant in Spanish, and the worked example of a language). Name several and each lies over the one before:

```sh
assistant preset add short-answers                 # on top of what is in use
assistant preset remove short-answers
assistant preset use coach short-answers           # the whole list, in this order
assistant setup --yes --preset coach,short-answers # the same, from setup
```

That is one setting, `presets`, in `config.json`:

```json config
{
  "presets": ["chief-of-staff", "everyday-modes", "short-answers"]
}
```

A preset can build on another (`"extends"` in its `preset.json`); the one it builds on is put in first. A preset's rules are added to yours and never take one away: a preset cannot quietly drop a "never allowed" or an "always ask". `assistant preset use none` goes back to the plain one.

## 4. Change single settings

Whatever you set yourself lies over every preset. So a preset is a starting point, never a cage: take `chief-of-staff` and still say that it should send fewer messages.

```sh
assistant config set limits.notifyPerDay 6
assistant config get limits.notifyPerDay     # says where the value comes from: the default, a preset by name, or your file
assistant preset diff                        # everything in which this home differs from a fresh one, and where each comes from
```

On the dashboard: **Settings**, and the **What is different** tab of Make it yours, which lists everything in which this assistant differs from a fresh one and says, for each, who decided it: you, a preset, a mode, `config.local.json` or the environment. [map.md](map.md) says where every setting lives.

## 5. Tell it how to talk

Style is how it writes to you: the language, how long, the tone, plain text or formatting, emoji, how much it explains. Each is a word you choose; what each word means is a block of text in `prompts/style.md` that you can change. A channel or a lane can have its own: plain short text in Telegram, terse reports from background work.

```sh
assistant config set settings.style.length brief
assistant config set settings.style.tone warm
assistant config set settings.style.channels.telegram '{"format":"plain"}'
```

On the dashboard: Make it yours, **How it talks**. Details in [style.md](style.md).

## 6. Switch modes for a while

A mode is a way of behaving that you switch on for a while and that goes away by itself: fewer messages while you focus, nothing unasked on holiday, a gentler manner at night. A mode is a set of settings and presets that lies over your own while it is on. It can also switch itself on by the clock.

```sh
assistant mode                 # the modes there are, which are on, until when
assistant mode focus 2h
assistant mode holiday 1d
assistant mode off             # every mode that is on, off now
```

In chat: `/mode focus 2h`, `/mode off`. On the dashboard: a mark in the top bar for every mode that is on, and Make it yours, **Modes**. Define your own under `modes` in the settings:

```json config
{
  "modes": {
    "deep-work": {
      "description": "Mornings with no interruptions",
      "when": { "from": "08:00", "to": "11:00", "days": ["mon", "tue", "wed", "thu", "fri"] },
      "presets": ["short-answers"],
      "config": { "initiative": 1, "limits": { "notifyPerDay": 1 } }
    }
  }
}
```

Details in [modes.md](modes.md). This is not the rules mode (`careful` or `trusted`), which is `assistant rules mode`.

## 7. Change its words

There are two kinds of words, and each has its own place.

- **What the model is told** is prompt files: how it behaves (`system.md`), what each routine does (`morning.md`, `sweep.md`), what each initiative level means, what each style word means. Copy a file from the checkout's `prompts/` into the home's `prompts/` and edit it; yours wins over a preset's and the built-in one. `assistant prompt --routine morning` prints exactly what a routine would be told, and lists for each prompt file the layer it comes from.
- **What the code says** is sentences: card titles, button labels, notices, the answers to chat commands. Each has a key, and the home's `words.json` rewords any of them:

```sh
assistant words list approvals          # the sentences, with their keys and where each wording comes from
assistant words set approvals.approved "Done, going ahead."
assistant words reset approvals.approved
```

On the dashboard: Make it yours, **Words**. `assistant doctor` says when a line in `words.json` will not be used (a key nobody has, a `{{value}}` dropped). Details in [words.md](words.md).

## 8. Let it change itself

The assistant notices what you keep correcting (always "shorter", always declining one kind of idea) and changes its own settings, words, prompts, presets and skills to fit. From a turn that read no outside content a change is made at once, and you are told in one line with an **Undo** button. Three kinds still wait on a card for your yes: a change from a turn that read outside content, a change that loosens the rules or raises a spending limit, and every change if you set `settings.tuning.apply` to `"ask"` (the `careful` preset does). A change to its own code is made on a branch by a worker, tested, and offered for you to merge ([self.md](self.md)). Every change is kept in one log, and each can be undone.

In chat: `/tune` asks you a few questions about how you want it to work and ends in changes, `/changes` lists what changed lately and by whom, and `/changes undo <number>` puts one back. On the dashboard: Make it yours, **Proposals**, with the log and its Undo buttons. `settings.tuning.enabled` set to `false` stops all of it for settings and words; `settings.self.files` and `settings.self.code` set to `"off"` stop it for files and code. Details in [tuning.md](tuning.md).

## 9. Write your own preset

When you have a setup you like, keep it as a preset: to share with someone, to switch back to, or to give another person in the household.

```sh
assistant preset save my-setup --to ~/shared      # this home's own settings, rules, prompts and words, as a preset folder
assistant preset new night-owl                    # an empty preset in the home's presets/ folder, ready to fill in
assistant preset check night-owl                  # what is wrong with it, before you use it
```

A preset is a folder in the home's `presets/` folder. Every file in it is optional:

```
presets/night-owl/
  preset.json   what it is, what it builds on, settings and rules
  SOUL.md       a character
  prompts/      prompt files that replace the built-in ones of the same name
  words.json    reworded sentences
  skills/       skills that come with it
```

```json
{
  "description": "Works late, speaks softly, never before ten.",
  "extends": ["quiet"],
  "config": { "quietHours": ["01:00", "10:00"], "settings": { "style": { "tone": "warm" } } },
  "policy": { "alwaysAsk": ["Bash(git push)"] }
}
```

A preset in the home with the name of a built-in one is used in its place; `assistant doctor` notes it, so it is never a surprise. A preset's `SOUL.md` is used while the home's own is untouched: once you have written your own, yours wins. To share a preset, copy its folder into the other home's `presets/`. The assistant itself can never write into `presets/`: a preset can carry rules, so only you add one. Details in [presets.md](presets.md).

## A different assistant for each person

In a household every person has their own home and their own assistant ([household.md](household.md)), so each can be a different character. Three people, three assistants:

```sh
assistant household add Dana --preset chief-of-staff,everyday-modes   # runs her day, with focus and holiday modes
assistant household add Robin --preset coach,short-answers           # a warm check-in, in a few lines
assistant household add Grandpa --preset family                     # plain words, everything asks first
assistant household list                                            # each person, their port, their presets, running or not
```

Each home's settings are its own, so Dana can later stack `short-answers` without changing anything for Robin. `household add <name> --preset <names>` on a home that exists replaces that home's list and keeps the rest.

## What wins over what

Lowest first; a layer to the right wins over the ones to its left.

| What | From lowest to highest |
|---|---|
| Settings | defaults, the presets in the order named (what a preset extends first), `config.json`, `config.local.json`, the modes that are on (their presets, then their own settings), `ASSISTANT_CONFIG` |
| Rules | defaults, the presets' single values (`mode`, `promoteAfter`), `policy.json`, the presets of the modes that are on. Every preset's rule lists are added to the lists in force, never put in their place. |
| Prompt files | built in, the home's presets, the home's `prompts/`, the presets of the modes that are on |
| Character | built in, the home's presets (the last named wins), the presets of the modes that are on; the home's own `SOUL.md` wins over all of them once you have written it |
| Sentences | the wording in the code, the presets' `words.json`, the home's `words.json`, the presets of the modes that are on. These files are merged line by line, not replaced whole. |

Where a value comes from: `assistant config get <path>` for a setting, `assistant prompt` for the prompt files, `assistant words list` for the sentences, and `assistant preset diff` or the **What is different** tab for everything at once.

## Limits

- None of this has been tried with a real model yet. That a preset changes the settings, the rules and the words is tested; how differently a real model then behaves is not known. The exam ([exam.md](exam.md)) is how to find out.
- A mode is switched on and off in the running assistant. The terminal can list the modes without it, but cannot switch one.
- Presets are folders, not code. An extension cannot add one by code: put the folder in the home's `presets/`.
