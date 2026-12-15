# The command line

Everything the dashboard does can be done from a terminal: set the assistant up, change any setting, test a rule, see what it is doing, talk to it, keep it running, back it up.

Commands are written here as `assistant <command>`. That works once `bin/assistant` is on your PATH (see [running.md](running.md)). Without it, write `node main.ts <command>` in the checkout; the two are the same.

```sh
assistant help              # every command, grouped by purpose
assistant help config       # one command: its forms, what it does, examples
assistant config --help     # the same
```

## For every command

| Option | What it does |
|---|---|
| `--home <folder>` | Use this home folder instead of `~/.assistant`. The `ASSISTANT_HOME` environment variable does the same; the option wins. |
| `--json` | Print JSON instead of text, for scripts. The commands that talk to the running assistant have it, and so do `doctor`, `models`, `map`, `config`, `rules`, `service`, `keys`, `backup`, `restore`, `help` and `version`. |
| `--no-color` | Plain text. `NO_COLOR=1` does the same. Colour is only used when the output is a terminal. |
| `--help`, `-h` | Explain the command instead of running it. |

Exit codes: `0` fine, `1` it failed, `2` the command was typed wrong, `3` the assistant is not running.

When a command tells you what to type next, the line it prints is complete: if you gave `--home` (or `--port`), the suggestion has it too, so it can be pasted as it is.

Keys for models and channels are read from `private/env` in the home before every command, so a command typed in a terminal sees the same keys as the background service. A variable the terminal already has wins over the file.

## Set up

### setup

A short conversation that makes the home folder and writes the settings most people change: how much it may do by itself, what kind of assistant you want, the name, your timezone, the model, Telegram, quiet hours, how much it does unasked, and what it may spend. Press Enter to keep what is shown in brackets.

```sh
assistant setup
assistant setup --home ~/work-assistant
```

Every question has a flag, and `--yes` asks nothing, so it also runs from a script:

```sh
assistant setup --yes --name Nyx --owner Mischa --timezone Europe/Amsterdam
assistant setup --yes --model openai/gpt-5 --background-model openai/gpt-5-mini
assistant setup --yes --telegram-token-env TELEGRAM_BOT_TOKEN --telegram-chat 123456
assistant setup --yes --quiet-hours 22:30-07:30 --initiative 3 --daily-cost 5 --monthly-cost 60
assistant setup --yes --quiet-hours none
```

The first question is how much it should do by itself. Each answer has a line that says honestly what it means:

| Answer | What it writes |
|---|---|
| `full`: full power, the default. No approval cards at all, also after it reads someone else's text, so that text could steer it; undo and "What it did" show and reverse what it did. | Nothing. `careful` and `locked-down` are taken out of `presets`, and `policy.json` says nothing about the rules mode or the guard. |
| `guarded` (also `guard`, `with-guard`): the same, but after reading someone else's text, effects beyond its folders and writes to its memory ask. | `"afterOutside": "ask"` and `"taintedMemory": "ask"` in `policy.json`. |
| `careful`: asks before every command with an effect, every write outside its folders, every message it sends. | The preset `careful`, first in `presets`, under your character. |
| `locked-down`: careful, with no network and approvals that expire within the hour. | The preset `locked-down`, first in `presets`. |

Answer with the number or the word; `--power <word>` answers it without the question. A character that builds on `careful` (`family`, `locked-down`) asks first whatever you choose here, and setup says so. The summary ends with a `Power:` line.

```sh
assistant setup --yes --power careful
assistant setup --yes --power full --preset builder
```

