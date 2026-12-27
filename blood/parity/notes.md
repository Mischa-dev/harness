# What somebody from Hermes would miss

Beside [the table](../docs/parity.md), which has everything. Here are the 25 gaps that would be felt most, what the smallest honest way to close each is, and how Hermes and OpenClaw pack what we want to take in.

Looked at on 26 December 2026: Hermes Agent 1.0.6 at `e160d36cb983`, and OpenClaw 2026.12.21 from npm. Where it says **seen**, somebody here ran it in a sandbox without a network. Everything else is from their documents and source. The order is a judgement, by the numbers in `matrix.json`.

## In the first hour

**1. There is nothing to download** (`start-install`). You need a pinned pre-alpha compiler and some minutes.
*Smallest:* archives for x86-64 and ARM64 with checksums, from what CI already builds with `make small`, and an install script that a test runs in an empty container.
*What is lacking:* nothing in the harness. A way to sign and to offer them.
*Since then:* archives for both, with checksums and an install script, tried in an empty Ubuntu. Nothing is signed or offered for download, so this gap is still the first.

**2. The old agent comes along only in part, and isn't said to** (`start-import`). We ran `harness import` on the two folders in `fixtures/`. It took who it is, notes and skills well. It said nothing of these, which it left behind:

| In the folder | What happened |
| --- | --- |
| a routine that is a script, without words | dropped without a word |
| a paused routine | dropped without a word |
| a skill with a schedule in it (`blueprint`) | the skill came, its schedule didn't |
| the zone Europe/Amsterdam | not taken, and ours begins in UTC, so "at eight" is another time |
| the address of the page that a routine watches | gone. What is left says "tell me what changed on this page" |
| where a routine sends its answer | gone |
| `HEARTBEAT.md`, `command_allowlist` | dropped without a word |
| routines of OpenClaw | not looked for where they are now: in `state/openclaw.sqlite`, and no longer in `cron/jobs.json` |

*Smallest:* one list of all that was found, each with taken, changed or left and why, made before anything is written. Routines become reminders that begin paused.
*What is lacking:* reminders that can be paused (gap 22), cron lines in `repeat` (gap 14), and a way for `begin` at the socket to bring reminders. For SQLite: the importer can ask `openclaw automations list --all --json` if the program is there, or say that it can't read them.
*Since then:* all of the table is told, each file and each setting once, before anything is written, and `--undo` takes it back. Routines that are words come as paused reminders, with the zone. OpenClaw's are read out of SQLite by a small reader, held against Python's `sqlite3` with pages of four sizes, long rows, holes and an unfinished log, and 3,000 damaged files. What comes once has its time. What comes so many times and then no more is told and stays behind.

**3. Connecting an MCP server takes a file, a command and a line for each agent** (`ext-mcp`).
*Smallest:* `harness server add NAME -- COMMAND` or `ADDRESS`, which starts it, shows its tools with what each may do, asks once, and writes both files.
*What is lacking:* nothing. The review of tools is in `mcp/`, and `harness servers NAME` prints it.
*Since then:* `harness server add`, as it says above ([how](../docs/servers.md)). 18 of 19 public servers were added and 10 did what was asked.

**4. Telegram was never tried with the real one, and stops when the terminal closes** (`reach-telegram`, `reach-approve-phone`).
*Smallest:* the owner tries ten things with a real bot. Then it runs as a service (gap 11).
*What is lacking:* somebody with a bot. Groups are left out on purpose, and are a gap of their own (`reach-group`).

**5. Search and reading pages are there and switched off** (`web-search`, `web-read`). A fresh Hermes does both at once, with nothing to set.
*Smallest:* `harness set web yes` for reading, which writes the server and allows its one tool. For search, one question at the first start.
*What is lacking:* a source for searching without a key whose rules allow it. Hermes goes round the free tiers of four services. We didn't read their rules.

**6. Skills of others come, and some fail in the middle** (`ext-skills`). What a skill needs isn't read, and `${HERMES_SKILL_DIR}` stays in the text.
*Smallest:* read `platforms`, `required_environment_variables`, `metadata.hermes.requires_tools` and `metadata.openclaw.requires`, say what is lacking, and fill in the name of the folder.
*What is lacking:* a skill has no way to a key. In ours a key belongs to a route of the broker and a part. Such a skill has to be refused with that reason, and not half taken.
*Since then:* `harness skill add` says what is lacking before anything is taken, and fills in the folder. What a skill lacks is a guess from its words, right for 14 of 16 that it wasn't made with.

