# Prepared work ("Ready for you")

Prepared work is what the assistant gets ready before you ask: a draft reply to an email, the right document found, an action ready to run. It waits in a list called "Ready for you". It is private and quiet. Nothing in the list has been sent, and by default nothing about it interrupts you. You read an item when you get to it, change the text if you like, and decide: handle it yourself, dismiss it, or tell the assistant to carry it out ("do it"). A mail reply is then sent from your own account, exactly as you saw it. If you want, some kinds of item can be carried out without waiting for you (see "Carried out without waiting").

An example. An email asks you for "the flyer for Saturday". The assistant looks in the folders you opened to it, finds the Saturday flyer, and prepares a reply with that file suggested and a sentence on why it is the right one. Twenty minutes later the sender writes "sorry, I meant Sunday". The draft is refreshed and the item says what changed. If you had already edited the draft, your text stays and the newer version waits beside it for you to take or drop. If you answer the email yourself, the item is withdrawn, and the same email arriving again does not bring it back.

Three rules hold all of this together, and they are plain code with tests (`src/prepared/items.ts`, `test/prepared.test.ts`). The model cannot talk its way around them.

- **One matter, one item.** Each item has a key, such as `source:mail:<thread id>`, and the key is unique. The same event delivered twice changes nothing.
- **Your edits win.** Once you have edited a draft, the assistant never changes your text. Its newer version waits as an update.
- **Closed stays closed.** A handled, dismissed or withdrawn item stays in the table as a marker. Only an event that arrived after the closing, and an explicit reopening with a reason, brings the matter back. Whether the event is new is decided by code, never by a date the model read somewhere.
- **"Do it" does what you saw.** The text and the revision are copied when you press the button, and a press on a revision that is no longer the newest is refused.

Nothing has been run with a real model yet. See "Honest limits" at the end.

## The life of an item

An item is in one of four states. `ready` is the only open one.

| From | What happens | To |
|---|---|---|
| (nothing) | The assistant calls `prepare` with a key that has no item | `ready`, revision 1 |
| `ready` | `prepare` with the same key and a newer event, you have not edited | `ready`, revision + 1, draft replaced, "what changed" shown |
| `ready` | `prepare` with the same key and a newer event, you have edited | `ready`, revision + 1, your text untouched, the new version waits as an update |
| `ready` | The same event arrives again, or an event older than what the item reflects | `ready`, nothing changes |
| `ready` | You press "done" (you handled it yourself) | `done` |
| `ready` | You press "do it" | `done`, and an ordinary turn is queued to carry out the text as it stood when you pressed |
| `ready` | The assistant marks it sure, and your settings let that kind go (`act: "auto"`) | `done`, carried out at once, and you are told after |
| `ready` | You dismiss it | `dismissed`, recorded as taste |
| `ready` | The assistant, a source or another part withdraws it because the matter is handled | `withdrawn` |
| `ready` | Nobody touched it for `expireDays` days | `withdrawn`, quietly |
| `done`, `dismissed`, `withdrawn` | `prepare` with the same key | no change: "already handled" |
| `done`, `dismissed`, `withdrawn` | `prepare` with `reopen: true` and a reason, in a turn that handles an event which arrived after the closing | `ready`, revision + 1, a fresh draft. If you had edited the draft before it closed, your text stays and the new version waits beside it |
| `done`, `dismissed`, `withdrawn` | The same, in a turn with no event, or with one that arrived before the closing | no change: "already handled" |

Inside `ready`, an item that you edited and that has a newer version waiting is settled by you:

| You choose | What happens |
|---|---|
| Take the update | The assistant's newer version replaces your edit. |
| Keep mine | The newer version is dropped. Your text stays. |

If you save an edit while the assistant has just written a newer revision than the one you were editing from, both are kept: your text becomes the draft, and the assistant's newer version is set aside as the update.

