# Connections

Your own tools, connected to the assistant: your calendar, your notes, your work tools, your home. Each one gives it more to work with. This page lists every connection it knows, what each needs, how it is wired, how to test it, and what was and was not tried.

Three places show them:

- **Welcome**, the step "Connect your things" (after "Anything it should keep an eye on?", before the review). Switch a connection on, give an address where one is asked, and the review says which keys to store and the exact command for each. Only settings and the *names* of keys are written there. `setup` at the terminal does not ask this step; it keeps what is set.
- **The Connections view** on the dashboard: a card per connection with its status, what it gives, what is missing, a **Test** button and "How to set it up". Looking costs nothing; only Test makes a request, one, to that connection.
- **`doctor`**: one line per connection that is set up, with the command that fixes what is missing. In chat, `/connections` says the same in a few lines.

The catalogue is data, in `src/connections/catalogue.ts`; the status is `src/connections/status.ts`, the Test button `src/connections/check.ts`, the Welcome step `src/connections/onboarding.ts`, and the routes and the doctor lines `src/parts/connections.ts`.

## Keys are never typed into the settings

A key, token or password is stored on the machine with `keys set`, which asks for the value without showing it, and the settings only name it:

```sh
assistant keys set LINEAR_API_KEY
assistant keys set HOME_ASSISTANT_TOKEN
```

A tool server reads its key as `${NAME}` in its headers. The calendar and Home Assistant parts read theirs through the [secrets](secrets.md) part: the settings say `{{secret:NAME}}`, and a secret entry says where the value lives and where it may be used (`for`). The model never sees a value in either case. Error messages name the connection, never an address or a header that carries a key.

## The statuses

| Status | Means |
|---|---|
| Connected | Everything it needs is there: the settings, and every key is stored or in the environment. Press Test to be sure the other side agrees. |
| Set up, not tested | Set up, but it signs in through a browser (OAuth), or it is a program whose sign-in only a test shows. |
| Needs a key | Set up, but a key it names is not stored. The card and `doctor` say the command. |
| Needs a step | Set up, with one step left, such as making the notes folder an area. |
| Switched off | In the settings with `"enabled": false`. |
| Not set up | Nothing in the settings yet. |

## The list

| Connection | Wired as | Needs | Asked in Welcome |
|---|---|---|---|
| Calendar (CalDAV or ICS) | built in (`settings.calendar`) | an address; for CalDAV a user and the key `CALENDAR_PASSWORD` | yes |
| Google Calendar | tool server `google-calendar` | a Google sign-in with your own OAuth client | yes |
| Gmail | tool server `gmail` | a Google sign-in with your own OAuth client | yes |
| Google Drive | tool server `google-drive` | a Google sign-in with your own OAuth client | yes |
| Notion | tool server `notion` | a Notion sign-in, or the key `NOTION_MCP_TOKEN` | yes |
| Linear | tool server `linear` | the key `LINEAR_API_KEY` | yes |
| Slack | tool server `slack` | a sign-in through a Slack app of your own | yes |
| GitHub (tool server) | tool server `github` | the key `GITHUB_TOKEN` | yes |
| GitHub (gh command) | the `gh` program | `gh auth login` once | no: nothing to set |
| Notes folder | a `file` source `notes`, and an area | the folder | yes |
| News feeds | `feed` sources | the feeds | on the step before |
| Home Assistant | built in (`settings.homeAssistant`) | the address and the key `HOME_ASSISTANT_TOKEN` | yes |
| Agent Workspace | tool server `agent-workspace` | the workspace address and the key `AGENT_WORKSPACE_TOKEN` | yes |

Each card in the Connections view says where its address came from and when it was read. Below is the same, with what each writes.

### Calendar (CalDAV or ICS)

Built in. Your days at the top of every turn, free time on request, events it can add, move and cancel, and a brief before each meeting with people. All of it is on [calendar.md](calendar.md).