**7. It hears voice notes, and nobody has tried it with a phone** (`media-voice-in`). [Voice and media](../packs/voice/README.md) does it, with a program or a service.
*Smallest:* one real bot and one real voice note.
*What is lacking:* a part has at most 64 MB of files, which is less than most models for speech. A folder named with `programs` in the main settings gets around that, and then the model isn't part of what was agreed to.
*Since then:* tried with stand-ins, and still never with a phone.

**8. No face changes a setting** (`ops-settings-page`). Only the model can be changed there, and what was allowed for good.
*Smallest:* a `change` at the socket for the owner, with the checks that `harness set` has, and a form in the page.
*What is lacking:* the socket refuses it on purpose today (docs/clients.md). A setting is a right. So it needs its own list of what may be changed from where. From the phone: nothing that widens a right.
*Since then:* `harness desk` has a form for each setting, with what stands there now. From the phone still nothing.

**9. No signing in with an account** (`office-connect`, `start-subscription`). Many MCP servers, Google and the plans of providers wait behind it.
*Smallest:* OAuth for MCP servers, in the broker: it opens the address, keeps the key and renews it.
*What is lacking:* the broker takes a new key only when its settings file changes, and between calls (`Broker.look_again`). It can't get one by itself, and an answer of 401 doesn't lead to one.
*Since then:* `harness sign in` for services and for MCP servers ([how](../docs/signin.md)), never tried with a real one. The plans of providers still can't be used.

**10. Nothing keeps running** (`code-long-jobs`). A program ends after 10 minutes at most, so there is no dev server. *Since then:* `packs/execution` runs a build for up to a day. With a line `port` its dev server can be opened on this machine.
*Smallest:* a program with a name that stays in its sandbox: start, read what is new, stop. All end with the harness.
*What is lacking:* the tool `run` has one answer. This needs a state that lives beside the agent, and its place in what comes back after a kill: it says that the program is gone, and doesn't start it again by itself.

## In the first week

