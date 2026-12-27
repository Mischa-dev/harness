# What each version can do

The harness in Blood next to the versions that came before it. How fast and how large they are is in [versus.md](versus.md).

This comes from reading their code and documents, not from trying every feature. "Partly" says what is there. The paths start at the folder named here, at the commits listed in versus.md:

- **Rust:** `crates/`. "+ memory" is the version of pull request 34
- **tern:** `tern/crates/assistant/src/`
- **nib, Hearth:** `nib/crates/nib/src/` and `nib/editions/hearth/src/`
- **Personal Agent:** `experiments/personal-agent/`, and the same on a coding CLI unless noted
- **Assistant:** `experiments/assistant/src/`, both versions unless noted

## Thinking and remembering

| | Blood | Rust | tern | nib, Hearth | Personal Agent | Assistant |
|---|---|---|---|---|---|---|
| Who it is, for good | yes | yes | yes | yes | yes | yes |
| Notes | yes | yes, files in git | yes | yes | yes | yes |
| Long conversations | writes a handoff | starts a new day | picks what fits | sums up | recent messages and recall | writes a handoff |
| Searching the past | yes, all of it | only + memory | partly, by itself | yes | yes | yes |
| Reminders | yes, also repeating | yes | once only | yes, also repeating | yes | yes |
| Quiet hours and a daily number of messages | yes | partly | no | no | partly, one unasked alert a day | yes |
| Skills | yes | no | yes | yes | partly | yes |
| A copy that knows the same, also as of an earlier moment | yes | no | no | no | no | no |
| Goals over days with a plan | yes, a part of the assistant | partly, Workspace tasks | no | partly, a board in Hearth | partly | yes |
| Learns from your yes and no | partly, a yes can be for good, it writes skills if you let it, and with [the learning pack](../packs/learning/README.md) a no becomes a note | only + memory | no | no | yes | yes |

## Working

| | Blood | Rust | tern | nib, Hearth | Personal Agent | Assistant |
|---|---|---|---|---|---|---|
| Workers | yes, 8 at once, each in a copy of its own if you like, and [crews](../packs/teams/README.md) of agents with a board. Codex, OpenCode and Pi with [a pack](../packs/developer/README.md), tried with a pretend model only | yes, coding CLIs in their own worktrees | no | partly, research in Hearth | yes, 2 a turn | yes, also coding CLIs |
| Tools side by side in one turn | yes, whatever only reads: MCP servers, web pages, parts | no | no | no | no | yes |
| Code Mode | yes, built in | no | yes, a helper | yes, a helper | no | no |
| MCP | yes | only the Workspace | yes | yes, in Hearth | yes | yes |
| Programs in a sandbox | yes. In a container or on another machine with [a pack](../packs/execution/README.md) | yes | only Code Mode | only Code Mode | no | off unless you turn it on |
| Reading web pages | yes, public ones | no | no | no | search | yes |
| Web search, a real browser | both, in [a pack](../packs/research/README.md). The browser fills in forms, and sends after your yes. Tried with sites and answers of our own only | no | no | only through MCP | search | both |
| Mail and calendar | yours, with the pack `office`, and a mailbox of its own. Never tried with a provider | no | no | no | Google | yes |
| Taking back what it changed in files, turn by turn | yes. What programs changed too, with the pack `developer` | no | no | no | no | no |
| Pictures, files and voice in messages | pictures and files, both ways | no | no | no | files and pictures | all three |

## Safety

| | Blood | Rust | tern | nib, Hearth | Personal Agent | Assistant |
|---|---|---|---|---|---|---|
| Asking first | yes, one exact call, for a day | no, it refuses instead | yes, once | yes | yes, for a day | yes, off unless you turn it on |
| Limits on money | day, total, each worker | yes | partly | tokens a day | calls a day | yes |
| Strangers' words go through a reader | yes | planned | partly, marked | partly, marked | yes | partly |
| After a crash | nothing twice, and it says what is unsure | partly | nothing twice | nothing twice | says what is unsure | tries again with a warning |
| Stopping and steering while it works | yes | yes | only stopping | only stopping | only stopping | yes |

## Where it lives

| | Blood | Rust | tern | nib, Hearth | Personal Agent | Assistant |
|---|---|---|---|---|---|---|
| Phone | Telegram, with buttons, pictures and files | no | Telegram | Telegram | no | Telegram and an app |
| Other channels | any service, through signed webhooks | no | no | no | no | ntfy, Discord, Slack, web push |
| Agent Workspace | yes, as an example in Python, not yet tried for real | yes | no | no | yes | yes, in one version |
| Terminal | commands and chat, with streaming, questions answered by a key, and steps that fold | commands | chat, line by line | chat, line by line | no | chat, line by line |
| Browser | chat, questions, notes, parts, usage, search | no | no | yes, in Hearth | a dashboard | a large dashboard |
| Webhooks | yes | yes | no | no | partly, it looks at feeds | yes |
| Many agents in one process | yes, a million at rest | no | no | no | yes | no |
| Inside other programs | a C library, the small agent | no | a Rust library | a Rust library | no | no |

## Knowing that it works

| | Blood | Rust | tern | nib, Hearth | Personal Agent | Assistant |
|---|---|---|---|---|---|---|
| Scenarios played in fake time | 13 | 3 | a lab | a lab | no | yes, with marks |
| Playing back what happened | yes, checks every event | partly | only looking | only looking | no | in the exam |
| Search over all orders of events | yes, 8 steps deep | no | parts, with Kani | parts, with Kani | no | no |

## What Blood lacks, what you would miss first

1. A browser that has been used on real sites. [The one there is](../packs/research/README.md) fills in forms and stays signed in, and was only tried on sites of our own.
2. A real provider for mail and calendar. [The office](../packs/office/README.md) speaks with Google and Microsoft after a [sign-in](signin.md), and with others by a password, and so far only with pretended ones and with servers on this machine.
3. Voice calls. Voice notes, both ways, need [a pack](../packs/voice/README.md) and a speech engine of yours or a service.
4. Learning that is known to help. [The learning pack](../packs/learning/README.md) looks back at finished work and tries what it proposes. With a real model it added 6 points to the 89% of house rules that an agent keeps anyway after hearing them once, for 1.5 times the money.
5. For coding: [the pack for it](../packs/developer/README.md) on a real GitLab or Forgejo, and its workers with a real model.
6. Changing settings in the browser.
7. Services that keep running and can be reached. `/undo` only takes back changes by its own tools for files, and what programs changed needs the pack `developer`.
