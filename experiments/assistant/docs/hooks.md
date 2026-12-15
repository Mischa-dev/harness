# Hooks

A hook is an address a service posts to when something happens: a pull request was opened, a build failed, the doorbell rang. The service sends `POST /hook/<name>` with the event as the body, and the assistant decides whether it needs anything from it or from you.

Sources (see [sources.md](sources.md)) are the assistant going to look. Hooks are the world coming to tell it.

Before a model sees an event, plain code has already done most of the work:

1. **Who is sending?** Each hook has a token or a signing secret of its own. It opens that one hook and nothing else: not the dashboard, not the API, not another hook.
2. **Does this event count?** Filters you write (`match`, `ignore`) drop events by their fields. A dropped event costs nothing.
3. **Has it been here before?** A delivery that arrives twice is answered the second time and wakes nothing.
4. **Is it a burst?** Events that arrive close together can be held and handed over as one.
5. **How much does the model need to read?** You name the fields that matter, and only those are shown.

Only then is the assistant woken. It is told the event is information from outside and gives it no instructions, it reads your `note` for the hook, and the turn starts out distrusting what it read: it may not change the assistant's own setup, and while the outside-text guard is on (it is off by default), actions with an effect beyond its own folders ask you first.

## Example: a sender with a token

A build server that can add a header to its requests.

1. Make a token. This prints one and stores nothing:

   ```
   assistant hooks token ci
   ```

2. Store it where the assistant reads its keys, under a name you choose:

   ```
   assistant keys set HOOK_CI_TOKEN
   ```

3. Name the hook in `config.json`. The file names the variable. It never holds the token.

   ```json
   {
     "settings": {
       "hooks": {
         "ci": {
           "tokenEnv": "HOOK_CI_TOKEN",
           "match": { "status": ["failed", "error"] },
           "ignore": { "branch": "/^dependabot\\//" },
           "text": ["status", "branch", "commit.message", "url"],
           "idKey": "run.id",
           "coalesceSeconds": 60,
           "note": "My build server. Tell me when main breaks. Failures on other branches can wait for the morning."
         }
       }
     }
   }
   ```

4. Restart the assistant, so it reads the new key.

5. Give the token to the sender. It sends:

   ```
   curl -X POST https://your-address/hook/ci \
     -H "Authorization: Bearer $HOOK_CI_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"status":"failed","branch":"main","run":{"id":812},"commit":{"message":"Fix the door"},"url":"https://ci.example.com/run/812"}'
   ```

   The answer is `202 {"accepted":true}`. A passing build gets `200 {"accepted":false,"why":"filtered"}` and nobody is woken.

6. Try an event without waking anything:

   ```
   assistant hooks test ci event.json
   ```

   It says whether the event would be accepted or dropped, by which rule, and prints the exact text the model would be shown.

A sender that cannot set an `Authorization` header but can set another one (GitLab sends `X-Gitlab-Token`) uses `"tokenHeader": "x-gitlab-token"`, and puts the bare token there.

## Example: a signed webhook, GitHub style

GitHub cannot send a token of your choosing. It signs each body with a secret you give it and sends the result in `X-Hub-Signature-256`. The kind of event is in `X-GitHub-Event`, and each delivery has an id in `X-GitHub-Delivery`.

1. Make the secret and store it. A token and a signing secret are the same kind of thing, a long random value, so the same command makes both. It suggests a variable name; any name works.

   ```
   assistant hooks token github
   assistant keys set HOOK_GITHUB_SECRET
   ```

2. In `config.json`:

   ```json
   {
     "settings": {
       "hooks": {
         "github": {
           "secretEnv": "HOOK_GITHUB_SECRET",
           "signatureHeader": "x-hub-signature-256",
           "idKey": "header:x-github-delivery",
           "match": {
             "header:x-github-event": ["pull_request", "issues"],
             "action": ["opened", "reopened", "closed"]
           },
           "ignore": { "sender.login": "/\\[bot\\]$/" },
           "text": [
             "header:x-github-event", "action", "repository.full_name", "sender.login",
             "pull_request.title", "pull_request.html_url", "pull_request.body",
             "issue.title", "issue.html_url", "issue.body"
           ],
           "coalesceSeconds": 120,
           "note": "My repositories. Tell me about pull requests and issues from people I do not know. Say nothing about my own."
         }
       }
     }
   }
   ```