**11. After the machine restarts nobody is there** (`start-service`). It has the highest number of all. Every promise is broken silently.
*Smallest:* `harness service install`, which writes one unit for systemd of the user around `harness start`, with the channels beside it, and tells about `loginctl enable-linger`.
*What is lacking:* nothing.
*Since then:* `harness service install`, with a unit for each channel that is set up ([how](../docs/building.md#8-have-it-there-every-day)). Tried with a stand-in for `systemctl`, and not yet with a machine that restarts.

**12. It doesn't read my mail** (`office-mail-read`, `office-mail-send`). Hermes and OpenClaw users name this first.
*Built:* `packs/office` reads over IMAP through the reader, writes drafts, and sends over SMTP after a yes that shows the mail in words. It is an MCP server, since a part can `fetch` over HTTP only, and mail isn't HTTP.
*What is lacking:* one real mailbox from each of three providers. Dovecot is all that it met so far. And signing in with OAuth, which Microsoft asks for.
*Since then:* Gmail and Outlook too, by their own interfaces and after `harness sign in`, tried only with pretended ones.

**13. The calendar is read from an address, untried, and never written** (`office-calendar-read`, `office-calendar-write`).
*Built:* `packs/office` reads and writes over CalDAV, and each change asks with the time in words. For that `host.fetch` got REPORT, which counts as reading.
*What is lacking:* one real calendar from each of two providers. Radicale and Xandikos are all that it met so far.
*Since then:* those of Google and of Outlook too, by their own interfaces and after `harness sign in`. Only pretended ones were there to try it with. What of it is believed and not known is [listed](../packs/office/README.md#what-is-known-of-google-and-outlook-and-what-is-only-believed).

**14. "On the first of the month" can't be said** (`time-words`). `repeat` knows once, daily, weekdays, weekly and minutes.
*Smallest:* a cron line in `repeat`, in the zone of the owner.
*What is lacking:* one more kind of `Repeat` in the log, which old versions can't read. Its bytes are fixed by a test, so it is added and nothing is changed.
*Since then:* `repeat` takes a cron line. On the way we saw that the daily ones didn't follow a change of the clock: they came every 24 hours, so an hour off for half a year. Now all go by the clock of the zone.

**15. No way in from another computer** (`talk-remote`).
*Smallest:* a recipe for `ssh -L` and one for Tailscale, followed by a test.
*What is lacking:* for more than that, a login in the page.
*Since then:* nothing. `ssh -L` works, and no test follows it.

**16. A ready-made agent has no address, no version and no list of what it needs** (`share-install`, `share-preview`).
*Smallest:* a file in a pack with its name, version, keys, servers and routines, taken from Git at a commit, with a plan first.
*What is lacking:* a pack is a folder on this machine today, and its settings are suggestions in comments. OpenClaw's plan is the one to reach (below).
*Since then:* `harness agent plan` and `install`, from a folder, an archive or Git at a commit ([how](../docs/agents.md)).

**17. A program in the sandbox has all of the network or none** (`safe-network-list`), and it is none. So `npm install` fails.
*Smallest:* a proxy on a socket inside the sandbox that lets named hosts through, with ready lists for npm, PyPI and crates.
*What is lacking:* the broker does this for parts, by host. Programs would need the same with `CONNECT`, which it doesn't know.
*Since then:* `reach npm`, and lists for four more, or any host by name ([how](../docs/settings.md#where-its-programs-may-go)). Real installs with npm, pip, go and cargo went through it.

**18. A line of shell by the clock, and a page that is watched** (`time-no-model`, `time-watch-page`). **Seen** in both: `hermes cron create "every 1m" --no-agent --script t.sh` and `openclaw automations create --every 1m --command '…'` ran without a model.
*Smallest:* two parts, with what is there: `every`, `fetch`, `keep`, and the tool `run`, which a routine may call.
*What is lacking:* `run` starts in the work area, in the sandbox, without a network. So a script that looks at the files is easy, and one that looks at the machine or asks a server isn't. That is gap 17 again.
*Since then:* a part's routine does it without a model. What is kept of a page to compare it with has to be written by hand.

**19. It doesn't look back and learn by itself** (`mem-learn-skill`).
*Smallest:* when a long task ends, the helper model is asked for one skill or none, and the owner says yes.
*What is lacking:* a measure. Without tasks that come again nobody can say if it helps.
*Since then:* [the learning pack](../packs/learning/README.md) suggests a skill and asks. We measured it too: it keeps 5.8 points more of a house's rules (1.4 to 10.8) for half as much money again, which by the rule we set before isn't worth it. So it isn't on by itself.

**20. A no teaches it nothing** (`mem-corrections`).
*Smallest:* keep each no with the call it was for, and bring it when a call of that kind comes up.
*What is lacking:* `bring` looks for words of the turn. A call comes later than that.
*Since then:* the same pack keeps what was corrected, as notes that the owner sees.

**21. No Claude Code or Codex as a worker** (`code-cli-workers`). *Since then:* `packs/developer` runs them in a box without a network, over the broker and with a key for a model. Their own sign-in still doesn't work there.
*Smallest:* a worker that is a program which speaks ACP, in a copy made with `git yes`.
*What is lacking:* it needs the network and its own sign-in, so gap 17 first, and an honest sentence: what it spends isn't in our limit.

**22. Routines can't be paused, and nobody sees if they ran** (`time-manage`). **Seen** in both of the others: Hermes shows the last run and how it ended, OpenClaw a list of all runs.
*Smallest:* the last run and its end beside each, and a pause.
*What is lacking:* the log has it all. `due` at the socket doesn't say it, and a pause is one more event.
*Since then:* `harness reminders`, with a pause in the terminal, the page and at the socket.

## In the first month

**23. No command for a backup** (`share-backup`). The documents say: stop it and copy the folder, which has the keys in it. **Seen** in Hermes, there and back. In OpenClaw we saw one made.
*Smallest:* `harness backup FILE` while it runs, without keys, and `harness restore`.
*What is lacking:* `harness copy` already takes a quiet moment of one life. The same for all, and the files in `kept/`.
*Since then:* `harness backup` and `harness restore` ([what is in it](../docs/moving.md#a-backup)).

**24. No update and no way back** (`start-update-back`).
*Smallest:* the version in the store, a clear refusal of a newer one, and the last programs kept.
*What is lacking:* the table of the store has a mark for its shape (`store/table.blood`). We didn't see a number of a version, or what an older program does with a newer home.
*Since then:* `harness update` and `harness update back`, killed at every step without losing the programs that were there ([how](../docs/install.md#update)).

**25. A setup can't live in Git and be rolled out from there** (`share-declared`, `share-pin`, `share-update`, `share-export`). Neither of the others has all of it either: Hermes updates a shared agent and pins nothing, OpenClaw pins and shows everything and updates nothing.
*Smallest:* one definition, one lock file, a plan, and an apply that does just what the plan said.
*What is lacking:* the mark of a part is a good beginning. Skills, packs and servers have none.
*Since then:* `harness agent`, with a lock, a plan, an update that asks again for what it wants more, and a way back. A whole setup with its settings can stand in Git that way.

Left out on purpose: **a browser that is signed in** (`web-login`) and one that sends forms (`web-act`). They are wanted as much as mail. But each is every right that the person has, so they come after 9 and 17, and not first.

## What nothing here proves yet

- **No test lets a routine of a part come due in the installed program.** Reminders, quiet hours, `look_every`, the model set by `helper`, a change of the model in the middle and `exam replay` have such tests now, in `full/everyday.py`. All of them held.
- **No machine was restarted with the unit** that `harness service install` writes.
- **No real model was asked to write a cron line** from words like "every first Monday".

## Where the last comparison is old

`blood/docs/research/others.md` is of 24 December. It compared OpenCode 1.19.6 from the npm package `opencode-ai`. That is the line before the present one: `@opencode/cli` is at 2.6.7, has routines, a desktop app and pictures, and no longer language servers. The runs in `evals/rivals` are of that older one too. Pi went from 1.11.0 to 1.12.0, with MCP and a mode for code built in, and OpenClaw from 2026.12.19 to 2026.12.21. `docs/capabilities.md` compares only with earlier versions of our own.

On PyPI `hermes-agent` stops at 0.19.0, and there are packages called `zeroclaw` and `picoclaw` that aren't the products. So take each from where its row in the table says.

---

# How Hermes packs things

From `hermes_cli/profile_distribution.py`, `profiles.py`, `cron/jobs.py`, `tools/skills_hub.py` and the documents at the commit above. `fixtures/hermes-profile/` has a small one of each, written by us.

**Seen:** Hermes 1.0.6 lists the five routines and two skills of `fixtures/hermes-profile/home` as they are meant, and installs, updates, exports and imports `fixtures/hermes-profile/distribution`. Its source without a release has no version, so that number was given to it by hand.

## A home

`~/.hermes`, or `~/.hermes/profiles/NAME` for each further agent.

| File | What it is |
| --- | --- |
| `SOUL.md` | who it is. Markdown, all of it goes into each conversation |
| `config.yaml` | settings: `model.default`, `model.provider`, `fallback_providers`, `mcp_servers`, `command_allowlist`, `timezone`, `terminal.backend` … |
| `.env`, `auth.json` | keys and sign-ins. Never taken by us |
| `memories/MEMORY.md`, `memories/USER.md` | notes, with a line `§` between them. At most 2,200 and 1,375 characters |
| `profile.yaml` | `display_name`, `description`, `description_auto` |
| `cron/jobs.json` | routines, see below |
| `skills/KIND/NAME/SKILL.md` | skills, with `scripts/`, `references/`, `templates/`, `assets/` beside it |
| `skills/.hub/lock.json` | where each installed skill came from, and its checksum. Also `taps.json` and `audit.log` |
| `state.db` | conversations, in SQLite |

## A routine

One of `{"jobs": […]}` in `cron/jobs.json`. The fields that matter to an importer:

| Field | |
| --- | --- |
| `id`, `name`, `prompt` | `prompt` is empty if it is only a script |
| `schedule` | `{"kind":"cron","expr":"0 9 * * *"}`, `{"kind":"interval","minutes":30}` or `{"kind":"once","run_at":"2027-01-04T09:00:00+01:00"}`, each with `display` |
| `timezone` | optional. Otherwise the one in `config.yaml`, or that of the machine |
| `repeat` | `{"times": null or a number, "completed": n}` |
| `enabled`, `state`, `paused_reason` | `state` is `scheduled` or `paused` |
| `script`, `no_agent` | a file in `scripts/`. With `no_agent` its output is the message, and no model is asked |
| `monitor_url`, `monitor_script` | asks the model only when this changed |
| `skills`, `model`, `provider`, `workdir`, `enabled_toolsets`, `context_from` | |
| `deliver` | `local`, `origin`, or a platform such as `telegram` |

`skill` is the first of `skills`, from an older time. Runs are in `executions.db` and `output/`.

## A skill

`SKILL.md` with YAML between two lines of `---`: `name`, `description`, `version`, `author`, `license`, `platforms`, `required_environment_variables` (`name`, `prompt`, `help`, `required_for`) and `metadata.hermes` with `tags`, `related_skills`, `requires_toolsets`, `requires_tools`, `fallback_for_toolsets`, `fallback_for_tools`, `config` and `blueprint`.

`blueprint` (`schedule`, `deliver`, `prompt`, `no_agent`) makes a skill a routine that is suggested and never switched on by itself. `${HERMES_SKILL_DIR}` in the text is the folder of the skill.

**Shared** with `hermes skills publish skills/NAME --to github --repo OWNER/REPO`, and as a *tap*: any repository on GitHub with skills in it. **Found** with `hermes skills search`, over their own, taps, lobehub, browse.sh, and `/.well-known/skills/index.json` of any site, which lists `name`, `description` and `files`. ClawHub and skills.sh are refused as sources now. `check` and `update` compare with the checksum in `lock.json`.

## A whole agent

A *distribution* is a Git repository or a folder with `distribution.yaml`:

```yaml
name: reading-room            # has to be there
version: 0.3.1
description: …
hermes_requires: ">=1.0.0"    # >=, <=, ==, !=, >, <
author: …
license: MIT
env_requires:                 # keys that you fill in yourself
  - {name: PAPERS_API_KEY, description: …, required: true}
distribution_owned: [SOUL.md, config.yaml, mcp.json, skills/, cron/]
```

- `hermes profile install ADDRESS [--name N] [--alias] [-y]` clones it without history, shows what it is and which keys are lacking, copies what `distribution_owned` names, and writes `.env.EXAMPLE`. It notes `source` and `installed_at`.
- Routines arrive paused, with the reason "Installed from a profile distribution". What was allowed for good, sign-ins, plugin grants and consent to hooks are left out.
- `hermes profile update N` takes the owned files again. `config.yaml` stays as you changed it, unless `--force-config`.
- Never in it: `.env`, `auth.json`, `memories/`, `sessions/`, `state.db`, `logs/`, `workspace/`, `plans/`, `home/`, caches, `local/`. A link in it is refused.
- **It has no** way to name a version or commit ("Git ref pinning is planned"), no lock, no signature, no list of what an update will change, and no way back.
- `mcp.json` is copied. We didn't find where the core reads it: servers come from `mcp_servers` in `config.yaml`. An importer should look at both.

## Export and import

`hermes profile export NAME -o FILE.tar.gz` gives one folder `NAME/` with everything but keys, and **it has memories and conversations in it**. `hermes profile import FILE [--name N]` makes an agent of it. For the default agent only a list of known files is taken. `hermes backup -o FILE.zip` and `hermes import FILE.zip` do it for the whole home.

## What Hermes takes from others

`hermes import-agent openclaw`, now in a plugin that has to be installed first (**seen**: without it, it says which). It shows a preview, makes a backup, and has `--dry-run`, `--preset full|user-data`, `--skill-conflict skip|overwrite|rename` and `--migrate-secrets`. It takes who it is, notes, days, skills from four places, the model, servers, channels with who may write. It puts aside what it can't use, such as routines, plugins and hooks.

# How OpenClaw packs things

From the documents and the program in the npm package 2026.12.21. `fixtures/openclaw-profile/` has a small one of each.

**Seen:** OpenClaw finds nothing wrong with the settings in `fixtures/openclaw-profile/home`, lists its agent, server and two skills, and finds `fixtures/openclaw-profile/template` valid. Its preview and the file that it built had the same checksum. The table of routines is one that it wrote itself, with our words in it.

## A home

`~/.openclaw`, or `~/.openclaw-NAME` with `OPENCLAW_PROFILE`.

| File | What it is |
| --- | --- |
| `openclaw.json` | settings, in JSON5: `agents.defaults` (`workspace`, `model.primary`, `model.fallbacks`, `userTimezone`), `agents.entries.ID.identity`, `channels.*`, `mcp.servers.*`, `skills.entries`. A secret is a text, `"${NAME}"`, or a pointer |
| `workspace/SOUL.md`, `IDENTITY.md` | who it is. In `IDENTITY.md` lines such as `- **Name:** Wren` |
| `workspace/USER.md` | about the owner, with lines that begin with Always, Never or Prefer |
| `workspace/MEMORY.md`, `workspace/memory/YYYY-MM-DD.md` | what it knows, and its days |
| `workspace/AGENTS.md` | how it works. What was `TOOLS.md` is a part of it now |
| `workspace/HEARTBEAT.md` | from before. Looking around is a routine now |
| `workspace/skills/`, `skills/`, `~/.agents/skills/` | skills, from the nearest to the farthest |
| `state/openclaw.sqlite` | conversations, routines, and more |

A workspace can also be at `workspace-ID/`, or wherever `workspace` says. Ours looks only at `workspace/`.

## A routine

A row of the table `cron_jobs` in `state/openclaw.sqlite`. `job_json` has it all:

```json
{"id": "…", "agentId": "main", "name": "The week", "enabled": true,
 "schedule": {"kind": "cron", "expr": "0 18 * * 0", "tz": "Europe/Amsterdam"},
 "sessionTarget": "isolated", "wakeMode": "now",
 "payload": {"kind": "agentTurn", "message": "What does each of us have this week?"},
 "delivery": {"mode": "announce", "channel": "last"}}
```

`schedule.kind` is `cron`, `every` (`everyMs`, `anchorMs`), `at`, or one that waits for a program. `cron/jobs.json` was the place before. Only the name is left, as the key of the store. Reading the file while OpenClaw runs isn't safe to rely on (the importer says so if it changed meanwhile), and its shape is theirs to change: `openclaw automations list --all --json` is the way they offer.

## A skill

The same `SKILL.md`. What it needs is in `metadata.openclaw`: `requires` (`bins`, `anyBins`, `env`, `config`), `primaryEnv`, `os`, `always`, `install`. The YAML may hold JSON5, with commas at the end. `metadata.clawdbot` isn't read any more.

`openclaw skills install @OWNER/NAME`, `git:OWNER/REPO@REF` or a folder. `clawhub skill publish FOLDER`. `.clawhub/lock.json` in the workspace and `.clawhub/origin.json` in each skill say where it came from.

## A whole agent

A *template* is an npm package whose `package.json` says `"openclaw": {"template": "CLAW.md"}`. `CLAW.md` has YAML first and then the text that becomes `SOUL.md`:

| In the YAML | |
| --- | --- |
| `schemaVersion: 1`, `agent` | `id`, `name`, `description`, `model`, `tools`, `sandbox`, `heartbeat`, `recommendedPrompts` … |
| `workspace` | `bootstrapFiles` and `files`, each from where to where |
| `skills`, `plugins` | in the package (`path`), or from ClawHub with an **exact** version (`ref`, `version`) |
| `mcpServers` | `command`, `args`, `env` with `"${NAME}"`. A package that `npx` runs needs an exact version |
| `automations` | `id`, `name`, `schedule` (`cron`, `timezone`), `session`, `message`, `enabled` |

- `openclaw templates validate`, `dev`, `build --out FILE.tgz`, `inspect`, `add WHAT [--dry-run --json]`. It is offered through ClawHub.
- The preview is the best we saw. For our fixture it said: 9 actions, 4 that gain rights, 1 that blocks, and the checksum of all of it.
- Memories, `USER.md`, conversations and keys are left out. Scripts are off until somebody looked at them.
- **It has no** update, remove, status or export of an agent that was added. It goes one way.

## What OpenClaw takes from others

`openclaw migrate hermes --dry-run`, then `openclaw migrate apply hermes --yes [--include-secrets] [--overwrite]`. **Seen** on `fixtures/hermes-profile/home`: 12 things. Who it is, notes, both skills, the model and both servers are taken. The keys of the servers are left for you. **Routines are only put into a report**, so there we could do better than either of them.

---

# What wasn't looked at

- Of the others only Hermes and OpenClaw were run for this, without a model and without a network. Pi, Hermes and OpenClaw also did whole tasks in `evals/rivals`, in the versions named there. Everything else in their columns is what they write or what their source has.
- Claude Code is closed, and so are the app and cloud of Codex and the cloud of Letta. For these only public documents count.
- `unknown` says that we looked for words and found nothing. It doesn't say that it isn't there.
- Some sites with documents couldn't be reached from here. The same documents in the repositories were read instead.
- Which of their things are on from the start was only looked at where a row is about it.
- What people miss is a judgement, from their user stories, their lists of routines and what their guides explain first. Nobody was asked.