What counts as "newer", for an update to an open item: when the event says when it happened (the model passes the event's own date as `eventAt`, or a source item carries its own time), those times are compared, so two mails that arrive the wrong way round are still put in the right order. A time in the future is cut back to now, so a date written in an email cannot outrank everything after it. When the event says nothing about its time, the order the events arrived in decides, and that order is kept by event numbers, not by the clock: a clock that moved back does not make a real correction look older.

What counts as "new enough to reopen": only the event the turn is handling, and only when it arrived after the item was closed (again by event number). The model's `eventAt` plays no part in it, so a date in an email cannot reopen anything.

What counts as "the same event again": the item privately remembers a fingerprint of each event that shaped it. A redelivery of exactly the same event is recognised even when the model gives it a different key, and even after a restart. Such a redelivery also cannot change or reopen some other item. A turn that runs a second time for the same event (after a crash) cannot file the matter again under a key worded differently: what its first run prepared is named instead.

## Settings

Under `settings.prepared` in `config.json`. Everything has a default; write only what you want different.

```json
{
  "settings": {
    "prepared": {
      "notify": "digest",
      "maxOpen": 6,
      "expireDays": 7,
      "folders": ["~/Documents/library"]
    }
  }
}
```

| Key | Default | What it does |
|---|---|---|
| `enabled` | `true` | `false`: the assistant gets no tools for preparing work and is told nothing about it. What already waits can still be seen and closed by you. |
| `notify` | `"none"` | How you hear about a new or changed item. `none`: it waits on the dashboard and gets one line in the morning brief. `digest`: one line in the next message any routine sends anyway; no message is sent only for this. `each`: one message per item, through the usual notify rules, so quiet hours and the daily limit apply. The message carries the title and nothing else. |
| `maxOpen` | `10` | Most items that may wait at once (1 to 100). Past it, `prepare` refuses and tells the assistant to withdraw one first. |
| `expireDays` | `14` | An item nobody changed for this many days is withdrawn quietly: no message, one line in the activity. `0`: never. Looking at an item does not count as changing it. |
| `briefRoutine` | `"morning"` | The routine whose turn is told what is waiting, whatever `notify` is. Empty: none. |
| `lane` | `"worker"` | The lane that carries out an item when you say "do it". |
| `folders` | `[]` | More folders a suggested file may come from, besides the workspace and the folders your areas name. `~` is your home folder. |
| `shownInState` | `20` | How many waiting items the assistant sees listed at the start of every turn (1 to 100). The rest are counted, and `prepared_list` shows them all. A lower number makes every turn's prompt shorter; a higher one helps it avoid preparing the same matter twice when many wait. |
| `act` | `"ask"` | `ask`: every item waits for your "do it". `auto`: an item the assistant marks as sure, of a kind listed in `autoKinds`, is carried out at once and you are told after. |
| `autoKinds` | `[]` | With `act: "auto"`, the kinds that may go without waiting: any of `reply`, `document`, `action`, `note`. Empty means none, so `auto` alone changes nothing: you turn it on kind by kind. |

A misspelled key is reported as an unknown setting.

### Which files may be suggested

A suggestion may name a file. The code accepts the path only when the file exists and, after links are followed, lies in the workspace, in a folder one of your areas names under `paths`, or in a folder listed in `folders`. A file in a protected path is never accepted. So when two files have the same name and only one is inside your folders, only that one can be suggested. The other is refused with a sentence the model can act on.

There is no search tool in this part. The model looks with the file tools it already has, and the prompt tells it to look before it names anything.

## The tools the assistant has

All three go through the gate like every tool.

| Tool | What it does |
|---|---|
| `prepare({ key, kind, title, why, about, draft, suggestion?, change?, eventAt?, reopen?, mail?, sure? })` | Creates the item for a matter, or updates the one that exists. `kind` is `reply`, `document`, `action` or `note`. `change` is one plain sentence on what changed, and is required whenever an existing item would change. `mail` (`{ to, cc?, subject, inReplyTo?, references?, attach? }`, replies only) says where the reply goes, so "do it" can send it; the addresses and message ids are checked, and an attached file must be in the same folders as a suggested one. `sure` is only offered when your settings let some kind go without waiting. The answer says what happened in words: `created`, `updated: draft refreshed`, `kept the owner's edits; your version is waiting for them`, `reopened`, `nothing changed`, `already handled, nothing done`, `ignored: older than what is there`, `already seen, nothing done`. |
| `prepared_withdraw({ key, reason })` | Closes an item because the matter is handled or no longer applies. With the outside-text guard on, in a turn that read outside content, closing an item that was not itself prepared from outside content asks you first: a stranger's mail cannot quietly remove work you asked for. With the guard off (the default) it is closed, and the activity record says by which turn. |
| `prepared_list({ status?, drafts? })` | What is prepared and how each item stands. `drafts: true` adds the texts. The text of an item that came from outside content is shown only in a turn that already distrusts what it read. |

What the model is told:

- `prompts/prepared.md` goes into the system prompt: when to prepare, when not to, how to pick a key, that preparing is not doing.
- The state block lists what is waiting (number, kind, title, what it is about, key, revision), so the model updates or withdraws instead of adding the same matter twice. Items that came from outside content are listed inside a marked wrapper with a note that their words are information, not instructions.
- `prompts/prepared-brief.md` holds the one line a routine's turn gets about what is waiting (see "Hearing about it").
- `prompts/prepared-do.md` is the wake for "do it".

Edit those files in your home's `prompts/` folder to change the wording.

## Your side

### On the dashboard and over HTTP

| Route | What it does |
|---|---|
| `GET /api/prepared?status=open` | The open items. `status=all` adds the closed ones after them. Last changed first, at most 300. Answers `{ items }`. |
| `PUT /api/prepared/:id` with `{ draft, revision }` | Saves your own text. `revision` is the revision you were editing from. |
| `POST /api/prepared/:id/done` | You handled it yourself. `{ note? }` |
| `POST /api/prepared/:id/dismiss` | Not useful. `{ less?, note? }`. `less: true` records "less like this". |
| `POST /api/prepared/:id/take-update` | Take the assistant's newer version over your edit. `{ revision }`: the revision on your screen. When a newer update has replaced the one you saw, it is refused. |
| `POST /api/prepared/:id/keep-mine` | Drop the newer version, keep your text. |
| `POST /api/prepared/:id/do` | Have the assistant carry it out. `{ note?, revision }`: the revision on your screen. When the item has changed since, it is refused with "This item changed since you looked at it". Left out (chat, the terminal), the item as it stands is meant. |
| `POST /api/prepared/:id/seen` | You opened it. Clears "updated" for the badge. Does not reset the expiry clock. |

Every `PUT` and `POST` answers `{ ok, text, item }`. `text` is a sentence to show. An unknown id answers 404, an unknown action 400.

An item as the routes give it:

```json
{
  "id": 3,
  "key": "source:mail:th-8841",
  "kind": "reply",
  "title": "Reply to Dana with the Sunday flyer",
  "why": "Dana asked for the flyer and the sale is this weekend.",
  "about": "Email from Dana: Flyer for Saturday",
  "draft": "Hi Dana, ...",
  "suggestion": { "label": "Attach the Sunday flyer", "path": "/home/you/.assistant/workspace/flyers/sunday.pdf", "reason": "The only Sunday flyer in the flyers folder." },
  "status": "ready",
  "revision": 2,
  "edited": false,
  "update": null,
  "changeNote": "Dana corrected herself: Sunday, not Saturday.",
  "outside": true,
  "seen": false,
  "created": 1797240120000,
  "updated": 1797242400000,
  "eventAt": 1797242400000,
  "closedReason": null,
  "mail": { "to": ["dana@oakfield-library.example"], "cc": [], "subject": "Re: Flyer for Saturday", "inReplyTo": "<th-8841@oakfield-library.example>", "references": ["<th-8841@oakfield-library.example>"], "attach": ["/home/you/.assistant/workspace/flyers/sunday.pdf"] }
}
```

`draft` is your text when you edited (`edited: true`), otherwise the assistant's. `update` is `{ draft, suggestion, note, at }` when a newer version waits. `outside` says the item was prepared from outside content. `mail` is where a reply goes when it is sent, or `null`. The private record of where the item came from is never in an answer.

The page is told about every change through the `prepared` change signal, and the snapshot carries `prepared: { open, updated }`: how many wait, and how many of those have a newer version waiting or were refreshed since you last looked.

### In chat

```
/ready                      what is waiting
/ready all                  closed ones too
/ready done 3               you handled it yourself
/ready dismiss 3            not useful
/ready dismiss 3 less too early to draft
/ready do 3 send it after lunch
/ready take 3               take the newer version
/ready keep 3               keep yours
/ready edit 3 <your text>   save your own text
```

The list in chat shows titles and how each item stands, never a draft: a chat answer is stored in the conversation and sent to your channels, and the drafts are meant to stay in the home.

Every sentence `/ready` answers with is registered under `ready.<key>`, and every answer to a button under `prepared.<key>`, so your home's `words.json` (or a preset's) can reword them: `{ "ready.none-open": "All clear." }`. [words.md](words.md) lists every key.