3. Restart the assistant.

4. In the repository's webhook settings on GitHub: the payload URL is `https://your-address/hook/github`, the content type is `application/json` (the form-encoded kind is not read), and the secret is the value you stored.

GitHub's "ping" event, pushes, stars and everything else are dropped by `match` before anything is spent. A pull request payload is tens of kilobytes; the model is shown ten lines.

To check the setup by hand, sign a body yourself:

```
body='{"action":"opened","sender":{"login":"sam"},"pull_request":{"title":"Fix the door"}}'
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$HOOK_GITHUB_SECRET" -hex | sed 's/^.* //')
curl -X POST https://your-address/hook/github \
  -H "X-Hub-Signature-256: sha256=$sig" -H "X-GitHub-Event: pull_request" \
  -H "X-GitHub-Delivery: test-1" -H "Content-Type: application/json" -d "$body"
```

## How a sender proves who it is

| Settings | What the sender must show |
|---|---|
| `tokenEnv` | The token, as `Authorization: Bearer <token>`, or bare in the header `tokenHeader` names. |
| `secretEnv` | A signature of the exact bytes of the body: HMAC-SHA256 with the secret, as hex, in `signatureHeader`. `sha256=<hex>` and bare hex are both read. |
| both | Both. One alone is refused. |
| `timestampHeader` as well | A time in that header that is within `toleranceSeconds` of now. With `secretEnv` the signature must then be over `<timestamp>.<body>`: the header's text, a dot, the body. A timestamp nobody signed could be rewritten by whoever replays a recorded request, so it is part of what is signed. |
| neither | The dashboard key. See below. |

What holds for all of them:

- **A hook's token opens that hook only.** With it, every other address answers 401, including other hooks and `POST /api/hooks/<name>/test`.
- **Secrets are compared in constant time**, also when their lengths differ.
- **A token in the address is not a token.** `?token=...` is never read, because addresses end up in logs and browser histories. Cookies are not read either.
- **An empty variable means nobody gets in.** If `tokenEnv` or `secretEnv` names a variable that is empty or missing, the hook refuses everyone, including the dashboard key, and says so: in `GET /api/hooks`, in `/hooks`, and once in the activity list. It never means "no token needed".
- **A refusal gives no detail.** A wrong token, a missing one, a hook that does not exist and a hook that is switched off all get the same 401.
- **A recorded signed delivery cannot be sent again under a new id.** The signature covers the body (and the timestamp, when there is one), not the other headers. So on a signed hook whose delivery id comes from a header (`idKey` naming a header, or `idempotency-key`), the signed bytes are remembered too, and a delivery whose signed bytes were already taken is a duplicate whatever id header it carries. See "Duplicates".
- **Nothing secret is kept or shown.** Tokens and secrets are read from the environment at the moment they are checked. They are not written to the database, the activity list or any answer, and the headers that carry them (`Authorization`, `Cookie`, the signature header, `tokenHeader`) cannot be shown to the model, even if `text` asks for them.

### Hooks without an entry, and the dashboard key

`POST /hook/anything` with the dashboard key works without any settings, as it always did: the whole body is shown, duplicates are told apart by the body, and the defaults below apply. It is fine for trying things out from your own terminal.

Do not give the dashboard key to a service. It opens everything: your conversation, your files, the settings. A named hook with a token of its own is the right way, and it takes three steps. `GET /api/hooks` lists every hook that was posted to with the dashboard key and has no entry, with that advice beside it.

The dashboard key also opens a named hook (the key opens every door). The filters and limits still apply.

### Reaching it from outside

The assistant listens on this machine only (`host` is `127.0.0.1`), and on such a bind it refuses any request that arrives under another host name. That rule protects the dashboard from web pages that aim your browser at a local port.

A webhook has to arrive from outside, usually through a tunnel or a reverse proxy, and it then carries the public name. So this one case is let through: `POST /hook/<name>` with that hook's own token or signature is accepted under any host name. A hook's token is held by a service, not by a browser, so the rule has nothing to protect there. Everything else under another name stays refused, including the dashboard key on a hook address.