The next question is what kind of assistant you want. It lists the presets that are installed (the built-in ones and any in the home's `presets/` folder), each with its line, and "the plain one", which is no preset. Answer with numbers or names; several, with commas, are stacked, each over the one before. A preset whose own files are broken is not offered (`doctor` says what is wrong with it). Without the question:

```sh
assistant setup --preset chief-of-staff
assistant setup --yes --preset coach --preset short-answers     # the same as --preset coach,short-answers
assistant setup --yes --preset none                             # back to the plain one
```

The choice is written as `presets` in `config.json`, and replaces the list that was there. Before anything is written it is checked the way the settings will load, so a name that is not installed is refused with the list of the ones that are, and a preset that would break the settings with what you already have is refused with the reason. Setup then says in two lines per preset what it is and what it changes (settings, rules, prompt files, a character, reworded sentences, skills, modes). The later questions show the values as they are with the presets you chose, and an answer that differs from what the presets say is kept in `config.json` even when it is the plain default: `--preset autopilot --initiative 2` keeps the 2. [personalising.md](personalising.md) explains presets as part of the whole.

It is safe to run again. On a home that exists it shows the current values and changes only what you answer. A value that goes back to its default is taken out of `config.json`, so the file keeps naming only what differs.

When Pi has a login or a key, the model question lists what it can use. Pick by number, type part of a name to narrow a long list, or type a full `provider/id`. When it has none, setup explains the two ways to sign in and carries on; see [running.md](running.md).

Setup never asks for a secret. For Telegram it wants the name of the environment variable that holds the bot token. Something that is not a variable name is refused and not printed back.

It ends by checking the settings and rules, and says how to start the assistant and where the dashboard is. A model you named is checked against what Pi knows and can reach: when Pi has never heard of it, or has no login or key for its provider, setup saves it as you typed it and says plainly that turns will fail until that is sorted out.

### keys

Settings never hold a secret. They name an environment variable (`tokenEnv`, `keyEnv`), and the value lives in `private/env` in the home: one `NAME=value` per line, readable by you only.

```sh
assistant keys                          # what is stored and what the settings ask for, names only
assistant keys set OPENAI_API_KEY       # asks for the value without showing it
assistant keys set TELEGRAM_BOT_TOKEN < token.txt
assistant keys unset OPENAI_API_KEY
assistant keys path
```

`keys` never prints a value. A running assistant reads the file when it starts, so restart it after a change.

### init

```sh
assistant init                             # make the home with defaults and ask nothing
assistant init --name Nyx --owner Mischa
assistant init --preset chief-of-staff,short-answers
assistant init --home ~/work-assistant
```

`setup` does the same and more. `init` is for scripts and for people who would rather edit `config.json` themselves. `--preset` is checked as in `setup`: an unknown name is refused and nothing is made. `init` never changes a home that exists, so on one it leaves the presets alone and prints the `setup` line that changes them.

### doctor

```sh
assistant doctor
assistant doctor --json
```

Checks the setup and calls no model. Every line starts with `ok`, `warning` or `problem`:

```
ok      Node 22.19.0
ok      Settings: Nyx for Sam, timezone Europe/Amsterdam, initiative 3
ok      Presets: chief-of-staff, then everyday-modes. Your own settings, prompts and rules lie over them.
ok      Modes: focus, holiday, night. Switch one on for a while: assistant mode focus 2h
ok      Power: full. It acts without asking, also after reading someone else's text; the dashboard's "What it did" shows what it did, with undo. To have it ask after such text: assistant rules guard on. To have it ask before every effect: assistant preset add careful
ok      Rules: "trusted" mode, 0 allowed, 0 always ask, 0 refused
problem Profile "main" (used by the chat lane, the background lane and the worker lane): openai/gpt-5 cannot be used yet, because there is no login or API key for openai.
ok      Extensions: none in /home/sam/.assistant/extensions
ok      Not running right now

1 of these will stop it from working.
Next: Sign Pi in with your ChatGPT/Codex login (run "npx pi" in the checkout, type /login), or store an API key with: assistant keys set <NAME>
```

A warning means it runs, but probably not the way you want: no model is chosen (so Pi picks one), or a profile nothing uses is broken. A problem means something will not work, and the command ends with exit code 1. The last line is the single most useful next step.

What it looks at: the Node version, the presets and modes, the settings, how much it may do by itself and the rules, every model profile (does the engine exist, does it know the model, is there a login or key for it), keys the settings name that are not stored, channels, prompt files you changed, the sentences in `words.json`, and your extensions.

The power line says which level is in force (full, full with the outside-text guard, careful, locked down) and where it comes from: the default, a preset by name, or `policy.json`. It is never a warning. When the guard is off (the default) and a mailbox, a watched web page or feed, or a webhook that is not marked `trusted` brings other people's text in, one more `ok` line says so: anyone who can write there could steer what it does without a card, and `assistant rules guard on` makes it ask after such text. It is information, not a warning, because full power without asks is a choice you made, and a warning on every run would only teach you to skip the list.

The presets and modes are looked at first, because a missing one stops the settings from loading at all. Each of these has its own line and one next step:

- A preset named in the settings that is not installed, or whose `preset.json` is broken (or extends one that is): a problem, with the `config set presets` line that takes it out.
- A mode whose presets are missing or broken: a problem, with the line that gives the mode presets that exist. Every mode is checked, on or not.
- A preset in the home with the name of a built-in one: a note that yours is used in its place. That is how you change a built-in preset, so it is not a fault.
- A line in `words.json` (the home's or a preset's) that will not be used: a key that names no sentence, a `{{value}}` dropped or made up, a file that cannot be read.
- A prompt file in the home's `prompts/` that hides a preset's or the built-in one: a note listing them, and the file to remove to use the preset's again. Each extension is loaded with a stand-in registry, so nothing is registered or started: the line says what the file adds, or the error with the file and line. For each tool an extension adds it says what the rules do with it and the line that changes that.

### models

```sh
assistant models              # one line per provider: how many of its models you can use now
assistant models gpt          # the models whose name has "gpt" in it
assistant models openai mini  # every word must match
assistant models --all        # every usable model
assistant models --json
```

The list comes from what Pi knows and the logins and keys it finds. Nothing is called. Providers with no login or key are named, a `*` marks a model your settings use with where it is used, and "Your profiles" at the end says for each profile whether its model can be used.

## Run it

### start

```sh
assistant start
assistant start --port 7460 --host 127.0.0.1
```

Runs the assistant and its dashboard in this terminal and prints the link that signs a browser in. It also says which extensions it loaded, and names any that failed. Ctrl+C stops it; what it was doing is picked up at the next start.

### service

Keeps it running in the background, started by systemd on Linux or launchd on macOS, and started again when it fails.

```sh
assistant service print             # show the file that would be written; change nothing
assistant service install           # write it and print the commands to start, stop and read logs
assistant service install --now     # write it and start it
assistant service status            # is it installed, is it up to date, does the assistant answer
assistant service status --now      # also ask the service manager
assistant service uninstall --now   # stop it and remove the file
```

Without `--now` nothing is started or stopped. The file is written and the exact commands are printed for you to run. `--name work` gives a second assistant on the same machine its own service (`assistant-work.service`, or `local.assistant.work` on macOS). When the home is not `~/.assistant` and you gave no name, the command reminds you, because two homes under one service name would overwrite each other's file. `--platform linux` or `--platform darwin` shows the file for the other system. More in [running.md](running.md).

## Talk to it

These talk to the running assistant over the same API the dashboard uses, at the `host` and `port` in the settings, with the dashboard key from the home folder. When it is not running they say so, say how to start it, and end with exit code 3. If it was started with another `--port`, give the same `--port` here.

### chat

```sh
assistant chat
assistant chat < questions.txt
```

A conversation in the terminal. It is the same conversation the dashboard shows. The reply is printed as it is written, with one line for each tool it uses. When it needs your yes, asks a question or proposes an idea, the card is shown and one key answers it: `y`, `n` or `a` (always) for an approval, a number or your own words for a question, `d`, `l`, `n` or `x` for an idea, and the number of a button for a card from a part. Enter leaves the card for later.

Lines that start with `/` are the assistant's own commands; `/help` lists them. `/quit` leaves the chat, and the assistant keeps running. It is plain text with no cursor tricks, so it works over a dumb terminal.

With piped input (`assistant chat < questions.txt`) every line is sent as a message, in turn. Cards that wait are listed once, each with the command that answers it, and no piped line is ever taken as the answer to a card: the lines were written before the card existed.

While it is working on what you said, the chat waits for it. To add something to a running turn, use `send` from another terminal or the dashboard.

### send

```sh
assistant send "Remind me to call Ana at five"
assistant send --wait "What is on today?"          # prints the reply
assistant send --wait --timeout 120 "Summarise the inbox"
assistant send --wait /status                       # a command of its own
assistant send --wait --json "Anything new?"        # { event, how, reply }
```

Without `--wait` it returns at once and says whether the message was queued or handed to the turn that is running. With `--wait` a turn that fails ends with exit code 1 and the reason.

### cards

```sh
assistant cards                               # everything that waits for your answer
assistant cards approve 3                     # an approval: yes
assistant cards deny 3 "not on the main branch"
assistant cards always 3                      # yes, and allow this kind from now on (when the card offers it)
assistant cards answer 2 "the second one"     # a question
assistant cards do 5                          # an idea: do it
assistant cards later 5 "after the release"
assistant cards no 5
assistant cards less 5                        # no, and fewer ideas like this
assistant cards press prepared 12 accept      # a card from a part: the part, the card's id, the button
assistant cards press prepared 12 revise "shorter, and lead with the price"
```

Approvals, questions and ideas are each numbered on their own, so the word you use says which kind you mean. Under each card, `cards` prints the full command for the first choice and the other choices by their word.

A part of the assistant (prepared work, a handoff to another person) can put up cards of its own, each with its own buttons. `cards` shows such a card with its part and id in brackets and its buttons after "You can:", and `cards press <part> <id> <action> [note]` presses one. The action is the button's id, which the hint line under the card names.

### mode

```sh
assistant mode                 # the modes, what each changes, which are on and until when
assistant mode focus 2h        # on for two hours (90m, 2h, 1d)
assistant mode night           # on until you switch it off, or its schedule ends it
assistant mode focus off
assistant mode off             # every mode that is on, off now
```

A mode is a way of behaving that lies over your own settings while it is on: fewer messages while you focus, nothing unasked on holiday. Modes are entries under `modes` in the settings, and a preset can bring some (`everyday-modes` brings `focus`, `holiday` and `night`). The list also works when the assistant is not running, read from the settings; switching one needs the running assistant, which keeps the modes that are on across a restart. What it prints after a switch is what the assistant then says is on. A running assistant from before modes existed is said to have none. This is not the rules mode (`careful` or `trusted`), which is `assistant rules mode`. More in [modes.md](modes.md).

### ask

```sh
assistant ask "What is in my notes about the move?"
```

One message without the running assistant: it starts one in this terminal, answers, and stops. Use it when nothing is running. When the assistant runs, use `send` or `chat` instead.

## See what it is doing

```sh
assistant status                  # one screen: running, presets, modes that are on, paused, quiet, problems, lanes, queue, cards, spend today
assistant status --json
assistant open                    # the dashboard link that signs you in
assistant open --browser          # and open it
assistant events                  # recent pieces of work and how each ended
assistant events --status failed --limit 50
assistant events --follow         # keep listing them as they start and end
assistant logs                    # the activity log: tool calls, questions, refusals, errors
assistant logs --follow
assistant stop                    # stop the answer in progress; the assistant keeps running
assistant stop --lane background
assistant routine                 # the routines: schedule, lane, prompt file, and when each runs next
assistant routine run morning     # run one now
assistant usage                   # the total, then by day, then by lane and model
assistant usage --days 7
assistant usage --detail          # every day, lane and model on its own line
```

The link `open` prints carries the dashboard key. Treat it like a password. `--follow` runs until you press Ctrl+C or the assistant stops.

`routine` reads the list from the settings, so it works when the assistant is not running; it then leaves the "Next" column out and says so. `routine run` needs the running assistant.

### prompt

```sh
assistant prompt                      # the system prompt and the state block, as the chat lane gets them
assistant prompt --lane background
assistant prompt --routine morning    # everything the morning routine's turn would be told
```

Prints exactly what the model is told, without calling one and without the assistant running. With `--routine` that is the system prompt, the state block and the routine's prompt file with every `{{placeholder}}` filled in, so you can read a routine before it ever runs and after every edit to its file. An unknown lane or routine is refused with the list of the real ones. The placeholders are described in [map.md](map.md), "Placeholders in prompt files".

It also lists the prompt files with the layer each comes from: `home` (the home's `prompts/`), `preset <name>`, or `built in`. A file in the home always wins over a preset's, which is the usual answer to "why is my preset's prompt not used". The presets of a mode are counted only by the running assistant, because modes are switched there.

Parts that add to a turn while it runs (recall puts matching notes in, for one) are not shown, because what they add depends on the moment.

## Settings and rules

### config

A setting is named by its path, such as `limits.dailyCost` or `profiles.main.model`. Settings are layered, later ones winning: the defaults, `config.json`, `config.local.json`, then the `ASSISTANT_CONFIG` environment variable.

```sh
assistant config get                          # everything in force
assistant config get limits.dailyCost         # the value, and which layer it came from
assistant config get memory.limits.USER.md    # a key with a dot in it works as typed
assistant config set initiative 3
assistant config set profiles.main.model openai/gpt-5
assistant config set quietHours '["22:30","07:30"]'
assistant config set quietHours null
assistant config set limits.dailyCost 5 --local   # config.local.json: this machine only
assistant config unset quietHours             # take it out of the file; the default applies again
assistant config diff                         # what differs from the defaults, and where it is set
assistant config doc                          # every setting: type, default, current value, what it does
assistant config doc limits
assistant config doc --markdown > docs/configuration.md
assistant config edit                         # open config.json in $EDITOR, checked on save
assistant config path                         # where the files are
```

A value is JSON where it parses (`3`, `true`, `null`, a list, an object) and plain text otherwise. Where the setting is text, what you type stays text, so `config set owner 123` sets the text "123".

Nothing is written unless the settings as a whole still pass their check. A bad value is refused with the reason, and the file is left as it was. The reason tries to be the fix: a mistyped name gets the nearest real one (`limits.dailyCots` suggests `limits.dailyCost`), plain text where a list belongs is refused with the line that works (`config set profiles.main.fallback '["fast"]'`), and setting one field of an entry that does not exist yet shows the whole entry to set in one go (`config set profiles.fast '{"use":"pi","model":"..."}'`). `config.json` and `config.local.json` are checked together, because one may name a profile the other defines. A running assistant picks a change up within seconds.

`config doc` is generated from the schema, including the settings of add-on parts, so it cannot fall behind the code. [configuration.md](configuration.md) is that list as a page, and a test fails when the page is out of date. `config edit` works on a draft: if the draft does not pass, it shows the problems and offers to open it again, and the real file is not touched.

### rules

Every tool call is judged in code before it runs: allow, ask (a card, and it waits for your yes) or deny. With full power, the default, nearly everything is allowed: the rules are where you make one thing ask or refuse it. `rules test` gives the verdict for a call without running anything, so you can see what a rule does before you trust it.

```sh
assistant rules show
assistant rules test bash "rm -rf ~/x"                  # allow with full power; ask under the careful preset
assistant rules test bash "git commit -m wip"
assistant rules test bash "git commit -m wip" --tainted # as if the turn had read outside content
assistant rules test bash -- ls --all                   # after "--", dashes belong to the command
assistant rules test write ~/notes.txt
assistant rules test read ~/.ssh/id_rsa
assistant rules test mcp__mail__send '{"to":"a@example.com"}'
assistant rules allow "Bash(git commit)"
assistant rules ask "Bash(docker *)"
assistant rules deny "mcp__mail__delete*"
assistant rules remove "Bash(git commit)"
assistant rules mode careful                            # the rules mode alone; "preset add careful" brings its rules too
assistant rules guard                                   # is the outside-text guard on?
assistant rules guard on                                # afterOutside and taintedMemory "ask": after outside text, effects and memory writes ask
assistant rules guard off                               # back to the default: outside text makes nothing ask
assistant rules edit                                    # open policy.json in $EDITOR, checked on save
```

For `bash`, give the command. For `read`, `write` and `edit`, give a path. For any other tool, give its arguments as JSON. The answer names the verdict, the reason, the rule that would allow it where one can, and what changes after the turn has read outside content.

A rule is a tool name with an optional argument. `Bash(git commit)` matches commands that start with those words, `Bash(npm run *)` uses a star, `mcp__tasks__*` matches every tool of a connected server. Deny wins over ask, and ask wins over allow. `rules allow` writes to `allow`; the `learned` list is only written by your answer on a card, though `rules remove` takes a rule out of it.

Because ask wins over allow, allowing something the always-ask list still catches changes nothing. Under the `careful` preset, `rules allow "Bash(git push)"` saves the rule and then says so: which always-ask rule still catches it, and the `rules remove` line that takes that one out. `rules test` knows the tools your extensions add, and judges them as the running assistant would.

`policy.json` keeps only what differs from the defaults. A list you changed and then changed back leaves the file again, so a later change to the built-in defaults still reaches your home.

### map

```sh
assistant map quiet hours     # where to change a thing: the setting, the file, the rule
assistant map model
assistant map                 # everything there is: settings, prompt files, parts, tools, commands, hooks, routes
assistant map --write         # in the checkout: refresh docs/map.md and docs/configuration.md
```

A search over [map.md](map.md). The lists in its lower half are generated from the code at the moment you ask.

### check

```sh
assistant check     # check config.json and policy.json, and refresh the schema files beside them
```

## Keep it safe

### backup

```sh
assistant backup                              # nyx-backup-20261215-080000.tar.gz in this folder
assistant backup ~/backups                    # the same, in that folder
assistant backup ~/backups/nyx.tar.gz
assistant backup --with-secrets               # also the dashboard key and private/env
assistant backup --without-workspace          # leave the workspace folder out
```

One tar.gz with the settings, rules, prompts, memory, activity, workspace and the database. It is safe while the assistant runs: the database is copied by SQLite itself (`VACUUM INTO`), not as a raw file. Everything else in `private/` (the dashboard key, the keys in `private/env`, the model's own session files) is left out unless you add `--with-secrets`; keep such a file as carefully as the keys. The file is readable by you only.

### restore

```sh
assistant restore nyx-backup-20261215-080000.tar.gz
assistant restore backup.tar.gz --home ~/assistant-copy
assistant restore backup.tar.gz --force
```

Restores into a home that is empty or does not exist yet. With `--force` it replaces the current home, and what was there is moved to a folder beside it, not deleted. Stop the assistant first; restore refuses while it answers.

The archive is not trusted. Its list of entries is read first, and the restore stops before unpacking anything if an entry has an absolute path, climbs out with `..`, sits underneath a link, or is a hard link to somewhere outside. It unpacks into a new folder beside the home and moves that into place only when everything is out.

A backup without secrets restores without the dashboard key and without `private/env`. A new dashboard key is made at the next start, so open the new link, and store the keys again with `assistant keys set`.

### export

```sh
assistant export                               # the conversation and the memory files as markdown, to the terminal
assistant export conversation.md
assistant export --json > everything.json
assistant export --since 2026-12-01 --no-memory
assistant export --no-messages memory.md
```

For reading, not for restoring. It reads the database without changing it.

## More

```sh
assistant version          # the assistant, Node and Pi versions, the checkout and the home
assistant version --json
```

Other parts add commands of their own: `sources`, `hooks`, `sandbox`, `ready`, `household`, `exam`, `preset` (list, show, use, add, remove, check, diff, new and save presets, [presets.md](presets.md)) and `words` (the sentences the assistant says, [words.md](words.md)). `assistant help` lists whatever is installed, and each has a page in [the index](README.md).

`household add <name> --preset <names>` gives each person's assistant its own presets, and `household list` shows them; [personalising.md](personalising.md) has an example of three people with three characters.

About `exam`: `assistant exam run` plays each scenario's own script in place of a model, which is free. A real model is only used when you name one with `--profile <name>` (or `--real` for the main profile) or ask for a judge with `--judge <name>`, and that costs money. [exam.md](exam.md) has the details.

## Trying the commands against the demo

`test/demo.ts` runs a dashboard with made-up content and a script in place of the model, so you can look around without a login and without spending anything:

```sh
node test/demo.ts 7500        # prints the link to open; the number is the port (leave it out for a free one)
```

The terminal commands can talk to it too. They need two things: the demo's port, and the demo's home folder, because that is where the key for its API is. The demo makes a throwaway home in the system's temporary folder, named `assistant-test-` and six letters. The newest one is usually it:

```sh
ls -dt "${TMPDIR:-/tmp}"/assistant-test-* | head -1
assistant status --home /tmp/assistant-test-AbCdEf --port 7500
assistant cards  --home /tmp/assistant-test-AbCdEf --port 7500
assistant chat   --home /tmp/assistant-test-AbCdEf --port 7500
```

With the wrong home the command says that something answers at that address but does not accept this home's key. Nothing you do there touches your own assistant.

## Adding a command

A command is one call in a file in `src/parts/`:

```ts
import { flag } from '../cli/args.ts'
import { connect } from '../cli/client.ts'
import { command, json, out } from '../cli/io.ts'

command({
  name: 'loops',
  usage: 'loops [--json]',
  summary: 'What it has promised and not yet closed',
  group: 'See what it is doing',
  examples: ['loops', 'loops --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const { loops } = await connect(paths, args).get<{ loops: { title: string }[] }>('api/state')
    if (asJson) return json(loops)
    out(loops.map((l) => l.title).join('\n') || 'Nothing open.')
  },
})
```

For a hint that tells the reader what to type next, use `next(paths, 'doctor')` from `src/cli/io.ts` (or `client.next('cards')` for a command that talks to the running assistant). It writes the program's name the way the reader started it and keeps `--home`, `--host` and `--port` when they were needed. Never write `node main.ts ...` into a message by hand.

A command in an extension file in the home is `registerCli` with the same fields; see [extending.md](extending.md).

`command` is `registerCli` plus three things: `fail('message')` anywhere ends the command with that message and exit code 1, a settings problem is printed as its list of problems, and the keyboard is let go at the end. `group`, `examples` and `details` feed `help`. The helpers are in `src/cli/`: `io.ts` (printing, asking, exit codes, running programs), `args.ts` (options), `client.ts` (the running assistant), `settings.ts` (paths into the settings, layers, the schema as a list).

Commands print through `out()` and friends, never `console.log`, so a test can run one in-process and read what it printed (`recordIo` and `withIo` in `src/cli/io.ts`; `test/cli.test.ts` shows how).

## Limits

- `chat` waits while a turn runs. It cannot add to a running turn; `send` from another terminal can.
- `logs --follow` asks for new lines when the live stream reports anything and every two seconds, because log lines are not on the stream themselves.
- `service` covers systemd user units and launchd agents. On another system, run `assistant start` under the service manager you use.
- `backup` and `restore` need the system's `tar`. They were run here with GNU tar; the same options exist in the tar that ships with macOS, but that was not tried.
- The client reaches the assistant on this machine. For one on another machine, run the commands there (over SSH, for example).
