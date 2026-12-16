# In Agent Workspace

The assistant can live inside an [Agent Workspace](https://github.com/Mischa-dev/agent-workspace) as a **connected module**. Its views show up there as tabs of a space, a card on Home and a settings panel. Workspace draws them with its own pieces, in its own style, on the phone and the desktop alike. Nothing of the assistant is built into Workspace, and nothing in Workspace has to change when the assistant does: the assistant says what each view holds, Workspace draws it.

`src/parts/workspace.ts` is the whole of it.

## What shows where

| In Workspace | What it is |
|---|---|
| A tab **Now** in a space | What it did since you last looked, what needs you (approvals, questions, ideas, cards of parts) with a button for each answer, what runs right now with **Stop**, and today's spending. |
| A tab **Chat** | The last messages and a box to write in. Its reply shows a few seconds later. |
| A tab **Work** | Events with **Cancel**, open loops (tap one to mark it done), routines with **Run**, and what waits. |
| A tab **Ready** | Prepared drafts, editable in place, with **Do it**, **I did it** and **Not useful**. |
| A tab **Usage** | Spending against the limits, cost by day and lane, today by lane. |
| A tab **Memory** | What it keeps in mind about you. Read only here. |
| A card on **Home** | How things stand, and the first three things that need you. |
| **Settings, Modules**, its menu, **Assistant settings** | Initiative, power, presets, and the modes, tap one to switch it. |

Everything else (the inspector, the history of file changes, presets, words, rules, onboarding) stays on the assistant's own dashboard.

The tabs refresh by themselves: every few seconds while something runs, and every half a minute or more when nothing does. Workspace has no live stream for a module, so a reply in Chat arrives on the next refresh, not word by word.

## Setting it up

1. **Give the assistant an https address the workspace can reach.** The assistant listens on this machine only. A tunnel or a reverse proxy in front of it is the usual way (the same as for [hooks](hooks.md)). Only the `/aw/` paths need to be reachable from outside, and they let nothing else through.
2. **Turn it on** in `config.json`:

   ```json
   {
     "settings": {
       "workspace": {
         "enabled": true,
         "url": "https://workspace.example.com",
         "publicUrl": "https://assistant.example.com",
         "owners": []
       }
     }
   }
   ```

   `url` is your workspace's address. `publicUrl` is where the workspace reaches the assistant.
3. **Connect it in the workspace.** As an admin, open **Settings, Modules, Connect a module**, and give it `https://assistant.example.com/aw/manifest.json`. It asks for no permissions. Workspace sends the assistant a one-time code. The assistant trades it at `url`, and only there, for the secret Workspace signs its requests with.
4. **Open your personal space.** Its sidebar now has the tabs. The first time, each one says your account id and asks you to add it to `owners`. Add it, save, and the tabs show the assistant.

## Who sees it

Workspace shows a module's tabs to anyone who may read the space, and tells the assistant who is looking. The assistant answers only the accounts in `owners`; everyone else sees one line saying how to be added, and nothing of the assistant. Keep the tabs in your personal space, or hide them for others with a layout.

## How it is kept safe

- A panel request is accepted only when it carries the workspace's signature (Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`), made within five minutes. Anything else needs the dashboard key, as every other route does.
- The install code is only traded at the workspace in `url`. A code that says to trade it elsewhere is refused, so another server can't make itself the assistant's workspace.
- The signing secret is kept in `private/workspace-module.json` (mode 600). It is never drawn in a panel and never said in an answer. The account secret the workspace also hands over is not kept: these panels only answer, they never call the workspace.
- A button does exactly what the same button on the dashboard does, through the same route.

## Changing it

- What a view shows: its function under "the panels" in `src/parts/workspace.ts`.
- A new view: add a builder to `PANELS`. The manifest lists it at once; press **Check for changes** on the module in the workspace's settings to pick it up.
- The blocks a panel may use are Workspace's `aw-panel/1`: text, fields, list, table, buttons, form, status, chart and section. Workspace checks every answer and refuses one that breaks its rules.
