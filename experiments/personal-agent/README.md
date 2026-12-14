# Personal assistant · v:a.0.0.1

This experiment runs separately from the teammate daemon. Each profile uses the Rust Harness policy executor through a private pipe. Untrusted reads and images go through an isolated reader without tools or conversation history. Only structured, unverified claims reach chat. These reads consume additional model calls. Keep the service isolated from deployed teammates. Use disposable Lab accounts for testing.

Run the service from this folder with Node 24.22 or newer. The Pi agent core runs the conversation and tool loop. Each profile has a local SQLite database, private files, a dashboard key and its own connections. Agent Workspace remains the authority for shared project knowledge. No Workspace migration is required.

## First run

```bash
cargo build --bin personal-policy
npm ci --ignore-scripts
npm test
node main.mjs
```

On first run the program creates a private `profiles.json` and exits. Keep its generated `access` value for login. Point `baseUrl` to a loopback forwarding proxy (default `http://127.0.0.1:8080/v1`) that supplies provider authentication and replaces the placeholder authorization header. Configure the real model key only in that proxy. The proxy must serve the API format of the selected provider, including streaming and tool calls.

```bash


node check.mjs
npm start
```

Open [the local dashboard](http://127.0.0.1:7431) on the same machine. Paste the profile's dashboard key there. Use `PORT` and `PERSONAL_DATA` to override the port and data directory. Run one process per data directory. Keep it running for scheduled work. On restart, overdue schedules run once and resume at the next occurrence. For unattended operation use a service manager with this folder as the working directory, persistent storage and a private environment.

Edit the generated profile, taking only the sections you need from [profiles.example.json](profiles.example.json). Restart after changes. The example includes placeholder URLs and account IDs. Remove unused integrations. An alternative provider can be `anthropic` with a supported Pi model ID or `compatible` with a Chat Completions `baseUrl` including the API prefix and a tool-capable model.

## Agent Workspace

1. Create a dedicated external agent with reply requests enabled and access to the desired spaces. Send it a DM from the owner's account. Stop any previous runner on this account before starting the assistant.
2. Add a `workspace` object with `url` ending in `/api/v1/mcp` and `tokenEnv` pointing to the agent token's environment variable. Run `node check.mjs discover` to list DMs and projects. Add the selected `dm` UUID and run discovery again to see the partner ID. Set `owner` to that person's UUID and `projects` to a map of short keys to space UUIDs. The key `private` is reserved.
3. Run `node check.mjs check profiles.json me` for profile `me`. This checks local model configuration, Workspace owner and project reads, and configured MCP catalogs. It starts configured local servers. It makes no inference requests and does not verify the model key, Brave subscription or Google grants.
4. Start the service. In private chat use `/project AWD` with your key to read current project context. Use `/watch AWD` for new blockers and `/unwatch AWD` to stop. The watch checks every 15 minutes and requires the blocked set to fit in one page of 30.

Private chat and the owner's DM share context. Project replies are visible to project participants. They only have the project's read tools and Workspace conversation context. Guide and memory excerpts include version and stale metadata where available. Shared memory pages stay read-only. In private chat the model can propose launching an existing Workspace task. Approval triggers a fresh task check, then a launch and status monitoring for up to a day. Cancelling monitoring leaves the external run alone.

## Tools and data

- Add trusted MCP servers under `servers`. Use `url` for Streamable HTTP with optional `tokenEnv` or `headers` mapping header names to environment variable names. Use `command`, `args` and `env` for stdio. Each env value names a host variable. HTTPS is required outside loopback. Interactive OAuth, legacy SSE-only endpoints and MCP resources/prompts are outside this implementation.
- `allow` restricts visible tools. `read` grants unattended execution to **every listed tool with any valid arguments**. Start with an empty list. Only add trusted read operations. The model can send data to those services. Other calls create approval cards. Inspect the server, operation and exact arguments. Approved calls can have irreversible effects. Approvals expire after 24 hours. Check the destination before repeating an uncertain action.
- For web search, configure `searchKeyEnv` with the variable holding a Brave Search API key, or add a search MCP server. Built-in search returns links and snippets.
- For Google, enable Gmail and Calendar APIs and obtain an authorized OAuth refresh token with offline access for the profile's client. Use the Google entry from the example. The scopes for all bundled operations are `gmail.readonly`, `gmail.compose` and `calendar.events` under `https://www.googleapis.com/auth/`. For temporary use map `ACCESS_TOKEN` to an access-token variable instead. The connector searches mail, reads message text, creates drafts, sends plain text messages and lists or creates primary-calendar events. Keep drafts, sends and event creation off the automatic list. There is no built-in consent screen.
- Attach up to four files per message, each up to 5 MB. Images require a vision model. Text and searchable PDFs support excerpt reads, up to 40 PDF pages. Generated text files are downloadable. Use `/deliver FILE_ID` to send a stored file to your own Workspace DM.

## Initiative and learning

Ask in chat for one-time or recurring work. Review the proposed time or cron expression and goal. A schedule permits the investigation. Further actions still follow tool permissions. Private delegated research runs independently, with two children per chat turn and no recursive delegation. The worker processes one job at a time per profile. Use Activity to follow work and rate results, Review to approve or decline, and Usage to check daily spend.

For change-driven work add a profile field like this after connecting Google.

```json
{
  "feeds": {
    "inbox": {
      "server": "google",
      "name": "email_search",
      "args": { "query": "is:unread newer_than:7d" },
      "minutes": 60,
      "goal": "Search unread mail from this week. Check whether a personal commitment needs follow-up. Suggest an unsent reply only when useful, otherwise PASS."
    }
  },
  "reflect": true
}
```

The initial sample sets a baseline. Changed results enqueue a review. Use stable queries and put the retrieval instructions in the goal so the worker can recheck live evidence. Polls are at least 15 minutes apart. Quiet results stay in Activity. Unsolicited feed and blocker notices to Workspace share one daily alert. Requested schedules can notify more frequently.

- `/remember family = ...` stores a confirmed fact. `/teach topic = ...` records a user-supplied example. Automatic observations require quoted user text and age out of recall after 30 days. Retrieval uses keyword overlap with at most five notes, ten recent messages and optional full-text history search.
- `/memory` inspects notes. `/forget topic` removes a note and its skill revisions. Chat, job results, files and external records have separate lifetimes.
- `/feedback JOB_ID useful|later|irrelevant reason` records preferences. With `reflect` enabled, reasoned feedback on completed work can trigger one daily procedure review. Approve proposed text procedures and restore earlier versions in Memory. This is retrieval and reviewed procedural learning. It does not train the model or modify executable code.
- `/jobs`, `/review ID`, `/approve ID`, `/decline ID`, `/cancel ID`, `/pause` and `/resume` work privately. Pause stops new background ticks. Use Stop for an active model turn. Dispatched external actions can still finish.

## Costs and trust

Daily UTC limits default to 80 chat and 8 background **model calls**. A single turn can use several calls. Set `chatCalls` and `backgroundCalls` per profile. Set the latter to zero to disable background inference. Optional `dailyTokens` and `dailyUSD` check cumulative reported usage before calls and can overshoot. Compatible endpoints may report no pricing. External MCP fees, polling, Workspace runs and subscription quotas are separate. Idle ticks use no inference.

Add one profile object per person with a unique stable ID, independent random access key of at least 24 characters (or `accessEnv`), dedicated Workspace agent and separate credentials. Never reuse a profile ID for another person. This is a trusted-host installation. The operator and local programs can access plaintext data. Use separate OS accounts or hosts for independent trust boundaries. Keep the dashboard on loopback. No public signup, hosted tenant isolation or additional messaging gateways are included.

## Engineering notes

The service uses [Pi](https://github.com/earendil-works/pi), the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and the Apache-licensed Agent Workspace runner in `sdk/`. Agent Workspace copyright 2026 the Agent Workspace authors. See [SDK license](sdk/LICENSE).

The [Hermes scheduler](https://github.com/NousResearch/hermes-agent/blob/main/cron/scheduler.py), [delegation](https://github.com/NousResearch/hermes-agent/blob/main/tools/delegate_task_tool.py) and [skill ledger](https://github.com/NousResearch/hermes-agent/blob/main/tools/skill_ledger.py) informed the design. Hermes is not a runtime dependency. Tests use local protocol endpoints and controlled API responses. Live service behavior depends on the configured accounts and model.

### Compatible models

For a Chat Completions proxy use `"provider": "compatible"`, the proxy's model ID and a `capabilities` object. The defaults support text, an 8192-token context and 1800 output tokens. Set `input` to `["text","image"]` only for vision models. Configure `contextWindow`, `maxTokens`, `reasoning`, Pi `compat` flags and per-million-token `cost` to match your endpoint.

If the policy executor trips its outbound message limit, use `/resume` in private chat after the rolling hour clears. This resumes the executor and background queue while preserving the message count.
