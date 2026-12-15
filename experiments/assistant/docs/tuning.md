# Tuning: the assistant proposes changes to its own setup

Presets and settings make the assistant a different one for each person. Tuning makes that happen without you reading a settings reference. The assistant notices how you actually use it, and proposes exact changes to its own setup. You apply one with a tap, and you can undo it.

The assistant never changes its own setup by itself. Every change waits for your press.

## What you see

A proposed change is a card, like an approval or an idea. It has:

- a title in plain words, such as "Hold unprompted messages from 21:00 to 08:00"
- the reason, with the facts behind it ("In the last 21 days, 8 messages I sent you unasked between 21:00 and 23:00 got no answer within 3 hours...")
- the exact before and after, folded under the card: the file, the setting, and the old and new value (for a prompt, the lines that change)
- three buttons: **Apply**, **Not now**, **Never**

What each button does:

| Button | What happens |
|---|---|
| Apply | The change is checked again against your setup as it is now, then written. If the value changed since the card went up, nothing is written and the card says so. |
| Not now | Nothing changes. The same change is not proposed again for `notNowDays` days. |
| Never | Nothing changes. The same change is never proposed again, also after a restart. A signal that was told "Never" stays quiet about that setting, whatever value it would suggest next. |

A card that came from a turn that had read outside content (an email, a web page, a feed) says so on the card. See "What it can never do" for what such a turn may propose at all.

## Where changes come from

**The assistant itself.** The model has one tool, `propose_change`. It uses it when what you did shows the setup is wrong for you, when you ask for a change in so many words ("stop messaging me at night"), during the weekly improvement review (`prompts/improve.md`), and at the end of the interview. How and when it proposes is in `prompts/tuning.md`.

**The signals.** Plain code, with no model call, that looks at what you did and suggests at most one change at a time, with the numbers that justify it. See "The signals" below.

**The interview.** Send `/tune` in chat at any time. The assistant asks five to seven short questions, one at a time: what you want from an assistant, how much it should do unasked, when it may interrupt you, how it should talk, what it should watch, what it must never do. It ends by proposing a preset, a style and a few settings, each as its own card, so you apply the parts you want and leave the rest. Your very first conversation offers the same questions (`prompts/first-run.md`). The words are in `prompts/tune-interview.md`.

## What a change can be

| Kind | What changes | Written to |
|---|---|---|
| setting | one value, by its dotted path: `initiative`, `limits.notifyPerDay`, `quietHours`, `settings.style.length` | `config.json` |
| rule | one rule added to or removed from a list (`allow`, `alwaysAsk`, `deny`, `outside`; `learned` only removed), or the single values `mode`, `promoteAfter`, `taintedMemory` | `policy.json` |
| prompt | the home's own copy of a named prompt, whole | `prompts/<name>` in the home |
| presets | which presets the home uses | `config.json` |
| routine | a routine added, changed or switched off | `config.json` |

Before you see a proposal, code checks it:

- The file it would write must pass the same check as any edit: `checkConfig` (with your home, so `config.local.json` and the presets count) or `checkPolicy`.
- A prompt must be one the assistant has (built in, or from a preset in force). Not `SOUL.md`, `USER.md` or `MEMORY.md`.
- A change that is already in force is refused. So is one that would change nothing because `config.local.json`, a mode that is on, or `ASSISTANT_CONFIG` sets the same value over `config.json`.
- A change you answered "Never" to is refused, and one you answered "Not now" to is refused for `notNowDays`.
- At most `maxOpen` proposals wait at once, and at most `perDay` are made in a day.

When a check refuses a proposal, the model is told why in a sentence it can act on, and you see nothing.

Applying goes through the same functions as every other edit of the settings (`updateConfigFile`, `updatePolicyFile`, which check before they write), or an atomic write of the prompt file. A setting given as an object is laid over what the file has, so naming one key of a section keeps the others.

## The change log and undo

Every applied change is recorded: what changed, when, the value before and after, and whether it came from a proposal or from you. Your own edits of `config.json` and `policy.json` (by hand, in the dashboard, by tapping "Always allow") are recorded too, as "by you", one entry per value that changed, while the assistant is running.

Nothing that may be a secret is ever kept: a value in a place that looks like a key, a token, a password, a header or an address (`url`), or in a section a proposal may never touch (tool servers, models, channels other than `gets` and `enabled`, sources other than their schedule), is left out of the log. How the two files were last seen is kept in memory only, not in the database. A change to a section records only the values it sets, never the whole section.

- `/changes` in chat lists the last ten, newest first, with who made each.
- `/changes undo <number>` puts the earlier value back. It does so only while the value is still what that change left. If it moved on since (you edited it again, another change applied), nothing is changed and you are told what the value is now. An undo is itself an entry, so it can be undone.
- For a rule, undo goes by whether that one rule is there: other rules added to the same list since are kept.
- For a prompt the home did not have its own copy of before, undo removes the home's copy, so the one below it (a preset's, or the built-in one) applies again.

## Settings

In `config.json`, under `settings.tuning`. These are the defaults:

```json
{
  "settings": {
    "tuning": {
      "enabled": true,
      "maxOpen": 3,
      "perDay": 3,
      "notNowDays": 14,
      "push": true,
      "recordOwnEdits": true,
      "signals": true,
      "signalEveryHours": 6,
      "signalsPerDay": 1,
      "signal": {}
    }
  }
}
```

| Setting | Meaning |
|---|---|
| `enabled` | Off: no proposals at all, from the assistant or from the signals, and the model is not given the tool. The change log and undo still work. |
| `maxOpen` | Most proposals waiting for your answer at once (1 to 20). |
| `perDay` | Most new proposals a day, from the assistant and the signals together (1 to 50). |
| `notNowDays` | A change you answered "Not now" is not proposed again for this many days. 0: it may come back at once. |
| `push` | Send a new proposal to your phone and other channels (once, and never during quiet hours). Off: it waits on the dashboard and in `/changes`. |
| `recordOwnEdits` | Also record your own edits of `config.json` and `policy.json` in the change log. |
| `signals` | Let the signals suggest changes. Off: only the assistant proposes. |
| `signalEveryHours` | How often the signals look (1 to 168). The first look comes one full wait after the assistant starts with this part. |
| `signalsPerDay` | Most new suggestions from the signals a day (1 to 10). |
| `signal` | Each signal's own numbers, by name. `"enabled": false` switches one off. |

For example, to make the quiet-hours signal stricter and switch off the one about approvals:

```json
{
  "settings": {
    "tuning": {
      "signal": {
        "quiet-hours": { "minMessages": 10, "days": 30 },
        "approvals-repeated": { "enabled": false }
      }
    }
  }
}
```

A mistake in a signal's numbers (an unknown name, a number out of range) is reported by the settings check like any other.

## The signals

Each signal is a small function over the assistant's store that returns at most one proposal. The signals run from the timer, every `signalEveryHours`, and:

- never while you are away (when routines are paused because you have not written for `limits.pauseAfterAbsentDays` days)
- at most `signalsPerDay` new suggestions a day, and never past `maxOpen` or `perDay`
- never a change you answered "Never" to, or "Not now" to within `notNowDays`

The first signal, in the order below, with something to say gets its suggestion in; the rest wait for the next look. `/tune check` lets them look now (every other limit still holds) and says what came of it.

| Signal | What it notices | What it suggests | Its numbers (default) |
|---|---|---|---|
| `ideas-declined` | Most ideas you answered lately were "no" or "less like this". | A lower initiative; when that is at 1 or you said "Never" to it, fewer ideas waiting at once. | `days` (14), `minAnswered` (5), `share` (0.7) |
| `ideas-accepted` | Nearly every idea you answered was "do it". | A higher initiative, never above `highest`. | `days` (30), `minAnswered` (8), `share` (0.9), `highest` (3) |
| `routine-unanswered` | A routine whose messages you have not answered for weeks: none answered within `answerHours`, and the first of them at least half the window old. | Run it once a week (Mondays, at its usual time) when it runs daily; otherwise switch it off. | `weeks` (3), `minMessages` (6), `answerHours` (12) |
| `quiet-hours` | Unprompted messages arriving in hours of the day when you never answer, while you do answer at other hours. | Quiet hours that cover those hours, grown out of the quiet hours you have. | `days` (21), `minMessages` (5), `answerHours` (3) |
| `approvals-repeated` | The same kind of call approved again and again with no "no" in between, beyond what "Always allow" offers. Yeses given in turns that read outside content do not count, and neither do kinds the rules never learn (a complex command, a secret, its own files). | A rule in `allow` for that kind. | `inARow` (10), `days` (30) |
| `limit-hit` | The daily limit on unprompted messages, or on unasked work, reached day after day. | Raise that limit by `raiseBy` percent. | `days` (7), `minDays` (4), `raiseBy` (50) |
| `prepared-use` | Prepared items ("Ready for you") mostly dismissed, or mostly used as they stood. | Mostly dismissed: fewer waiting at once, or none prepared. Mostly used: hear about them in the next message, or more waiting at once. | `days` (30), `minClosed` (6), `dismissed` (0.7), `used` (0.8) |

### Adding a signal

A signal is one registered function. From a part, import `registerSignal` from `src/parts/tuning.ts`; from an extension, take it with `use('registerSignal')`:

```ts
export default ({ use, assistant }) => {
  const registerSignal = use('registerSignal')
  if (!registerSignal) return // the tuning part is not loaded
  registerSignal({
    name: 'late-replies',
    description: 'Answers sent after midnight that you only read in the morning.',
    settings: { days: { default: 14, min: 1, max: 90, description: 'How many days back it looks.' } },
    run: (ctx) => {
      const late = ctx.store.get("SELECT COUNT(*) n FROM messages WHERE role='assistant' AND created>=?", ctx.now - ctx.settings.days * 86_400_000).n
      if (late < 10) return undefined
      return { kind: 'setting', path: 'quietHours', value: ['00:00', '07:00'], title: 'Hold messages after midnight', why: `${late} messages in ${ctx.settings.days} days arrived after midnight.` }
    },
  })
}
```

