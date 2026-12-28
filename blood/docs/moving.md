# Coming from somewhere else

## From Hermes, OpenClaw, Codex or Claude Code

```
harness import ~/.hermes hal --preview     only look. It works before `harness init` too
harness import ~/.hermes hal               the same look, a question, and then an agent called hal
harness import ~/.hermes hal --all         each file and each setting on a line of its own, for `grep`
harness import --undo hal                  take back what came
```

The folder is `~/.hermes`, `~/.openclaw`, `~/.codex`, `~/.claude`, or a project with `.codex/` or `.claude/` in it. Which program it is of is seen by what is in it. If that is wrong, say `--as hermes`, `openclaw`, `codex` or `claude`.

**It says all of it first.** Every file and every setting in the folder is named once, with what becomes of it: taken as it is, taken and not the same here (how), left behind (why, and what to do instead), or not known here. A setting that nobody knows is never passed over. Folders that stay behind as a whole are one line with a number, and `--all` names each file in them. Nothing in the folder is changed.

**Nothing of theirs is started**, and nothing is switched on. Links aren't followed, a file over 1 MB stays behind, and a name that could lead elsewhere does too. Characters that nobody can see are left out, and it says so.

| What it finds | What becomes of it |
| --- | --- |
| who it is: `SOUL.md`, `IDENTITY.md`, `AGENTS.md` of Codex, `CLAUDE.md` | `agent.md`. An `@file` in it is only a word here |
| short notes | notes, which it always has in mind |
| long notes, days, and what OpenClaw reads each time (`AGENTS.md`, `TOOLS.md`, `HEARTBEAT.md`) | files in `files/before/`, where it looks when it needs them |
| skills | the same files. What stands at their top and means nothing here is named. A program in one is copied, and only an agent with `run` can start it |
| commands and prompts that were typed, and workers of their own (`agents/*.md`) | a skill each |
| what it did by the clock | reminders that are paused. `harness reminders hal resume "routine 1"` lets one come. What comes once has its time, unless that is over. What comes so many times, or only starts a program, stays behind |
| the time zone | `zone` in its settings |
| MCP servers that are programs | in `servers`, with no tool, and `# server NAME` in its settings, so it is off. A value that may be a key is left out, and its name is kept. `harness servers NAME` starts one and shows its tools |
| MCP servers on the web | stay behind. They need a `route` at the broker: [settings](settings.md) |
| the model | stays behind. The nearest one that is set up here is named, with the line to type |
| `permissions.deny` of Claude Code | `forbid`, `secret` and `protect` where there is such a line, as that never gives more. The others are named |
| what it might do without asking | stays behind. Nothing here is allowed because it was allowed there |
| plugins, hooks and scripts | stay behind. What one did can be a [part](parts.md) |
| keys, sign-ins, conversations, channels | stay behind. Files with keys aren't opened. Of `.env` the names are told |

**What it takes for a key**: words that begin as keys of well-known services do, what stands behind a name such as `token:` or `PASSWORD=` in the same line and has letters and digits, 8 or more, the key of a Telegram bot, addresses that let anybody write into Slack or Discord, long mixed words in what a program is started with, and names with passwords in an address. A password that is a plain word, or that has no such name before it, is taken for a word. So look at your notes before you say yes.

**Again.** Beside the agent is a file `import` with what came, as checksums. The same line once more shows only what is new or was changed there since, and asks. What you or the agent changed here is never written over: if both changed it, it says so once, and yours stays. What you took away stays away. It looks once more after your yes, so what changed while it asked stays too. An agent comes from one folder.

**Back.** `harness import --undo hal` lists what goes and what stays before it asks. Whatever nobody changed since goes: words, notes, skills, reminders that are still paused, servers that are still off. The rest stays, each with its reason. hal itself and what was said since stay too, until `harness remove hal`. Do the undo first if you want both, as `remove` leaves `servers` alone.

What is special about each:

- **Hermes 1.0.6.** Each folder in `profiles/` is another agent, and is imported by itself.
- **OpenClaw 2026.12.19.** It keeps its jobs in a database now, `state/openclaw.sqlite`. Only the table of jobs in it is read, by a small reader of our own that takes no lock and writes nothing, and nothing that was said is looked at. Stop OpenClaw first, so that nothing changes meanwhile. If the file can't be read, the report says why, and what to do instead: save what `openclaw automations list --all --json` says as `cron/jobs.json` in that folder, and import again. Each `workspace-NAME/` is another agent.
- **Codex 0.180.0.** Skills in `~/.agents/skills` are outside its folder and aren't seen.
- **Claude Code 2.1.357.** Its MCP servers are in `~/.claude.json`, next to the folder. Of that file only the servers are looked at, and it says so.

These are the versions whose names of files and settings are known. What a later one adds is told as not known.

| There | Here |
| --- | --- |
| `/branch`, `/fork`, `/rewind` | `harness copy ada try` makes another agent that knows and remembers the same. `harness copy ada try --before "what you said"` goes back to before you said it. Reminders and open questions stay with ada |
| `/compress`, `/new` | Not needed. What was said is put away and found again by itself |
| Learning skills by itself | [The learning pack](../packs/learning/README.md), which tries each first, or `learns yes`. Each with your yes |
| Plugins | [Parts](parts.md), each in a sandbox and with what it may do agreed to by you |
| Plugins that are reloaded | A part that is a file counts from the next turn on, after your yes to the change |
| `cron` | Say it: "every weekday at eight, …", or `harness reminders ada add rent "0 9 1 * *" "send the rent"` |
| A board of tasks that several agents share, or a job that a webhook starts | [The teams pack](../packs/teams/README.md) |
| A choice of many providers | Anthropic, OpenAI, and whatever speaks like either of them |

