# Installing and running it

This page takes you from a checkout to an assistant that runs all day: install, first run, signing in to a model, running it as a service, updating, backing up, and moving it to another machine. Every command used here is described in [cli.md](cli.md).

## Install

It needs Node 22.18 or newer, and `tar` for backups. There is no build step.

```sh
cd experiments/assistant
npm install
```

To type `assistant` from anywhere, put the launcher on your PATH. Either of these does it:

```sh
ln -s "$PWD/bin/assistant" ~/.local/bin/assistant     # a link in a folder that is on your PATH
npm link                                              # or let npm make the link
```

The launcher is a small shell script. It follows the link back to this checkout, picks a Node that is new enough (the one on your PATH, then the usual places version managers put theirs), and runs `main.ts` with your arguments. If it picks the wrong Node, set `ASSISTANT_NODE=/path/to/node`. Without the launcher, `node main.ts <command>` in the checkout does the same.

```sh
assistant version     # the assistant, Node and Pi versions, and where the home is
```

## First run

```sh
assistant setup
```

It asks first how much it may do by itself: full power (the default: it acts on your machine and accounts without asking, except after reading someone else's text), full power without that guard, careful (it asks before every effect) or locked down. Then what kind of assistant you want (a preset: a whole character such as `chief-of-staff` or `coach`, or the plain one), what to call the assistant and you, your timezone, which model to use, whether to reach it from Telegram, your quiet hours, how much it may do unasked and what it may spend. Enter keeps what is shown. The character can be changed at any time and never writes over what you set yourself: [personalising.md](personalising.md). It then makes the home folder (`~/.assistant` unless you choose another), checks it, and tells you how to start.

The home holds everything that is yours: `config.json` and `policy.json` (settings and rules), `SOUL.md`, `prompts/` and `words.json` (its character and words), `presets/` (presets of your own, if you write any), `state/` (memory), `workspace/` (where it works on files), `activity/` (what it did) and `private/` (the database, the dashboard key, your keys). The checkout holds only code, so updating the code never touches your assistant.

If the home is not `~/.assistant`, either add `--home <folder>` to each command or set `ASSISTANT_HOME` in your shell profile.

Run setup again whenever you want to change the basics. It changes only what you answer.

## Signing in to a model

The model loop is Pi. There are two ways to give it a model, and you can use both.

**Your ChatGPT/Codex login.** Run Pi once in the checkout, type `/login`, and pick the provider:

```sh
npx pi
```

Pi keeps the login in its own folder (`~/.pi/agent`), not in the assistant's home.

**API keys in environment variables**, such as `OPENAI_API_KEY`. Store them where the assistant reads them:

```sh
assistant keys set OPENAI_API_KEY     # asks for the value without showing it
assistant keys                        # what is stored and what the settings ask for, names only
```

That writes `private/env` in the home, a file of `NAME=value` lines only you can read. Every command and the background service load it. The settings themselves never hold a secret: they name the variable, as in `"tokenEnv": "TELEGRAM_BOT_TOKEN"`.

Then choose the model and check:

```sh
assistant models                                       # what Pi can use now, by provider
assistant models gpt                                   # the ones whose name has "gpt" in it
assistant config set profiles.main.model <provider/id> # or run setup again and pick from the list
assistant doctor                                       # ok, warning or problem per line, and the next step
```

`doctor` calls no model. It says `problem` and exits with an error when the model a lane uses is not known to Pi or has no login or key, and `warning` when no model is chosen at all (Pi then picks one itself). Its last line is the one thing to do next.

## Start it

```sh
assistant start
```

It prints the dashboard link. The link carries a key and signs your browser in; `assistant open` prints it again later. Ctrl+C stops the assistant, and what it was doing is picked up at the next start.

From another terminal:

```sh
assistant status     # running, paused, quiet, problems, queue, cards, spend today
assistant chat       # talk to it here
assistant cards      # what waits for your yes
```

## Running it as a service

A service starts the assistant when the machine starts (Linux) or when you log in (macOS), and starts it again if it fails.

```sh
assistant service print         # look at the file first; nothing is written
assistant service install       # write it and print the commands
assistant service install --now # write it and start it
```

The service runs the assistant from this checkout, with the Node that ran `service install`, with your home folder, and with the keys in `private/env`. It gets the PATH of the terminal you installed it from, so the commands the assistant runs find the same programs you do. If you move the checkout, change Node, or want a different PATH, run `assistant service install` again; `assistant service status` says when the installed file no longer matches.

### Linux (systemd)

`service install` writes a user unit, `~/.config/systemd/user/assistant.service`. No root is needed.

```sh
systemctl --user daemon-reload
systemctl --user enable --now assistant.service   # start now and at every boot
systemctl --user status assistant.service
systemctl --user restart assistant.service
systemctl --user stop assistant.service
journalctl --user -u assistant.service -f         # its log
loginctl enable-linger "$USER"                    # keep it running while you are logged out
```

Without lingering, a user service stops when your last session ends. When it is asked to stop, the assistant gets up to 30 seconds to finish the turn in hand.

### macOS (launchd)

`service install` writes an agent, `~/Library/LaunchAgents/local.assistant.plist`. It runs while you are logged in.

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.assistant.plist   # load and start
launchctl print gui/$(id -u)/local.assistant                                    # is it running
launchctl kickstart -k gui/$(id -u)/local.assistant                             # restart
launchctl bootout gui/$(id -u)/local.assistant                                  # stop and unload
tail -f ~/.assistant/private/service.log                                        # its log
```

`service install` prints these with your own numbers and paths filled in. The plist text is covered by tests, but it has not been loaded on a Mac yet, so check the first start with `assistant status` and the log.

### Two assistants on one machine

Give each its own home, its own port, and its own service name:

```sh
assistant setup --home ~/work-assistant
assistant config set port 7460 --home ~/work-assistant
assistant service install --name work --home ~/work-assistant
```

Without `--name`, a second home would write the same service file as the first. `service print` and `service install` say so when the home is not `~/.assistant` and no name was given.

For several people rather than several assistants of your own, `assistant household` does these steps per person and checks that the homes are kept apart: see [household.md](household.md).

### Removing the service

```sh
assistant service uninstall --now
```

This stops it and removes the unit file. The home folder and your keys are left alone.

## Updating

```sh
cd experiments/assistant
git pull
npm install                     # only does something when dependencies changed
assistant check                 # the settings and rules still pass; refreshes the schema files
assistant service status        # says if the service file should be refreshed
systemctl --user restart assistant.service    # or the launchctl kickstart line above
```

Your home is not touched by an update. `config.json` and `policy.json` name only what you changed, so new defaults reach you on their own. [CHANGELOG.md](../CHANGELOG.md) says what each version brought. A prompt you copied into the home's `prompts/` keeps winning over the built-in one, so look at what changed in `prompts/` when behaviour you expected does not arrive.

**From 0.4 to 0.5.** Full power became the default, but a home made before 0.5 has `"mode": "careful"` written in its `policy.json`, so it keeps asking as before. `assistant doctor` shows it on its `Power:` line. To take full power: `assistant setup --power full` (it takes the mode out of `policy.json`). To keep asking and say so: `assistant setup --power careful`.

## Backup

```sh
assistant backup                            # a dated file in the current folder
assistant backup ~/backups                  # a dated file in that folder
assistant backup ~/backups/nyx.tar.gz
assistant backup --with-secrets ~/backups/nyx-full.tar.gz
```

It is safe while the assistant runs. Without `--with-secrets` the file leaves out everything in `private/` except the database: the dashboard key, your keys, and the model's own session files. That is the right file to copy to places you trust less. With `--with-secrets` it is a complete copy; keep it as carefully as the keys.

To back up on a schedule, call it from cron or a systemd timer:

```sh
0 3 * * *  /home/you/.local/bin/assistant backup /home/you/backups
```

`assistant export conversation.md` writes the conversation and the memory files as markdown, for reading.

## Moving to another machine

On the old machine, stop the assistant so nothing changes after the copy, and take a complete backup:

```sh
assistant service uninstall --now       # or stop it however you run it
assistant backup --with-secrets move.tar.gz
```

On the new machine:

```sh
git clone <the repository> && cd harness/experiments/assistant && npm install
ln -s "$PWD/bin/assistant" ~/.local/bin/assistant
assistant restore /path/to/move.tar.gz  # into ~/.assistant, or add --home
npx pi                                  # /login again: Pi's login is not part of the home
assistant doctor
assistant service install --now
```

Restore checks the archive before it unpacks anything and refuses entries that would land outside the home. It only restores into an empty home unless you add `--force`, and then it moves what was there aside instead of deleting it.

Things that do not travel in the backup: Pi's login (sign in again), the service file (install it again, because it holds this machine's paths), and anything in the settings that names a path on the old machine. If you restore a backup made without secrets, store the keys again with `assistant keys set`, and use the new dashboard link from `assistant open`.

## Under Agent OS

The assistant can also be deployed by Agent OS instead of being run by you. Then the deployment decides the name, the model endpoint and the tool servers, hands over the folders for memory and activity, and starts and stops the process. `bin/assistant` is the entry it runs: with no arguments under a deployment, the launcher starts the assistant with its dashboard and control API. The README's section "Under Agent OS" says what of the harness contract it follows and what has not been verified.

Under a deployment, the setup and service steps on this page do not apply: `setup`, `backup` and `restore` refuse and point you to the deployment, which owns the state. The other commands have not been tried under a deployment.