Set the tunnel or proxy up so that it forwards `/hook/` and nothing else. Then the dashboard is not on the internet at all, and it gives the sender TLS. If you bind the assistant to a public address instead (`"host": "0.0.0.0"`), the host-name rule does not apply, hooks work the same, and the dashboard is reachable by anyone who has the key: use TLS in front.

## Every setting

All under `settings.hooks.<name>` in `config.json`. A hook name is letters, digits, `-` and `_`. Unknown settings are refused when the file is checked.

| Setting | What it does | Default |
|---|---|---|
| `enabled` | `false` refuses every event without deleting the entry. | `true` |
| `tokenEnv` | Name of the environment variable that holds the hook's token. | none |
| `tokenHeader` | The header the sender puts the bare token in, when it cannot send `Authorization: Bearer`. | `Authorization: Bearer` |
| `secretEnv` | Name of the environment variable that holds the signing secret. | none |
| `signatureHeader` | The header that carries the signature. | `x-signature-256` |
| `timestampHeader` | A header with the time of sending: seconds or milliseconds since 1970, or an ISO date. Missing or outside the tolerance is refused. | none |
| `toleranceSeconds` | How far that time may be from now, either way. | `300` |
| `match` | Fields that must all hold for an event to be taken. See "Filters". | none: every event is taken |
| `ignore` | Fields of which any one drops the event. | none |
| `text` | The fields the model is shown, one per line as `path: value`. | the whole body, cut at `shownChars` |
| `shownChars` | The most characters of one event the model is shown, from 200 to 18000. Longer text is cut and says how long it was. | `16000` |
| `fieldChars` | With `text`: the most characters of each field, from 50 to 18000. | `4000` |
| `idKey` | What identifies a delivery: a dotted path into the body, `header:<name>`, or a header name. On a signed hook, an id from a header is joined by the hash of the signed body (see "Duplicates"). | the `idempotency-key` header, else a hash of the body |
| `rememberHours` | How long a delivery is remembered for telling duplicates. `0` switches that off. | `24` |
| `coalesceSeconds` | Events arriving within this long of the first are held and delivered as one. `0`: each is delivered at once. | `0` |
| `coalesceMax` | With `coalesceSeconds`: the most events held at once. Past that the oldest are dropped and counted. | `100` |
| `coalesceShown` | With `coalesceSeconds`: how many of the held events are listed in full, oldest first. The rest are counted. | `60` |
| `perMinute` | Most events let in within any 60 seconds. | `30` |
| `maxBytes` | Largest body taken. | `1000000` |
| `lane` | The lane the event is handled in. | `background` |
| `profile` | A profile to use instead of the lane's. | the lane's |
| `note` | Your words to the assistant: why this hook exists and what you want done. It is shown as yours, above the event. | none |
| `trusted` | `true`: events on this hook count as your own words, not outside content, so the turn does not start out distrusting. Only for a hook nobody else can write into. | `false` |
| `prompt` | A file in `prompts/` (your home's, or a preset's) that says what the model is told about an event on this hook, such as `"doorbell.md"`. See "What the model is told". | `hook.md`, or `hook-trusted.md` for a trusted hook |
| `triage` | `false` skips the cheap first look, so every accepted event gets a full turn. With it on, the `triage` profile (when one is set) may decide an event needs nothing. | `true` |

`GET /api/hooks` and `/hooks` list what is wrong with a hook's settings: an empty variable, a token short enough to guess, no token at all, a regular expression that cannot be read, a lane or profile that does not exist.

## Filters

`match` and `ignore` are small records. Each key says where to look and each value what to compare with.

Where to look:

- a dotted path into the JSON body: `action`, `pull_request.base.ref`, `commits.0.message` (a number picks an entry of a list),
- `header:<name>` for a request header: `header:x-github-event`.

What to compare with:

- a string: the value must be exactly that. Numbers and booleans compare as their text (`"true"`, `"3"`).
- a list of strings: any of them.
- `"/regex/"`, with the flags `i`, `m`, `s`, `u` after the last slash if needed: a JavaScript regular expression. In JSON a backslash is written twice: `"/^release-\\d+$/"`.

When the value in the event is a list of plain values (`labels: ["bug", "wip"]`), one matching entry is enough. A field that is missing, or that is an object, matches nothing.

An event is taken when every `match` entry holds and no `ignore` entry does. A `match` rule whose regular expression cannot be read lets nothing through; an `ignore` rule like that drops nothing; both are listed as problems.

