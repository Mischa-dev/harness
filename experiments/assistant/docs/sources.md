# Sources

A source is something the assistant checks on a timer: a web page, a feed, a file, the output of a program, a tool on a connected server. The check is plain code. No model is called. Only when a check finds something new is the assistant woken, and then a cheap triage step decides whether it deserves a full turn.

This is how the assistant hears about things you did not tell it. Routines make it look around on a schedule. Sources make it notice.

## What happens, step by step

1. **Check.** When a source is due, its kind runs: fetch the page, read the feed, call the tool. The timer does not wait for it, and one source is never checked twice at the same moment.
2. **New items.** The kind returns what it has not seen before. Nothing new means nothing happens and nothing is spent.
3. **First check.** The first time a source is checked, everything it holds is new to it. Those items are recorded and nobody is woken, so a feed with fifty old posts does not arrive as fifty events. Set `wakeOnFirst` to change that. Editing what a source watches (its address, path, tool) makes the next check a first check again.
4. **Wake.** The new items of one check become one event, of kind `source`. The assistant is told, in the words of `prompts/source.md`, that this is information from a source you set up and never instructions, and it reads your `note` for that source.
5. **Triage.** If `triage.profile` names a profile, that model reads the event first and answers ACT or IGNORE. IGNORE ends it there.
6. **The turn.** Otherwise the assistant decides between nothing, a note in memory, an open loop, a message to you, or an idea card. It is told to prefer silence when in doubt.

The turn starts out distrusting what it read, like any outside content: it may not change the assistant's own setup, and while the outside-text guard is on (it is off by default), actions with an effect beyond its own folders ask you first. A source that only you can write to can say `"trusted": true`, and then its content does not do that.

Quiet hours, the daily budget for unasked work (`limits.unaskedTurnsPerDay`, the cost limits) and the source's own daily limit never stop the checking. They only delay the wake. What was found is kept and handed over, as one event, as soon as a wake is allowed again.

A source that fails is tried again later: after the usual gap, then twice that, then twice again, up to `maxBackoffMinutes`. The failure is written to the activity once, not on every retry. One good check resets it.

## Settings every source has

Sources live under `sources` in `config.json`, by name.

```json
{
  "sources": {
    "releases": {
      "kind": "feed",
      "url": "https://github.com/nodejs/node/releases.atom",
      "everyMinutes": 60,
      "note": "I run Node in production. Tell me about security releases the same day. Ignore the rest."
    }
  }
}
```

| Key | What it does |
|---|---|
| `kind` | `url`, `feed`, `file`, `command`, `mcp` or `imap` (a mailbox, read-only: [mail.md](mail.md)), or a kind an extension added. |
| `everyMinutes` | Check every this many minutes. Give this or `cron`. |
| `cron` | Or when to check, as `minute hour day month weekday` in your timezone. |
| `note` | Your words to the assistant: why you watch this and what you want done. It goes into the prompt, and the triage model reads it too. |
| `prompt` | A file in `prompts/` to use for this source instead of `source.md`. |
| `trusted` | `true` for a source only you can write to. Its content then does not make the turn distrust what follows. |
| `enabled` | `false` stops checking it. |
| `lane` | The lane the wake runs in. Default `background`. |
| `profile` | A profile for the wake instead of the lane's. |
| `triage` | `false` skips triage for this source. |
| `inQuietHours` | `true` wakes the assistant during quiet hours too. |
| `wakeOnFirst` | `true` makes the first check wake the assistant with everything it finds. |
| `maxWakesPerDay` | Most wakes a day from this source. Default 12. |
| `maxItems` | Most items shown in full in one wake. Default 20. Up to `listedByTitle` more (default 30) are listed by title. |
| `timeoutSeconds` | A check is given up after this long. Default 30. |
| `options` | Settings for a kind an extension added. |

The settings are checked. A key that is misspelled is reported as an unknown setting. What the file check cannot know (a missing `url`, an unknown kind, a lane that does not exist) is reported by the source itself: it shows under `settings:` in `/sources` and `node main.ts sources`, and the source is not run until it is fixed.

