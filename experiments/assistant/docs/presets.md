# Presets

A preset is a folder that reshapes the assistant in one step: settings, rules, the words the model is told (prompt files), a character (`SOUL.md`), the sentences its own code says (`words.json`) and skills. One assistant becomes a very different one per person by choosing a character and stacking small presets on it. A preset never writes over anything of yours: it lies under your own files, and taking it out leaves your home exactly as it was.

[personalising.md](personalising.md) is the short guide to everything that makes the assistant yours. This page is presets in detail.

## What wins over what

Later wins. Objects merge key by key; a list is replaced whole.

| Order | Layer | Where |
|---|---|---|
| 1 | The defaults | the code, and the prompts and `SOUL.md` in the checkout's `prompts/` |
| 2 | Your presets, in the order you name them | `presets/<name>/` in the checkout (built in) or in your home (yours) |
| 3 | Your own files | `config.json`, `policy.json`, `prompts/`, `SOUL.md`, `words.json` in your home |
| 4 | `config.local.json` | settings for this machine only |
| 5 | The modes that are on, and their presets | `modes` in your settings, [modes.md](modes.md) |
| 6 | `ASSISTANT_CONFIG` | an environment variable, for a deployment |

Three things work a little differently:

- **Rules.** A preset's rule lists (`allow`, `alwaysAsk`, `deny`, `outside`) are **added** to the rules in force. They never replace them, so a preset cannot drop a deny rule or an "always ask", whether it is a default or yours. A preset's single rule values (`mode`, `promoteAfter`, `taintedMemory`, `afterOutside`) sit under your `policy.json`, so yours wins.
- **Character.** Your `SOUL.md` wins once you have edited it. While it is still the starting text (or a copy of an installed preset's), the top preset that has a `SOUL.md` decides the character.
- **Prompts.** Looked for in this order: a preset of a mode that is on, your home's `prompts/`, your presets (the last named first), the built-in ones.

To see where anything comes from: `assistant preset diff`, or the **What is different** tab on the dashboard. Both list every way this home differs from a fresh one, and for each, who decided it: `home`, `preset <name>`, `mode <name>`, `local` or `environment`.

## The built-in presets

The plain assistant, with no preset, has full power with no asks at all: it runs commands, writes files, uses the network and your accounts, and sends messages without asking, also after a turn has read text someone else wrote. The outside-text guard, which makes it ask after such text, is off unless you switch it on ([security.md](security.md)); `careful` has it on. There is no `full-power` preset, because the default already is that. The characters below are built on top of it and say only what they do differently. `careful` is the way back to an assistant that asks first; `family` and `locked-down` build on it.

Whole characters. Pick one; a second one over it wins where they differ.

| Preset | Who it is for | What it changes |
|---|---|---|
| `quiet` | Someone who wants answers, not company. | Initiative 1. No morning message, no sweep, no improvement review, no ideas (the `pitch` tool is switched off). At most 2 unprompted messages a day. Its heartbeat speaks only for reminders you asked for. Quiet in what it says, not timid in what it does: asked to do something, it does all of it without checking in at each step. |
| `chief-of-staff` | Someone with a busy day to run. | A 7:20 plan for the day and the inbox sorted ([chief-of-staff.md](chief-of-staff.md)), a 7:30 morning brief in a fixed order (decide, today, ready for you, moving, slipped), a 17:30 evening wrap-up and a Friday weekly review written to the workspace. Prepares drafts before you ask, and proposes what it would do on its own (initiative 2) instead of doing it; what you ask for, it carries out. More ideas may wait at once. |
| `autopilot` | Someone who wants things done, not proposed. | The most capable. Initiative 4. Heartbeat every 15 minutes, three sweeps a day, a daily report at 18:30 of everything it did unasked. Up to 250 unasked turns and 1000 turns a day, 15 million tokens a day, four workers side by side, "always allow" offered after 2 yeses. Prepared work it is sure of is carried out without waiting for "do it" (`settings.prepared.act` `"auto"`, every kind), changes to its own settings and words are applied at once with Undo (`settings.tuning.apply` `"auto"`), changes to its own code that pass the tests are merged (`settings.self.code` `"auto"`), and up to four coding agents run at once once you have set one up ([agents.md](agents.md)). |
| `builder` | A programmer. | A terse coding partner. Under full power it already runs tests, builds and git; what it adds is a line it will not cross alone: anything that throws work away (a hard reset, `git clean`, a deleted branch, discarded changes), a forced or deleting push, a merge of a pull request, a release or a publish asks every time. Commits and pushes its own branches. One continuous conversation, four workers and up to four coding agents at once ([agents.md](agents.md)), a weekday sweep that looks for failing tests and stale branches, and the skill `ship-a-change`. |
| `researcher` | Someone who wants to know, with evidence. | Web search (DuckDuckGo, no key needed), longer pages read, long structured answers that name their sources and say how sure they are, a second opinion when one is set up, a reading list and a Saturday reading digest. The skill `cite-sources`. |
| `coach` | Someone working on habits or goals. | A warm morning question and an evening check-in, a Sunday look-back. Asks before it advises, keeps your goals in your words in `notes/goals.md`. No shell commands at all (a `deny` rule), no prepared work, few messages. |
| `careful` | Someone who wants to say yes before things happen. | Asks before every shell command with an effect, every write outside its own folders and every connected tool, until a rule allows it; deleting, pushing, sending and paying always ask. Initiative 2, the sandbox on where the machine has one, and the old limits. This is how the assistant behaved by default before version 0.5. It has no character of its own, so it stacks under any of the others. |
| `family` | Someone who is not technical. | Builds on `careful`. Plain words, short messages, terms explained. No shell commands, no workers. Every action of a connected tool that changes something asks first, and "always allow" is never offered. Reminders on time, a simple 8:00 morning message, no sweep and no improvement review. |
| `locked-down` | A careful start, or a shared machine. | Builds on `careful`. Initiative 1. No network: web tools off and refused, network commands (`curl`, `wget`, `ssh`, `git fetch`, package installs) refused, the sandbox required and offline. Writes to system folders refused. Outside content can never write to its memory. Every shell command and every connected tool asks, "always allow" is never offered, and a card expires after an hour (10 minutes for work nobody watches). |

Small presets, to stack on any character:

| Preset | What it changes |
|---|---|
| `short-answers` | How it writes: brief, little explanation, no emoji, at most three sentences unless asked. |
| `thorough-answers` | How it writes: the answer first, then the reasoning under short headings, with terms explained. |
| `everyday-modes` | Adds three modes. `focus`: nothing unprompted except what is urgent. `holiday`: no routines and no unasked work, everything held until you are back. `night`: messages wait, one urgent one may come through, nothing new is started. Switch one on with `/mode focus` in chat. |
| `lang-es` | Spanish: what the model writes, and the sentences its own code says. The worked example of a language. |

`assistant preset show <name>` lists exactly what a preset changes, setting by setting and rule by rule, worked out from its folder.

## Choosing and stacking

```
assistant preset list                         # every preset, and which are in use
assistant preset show chief-of-staff          # what it changes, in words (--files shows the files whole)
assistant preset use chief-of-staff short-answers   # the list, in this order
assistant preset add everyday-modes           # one more, on top
assistant preset remove short-answers
assistant preset use none                     # back to the plain assistant
```

All of these write one setting, `presets`, in `config.json`:

```json
{ "presets": ["chief-of-staff", "everyday-modes", "short-answers"] }
```

Each lies over the one before. Before anything is written, the new list is checked the way it will be loaded, with `config.local.json` and `ASSISTANT_CONFIG` over it; a list that would break the settings is refused with the reason and the file stays as it was. A running assistant picks the change up within seconds. If `config.local.json` or `ASSISTANT_CONFIG` names its own `presets`, that list is the one in force, and the command says so.

On the dashboard, the same is `PUT /api/presets`. In chat, `/preset` says what is in use, `/preset list` lists them and `/preset show <name>` says what one changes. Chat cannot change the list, and the model has no tool for it: a preset can bring rules, and the assistant must not choose its own.

To have any character ask first, put `careful` under it: `assistant preset use careful chief-of-staff`, or `assistant setup --power careful`, which does the same and keeps your character. `assistant preset remove careful` gives it full power again.

Two characters stacked work, and the later one wins where they differ: `["quiet", "autopilot"]` is autopilot with quiet's routines switched off; `["autopilot", "quiet"]` is quiet that still has autopilot's daily report. Usually you want one character and small presets over it.

## Making your own

A preset is a folder in your home's `presets/` folder. One there with the same name as a built-in one is used in its place.

```
presets/my-coach/
  preset.json      { "description", "extends": [...], "config": {...}, "policy": {...} }
  prompts/*.md     prompt files: ones that replace a built-in prompt of the same name, or new ones your routines use
  SOUL.md          the character
  words.json       sentences the assistant's own code says, reworded ([words.md](words.md))
  skills/<name>/SKILL.md
```

Every part is optional. `config` is shaped like `config.json` and names only what differs ([configuration.md](configuration.md) lists every setting). `policy` is shaped like `policy.json`. `extends` names presets to build on; they apply first. A preset may not set `presets` itself.

Three ways to start:

- **By hand**: copy a built-in folder from the checkout's `presets/` and change it.
- **`assistant preset new <name>`** makes an empty one with a `preset.json` whose `"//"` lines say what goes where.
- **`assistant preset save <name>`** turns this home's own setup into a preset: the settings in your `config.json`, the rules you added that only ask or refuse, your own prompt files, your `SOUL.md` if you changed it, and your `words.json`. It builds on the presets you use, by name. `--to <folder>` writes it somewhere else; `--description "..."` gives its line.

What `preset save` leaves out, and says so each time:

- anything under `private/` (the database, the dashboard key, sessions), your memory, notes and journal
- what points at your own accounts, machines and people: `channels`, `mcp`, `sources`, `owner`, `timezone`, `host`, `port`, a profile's engine `options`, the household (`settings.handoff`) and webhooks (`settings.hooks`)
- rules that let things run without asking (`allow`, your "always allow" answers) and memory open to outside content (`taintedMemory: "allow"`): each person gives those themselves. What asks or refuses more travels with it: a `careful` rules mode, extra "always ask" rules, the outside-text guard switched on (`afterOutside: "ask"`) and `taintedMemory` set to `"ask"` or `"deny"`.
- any value or file that looks like a key or a token
- skills in your memory folder and your area pages

Check a preset before you use it:

```
assistant preset check my-coach     # its file, its settings and rules over the defaults, and prompts that use a {{value}} nothing fills in
assistant preset check              # every preset there is
```

A prompt may use the values every prompt gets (`{{owner}}`, `{{name}}`, `{{state}}`, `{{workspace}}`, `{{home}}`, `{{areas}}`, `{{timezone}}`, `{{taste}}`), the ones routines get (`{{day}}`, `{{today}}`, `{{area}}`), and whatever the built-in prompt of the same name uses.

A routine your preset adds needs its prompt file in the preset's `prompts/` and an entry in `config.routines`:

```json
{
  "description": "A check-in at lunch.",
  "config": { "routines": { "lunch": { "prompt": "lunch.md", "cron": "0 12 * * 1-5" } } }
}
```

## Sharing one

A preset is only files. Hand the folder over (a zip, a repository, a shared drive), and the other person puts it in their home's `presets/` folder and runs `assistant preset add <name>`. If it builds on a preset of yours that is not built in, hand that one over too; `preset save` names it.

Read a preset from someone else before you use it, as you would a script: `assistant preset show <name> --files`. Its rules can only add, never remove, but an `allow` rule lets something run without asking.

## For parts and the dashboard

| Route | Answer |
|---|---|
| `GET /api/presets` | `{ inUse, presets: [{ name, description, builtin, extends, inUse, problems, changes: { settings, rules, policy, prompts, soul, words, skills, modes } }] }` |
| `PUT /api/presets` | `{ presets: [names] }` sets the list after the check; answers `{ ok, problems }` |
| `GET /api/presets/:name` | the same as one entry above, with `files: [{ path, text }]` |
| `GET /api/differences` | `{ settings: [{ path, value, default, from }], prompts: [{ name, from }], rules: [{ list, rule, from, removed? }], policy: [{ path, value, default, from }], words: [{ key, text, default, from }], soul: { from }, presets, modes }` |

The state (`GET /api/state`) has `parts.presets`: `{ inUse, inForce, available }`. Other keys of a `preset.json` are kept in `preset.extra` (`src/layers.ts`) for a part to give a meaning.

The code: `src/layers.ts` finds and stacks presets, `src/config.ts` applies them, `src/presets/` says what they change (`read.ts`), how a home differs (`differences.ts`), changes the list (`use.ts`) and makes new ones (`save.ts`). `src/parts/presets.ts` has the routes and the chat command, `src/parts/cli-preset.ts` the terminal command.

## Honest limits

- **None of these characters has been run against a real model yet.** The prompts and characters are a first version, written to be tuned. The tests show that each preset loads, that its prompts reach the model filled in, and that the same message reaches a visibly different assistant under each; they cannot show that a model then behaves well.
- Skills a preset brings are listed and copied, but whether the engine offers them to the model depends on the engine reading the preset's `skills/` folder; today only the memory folder's skills are given to it.
- The characters other than `careful`, `family` and `locked-down` run with full power. A character's prompt can ask the model to hold back (chief-of-staff proposes, coach does no shell work); only its rules make the wall hold back. `builder`'s and `coach`'s rules do, the others' do not.
- The rules cannot say "everything outside my folders". `locked-down` refuses writes to the system folders it names and the network by name, and the careful rules mode makes every other write outside its folders ask; it does not refuse them.
- `family` and `coach` refuse shell commands with a `deny` rule. A preset's rules cannot be taken away by a later preset or a mode, only by taking the preset out.
- Holiday in `everyday-modes` holds every unasked turn with a limit of 0, which also drops what sources and webhooks bring while it is on.
- After `preset save` into the home itself, your `SOUL.md` is word for word the new preset's, and is then treated as untouched: the top preset in force decides the character until you use the new preset or change your `SOUL.md`. Saving with `--to` avoids this.
- `preset diff` at the command line shows every mode as off; the dashboard shows the modes that are on.
