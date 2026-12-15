# Onboarding

The first questions a new assistant asks you, and how each answer is written. There is one list of questions, and it is asked in three places:

- **Welcome** on the dashboard: one question per screen, a progress bar, Back and Skip. It opens by itself the first time you open the dashboard of a new home, and again whenever you press **Set up again** under Make it yours.
- **`assistant setup`** in a terminal: the same questions in the same order, with the same words. Every question can also be answered with a flag.
- **The first conversation**: once the settings are saved, the assistant says hello, tells you in one line what it will do alone, and asks at most three questions to learn who you are (`prompts/first-run.md`).

Every question comes preselected. On a new home that is the way a new assistant comes: full power, nothing asks. You only change what you want to, and nothing is saved until you have seen everything on one page.

## What it asks

In this order, most important first. The middle column is where the answer lands.

| Step | The question | Written to |
|---|---|---|
| You two | Its name, what it calls you, your timezone. | `name`, `owner`, `timezone` in `config.json` |
| Model | Which model it thinks with, and one for background work. It checks whether it is signed in (the same check as `setup` and `doctor`, which never calls a model) and says exactly what to run if not. No key is typed here. | `profiles.main.model`, and `profiles.background` with `lanes.background.profile` |
| Character | A preset, and any of the small ones that stack on it (short answers, a language, everyday modes). | `presets` |
| Power | Full power (the default), full power with the outside-text guard, careful, or locked down. | the `careful` or `locked-down` preset first in `presets`; the guard as `afterOutside` and `taintedMemory` in `policy.json` |
| Alone | For each kind of action: do it, ask me first, or never. Preselected from the level. | see the next table |
| Initiative | How much it starts on its own, 1 to 4, each with an example. | `initiative` |
| Messages | Quiet hours, and the most messages a day it starts by itself. | `quietHours`, `limits.notifyPerDay` |
| Spending | What it may spend on models a day and a month (0: no limit). | `limits.dailyCost`, `limits.monthlyCost` |
| Reaching you | The dashboard always; Telegram if you want it; the morning brief and its time. | `channels.telegram` (by the name of the variable that holds the token), `routines.morning` |
| Watching | Optional: news feeds and blogs to check every hour. Mail and folders point to [sources.md](sources.md). | `sources.<name>` with `"kind": "feed"` |
| Review | Everything above in plain words, with what differs from a new assistant marked. | nothing until you say yes |

### The kinds of action

| Kind | Id | Ask me first | Never |
|---|---|---|---|
| Run commands and change files on this machine | `commands` | the rules mode `careful` (reads stay free; connected tools ask too) | `Bash` in `deny`, and the careful mode |
| Delete files | `delete` | its patterns (`rm`, delete and trash tools) in `alwaysAsk` | the same patterns in `deny` |
| Push code and deploy | `push` | `git push`, publishing and deploy commands in `alwaysAsk` | the same in `deny` |
| Install software | `install` | package installs in `alwaysAsk` | the same in `deny` |
| Send email and messages as you | `send` | `send_mail` and the send, reply, forward and post tools in `alwaysAsk` | the same in `deny` |
| Spend money or pay | `pay` | pay, buy, order, purchase, checkout, transfer and subscribe tools in `alwaysAsk` | the same in `deny` |
| Browse websites and fill in forms | `browser` | clicking, typing and filling in `alwaysAsk` | every browser tool in `deny` |
| Start coding agents | `agents` | `code_agent` in `alwaysAsk` | `code_agent` in `deny` |
| Change its own prompts, skills and code | `self` | `settings.self.files` `"ask"`, `settings.self.code` `"propose"`, and writes to those files in `alwaysAsk` | both `"off"`, and the writes in `deny` |
| Change its own settings and rules when tuning itself | `tuning` | `settings.tuning.apply` and `applyLoosening` `"ask"` | `settings.tuning.enabled` `false` |
| Act after reading other people's text | `outside` | the outside-text guard (`afterOutside` `"ask"`) | not offered: it would mean never acting after reading anything |

What still holds at every level, because it refuses rather than asks: keys and passwords are used and never read, another person's home is off limits, and its own rules are never changed from a turn that read someone else's text. [security.md](security.md) has the rest.

## How an answer is written

- **Only what differs is written.** An answer equal to what is in force already writes nothing, and a value equal to what the defaults and presets give is taken out of `config.json` rather than written into it. A choice in the table that matches the level writes no rule.
- **Rules are added, never taken away.** A preset's rules lie under `policy.json`, so a kind of action cannot be loosened below what the level asks for: under careful, "do it" for sending is closed, with the reason. To loosen it, pick a lower level.
- **All or nothing.** Both files are checked first; if either has a problem, nothing is written and the review says why.
- **No secrets.** No step asks for a key, a token or a password. Telegram is named by the environment variable that holds its token (`TELEGRAM_BOT_TOKEN`); something that looks like a token typed there is refused. Store the token with `assistant keys set TELEGRAM_BOT_TOKEN`.
- **It is marked done.** Saving sets `settings.onboarding.completed` to the version of the onboarding, so Welcome does not open by itself again. A home that has chatted once does not get it by itself either.

## Running it again

Run `assistant setup` or press **Set up again**. It starts from this home's own answers, not the defaults, and keeps everything it does not ask about: your own rules, settings of other parts, presets it does not offer. Pressing Enter or Next on every step changes nothing, apart from marking the onboarding as done on a home that never went through it.

```sh
node main.ts setup
node main.ts setup --yes --ask send,pay --never delete
node main.ts setup --yes --power careful
```

`--yes` asks nothing and keeps every answer as it is, apart from the flags given. `assistant help setup` lists every flag. Under Agent OS the deployment sets the assistant up, so the dashboard refuses to save there.

## Adding a step

The steps are data, in `src/onboarding/steps.ts`. A step has an id, a short label, the question, one line on why it matters, the form a screen draws (`fields`, `one`, `many`, `table`, `check` or `review`), its choices with one honest line each, and three functions: `read` (its answer from a home, which is also the default), `write` (into a draft of the files, only where the answer differs) and `describe` (one plain line for the review).

1. Add the step to `STEPS`, in its place. Add its answer to the `Answers` type.
2. The dashboard draws `fields`, `one`, `many` and `table` by itself. `setup` asks a `fields` step field by field.
3. Add a flag in `src/cli/setup.ts` only if a script should be able to answer it.
4. Add a test to `test/onboarding.test.ts` if a wrong mapping would be silent and costly, and a line to the tables above.

A new kind of action is a `Kind` in `src/onboarding/actions.ts`: the lines for each choice, how its choice is read back from the rules and settings, and how it is written. Its test checks every choice against the real rules (`decide`) in a throwaway home. Raise `ONBOARDING_VERSION` in `src/onboarding/plan.ts` when homes that went through an older onboarding should see the new step.