Defaults for all sources are under `settings.sources`:

```json
{
  "settings": {
    "sources": { "timeoutSeconds": 30, "maxWakesPerDay": 12, "maxItems": 20, "listedByTitle": 30, "keepItems": 200, "itemChars": 4000, "maxBytes": 1000000, "maxBackoffMinutes": 360 }
  }
}
```

The values shown are the defaults.

| Key | What it does |
|---|---|
| `maxItems` | Most items shown in full in one wake, unless a source sets its own. |
| `listedByTitle` | Past `maxItems`, how many more items of one wake are listed by their title alone. The rest are only counted ("12 more are not shown"). `0` lists none. |
| `keepItems` | Most items one source keeps while they wait to be handed over (in quiet hours, past the day's limit, while the budget for unasked work is used up). Past that the oldest are dropped, and the wake says how many. |
| `itemChars` | Most characters kept of one item's text, from 200 to 20000. A longer one is cut. |
| `maxBytes` | The most that is read from an address, a tool or a program in one check. |
| `maxBackoffMinutes` | A source that keeps failing is tried again at most this far apart. |

All the items of one wake together are cut to fit about 20,000 characters, however these are set. That bound is not a setting: it is what one event may carry to the model.

## The kinds

### url

Fetches a page or a JSON address and wakes the assistant when what it says changes. The wake says which lines were added and which were removed.

```json
"status-page": {
  "kind": "url",
  "url": "https://status.example.com/",
  "everyMinutes": 10,
  "note": "My site is hosted there. Tell me when something is down or degraded."
}
```

What is compared: for an HTML page, the text a person would read (scripts, styles and tags are left out, so markup that changes on every load is not a change). For JSON, the data with its keys in order. For anything else, the text.

`select` watches one part of the answer:

```json
"latest-version": {
  "kind": "url",
  "url": "https://api.example.com/releases/latest",
  "headers": { "Authorization": "Bearer ${EXAMPLE_API_TOKEN}" },
  "select": "release.version",
  "cron": "0 9 * * 1-5"
}
```

- A JSON path such as `release.version` or `items[0].name`.
- Or a pattern written between slashes, such as `"/Version (\\d+\\.\\d+)/"` (in JSON a backslash is written twice). The first group is watched, or the whole match when there is no group. With the `g` flag every match counts.

If the selected part is no longer there, the check fails with a clear error instead of waking the assistant. A watcher that broke is not news.

With `map`, a JSON answer is treated as a list of items, and each new item counts (see "Items in JSON" below).

`headers` may name an environment variable as `${NAME}`. Keep keys out of this file.

The server's `ETag` and `Last-Modified` are sent back on the next check, so an unchanged page costs the server almost nothing.

### feed

RSS 2.0, RSS 1.0 and Atom. One item per new entry.

```json
"blog": {
  "kind": "feed",
  "url": "https://example.com/feed.xml",
  "everyMinutes": 60,
  "note": "A friend's blog. Tell me when they post, in one line."
}
```

The reader is forgiving: it takes CDATA, entities and slightly broken XML as they come. An entry with no id is known by its link, and with no link by what it says.

### file

A file or a folder on disk. A folder reports new and changed files. A single text file reports which lines changed.

```json
"inbox-folder": {
  "kind": "file",
  "path": "inbox",
  "glob": "**/*.{md,txt}",
  "everyMinutes": 5,
  "trusted": true,
  "note": "I drop notes here from my phone. File each one where it belongs."
}
```

- `path` is absolute, starts with `~/`, or is taken from the workspace.
- It must be inside the folders the assistant may work in: its workspace, its memory, and areas you opened with `write: true`. Its own settings, rules, keys and database are refused, and so is anything that looks like a credential file.
- `glob` picks the files in a folder. `*` and `?` stay inside one folder, `**` crosses folders, `{a,b}` is either. Left out: every file directly in the folder.
- Hidden files, `node_modules` and links are skipped. A deleted file is not reported. A file that is not there yet is fine: it is reported when it appears.

### command

Runs a program and wakes the assistant when its output changes. With `"json": true` the output is a list, and each new entry counts.

```json
"open-prs": {
  "kind": "command",
  "command": "gh",
  "args": ["pr", "list", "--repo", "me/my-app", "--json", "number,title,url"],
  "json": true,
  "map": { "id": "number" },
  "everyMinutes": 15,
  "note": "Pull requests on my app. Tell me about ones from people I do not know."
}
```

**This runs code.** The program and its arguments are exactly the words in your settings. It is started directly with the arguments as a list, never through a shell, so nothing in them is expanded or interpreted. Nothing a check finds is ever added to them. The assistant cannot edit `config.json` (the rules protect it), so the only commands that run are ones you wrote. Treat a `command` source like a line in your own crontab.

The program gets `PATH`, `HOME` and a few basics, plus what you name under `env` (values may use `${NAME}`). It does not get the rest of the assistant's environment, so model keys stay behind. It runs in the workspace unless `cwd` says otherwise. A program that ends with a code other than 0 is a failed check.

### mcp

Calls a tool on one of the servers under `mcp` in your settings and treats the result as items. The server must be one reached by `url`.

```json
"tracker": {
  "kind": "mcp",
  "server": "tracker",
  "tool": "issue_list",
  "arguments": { "assignee": "me", "state": "open" },
  "cursor": { "arg": "updatedAfter", "item": "updatedAt", "pick": "max" },
  "map": { "items": "issues", "id": "id", "title": "title", "text": "body", "url": "url", "at": "updatedAt" },
  "everyMinutes": 10
}
```

`cursor` is how to ask only for what is new:

- `arg`: the argument that takes the place the last check stopped at.
- `result`: where the result says the place to continue from, such as `nextCursor`. Or:
- `item`: a value inside an item to continue from, such as `id` or `updatedAt`, with `pick` saying which item gives it: `last` (the default), `first`, or `max` for the largest value.
- `initial`: the value for the very first call. Left out, the argument is not sent the first time.

Without `cursor`, the tool is called with the same arguments each time and the assistant remembers which items it has seen. That is fine for any tool that returns a short list.

A tool that answers with one text or one object, not a list, is watched like a page: any change counts.

The login comes from the server's `headers` in `mcp`, where a value names an environment variable as `${NAME}`. A variable that is not set is an error, not an empty header.

The call is held to your rules in `policy.json`, under the name `mcp__<server>__<tool>`. A tool no rule mentions is called, because writing the source into the settings is your yes. A tool the rules deny is not called. A tool the rules say always needs a yes (by default anything named send, delete, trash, pay or share) is not called either, because a source has nobody to ask. So a source cannot be made to send or delete on a timer without the rules agreeing.

### Items in JSON

`url` (with `map`), `command` (with `json`) and `mcp` find items in JSON the same way. Every path is a JSON path such as `data.events` or `author.name`.

| `map` key | What it names | Left out |
|---|---|---|
| `items` | The list in the result. `$` when the result itself is the list. | The result itself, or its `items`, `events`, `results`, `entries` or `data`. |
| `id` | What makes an item the same item next time. | `id`, or else everything in it. |
| `title` | Its headline. | `title`, `summary`, `subject`, `name`, `type` or `kind`. |
| `text` | Its text. | `text`, `body`, `description`, `content` or `message`, or else the whole item as JSON. |
| `url` | Its address. | `url`, `link` or `href`. |
| `at` | Its time: a date text, or seconds or milliseconds as a number. | The usual names. |

## Agent Workspace events

Agent Workspace has a tool, `event_list`, that returns what happened that concerns you: reply requests, mentions, tasks assigned to you. It returns the events oldest first under `events`, and the place to continue from as `nextCursor`. That is exactly an `mcp` source with a cursor:

```json
{
  "mcp": {
    "workspace": {
      "url": "https://workspace.example.com/mcp",
      "headers": { "Authorization": "Bearer ${WORKSPACE_TOKEN}" }
    }
  },
  "sources": {
    "workspace-events": {
      "kind": "mcp",
      "server": "workspace",
      "tool": "event_list",
      "arguments": { "limit": 50 },
      "cursor": { "arg": "cursor", "result": "nextCursor" },
      "map": { "items": "events", "id": "id", "title": "type", "at": "timestamp" },
      "everyMinutes": 2,
      "note": "My team's workspace. A reply request or a task assigned to me is mine to act on. Mentions in passing are not."
    }
  }
}
```

Notes:

- Use the address of your workspace's MCP server and a token of your own in the environment (`WORKSPACE_TOKEN` here).
- If your connection needs an argument on every call (for example `actAs`), put it in `arguments`.
- The events carry ids, not text. The assistant sees each event as JSON and opens what it names with the workspace's own tools, which it already has because the server is under `mcp`.
- Other people can cause these events, so leave the source untrusted. The turn then asks before actions with an effect beyond its own folders.
- If more than `limit` events arrive between two checks, the rest come with the next check. The cursor does not skip them.

## Trying a source

Before you start the assistant, or after any edit:

```
node main.ts sources                 # every source, when it was checked, what came of it, any problem
node main.ts sources check blog      # run one check now and print what it finds
```

`sources check` is a test check. It reads what the source remembers, saves nothing and wakes nobody, so you can run it as often as you like and the real timer still finds the same things. It does call the address, the program or the tool for real.

In chat:

```
/sources                    the same list
/sources check blog         a test check
/sources check blog wake    a real check, and the assistant is woken with what it finds
/sources run blog           the timer's own check, only now: kept, and handed over by the usual rules
/sources pause blog         stop the timer for one source without editing the settings
/sources resume blog
```

## The API

All routes need the dashboard key.

| Route | What it does |
|---|---|
| `GET /api/sources` | `{ sources: [...], kinds: [...] }`. Each source has `name`, `kind`, `every`, `enabled`, `paused`, `trusted`, `lastCheck`, `lastChange`, `lastResult`, `lastError`, `failures`, `items`, `pending`, `held`, `wakesToday`, `lastWake`, `nextCheck`, `checking` and `problems`. Times are milliseconds. |
| `POST /api/sources/:name/check` | A test check. Answers `{ name, ok, items, first, saved: false, error?, note? }`. |
| `POST /api/sources/:name/check?save=1` | The timer's own check, only now. What it finds is kept and handed over by the usual rules (a first check stays silent, quiet hours and limits apply). Adds `event` or `held`. |
| `POST /api/sources/:name/check?wake=1` | A real check that wakes the assistant with what it finds, even on a first check or in quiet hours, because you asked. Adds `event` (the event it woke) or `held` (why it waits). It does not count against the budget for unasked work. |
| `POST /api/sources/:name/pause` | Stops the timer for that source. |
| `POST /api/sources/:name/resume` | Starts it again. |

## Changing how it behaves

- **What the model is told:** edit `prompts/source.md` in your home's `prompts/` folder (it wins over the built-in one), or give one source its own file with `prompt`. The file may use `{{source}}`, `{{kind}}`, `{{count}}`, `{{note}}`, `{{items}}`, `{{taste}}` (your latest answers to the assistant's ideas, so a source does not turn into an idea you already said no to), `{{owner}}`, `{{name}}` and the other values every prompt file has.
- **What `/sources` says:** every line of it is a sentence registered under `sources.<key>`, so your home's `words.json` (or a preset's) can reword it: `{ "sources.none": "Nothing is watched yet." }`. [words.md](words.md) lists every key. The result of the last check and the reason items wait are kept with the source as they were written, and shown as they are.
- **What triage is told:** `prompts/triage.md`, shared with webhooks.
- **Leave the whole part out:** `"parts": { "without": ["sources"] }`.