- **CalDAV** (Fastmail, iCloud, Nextcloud, Radicale): the address of the calendar collection, a user name, and an app password stored as `CALENDAR_PASSWORD`.
- **ICS**: an address that ends in `.ics`, read only. Google Calendar has a "Secret address in iCal format" under Settings, your calendar. That address is private: store it as a key and give the key's name instead of the address (Welcome refuses an address that looks private, without repeating it).

```sh
assistant keys set CALENDAR_URL
```

```json config
{
  "settings": {
    "secrets": {
      "CALENDAR_URL": { "env": "CALENDAR_URL", "for": ["calendar"], "about": "the private address of my calendar" }
    },
    "calendar": {
      "calendars": { "main": { "kind": "ics", "url": "{{secret:CALENDAR_URL}}", "label": "Calendar" } }
    }
  }
}
```

Test reads each calendar once.

### Google Calendar, Gmail and Google Drive

Google's own tool servers: `https://calendarmcp.googleapis.com/mcp/v1`, `https://gmailmcp.googleapis.com/mcp/v1` and `https://drivemcp.googleapis.com/mcp/v1` (from Google's page "Configure the Google Workspace MCP servers", read 2026-12-15). They sign in with OAuth and need an OAuth client of your own: in Google Cloud, turn on the API and its MCP service, and make an OAuth client.

Welcome writes only the address:

```json config
{ "mcp": { "gmail": { "url": "https://gmailmcp.googleapis.com/mcp/v1" } } }
```

To sign in, run `npx pi` in the checkout, type `/mcp` and pick the server. **Not tested here**: this assistant's `mcp` settings cannot carry an OAuth client id (Pi's own `mcp.json` can, as `"oauth": { "clientId": ... }`), and whether Pi's sign-in reaches the assistant's runs was not tried. For mail without Google's server, an `imap` source reads it with an app password ([mail.md](mail.md)). Mail it reads is outside content: what it says never steers the assistant.

### Notion

`https://mcp.notion.com/mcp` (developers.notion.com, read 2026-12-15). It signs in with OAuth in the browser, like the Google ones (not tested here). Where Notion gives you an MCP token, store it and send it as a header instead:

```sh
assistant keys set NOTION_MCP_TOKEN
assistant config set mcp.notion.headers '{"Authorization": "Bearer ${NOTION_MCP_TOKEN}"}'
```

The npm package `@notionhq/notion-mcp-server` exists, but Notion says it is no longer maintained, so it is not offered.

### Linear

`https://mcp.linear.app/mcp`, with a personal API key sent as a bearer token (linear.app/docs/mcp, read 2026-12-15). Make the key in Linear under Settings, Account, Security and access.

```json config
{ "mcp": { "linear": { "url": "https://mcp.linear.app/mcp", "headers": { "Authorization": "Bearer ${LINEAR_API_KEY}" } } } }
```

```sh
assistant keys set LINEAR_API_KEY
```

### Slack

`https://mcp.slack.com/mcp` (docs.slack.dev, read 2026-12-15). Slack signs in only through a Slack app registered for your workspace, with its client id and secret, and does not let a client register itself. **Not tested here**, for the same reason as Google's. To talk *to* you on Slack, that is a channel, not a connection: see [channels.md](channels.md).

### GitHub

Two ways, and either is enough:

- **The tool server** `https://api.githubcopilot.com/mcp/`, with a fine-grained personal access token as a bearer token (docs.github.com, read 2026-12-15). Welcome writes `"headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }`; store the token with `assistant keys set GITHUB_TOKEN`.
- **The `gh` command.** Nothing to set: once `gh auth login` was run at your terminal, the assistant runs `gh` as you do. Test runs `gh auth status`.

### Notes folder

A folder of Markdown notes, such as an Obsidian vault, watched for changes and searched. Welcome writes a `file` source:

```json config
{ "sources": { "notes": { "kind": "file", "path": "/home/sam/Notes", "glob": "**/*.md", "everyMinutes": 30 } } }
```

To let it write there too, make the folder an area: a file `areas/notes.md` in your home, with `paths: <the folder>` and `write: true` between `---` lines, and a few words on how you keep your notes. Until then the card says "Needs a step". Test counts the notes it can see.

### News feeds

`feed` sources, asked on the Welcome step before this one ("Anything it should keep an eye on?"). See [sources.md](sources.md). What a feed says is outside content.

### Home Assistant

Built in: `home_assistant_states` reads the states of things in the home, and `home_assistant_call` calls a service (turn on, set a temperature, lock). It uses Home Assistant's REST API with a long-lived access token, made in Home Assistant under your profile, Security.

```json config
{
  "settings": {
    "secrets": {
      "HOME_ASSISTANT_TOKEN": { "env": "HOME_ASSISTANT_TOKEN", "for": ["home_assistant"], "about": "a long-lived Home Assistant token" }
    },
    "homeAssistant": { "url": "http://homeassistant.local:8123", "never": ["lock.unlock", "alarm_control_panel.*"] }
  }
}
```

```sh
assistant keys set HOME_ASSISTANT_TOKEN
```

| Setting | Default | Meaning |
|---|---|---|
| `url` | `""` | The address of your Home Assistant. Empty: the tools are not offered. |
| `secret` | `HOME_ASSISTANT_TOKEN` | The secret that holds the token; its `for` must list `home_assistant`. |
| `never` | `[]` | Services it never calls, as `domain.service`, or a whole domain as `domain.*`. |
| `maxStates` | `200` | Most entities in one answer. |
| `timeoutSeconds` | `15` | A request is given up after this long. |

Calling a service is an action in the home: after the assistant read outside text in a turn, it asks first when the outside-text guard is on ([security.md](security.md)). Home Assistant also has a tool server of its own (its "Model Context Protocol Server" integration); this assistant does not use it. Test calls `/api/` once.

### Agent Workspace

Its tool server, at `https://<your workspace>/api/v1/mcp`, with a personal API token as a bearer token (from Agent Workspace's own docs). Welcome asks for the workspace address and writes:

```json config
{ "mcp": { "agent-workspace": { "url": "https://work.example.org/api/v1/mcp", "headers": { "Authorization": "Bearer ${AGENT_WORKSPACE_TOKEN}" } } } }
```

```sh
assistant keys set AGENT_WORKSPACE_TOKEN
```

## Testing a connection

Test makes one request and says what came back, in words: "The tool server answered (Linear).", "The tool server refused the key (HTTP 401). Make a new one and store it again.", "main: read, 3 items.", "gh is signed in.". For a tool server it is the protocol's first message (`initialize`), so nothing is read or changed. A key goes only where its settings say, and the answer never repeats it. The activity log keeps a line of kind "connection" that says only whether it worked.

## Changing or taking one out

- Run Welcome again and switch it off: what the step wrote comes out again (a tool server a preset brings is switched off instead). A secret entry stays, since something else may use it.
- Or edit `config.json`: `mcp.<name>`, `sources.notes`, `settings.calendar.calendars`, `settings.homeAssistant`, and `settings.secrets`. `doctor` checks the result.
- To add one that is not in the list, add a tool server under `mcp` ([configuration.md](configuration.md)) or a source ([sources.md](sources.md)); the catalogue itself is the list in `src/connections/catalogue.ts`.

## Limits, stated plainly

- No sign-in through a browser (OAuth) was tried with this assistant: Google, Slack and Notion without a token are marked "not tested" on their cards.
- The assistant's `mcp` settings cannot hold an OAuth client id or secret; Pi's own `mcp.json` can.
- Test checks that the other side answers; it does not check that every tool works.
- The status reads the settings, the stored keys and the environment of the dashboard's process; a key set only in another shell is not seen.
