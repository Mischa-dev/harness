# Modes

A mode is a way of behaving that you switch on for a while: "focus" while you work, "holiday" while you are away, "night" while you sleep. While a mode is on, its settings and presets lie over your own. When it ends, your own settings apply again, as they were. Nothing you wrote is changed by a mode.

Modes are entries under `modes` in `config.json`. A preset can bring some too: the built-in `everyday-modes` preset brings `focus`, `holiday` and `night`.

## What a mode can hold

```json
{
  "modes": {
    "focus": {
      "description": "Nothing unasked while I work.",
      "config": { "initiative": 1, "limits": { "notifyPerDay": 1 } }
    },
    "night": {
      "description": "Quiet nights.",
      "when": { "from": "22:00", "to": "07:00" },
      "presets": ["short-answers"],
      "config": { "limits": { "urgentPerDay": 1 } }
    },
    "weekend": {
      "description": "Family first.",
      "when": { "from": "00:00", "to": "00:00", "days": ["sat", "sun"] },
      "presets": ["family"]
    }
  }
}
```

| Field | What it does | Example |
|---|---|---|
| `description` | One line saying what the mode is for. You see it in `/mode` and on the dashboard, and the model is told it while the mode is on. | `"Nothing unasked while I work."` |
| `config` | Settings that apply while the mode is on, shaped like `config.json`. Only what differs. A mode cannot change which presets or modes there are. | `{ "initiative": 1 }` |
| `presets` | Presets that lie over your own settings, prompts, rules, character and wording while the mode is on. | `["short-answers"]` |
| `when` | Switch the mode on and off by the clock (below). Left out: only you switch it. | `{ "from": "22:00", "to": "07:00" }` |
| `when.from` | When it switches on, as `HH:MM` in your timezone. | `"22:00"` |
| `when.to` | When it switches off. A time at or before `from` is on the next day, so `22:00` to `07:00` runs through the night, and `00:00` to `00:00` is the whole day. | `"07:00"` |
| `when.days` | The days it starts on: `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`. Left out: every day. A night that starts on Friday still holds on Saturday at 03:00. | `["fri", "sat"]` |

The settings are checked when they load, like everything else: a time that is not `HH:MM`, a day that is not one of the seven, a preset that does not exist, or a mode's settings that would be wrong are named, and the last good settings stay in force.

A mode cannot be called `careful`, `trusted` or `off`: `/mode` already means something else with those words. A mode's name is one word of letters, digits, `-` and `_`.

## Order: what wins

Later wins: defaults, your presets, `config.json`, `config.local.json`, **the modes that are on**, then `ASSISTANT_CONFIG`. When two modes are on, the one switched on later wins where they differ.

For prompts, the character (`SOUL.md`) and wording (`words.json`), a mode's presets come first, before your own files. For rules, a mode's presets add to the rule lists in force and never take a rule away; their single values (such as the rules mode `careful` or `trusted`) sit over your `policy.json` while the mode is on. So a mode can loosen the rules if its presets say so. That is why only you and the mode's own schedule can switch a mode: the model has no tool for it.

A mode can also tighten them for a while. With full power as the default, a mode that brings the preset `careful` makes the assistant ask before acting while it is on, for instance while you are away:

```json
"modes": {
  "away": { "description": "Ask before acting while I travel.", "presets": ["careful"] }
}
```

The guards that hold in every mode (credentials, other people's homes, its own rules, and its setup closed to a turn that read outside content) are in `docs/security.md`. A mode can also switch the outside-text guard on for a while: give it a preset that sets `"afterOutside": "ask"`, such as `careful`.

## Switching a mode

In the chat, from any channel:

| Command | What it does |
|---|---|
| `/mode` | Lists the modes: which are on, until when, and when a scheduled one next starts. Also says the rules mode. |
| `/mode focus` | Switches focus on until you switch it off. |
| `/mode focus 2h` | On for two hours. `90m`, `2h`, `1d` all work. |
| `/mode focus until 17:00` | On until the next 17:00. `until 2026-12-16 09:00` also works. |
| `/mode focus off` | Off now. |
| `/mode off` | Every mode off. |
| `/mode careful`, `/mode trusted` | Set the rules mode in `policy.json`. `trusted` is full power, the default; `careful` asks before effects. These are not modes. For the whole careful setup (its "always ask" rules, the sandbox, initiative 2), use the preset `careful` instead, or a mode that brings it: see below. |

From the terminal: `node main.ts mode focus 2h` (see `docs/cli.md`). From the dashboard: the Modes tab. Over HTTP:

- `GET /api/modes` gives `{ modes: [{ name, description, on, until, why, when, next, presets, settings }] }`. `why` is `you` or `schedule`; `until` and `next` are times in milliseconds, or null; `settings` lists what the mode's own settings change, as `{ path, value }`.
- `POST /api/modes/<name>` with `{ "on": true, "minutes": 120 }`, `{ "on": true, "until": <ms> }` or `{ "on": false }` answers `{ ok, text }`.
- `GET /api/state` has `modes: [{ name, until, why }]` (the ones on) and `presets`. Every change sends `changed` with `modes` on the live stream, and leaves one line in the activity log.

## The schedule

A mode with `when` is switched by the clock. The timer looks every tick (15 seconds by default):

- Inside its window, a mode that is off is switched on, and ends when the window does.
- You switch it **off by hand** inside its window: it stays off until the next window begins. It does not come straight back on.
- You switch it **on by hand** outside its window: it stays on until the end you gave, or until you switch it off. The window ending does not end it.
- You switch it on by hand inside its window without an end: it simply follows the window again.
- You give it an end inside its window (`/mode night 1h`): when that time comes it goes off, and stays off until the next window.
- The times are wall-clock times in your timezone. On the night the clocks change the window is an hour shorter or longer, and it still starts and ends at the times written.

## What lasts

Which modes are on, who switched each on, and until when, are kept in the assistant's state (`state.db`). A restart keeps them. A mode taken out of the settings while it is on is off from the next time the settings load, and the activity log says so.

## What the model is told

While a mode is on, the state block that opens every turn has a line for it: its name, until when, and its description. The settings, prompts and rules of the turn already follow the mode, so the model does not have to do anything about it. It cannot switch a mode on or off.

## Limits

- A mode switches whole settings, prompts and rules. It does not change a turn that is already running mid-way, except that its rules are read again at every tool call.
- If your settings file is broken at the moment a mode ends, the last good settings stay in force until you fix it (as for any edit), but the mode's presets stop applying at once.
- Switching on a mode whose presets cannot be loaded right now (a preset folder broke after the settings loaded) is refused, with the reason.
- The schedule is checked on each tick, so a mode can start up to one tick late. If the assistant is not running at a window's start, the mode starts at the first tick after it starts again, if the window is still open.
- There is no "every other week" or date range. For a one-off, switch the mode by hand with an end.