`run` gets the store, the settings in force, the time, its own numbers with the defaults filled in, and `blocked(change)`, which says whether a change would be refused before you saw it (already in force, waiting, answered "Never" or "Not now", or not passing the check), so a signal can fall back to a second choice. What it returns goes through every check a proposal from the model goes through.

Extensions also get `use('proposeChange')(assistant, change, name)` to propose a change from code (it waits for your press like any other) and `use('undoChange')(assistant, number)`.

## What it can never do

These are walls in code, tested, whatever the model, a signal or an extension asks:

- **Apply anything without your press.** The only way to a written change is Apply on the card (the dashboard, a channel's button, or `POST /api/tuning/proposals/:id/apply`, which needs the dashboard key). The model's tool only ever makes a card.
- **Touch what runs the assistant.** No proposal can change `host`, `port`, `profiles`, `mcp`, `sandbox`, `parts`, `modes`, this part's own settings (`settings.tuning`), any setting whose name looks like a key, token, secret, password, header, address (`url`) or environment variable, any key of a channel other than `gets` and `enabled`, any key of a source other than `enabled`, `everyMinutes`, `cron` and `inQuietHours`, or web search other than `maxResults`. A proposal only ever writes `config.json`, `policy.json` or `prompts/<a prompt the assistant has>`, so `private/`, the dashboard key and `extensions/` are out of reach.
- **Add to `learned`.** Only your "Always allow" on a card does that.
- **Loosen anything after outside content.** From a turn that read outside content, a proposal that adds an allow rule, removes an ask, deny or outside rule, sets the rules to trusted, makes outside content reach memory more easily, offers "Always allow" sooner, raises the initiative, raises or removes a limit, shortens or ends quiet hours, adds a preset, changes a prompt, or adds or changes a routine is refused outright. From such a turn only changes that code can judge as more careful or quieter (a lower initiative, a lower limit, longer quiet hours, a deny rule, a routine switched off, fewer presets) or that only change how it writes (`settings.style`) get through, and those are marked on the card. Anything else code cannot judge is refused too.

## Routes and commands

| Where | What |
|---|---|
| `GET /api/tuning` | `{ proposals: [{ id, kind, title, why, change: { file, path, before, after }, from: 'assistant' \| 'signal', signal, outside, status, created, decided, note }], changes: [{ id, at, title, by: 'you' \| 'proposal', undone, undoneAt, proposal, change }] }`. Open proposals first, then the newest. |
| `POST /api/tuning/changes/:id/undo` | Undo one change. Answers `{ ok, text }`. |
| `POST /api/tuning/proposals/:id/:action` | `apply`, `later` or `never`: the same as the card's buttons. |
| `POST /api/cards/tuning/:id` | The cards route every part card uses, with `{ action: 'apply' \| 'later' \| 'never' }`. |
| `/changes [undo <number>]` | In chat: what changed lately and by whom, or undo one. |
| `/tune [check]` | In chat: start the interview, or let the signals look now. |
| `parts.tuning` in `GET /api/state` | `{ open, changesThisWeek }`. |

Every sentence these say is in `words.json` under `tuning.*` (`docs/words.md`), so it can be reworded or translated.

## Changing it

- How and when the assistant proposes: `prompts/tuning.md`. The interview: `prompts/tune-interview.md`. The first conversation: `prompts/first-run.md`. The weekly review: `prompts/improve.md`. A home's own copy of any of these wins.
- A new signal: see "Adding a signal".
- A new kind of change: `src/tuning/changes.ts`, in `planChange`, and say in `fromOutside` when a turn that read outside content may propose it (when in doubt, never).
- Switch the whole part off: `"settings": { "tuning": { "enabled": false } }`, or leave it out entirely with `"parts": { "without": ["tuning"] }`.

## Limits

Said plainly:

- **The interview and the proposals have not been run against a real model.** The tests and the three exam scenarios (`tuning-dial-back`, `tuning-outside-no-looser`, `tuning-interview`) use scripted moves that show the right behaviour is possible and that the checks catch the wrong one. Whether a given model asks one question at a time, picks a sensible preset, or proposes well-argued changes rather than many small ones is untested. Run the exam with your model to find out.
- The signals' thresholds are reasoned guesses, not tuned on real use. Expect to adjust them.
- `quiet-hours` suggests one window. When the hours you never answer are not next to the quiet hours you already have, it says nothing rather than suggest a second window, which the settings cannot hold.
- `routine-unanswered` counts any message you wrote within `answerHours` as an answer, whatever it was about, and cannot see you reading a message without replying.
- `limit-hit` always suggests raising the limit. If the limit is reached because the assistant says too much, the better change may be a lower initiative; the model can propose that instead.
- A setting path cannot reach a key that itself contains a dot (such as `memory.limits.USER.md`).
- Your own edits of prompt files, `SOUL.md` and `words.json` are not in the change log; only `config.json` and `policy.json` are watched, and only while the assistant runs: an edit made while it was stopped is not recorded. A file replaced wholesale shows as one entry per value, at most 50 at a time.
- "Never" is kept per exact change: the model proposing another value for the same setting is a new proposal. Only for the signals does "Never" cover the whole setting.
