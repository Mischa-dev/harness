# Coming from an earlier version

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

## From the Rust runtime in particular

- The walls are the same or stricter. They also refuse links that lead outside to something that doesn't exist yet, folders renamed to uncover a credential, and files the starter left open.
- One provider error doesn't end the day. It asks again after 2 seconds, then waits longer each time, up to 10 minutes.
- Limits and breakers come from the log, so a restart doesn't reset them.
- An agent can start a conversation, within its quiet hours and daily number.
- Workers share the work area, each with the paths it may change, and the agent commits what they did (`git yes`). They don't get a git worktree of their own, and nothing pushes or opens pull requests except an MCP server you add.