## From an earlier version in this repository

Nothing is taken over by itself. The earlier versions stay as they are, and both can run next to each other as long as they don't answer for the same account.

| There | Here |
| --- | --- |
| Identity, soul and charter files | `agent.md`, one file in plain words |
| Memory folder, memory pages, Hearth | Put the files in the work area, as `files/before/`, and ask the agent to read them and `remember` what still counts |
| Skills | The same `SKILL.md` files, in `skills/` |
| MCP servers | `servers`. The agent has none of their tools until you allow them |
| Provider keys in a proxy or `.env` | `harness init` asks for one. Add more in `keys/` and `broker.settings` |
| Routines and heartbeats | Say it: "every weekday at eight, …". For looking around by itself, `look_every` |
| Approval policies | `ask`, `protect`, `secret` and `run` in the agent's settings, `may` for each MCP tool |
| Agent Workspace | a [channel in Python](../consumers/teammate), with the agent's own account in `broker.settings` |
| Workday, evening and review jobs | Reminders. There are no jobs built in |
| Conversations from before | Not carried over |
| `phone/` of an earlier version of this one | `harness phone` moves it to `channels/telegram/` and `people` by itself |

## A backup

`harness backup FILE` puts all that your agents know and are into one file, while they go on. `harness restore FILE` makes a home from it, here or on another machine.

It has the settings, who they are, skills, parts, channels, the files of conversations, and every life with all that ever happened in it. `tar tf FILE` lists it. Only you can read the file. It is written beside its place, read again from start to end, and only then gets its name, so a backup that was cut off never takes the place of a good one. A file with that name that isn't a backup stays as it is.

What isn't in it is named each time:

- **Keys and secrets**: all in `keys/`, what `key_file` and `secret_file` name, what a channel keeps for nobody else to read, and the values in `env` in `servers`. `--with-keys` takes them, and then whoever has the file can use them. A secret that somebody wrote anywhere else, such as in `args` or in a message to an agent, is in it. Nothing can recognize those.
- **`files/`**, where agents work, as it can be large and is often a repository of its own, and `proof/`, with copies and pictures of work that was checked. `--with-files` takes both. A folder elsewhere that `files` in the settings names never is.
- What `/undo` keeps, messages that were just on their way to a channel, logs, links, and anything in the home that isn't the harness's.

`restore` reads all of the file before it touches anything. If one byte is wrong it says so and changes nothing. It refuses while the harness runs and where there is a home already. With `--replace` the old one is put aside, and its new name is shown. You take it away yourself.

The world went on since the backup, and nobody who comes back knows how. So nothing that was open goes on by itself:

- What an agent was in the middle of ends there: a turn, a payment that waited for your yes, workers, letters it hadn't opened. `restore` lists it, the agent has it as a note, and it is told to ask you before it does any of it again. Of a stranger's messages you only see how many.
- What comes again, such as every morning at eight, comes next time. What should have come once since then is paused, and `harness reminders` shows it. What you had paused stays so.
- Agents know nothing of what happened after the backup. If the old home still runs somewhere, stop it, or both do what is planned.

**One agent alone.** `harness backup ada.tar --only ada` has who ada is, her settings and skills, and her life with that of her workers. It has nothing of
the others, and no models, servers or parts, since those are the home's. One agent can also be taken out of a backup of everyone:

```
harness stop
harness restore all.tar --only ada              somebody who was erased, with everybody else as they are
harness restore all.tar --only ada --as ada-may beside the ada of today, to ask what she knew then
```

Nobody who is there is replaced. It says what the agent needs and the home hasn't got, such as a model or a part.

The settings of channels have whole paths in them, and get the new ones.

For a backup every night, `cron` or a timer of systemd can call it with the same name each time. The harness has none of its own.

## To another machine

`harness backup FILE --with-keys --with-files`, and `harness restore FILE` there. Or stop the harness and copy the home as it is. A life is the folder `store/` and her own folder in `agents/`, with `kept/` in it, where the files of her conversations are. Without `kept/` she goes on, and is told that a picture isn't there any more. There is no command that takes one agent out of a home.

## To another name

`harness rename ada bea`, also while she runs. If she is in the middle of something, it waits up to 10 seconds for her. Her memory, her work, her reminders and what waits for your yes go along, and a channel that led to her leads to her still, once you start it again. Whoever is called ada after that is somebody else and knows nothing of her.

What it doesn't change: what other agents noted about her name, your own programs, and full paths to her folder in anybody's settings.

You can also rename her folder yourself while nothing runs, if there is a file `life` in it. Agents that are older than that file have none, so use the command for them.

A folder that you copy by hand says that it is the same agent. The harness doesn't let two live one life, says so, and lets the copy in once you delete its `life`. `harness copy` is the way to get one that remembers.

## From the Rust runtime in particular

- The walls are the same or stricter. They also refuse links that lead outside to something that doesn't exist yet, folders renamed to uncover a credential, and files the starter left open.
- One provider error doesn't end the day. It asks again after 2 seconds, then waits longer each time, up to 10 minutes.
- Limits and breakers come from the log, so a restart doesn't reset them.
- An agent can start a conversation, within its quiet hours and daily number.
- Workers share the work area, each with the paths it may change. With `git yes` a worker can have a copy of its own instead, on a branch that the agent looks at and merges. Pull requests are opened by a part, `sdk/examples/js/github.js`, each with your yes. Nothing else pushes.