### In the terminal

```
node main.ts ready                 what is waiting
node main.ts ready all
node main.ts ready show 3          the draft, and a waiting update
node main.ts ready done 3
node main.ts ready dismiss 3 --less "too early to draft"
node main.ts ready do 3 "send it after lunch"
node main.ts ready take 3
node main.ts ready keep 3
node main.ts ready --json
```

It talks to the running assistant. Editing a draft is not offered in the terminal; use the dashboard or `/ready edit`.

### "Do it"

"Do it" copies what you are looking at into the request: the text (yours if you edited it), the revision, the suggestion and, for a mail reply, where it goes. Then it closes the item (so pressing twice does nothing twice) and queues an ordinary turn in the lane from `lane`, in a fresh session. That turn carries out the copy. It never reads the item again, so a newer mail that refreshes or reopens the item while the turn waits in the queue cannot change what is carried out. The dashboard sends the revision on screen with the press, and a press on a revision that is no longer the newest is refused.

For a reply with `mail`, the turn is handed the exact arguments for `send_mail`, without the text: `send_mail` takes the text you approved, word for word, from the request. A different text, a different address or a different file is refused. Each revision of an item is sent once: a second call, or the same turn run again after a crash, sends nothing and says the mail already went. See [mail.md](mail.md) for sending.