A body that is not JSON is treated as `{ "text": "<the body>" }`, so `text` is the one path it has. A body sent as JSON that does not parse is answered 400.

## What the sender is answered

| Status | Body | Meaning |
|---|---|---|
| 202 | `{ "accepted": true, "event": 41 }` | Let in. The assistant will look at it. `event` is its number in the work list. With `coalesceSeconds` there is no number yet: `{ "accepted": true }`. Let in does not mean acted on: triage or the assistant may decide it needs nothing. If the day's limit for unasked work runs out before its turn comes, the event is dropped and its delivery forgotten, so the sender's retry is taken again (see "Duplicates"). |
| 200 | `{ "accepted": false, "why": "filtered" }` | Dropped by `match` or `ignore`. Do not send it again. |
| 200 | `{ "accepted": false, "why": "duplicate", "first": { ... } }` | This delivery was here before. `first` is what it was answered then. |
| 200 | `{ "accepted": false, "why": "coalesced" }` | Added to events already waiting to go out together. It will be delivered with them. |
| 400 | `{ "error": "..." }` | The body says it is JSON and is not, or the hook name is not a name. |
| 401 | `{ "error": "..." }` | Not let in. No detail. |
| 403 | `{ "error": "..." }` | The dashboard key on a hook that is switched off or whose variable is empty; or a request under another host name without the hook's own token. |
| 413 | `{ "error": "Too large." }` | The body is over `maxBytes`. Answered at once, without reading the rest. |
| 429 | `{ "accepted": false, "why": "rate-limit" }` | More than `perMinute`. The `retry-after` header says in how many seconds to try again. |
| 429 | `{ "accepted": false, "why": "over-limit" }` | The assistant's limits for unasked background work are reached. `retry-after` is an hour. The delivery is not remembered, so sending it again later works. |

The 200 answers are on purpose not errors: a sender that retries on failure should not retry these.

## Duplicates

Senders retry: the answer got lost, a timeout was a second too short. Each delivery is remembered by an id for `rememberHours` (a day), in the assistant's database, so a restart does not forget. A repeat is answered with `"why": "duplicate"` and what the first answer was, and wakes nothing.

The id is, in this order:

