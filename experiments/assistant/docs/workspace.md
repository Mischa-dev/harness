# In Agent Workspace

The assistant lives in an [Agent Workspace](https://github.com/Mischa-dev/agent-workspace) the way a coworker does. You talk to it in a direct message. What it needs from you arrives as requests in your inbox. Its work shows up as ordinary Workspace things: tasks, runs, pages, comments. Nothing of the assistant is built into Workspace: it is a Workspace agent like any other, plus a small connected module for a Home card and its settings.

| Where | What it is | Code |
|---|---|---|
| Its **direct message** | Your chat with it. While it works, a status line under its name says which tool it is using; long answers come as several messages. A second message while it works joins the running turn. **Stop** stops it. Things it says on its own (a routine, a finished mission, a reminder) land here too. | `src/parts/workspace-chat.ts` |
| Your **inbox** | Its approvals, questions and ideas, as Workspace requests with a button per answer. Your answer goes straight back to it. | same |
| **Events** | A task assigned to it, a failing check, a comment that mentions it: these wake it in the background, gathered for half a minute. | same, `prompts/workspace-event.md` |
| Your **Private notes** | What it knows about you: people, preferences, commitments. You read, correct and forget every note there; a correction reaches it at once. Its own working notes sit beside them. | `src/parts/workspace-knowledge.ts` |
| **Opportunities** in your personal space | Its ideas, private to you. Your feedback has four parts (interest, timing, execution, permission) and becomes its verdict. What you teach it ("I wish you had suggested this") and an idea whose wait is over wake it. | `src/parts/workspace-chat.ts` |
| A card on **Home** | How things stand, and the first three things that need you. | `src/parts/workspace.ts` |
| **Settings, Modules**, its menu, **Assistant settings** | Initiative, power, presets, and the modes, tap one to switch it. | same |

Everything else (the inspector, the history of file changes, presets, words, rules, onboarding) stays on the assistant's own dashboard, which keeps working without Workspace.

## One agent per person

Each person gets their own assistant: their own home folder, their own Workspace agent account, their own direct message. A household runs one assistant per person (see `assistant household`), never one shared between them. `settings.workspace.owners` holds that person's account id, and only they can talk to it or see its card.

## Setting up the chat

1. **Make it an agent.** In Workspace, open **Agents, Add an agent**, pick **Custom runner**, and give it a handle. You get a token once. The URL can be left as anything: the assistant reads Workspace's event stream itself, so it needs no public address for chat.
2. **Store the token** in its keys, never in the settings: `assistant keys set AGENT_WORKSPACE_TOKEN`.
3. **Turn the chat on** in `config.json`:

   ```json
   {
     "settings": {
       "workspace": { "url": "https://workspace.example.com", "owners": [] }
     },
     "channels": {
       "workspace": { "kind": "workspace" }
     }
   }
   ```

4. **Write to it.** The first message is turned away with a sentence that names your account id. Put it in `owners`, save, and write again.

Settings of the channel, all optional:

| Setting | Default | What it does |
|---|---|---|
| `conversation` | the last direct message you wrote from | Where things it says on its own go. |
| `progressSeconds` | 5 | How often the status line may change. |
| `wake` | assigned and delegated tasks, task and page comments, mentions, failed checks, merged pull requests, finished runs, raised requests, reminders and schedules | Event types that wake it. `pull_request.*` takes a whole family, `*` takes all. |
| `wakeSeconds` | 30 | How long events are gathered into one wake. |

Which events reach it at all is the agent's subscription in Workspace (the Agents page, or `events/subscribe`). Events carry ids only, never text, so the `wake` filter costs nothing: an event it drops starts no model call. Events that pass go to a background turn with `prompts/workspace-event.md`, and the triage model may still decide they need nothing.

## Notes and opportunities

- **Notes** need the workspace's knowledge module. Open **Private notes** in Workspace and let the assistant's agent in with write access. It then reads the notes about you at the start of every turn and writes them with `workspace_note_save` and `workspace_note_forget`. A note about you is never written on the word of outside content (a web page, a mail) without asking. Settings: `settings.workspaceKnowledge` (`refreshMinutes`, `maxChars`, `enabled`).
- **Opportunities** need the workspace's opportunities module and `settings.workspace.space`, your personal space's id. Without it, an idea arrives as an inbox request like any other card.
- So that it can read the tasks, pages and opportunities an event names, connect **Agent Workspace** under its connections, with the same token (`AGENT_WORKSPACE_TOKEN`).

## Setting up the Home card and settings panel

1. **Give the assistant an https address the workspace can reach**, with a tunnel or a reverse proxy (the same as for [hooks](hooks.md)). Only the `/aw/` paths need to be reachable, and they let nothing else through.
2. Add `"enabled": true` and `"publicUrl": "https://assistant.example.com"` to `settings.workspace`.
3. As an admin, open **Settings, Modules, Connect a module**, and give it `https://assistant.example.com/aw/manifest.json`. Workspace sends a one-time code; the assistant trades it at `url`, and only there, for the secret Workspace signs its requests with.

## How it is kept safe

- Only the accounts in `owners` can talk to it, answer its requests or see its card. Anyone else's message is released with one sentence, and starts no turn.
- The token is read from the environment, never from the settings or the store, and never said in a message.
- A panel request is accepted only with the workspace's signature (Standard Webhooks), made within five minutes. The install code is traded only at the workspace in `url`, so another server can't make itself the assistant's workspace. The signing secret is kept in `private/workspace-module.json` (mode 600).
- An answer to one of its requests does exactly what the same button on the dashboard does.

## Other parts that talk to Workspace

Use `workspaceClient(config)` from `src/workspace/client.ts` (also offered as `use('workspace.client')`): one connection to Workspace's tool server, with the same address and token. It is built on Workspace's own runner SDK, vendored unchanged in `src/vendor/aw-runner`.