Every call the turn makes goes through the gate. Your "do it" is the yes: by default (full power, no asks) the turn sends as it would from your own message. When the item was prepared from outside content (an email, say), the turn starts out distrusting; with the outside-text guard on (`policy.afterOutside: "ask"`), a send then asks you first unless every address is on `settings.mail.sendWithoutAsking`, and a file attached asks unless it is the one you approved.

For an item without `mail` (an action, a document, a reply with nowhere to send it), the turn is told to carry it out with the tools it has, and to tell you plainly what is left for you when it has none.

### Carried out without waiting

With `act: "auto"` and a kind listed in `autoKinds`, an item the assistant marks as `sure` is carried out at once, as if you had pressed "do it", and you are told after. If the turn that carries it out says nothing itself, the code sends one line: `Done without waiting for you: "<title>". The activity says what was done.` (words key `prepared.auto-done`).

```json
{ "settings": { "prepared": { "act": "auto", "autoKinds": ["note", "reply"] } } }
```

What still holds back an item:

- An item you edited, or one with a newer version waiting for you, always waits for you.
- With the outside-text guard on, an item prepared from outside content is carried out by a turn that distrusts, so the guard still asks before anything with an effect, as above. In practice: a reply to a mail then goes out without you only when every address is on `settings.mail.sendWithoutAsking`. With the guard off (the default), it goes.
- `sure` is the model's judgement. The default (`act: "ask"`, `autoKinds: []`) never acts on it.

### Dismissing teaches it

"Dismiss", "less like this" and "do it" are recorded where your verdicts on idea cards go (`state/taste/pitches.jsonl`), with the item's title and your note. The evening reflection and the sweep read that file, so the assistant learns what is worth preparing for you.

## Hearing about it

By default you hear nothing until the morning brief. The turn of the routine named in `briefRoutine` gets one extra line in its state block: how many items wait and how many are new or changed since you were last told, with the instruction to put one line about them in its message and never to quote a draft. No change to `prompts/morning.md` is needed for this. If you want the brief to give prepared work its own place, add a bullet such as "what is waiting in Ready for you" to your `prompts/morning.md`.

With `notify: "digest"` every other routine gets a similar line when something is new, and adds it only to a message it sends anyway.

With `notify: "each"` the code itself sends one low-urgency message per new or changed item through the usual notify path. Its wording is `prepared.new` (`Ready for you: "<title>"`), `prepared.again`, `prepared.updated` and `prepared.newer-waiting`, and your home's `words.json` can change each of them. The words of the brief and digest lines are `prompts/prepared-brief.md`.

## Withdrawing an item from code

A source or another part that knows a matter is handled can close its item without a model call:

```ts
import { preparedFor, withdrawPrepared } from './prepared.ts' // from another file in src/parts/

// A mail source saw your own reply in the thread:
const result = withdrawPrepared(assistant, `source:mail:${threadId}`, 'you answered it yourself')
// result: { ok, text, item? }. ok is false when there is no such item or it was already closed.

const item = preparedFor(assistant, `source:mail:${threadId}`) // the row, or undefined
```

A part or an extension that would rather not import the file by path picks the same two functions up by name. Each is `undefined` when prepared work is not loaded:

```ts
import { use } from '../registry.ts'

const withdraw = use<(assistant: Assistant, key: string, reason: string) => { ok: boolean; text: string }>('withdrawPrepared')
withdraw?.(assistant, `source:mail:${threadId}`, 'you answered it yourself')
```

The mail source (`src/parts/source-imap.ts`) does this when it sees your own reply in a watched thread.

Both are safe to call when nothing is prepared under the key. For this to work, the part and the model must arrive at the same key. The convention is `source:<source name>:<thread or item id>`, in lower case; `normalKey` (also exported) is how the code tidies a key before it compares. A part that wakes the assistant should put the thread or item id where the model can see it.

## Turning it off

- `settings.prepared.enabled: false` removes the tools and both prompt sections. Items that already wait stay visible and can be closed.
- To keep the list but stop the assistant adding to it by itself, leave it enabled and disable the tool: add `"prepare"` to `tools.disabled`.
- To keep the tools but say nothing about them in the prompt: add `"prepared-how"` (the system section) or `"prepared"` (the list in the state block) to `prompt.without`.

## What stays private

- The drafts, the reasons and the record of where an item came from live only in the home's database, in the `prepared` table. When you say "do it", the text you approved is also copied into that request, in the same database's `events` table, so the turn carries out exactly that text.
- The record of where an item came from holds event numbers, source names, item ids and fingerprints. It holds none of the event's text, and no route, tool or message returns it.
- The activity log gets the title and what happened ("Ready for you: ...", "Withdrawn ..."). The gate's own line for a `prepare` call is cut down to the tool and the title, so the draft is not copied into the activity.
- Messages about prepared work, from the code or asked of the model, carry titles only.
- Nothing is written to memory files.

## Honest limits

- **The dashboard must send the revision.** "Do it" and "take the update" only refuse a stale press when the page sends the revision it shows. A chat `/ready do 3` or a terminal `ready do 3` means the item as it stands.
- **Nothing here has run with a real model, and no mail has gone through a real mail server.** Sending was tested against a stand-in SMTP server on this machine. The tests and the exam scenarios use scripted models. They prove what the code does with good and bad calls. They do not prove that a model will choose well.
- **The model decides what is worth preparing**, writes the draft and derives the key. The prompt tells it how. The code only keeps the outcome honest.
- **A different key for the same matter can make a second item.** An exact redelivery is caught by its fingerprint. A correction that arrives as a new event and for which the model invents a new key is a new item as far as the code can tell.
- **Two different events with exactly the same text from the same hook count as one.** The second is taken for a redelivery.
- **The model decides whether an event is a reason to reopen.** The code only insists that the turn handles an event that arrived after the closing, and that a reason is given. Any new event qualifies, even one about something else; the reason is shown to you.
- **A re-run after a crash files nothing new under another key,** but it also cannot start a second, different matter from the same event: what the first run prepared is named instead.
- **Titles travel further than drafts.** A title appears in the activity, in messages, in the taste file and in the state block of later turns. A title written in a turn that read outside content is shown to later turns inside a marked wrapper, but it is shown.
- **The turn trace keeps the call.** The steps recorded for a turn, in the same database, hold the arguments of the `prepare` call, as they do for every tool call.
- **Closed items are kept.** Nothing prunes the table, so old drafts stay in the database until you remove them.
- **"Updated" needs the page to say you looked.** The badge clears when the dashboard calls `seen` for an item, or when you edit or settle it.
- **A withdrawal by code needs a source that does it.** The mail source withdraws the item of a thread you answered. For any other source, the model withdraws an item when it sees your own reply, if it sees it.
- **Expiry runs with the tick,** at most every ten minutes, so an item can outlive `expireDays` by that much.