1. what `idKey` names, if the event has it: a field of the body (`"run.id"`), or a header (`"header:x-github-delivery"`, or just the header's name),
2. the `idempotency-key` header, if the sender sets one,
3. a hash of the hook's name and the exact body.

Ids are stored hashed. Old ones are removed as the assistant ticks.

**On a signed hook, the signed bytes count too.** An id from a header (an `idKey` that names a header, or the `idempotency-key` header) is not covered by the signature, so whoever recorded one signed delivery could send it again and again with a new id each time. On a hook with `secretEnv`, such a delivery is therefore also remembered by a hash of what the signature covers (the timestamp, when `timestampHeader` is set, and the body), and a repeat of either is a duplicate. An `idKey` that is a path into the body needs nothing more: the body is signed. What this costs: two different events with exactly the same body (and the same signed timestamp) within `rememberHours` are one event on a signed hook, even with different delivery ids. Real senders put something that changes in every body (GitHub does). For protection that does not end after `rememberHours`, also set `timestampHeader`: then a recorded request is refused once it is older than `toleranceSeconds`.

**A delivery whose event was dropped is forgotten.** An event that was let in waits for its turn. If the assistant's limit for unasked work is used up by then, the event is dropped before it runs (the activity list says "was not looked at"). Its delivery is then forgotten, so when the sender tries again it is taken as new instead of being told "duplicate". This holds for every event of a held burst too. An event you cancelled yourself stays remembered: you meant it.

The third case has a consequence: with no id, two events with exactly the same body within a day are one event. For a doorbell that always sends `{"event":"ring"}`, give the events an id or a time field, or set `"rememberHours": 0` and accept that a retry counts twice.

Only deliveries that were let in are remembered. One that was turned away (429) is new again when it comes back.

## Bursts

A deploy that fails sends ten events in a minute. With `"coalesceSeconds": 60`, the first event opens a window and is answered `202 {"accepted": true}`. Every event in the next 60 seconds joins it and is answered `200 {"accepted": false, "why": "coalesced"}`. When the window has passed, the assistant gets one event that says how many arrived and lists them oldest first. One triage call and at most one turn, where there would have been ten.

Events that are waiting are kept in the database. After a restart they are delivered when their window has passed, not lost. If the assistant's limits for unasked work are reached at that moment, they stay and are offered again later (after 5 minutes, then 10, 20, 40, then hourly).

The window is checked when the assistant ticks, every 15 seconds, so delivery comes up to that much after the window ends. At most 100 events are kept per window (`coalesceMax`; the oldest are dropped and counted), and the first 60 are listed (`coalesceShown`). The whole delivery fits in 18,000 characters, its headings and separators included, and each listed event gets an equal share of what is left. When that share would be under 300 characters, fewer events are listed (oldest first) and the last line says how many are not shown, so nothing is cut off the end without a word. The 18,000 is not a setting: it is about what one event may carry to the model at all. An event alone in its window is delivered as itself.

Without `coalesceSeconds`, each accepted event is delivered at once, as its own piece of work in the hook's lane.

## What the model is told

When an event is accepted, the model gets the words in `prompts/hook.md`, or `prompts/hook-trusted.md` for a hook marked `trusted`. Both are prompt files like any other: put your own copy in your home's `prompts/` folder, or in a preset's, and it is used instead. A hook can name a file of its own with `"prompt": "doorbell.md"`, so one hook can be handled quite differently from the rest. A named file that is missing falls back to the standard one, so an event is never lost to a typo.

A prompt file can use these values: `{{hook}}` (the hook's name), `{{note}}` (your note, or a line saying there is none), `{{event}}` (what the model is shown of the event), `{{taste}}` (your latest answers to the assistant's ideas, so an event is not turned into an idea you already said no to), and every value all prompt files have (`{{owner}}`, `{{name}}`, `{{timezone}}` and the rest).

Whether the turn distrusts what it reads is decided by `trusted`, never by the prompt file: a file that calls the event your own words does not make it so.

## What `/hooks` says

Every line `/hooks` and `/hooks test` answer in a chat is a sentence registered under `hooks.<key>`, so your home's `words.json` (or a preset's) can reword it: `{ "hooks.none": "No hooks yet." }`. [words.md](words.md) lists every key. The problems it lists name settings and stay as written.

## Other code that answers a hook

A part can take the events of some hooks for itself, so they never wake the model. `registerHookHandler(prefix, handler)` in `src/parts/hooks.ts` (or `use('hooks.registerHandler')` from an extension) is asked first, after the hook's token or signature let the request in, for every hook whose name starts with `prefix`. The longest prefix wins. The handler gets `{ assistant, name, headers, owner, read(maxBytes), ctx }` and what it returns is the answer's body; filters, duplicates, the rate limit and the wake are its own business then. `owner` is true when the request came with the dashboard key instead of the hook's own proof. The household's handoff door ([household.md](household.md)) is built this way, for hooks named `handoff-<sender>`.

If the part that registered a handler is not loaded, its events are ordinary hook events again. Give such a hook a `match` rule nothing passes when that must not happen, as the handoff hooks do.

## Trying and watching

| Where | What |
|---|---|
| `assistant hooks` | Every hook: how it is opened, counts, the last event, problems. `--json` for a script. |
| `assistant hooks test <name> <file>` | What would happen to the event in the file (`-` reads a pipe). `--header x-github-event=push` adds a header the filters look at. Nothing is woken, counted or remembered. |
| `assistant hooks token <name>` | Prints a new random token (to standard output, alone) and the steps to put it in place. Stores nothing. |
| `/hooks` in a chat | The same list. `/hooks test <name> <json>` tries an event. |
| `GET /api/hooks` | `{ hooks: [{ name, named, enabled, token, signed, tokenEnv, secretEnv, match, ignore, coalesceSeconds, perMinute, lane, trusted, note, lastAt, accepted, filtered, duplicates, refused, held, problems }] }`. `token` and `signed` say whether there is one, never what it is. `tokenEnv` and `secretEnv` are the variables' names. |
| `POST /api/hooks/<name>/test` | Send exactly what the sender would send (the same body, the same headers), with the dashboard key. Answers `{ accepted, outcome, rule, why, text, idFrom, ... }`: `outcome` is `accepted`, `filtered` or `duplicate`, `rule` is the filter that dropped it, `text` is what the model would be shown. |

