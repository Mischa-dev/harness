# Coming from somewhere else

## From Hermes or OpenClaw

`harness import ~/.hermes` or `harness import ~/.openclaw` looks at what is there and says what it would take. Nothing in that folder is changed, and nothing from it is run. It takes:

- who the agent is, into `agent.md`
- short notes, as notes. Longer ones go into its folder `before/`, where it looks when it needs them
- skills, with all their files

It shows the routines it finds, so that you can tell the agent which of them you still want. Keys, conversations, plugins, MCP servers and channels stay behind: a key goes in with `harness key`, and your phone is paired with `harness phone`.

| There | Here |
| --- | --- |
| `/branch`, `/fork`, `/rewind` | `harness copy ada try` makes another agent that knows and remembers the same. `harness copy ada try --before "what you said"` goes back to before you said it. Reminders and open questions stay with ada |
| `/compress`, `/new` | Not needed. What was said is put away and found again by itself |
| Learning skills by itself | `learns yes`, each with your yes |
| Plugins | [Parts](parts.md), each in a sandbox and with what it may do agreed to by you |
| Plugins that are reloaded | A part that is a file counts from the next turn on, after your yes to the change |
| `cron` | Say it: "every weekday at eight, …" |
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

## To another machine

A life is the folder `store/` and her own folder in `agents/`, with `kept/` in it, where the files of her conversations are. Stop the harness, copy the whole home, and start it there. Without `kept/` she goes on, and is told that a picture isn't there any more. There is no command that takes one agent out of a home.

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