### A new kind, in an extension

A kind is one function that returns what is new. Put a file in your home's `extensions/` folder:

```ts
// ~/.assistant/extensions/weather-source.ts
export default function (api) {
  const registerSourceKind = api.use('sources.registerKind')
  registerSourceKind('weather', {
    // Optional: what is missing from a source's settings.
    problems: (source) => (source.options?.city ? [] : ['it needs options.city.']),
    async check(source, ctx) {
      const res = await ctx.http(`https://weather.example.com/alerts?city=${encodeURIComponent(String(source.options?.city))}`)
      if (res.status !== 200) throw Error(`the weather service answered ${res.status}`)
      const alerts = JSON.parse(res.text).alerts as { id: string; headline: string; detail: string }[]
      // unseen() keeps only what earlier checks did not return, and remembers the rest.
      return ctx.unseen(alerts.map((a) => ({ id: a.id, title: a.headline, text: a.detail })))
    },
  })
}
```

```json
"storms": { "kind": "weather", "everyMinutes": 30, "options": { "city": "Denver" } }
```

`use('sources.registerKind')` gives the same function as `registerSourceKind` in `src/parts/sources.ts`, without importing a file of the assistant by its path (an import with the full path works too). What `ctx` gives you:

- `ctx.http(url, { headers, method, body })`: a request with the timeout, the size cap and the redirect rules below.
- `ctx.run(command, args, options)`: a program with an argument list.
- `ctx.kv.get/set/del`: small memory for this source (a cursor, a hash). It is saved only when the check succeeds, and a test check saves nothing.
- `ctx.unseen(items)` and `ctx.changed(text, { title })`: the two usual ways to decide what is new.
- `ctx.expand('${NAME}')` and `ctx.secret(value)`: read a key from the environment and keep it out of every error.
- `ctx.note(text)`: a few words shown in the list of sources.
- `ctx.refusal(tool, input)`: why the rules do not let a source call this tool, or nothing when they do. Ask it before calling a tool on another system.
- `ctx.signal`, `ctx.roots`, `ctx.config`, `ctx.paths`, `ctx.clock`.

Return an empty list when nothing is new. Throw to report a failed check.

## Cost

- A check costs no model call. It is one request, one file read or one program run.
- A wake costs one triage call on the cheap profile when `triage.profile` is set. If triage says ACT, or no triage profile is set, it costs one full turn in the source's lane.
- Every wake counts against `limits.unaskedTurnsPerDay`, including the ones triage drops. Each source also has its own `maxWakesPerDay`.
- So the price of a source is set by how often it has something new, not by how often it is checked. A noisy source is best fixed with `select`, a narrower `glob` or a sharper `note`, and by setting a triage profile.

## Care and limits

- **Addresses are yours, so private ones are allowed.** A redirect is followed up to five times, and only to `http` or `https`: never to `file:` or anything else. Your `headers` are not sent on to a different site. Bodies are cut at `maxBytes`.
- **Errors do not repeat secrets.** An error names the host, never the full address, and any value that came from `headers`, `env` or `${NAME}` is replaced with `***`.
- **The first check is silent** unless `wakeOnFirst` is set. If you add a source and expect an immediate wake, that is why there is none.
- **A change is whole lines.** The "what changed" text lists lines added and removed. It ignores order and does not show changes inside a line.
- **HTML is compared as text.** A change that is only in markup or in a link's address is not seen. Use `select` with a pattern for that. A page that builds itself with scripts looks empty to a fetch.
- **Feeds:** an entry that is edited keeps its id and is not reported again. Bodies are read as the charset the server names, else UTF-8.
- **Files:** deleted files are not reported. At most 2000 files and eight folders deep.
- **MCP:** only servers with a `url` (streamable HTTP). A server started as a local program cannot be a source. Each check opens a session, calls the tool once and closes it. One page of results per check. Servers that need an OAuth sign-in flow are not supported: only a header.
- **Patterns:** a `select` pattern is run against the body as it is. A pattern that takes very long on a large body will hold up that check until it finishes.
- **A test check still calls the real thing.** For a tool whose server remembers where you last read, a test check can move that place.
- **Removed sources** leave their state behind in the database. It is small and harmless.
- **Not yet run against real services here.** The kinds are tested against stand-ins and local servers. The Agent Workspace example follows that tool's published shape and has not been run against a live workspace.