The counts: `accepted` are events let in (delivered, or held to be delivered together), `filtered` were dropped by a filter, `duplicates` were repeats, `refused` were turned away (no proof, switched off, over a limit). `lastAt` is the last event from a sender that was let in. Counts are written when the assistant ticks.

## Messages from you: the same protection

`POST /api/message` takes an `idempotency-key` header, or `clientId` in the body. A repeat within 24 hours gets the first result back (with the header `idempotent-replayed: true`) and is not put in the queue again, so a client that retries after a lost answer does not make the assistant answer twice. Two requests with the same key at the same moment are one message. It uses the same table as the hooks.

## What it costs

- An event that is **refused, filtered or a duplicate** costs nothing: no model is called, and nothing is written but a count.
- An **accepted** event costs one triage call, if `triage.profile` names a (cheap) profile, and a full turn only if triage does not say it needs nothing. Without a triage profile every accepted event is a full turn.
- A **burst** held with `coalesceSeconds` costs that once, not once per event.
- `text` keeps the prompt small. The whole body of a large webhook, sent to a model for every event, is the easiest way to spend money on nothing.
- Accepted events count toward the assistant's limits for unasked background work. When those are reached, events are answered `over-limit` and nothing is spent.

So the order of work for a new hook: write `match` first, check it with `hooks test`, then `text`, then a `note` that says what you want to hear about.

## Limits

- **Nothing slows down guessing but the token's length.** Refused requests are counted, not rate-limited. A token from `hooks token` is 256 random bits; a short one you made up is listed as a problem.
- **Signing layouts.** The signature is over the body, or over `<timestamp>.<body>` when `timestampHeader` is set. Services that sign something else (Slack's `v0:<timestamp>:<body>`, Stripe's combined header, base64 signatures) are not understood. They need a small relay, or an extension that registers its own route.
- **With a token and no secret, a timestamp is only a freshness check.** Whoever has the request has the token.
- **JSON only.** Form-encoded payloads are not parsed. A key with a dot in its name cannot be addressed by a path.
- **Identical bodies are one delivery** unless there is an id. See "Duplicates".
- **Regular expressions run on what the sender wrote.** Only the first 10,000 characters of a value are tested, but a badly written pattern can still be slow. Keep them simple.
- **A token is read when the assistant starts** (from `private/env`). After `keys set`, restart.
- **Events refused as `over-limit` are not kept.** A sender that does not retry loses them. Events already held in a burst are kept. The same goes for an event that was let in and then dropped because the limit ran out before its turn: its delivery is forgotten so a retry works, but a sender that does not retry loses it.
- **Without `timestampHeader`, replay protection lasts `rememberHours`.** A recorded signed delivery is a duplicate for a day; after that it would be taken again. With a signed timestamp it is refused once it is older than `toleranceSeconds`.
- **Counts can lose a few seconds** if the assistant is killed between ticks. Deliveries, held events and the rate limit are written at once and do not.
- **No TLS, no per-address limits.** Put a proxy or a tunnel in front for both.
- **`trusted` means trusted.** Everything that arrives on such a hook is treated as your words. Anyone who can make the sender say something can then give instructions.
- **Not tried against the real services.** The tests sign and send requests the way GitHub documents it, against a real server on this machine. No request from GitHub itself has been received during development.

## Where the code is

| File | What is in it |
|---|---|
| `src/parts/hooks.ts` | Everything above: settings, the check of a hook's token and signature, filters, duplicates, bursts, the rate limit, the routes, `/hooks`, `hooks`. |
| `src/server.ts` | The door. Every route needs the dashboard key; the one exception, `POST /hook/<name>`, is a single branch there that asks the hooks part. |
| `prompts/hook.md`, `prompts/hook-trusted.md` | What the model is told about an event. The `hook` wake that fills them in is at the end of `src/parts/hooks.ts`. |
| `test/hooks.test.ts` | Each rule on this page, against a real server with a scripted model. |

To add a setting: add it to `HookSchema` and `DEFAULTS` in `src/parts/hooks.ts` and use it in `admit()` (who gets in) or `takeIn()` (what happens to an event). To change what the model is told, edit the prompt files. Removing `src/parts/hooks.ts` removes hooks altogether; `src/routes.ts` imports one helper from it (the table that makes `POST /api/message` idempotent), which then has to go too.
