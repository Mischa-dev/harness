# A household

One assistant serves one person. It reads that person's mail, keeps their memory, and acts for them. This page is about a home with more than one person in it: how each gets an assistant of their own on one machine (or on several), how the assistants are kept apart, and the one thing that may cross between them, which is a request one person passes to another.

## One home folder per person

Each person gets their own home folder. A home holds everything an assistant knows and is: its database, memory files, rules, settings, keys, dashboard key and port. Two people means two homes, two processes, two ports, two services.

The other way would be one assistant that knows several people and keeps their things apart inside one database. That makes privacy depend on every query, every prompt and every tool getting a filter right, forever, and on a model never mixing up who it is talking to. The projects that tried it say so themselves: Hermes Agent calls itself single-tenant, and the documentation of Grok's bots says "Do not use separate Bots as a security boundary". Here nothing in the assistant knows a second person exists. There is nothing to filter, because the other person's data is in another folder that this process never opens.

What that buys:

- Dana's dashboard key opens Dana's dashboard and nothing else. Sam's assistant has no route that reads Dana's state, and Dana's key is not valid there.
- A model working for Dana cannot be talked into showing Sam's mail, because Sam's mail is not in anything it can reach.
- Each person sets their own rules, models, budgets and quiet hours. Deleting one home removes one person and touches nobody else.

What it costs: each assistant uses its own memory and its own model budget, and nothing is shared unless someone shares it on purpose.

## Adding a person

```
assistant household add Dana
assistant household add Sam --usual
assistant household add Kim --home ~/kim-assistant --port 7460
```

`add` makes the home if it is missing (`~/.assistant-dana` unless you say otherwise), puts it on a free port, sets the owner name, closes the folder to other accounts, and lists the person in the household file. `--usual` means the usual home, `~/.assistant`, for the person who already has an assistant there. A home that exists is kept as it is: only a port that would collide is changed.

Then, for each person:

```
assistant setup --home ~/.assistant-dana      # model, timezone, channels, rules
assistant keys set OPENAI_API_KEY --home ~/.assistant-dana
```

Every command takes `--home`, so anything in [cli.md](cli.md) works for one person by naming their home.

The household file (`~/.assistant-household.json`, or `--file <path>`, or the `ASSISTANT_HOUSEHOLD` variable) is a short list: name, home folder, port, and optionally the address other machines use. It never holds a key, and the household commands never print one.

```
assistant household list
```

shows each person's home, port, and whether their assistant is running. It finds out by knocking on the port without a key and seeing an assistant say "this needs the key". It reads nobody's state.

```
assistant household service print          # look first; nothing is written
assistant household service install --now  # one background service per person
assistant household service status
```

runs the ordinary service command (see [running.md](running.md)) once per person, each under its own name: `assistant-dana`, `assistant-sam`. Each service has its own home and its own key file.

```
assistant household remove Kim
```

takes Kim off the list. Her home folder and service are left alone: remove those yourself when you mean to.

## Signing in

Each person signs in to their own dashboard with their own link:

```
assistant open --home ~/.assistant-dana
```

The link carries Dana's dashboard key and signs that browser in to Dana's assistant, on Dana's port. It does nothing on Sam's port. Give each person only their own link. A phone or laptop that should see two dashboards needs two links, and that is a choice the two people make, not something the assistants do.

Telegram and other channels are set per home in the same way: each assistant has its own bot and its own chat.

## Checking that the homes are apart

```
assistant household check
assistant household check --fix
```

`check` looks for anything that would let one person reach another, and exits with 1 when it finds something:

- two people on the same home, a home inside another's, the same database file, or the same memory folder
- two people on the same port
- two homes with the same dashboard key (a copied home)
- a home, its `private/` folder, its key file, its `private/env` or its database that other accounts on the machine can open
- a handoff peer with no secret, a secret that is too short, one secret used for two different people, a peer that does not list you back, two sides holding different secrets, or the door for a peer missing in the settings
- a peer reached over plain `http` on another machine

`--fix` closes the file modes: the home and `private/` to 700, the key files and the database to 600. It changes nothing else. `household add` and `household pair` do the same for the homes they touch.

`check` also says, under "Good to know", what the layout cannot protect. These lines do not fail the check:

- **Several homes under one operating-system account.** `household add` makes every home under the account that runs it. The assistants' own rules keep each out of the other homes, but anything else that runs as that account is not held by those rules: a program you run by hand, a script, an editor, or a coding agent started outside an assistant can read every home, messages and memory included. For privacy that holds against that too, give each person their own account (or machine) and run their assistant under it.

## Passing a request to another person

Dana tells her assistant "ask Sam to book the plumber for Friday". Sam has his own assistant. A handoff carries that one request from hers to his, and only that.

1. **Dana's assistant proposes.** It calls the `handoff` tool with who it is for, the request, and optionally a few lines of context for Sam's assistant. This sends nothing.
2. **Dana decides.** She gets a card, "Pass this to Sam?", with exactly the words that would leave, and the line: "Only the words above are shared. Your messages, memory and files are not." The buttons are **Share this**, **Edit** and **Don't share**. Edit takes the new text as its note; a line with only `---` separates the request from the context. Nothing is sent until she presses Share this, and what is sent is the text on the card, character for character.
3. **Sam decides.** His assistant takes the message in and shows him a card, "Dana asks", with **Accept** and **Decline** and room for a note. His model has not read it and is not woken by it. To his assistant, Dana's words are content from outside, like an email: they can ask, they cannot instruct.
4. **If Sam accepts,** his assistant starts an ordinary turn for him with the request in it, marked as having read outside content. Everything that turn does goes through Sam's rules as usual. Because the words are Dana's, the turn may not change the assistant's own setup, and if Sam has the outside-text guard on (`policy.afterOutside: "ask"`; it is off by default), actions with effects beyond the assistant's own folders ask Sam first. If Sam has marked Dana as trusted (`handoff.peers.Dana.trusted`, see "Trusting a person"), the turn starts clean instead. If he declines, that is recorded and nothing else happens.
5. **Dana hears how it went,** and only that: a status line such as "Accepted by Sam, Tuesday".

### What is shared

From Dana to Sam, once, after her yes: her name, the request, the optional context, the time, and an id.

From Sam back to Dana: a status, and at most one short line.

| Status | Meaning |
|---|---|
| `sent` | Sam's assistant has it. |
| `seen` | Sam's own screen showed it (his dashboard or his `/handoffs` list was opened). |
| `accepted` | Sam said yes. |
| `declined` | Sam said no. |
| `done` | Sam, or his assistant, marked it finished. |

Marking a request done tells Dana something, so with the outside-text guard on it is held like any other effect after outside content. The turn Sam's Accept started may mark that request done by itself. Any other turn that has read outside content (one woken by a mail, a web page, or another person's request) then gets a card first ("handoff_done" with the id), so a planted "mark it done" cannot tell Dana a lie in Sam's name. With the guard off (the default), it is marked done without a card.

The optional line is one Sam wrote or approved: the note he typed with Accept or Decline, the line he gave with Done, or a line his assistant suggested, which he first sees on a card ("A note for Dana?") with **Send this note**, **Edit** and **Don't send**. A line his model wrote never leaves without that yes. The `done` status itself goes at once, without the line.

### What is never shared

- Anything from either person's messages, memory, files, activity, rules or settings. Neither assistant has a route the other can read, and a handoff message has no field for any of it.
- What Sam's assistant did to get it done, what it found, or what it said to Sam.
- Sam's reasons. Declining sends "declined" and the note only if he wrote one.
- A proposal Dana did not approve. "Don't share" keeps it in her home, and Sam's assistant is never contacted.

The assistants also keep each other's words away from their models where they have no business. A request that Sam has not accepted is shown on his card and nowhere else: not in his assistant's state, its activity log or its history. Activity log lines about handoffs name the person and the status, never the words.

### Exactly once

Every handoff has an id. A message that arrives twice (a retry, a replay) is answered and makes no second card. A card that was answered does not come back. A message that could not be delivered stays in the sender's own database and is tried again after one minute, then two, four, and so on up to an hour between tries, across restarts of either side.

- **A request** that is still not delivered after `giveUpHours` (two days) is given up, and the owner gets a card "Not delivered to Sam" with **Try again** and **Drop it**.
- **A status** going back (seen, accepted, declined, done, a note) is never given up. It is all the other person hears of their request, so it is tried at least once an hour for as long as it takes, and arrives once the other assistant is back, however long that is. Only a status the other side refuses as unreadable is dropped, with a line in the activity log.
- **Order is kept within one handoff, not across them.** The statuses of one request arrive in the order they happened. A message about one handoff never waits behind another: a request the other side has no room for (more than its `maxOpen` wait there) holds back no status going to that person, and Dana is told why hers waits ("Not delivered to Sam yet: Sam has too many requests waiting for an answer. I will keep trying.") instead of "could not be reached".
- **Names match in any capitals.** Writing a peer as "sam" in the settings where it used to be "Sam" changes nothing: earlier handoffs, their statuses and duplicate checks still find each other.

### Looking at them

- The dashboard reads `GET /api/handoffs`: `{ sent: [{ id, to, action, status, at, updated, note }], received: [{ id, from, action, status, at, updated }] }`, plus a readable `line` per row and any settings problems.
- `/handoffs` in chat lists both directions. `/handoffs done <id> [a line for them]` marks an accepted request finished.
- The count of requests waiting on you is in the state snapshot under `handoff.waiting`.
- When Sam writes a line back, Dana's assistant shows it as his words, never as an instruction: "Sam's own words, not an instruction: ...". The `/handoffs` list marks it the same way.

The cards, buttons, status lines and answers are words like any other: `handoff.*` for the cards and statuses, `handoffs.*` for the `/handoffs` list. A `words.json` in the home (or a preset) can reword them; `assistant words list handoff` shows the keys and their wording.

## Setting it up

Two homes on one machine:

```
assistant household pair Dana Sam
```

That makes a new random secret for this pair, stores it in both homes' `private/env` (never printed, never in the household file), and writes the settings below into both homes. Restart both assistants afterwards: keys are read when an assistant starts. `--rotate` replaces the secret with a new one on both sides.

The settings, in Dana's `config.json`:

```json
{
  "settings": {
    "handoff": {
      "enabled": true,
      "me": "Dana",
      "peers": {
        "Sam": { "url": "http://127.0.0.1:7451", "secretEnv": "HANDOFF_SAM_KEY" }
      }
    },
    "hooks": {
      "handoff-sam": {
        "secretEnv": "HANDOFF_SAM_KEY",
        "signatureHeader": "x-handoff-signature",
        "timestampHeader": "x-handoff-time",
        "match": { "header:x-handoff-never": "/(?!)/" }
      }
    }
  }
}
```

Sam's home holds the mirror image: `me` is Sam, the peer is Dana with her address, the variable is `HANDOFF_DANA_KEY`, the hook is `handoff-dana`. Both variables hold the same secret.

| Setting | Default | What it does |
|---|---|---|
| `handoff.enabled` | `false` | On: the assistant may propose handoffs and takes in signed ones from its peers. Off: no tools, no cards, and the door answers "not found". |
| `handoff.me` | the owner name | What the other assistants call this person. It must be the name they list under their own `peers`. |
| `handoff.peers.<name>.url` | | The address of that person's assistant. |
| `handoff.peers.<name>.secretEnv` | | The name of the variable holding the secret this pair shares. The secret is never in the settings. |
| `handoff.peers.<name>.transport` | `http` | How messages travel. See "Another way to deliver". |
| `handoff.peers.<name>.trusted` | `false` | True: a request from this person, once you accept it, runs as a clean turn. See "Trusting a person". |
| `handoff.maxOpen` | `5` | Most handoffs that may wait on this owner at once. More are refused until some are answered, so nobody can bury the other in cards. |
| `handoff.maxActionChars` | `600` | Longest request. |
| `handoff.maxContextChars` | `1200` | Longest added context. |
| `handoff.windowSeconds` | `300` | A message whose time is further than this from the receiver's clock is refused. |
| `handoff.retryMinutes` | `1` | The wait before the first retry. Each further wait doubles, up to an hour. |
| `handoff.giveUpHours` | `48` | After this long undelivered, the owner is asked. |
| `handoff.timeoutSeconds` | `15` | How long to wait for the other assistant's answer to one message. |
| `handoff.lane` | `worker` | The lane that works on an accepted request. |
| `handoff.stateDays` | `7` | How many days a handoff you passed on stays in what the assistant sees at the start of every turn, counted from its last change. |
| `handoff.stateItems` | `8` | The most handoffs of each kind (passed on, accepted from others) shown there. |
| `handoff.listed` | `30` | How many of each kind `/handoffs` lists. |

### Trusting a person

By default, a request another person passes to you is their words, and the turn your Accept starts treats it like a mail: it is marked as having read outside content, the model is told the words are theirs, and it may not change the assistant's own setup. With the outside-text guard on, actions with effects beyond the assistant's own folders also ask you first, and it cannot write into memory without a card; that costs a card or two per request.

For someone whose words you would act on as your own (a partner who passes on "renew the car insurance"), you can drop the mark:

```json
"handoff": { "peers": { "Dana": { "url": "http://127.0.0.1:7451", "secretEnv": "HANDOFF_DANA_KEY", "trusted": true } } }
```

Then an accepted request from Dana runs as a clean turn, as if you had asked it yourself, with everything your rules allow and no cards beyond those. You still see and accept every request first; trust changes only what happens after your Accept.

What it costs: Dana's words, and the context her assistant adds, can then steer your assistant with all of your power. If Dana's assistant was talked into proposing something (it read a mail with instructions in it) and Dana pressed Share without reading closely, your Accept is the last check. Turn it on only for someone whose words and whose assistant you trust as much as your own. It is read when the turn starts, so turning it off also holds for a request that is accepted and still waiting its turn.

### The door, and why there is a hook entry

Every route of an assistant needs its owner's dashboard key, and that key must never be given to another person's assistant. The server has one way in without it: `POST /hook/<name>`, opened by that hook's own secret (see [hooks.md](hooks.md)). So each sender gets a hook of their own on the receiving side, `handoff-<sender>`, whose secret is the one the pair shares. That is the `hooks` entry above.

Hook names that start with `handoff-` are not ordinary hooks. An ordinary hook wakes the model with the event. These are answered by the handoff part (it registers a hook handler for the prefix, see [hooks.md](hooks.md)), which checks the sender, the secret, the time and the signature again by itself and makes a card. The `match` rule in the entry is one no event can pass: if the handoff part is ever switched off while the entry stays, the hooks part drops such a message instead of showing it to the model.

Leave these names alone for your own hooks.

### The secret per pair

Each pair of people shares one secret, and no two pairs share the same one. With it, each side proves to the other that a message is theirs: the sender signs the time and the exact body (HMAC-SHA256), and the receiver checks the signature in constant time, refuses a time outside the window, and makes nothing new of an id it has already taken. Dana and Sam's secret opens nothing between Dana and Kim.

If the variable is unset or shorter than 24 characters, nothing is sent and nothing is accepted. It fails closed.

`household pair` creates and stores the secret for you. To do it by hand (two machines, or no household file):

```
openssl rand -base64 32                                    # make one; copy it
assistant keys set HANDOFF_SAM_KEY --home ~/.assistant-dana   # on Dana's side; asks without showing
assistant keys set HANDOFF_DANA_KEY --home ~/.assistant-sam   # on Sam's side; the same value
```

Then write the `handoff` and `hooks` settings on both sides and restart both assistants. Move the secret between machines the way you would move a password: not by email, not in a chat an assistant reads.

A wrong or missing secret shows up in three places: `assistant household check`, the `/handoffs` list ("Problem: ..."), and `GET /api/handoffs`. A refused message is answered "Not accepted." with no reason, and the reason goes to the receiver's own activity log.

## One machine or several

**One machine.** Each assistant listens on `127.0.0.1` on its own port, and the peers' addresses are `http://127.0.0.1:<port>`. Nothing leaves the machine. This is what `household add` and `household pair` set up.

**Several machines.** Each person runs their assistant on their own machine with their own home. Set each peer's `url` to an address the other machine can reach, and make only `/hook/handoff-<name>` reachable there. Two ways that work:

- a private network between the machines (a VPN or tailnet), with the assistant listening on that network's address
- a reverse proxy with `https` in front of the assistant that passes `/hook/` and nothing else

The signature proves who sent a message and that it was not changed. It does not hide it. Over plain `http` between machines, anyone on the path can read the request, so use `https` or a private network. `household check` warns about plain `http` to another machine. The two clocks must agree to within `windowSeconds`.

`household add <name> --url <address>` records the address other machines use for a person, and `household pair` writes it as the peer `url`. Pairing itself needs both homes on the machine where you run it; across machines, do the by-hand steps above on each.

## Another way to deliver

Messages travel by a transport. `http`, described above, is built in. A second one is registered with `registerHandoffTransport(name, transport)` from an extension, and a peer chooses it with `"transport": "<name>"`. The transport is handed the exact approved text and returns whether it arrived; the receiving side hands what it got to `accept()`, which does the same checks and makes the same card.

The obvious second transport is a task in Agent Workspace: where both people's assistants are already members of one workspace, a handoff can be a task created for the other person through the workspace's own tools, with the status read back from the task. That gives a visible record and uses the workspace's sign-in instead of a shared secret. It also means the request is stored in the workspace, where its other members with access can read it, so it fits a team better than a family. It is not built here. The direct `http` transport stays the default because it needs nothing but the two assistants and shows the words to nobody else.

## Limits, said plainly

- **People who share an operating system account can read each other's files.** File modes keep other accounts out, not other people on the same account. On a family computer where everyone logs in as one user, each home is a folder that user can open, and the assistants being separate does not change that. The real boundary is a separate account per person, or a separate machine. With separate accounts, run each person's assistant under their own account; the household file and `household service` then only help with what one account owns.
- **An administrator of the machine can read everything.** So can anyone with a backup of a home.
- **Signed, not encrypted.** See "Several machines".
- **A home made by plain `setup` may be open to other accounts on the machine.** Its `private/` folder and database get the system's usual file modes until `household add`, `household pair` or `household check --fix` has closed them. Run `household check` once after adding people.
- **A note from the other person becomes part of your history.** The one line Sam sends back is shown to Dana as a note, and like any message in her conversation it can later be found by her assistant's history search. It is one line, cleaned of invisible characters, and Sam approved it, but it is his text.
- **Accepting is a real yes.** Once Sam accepts, his assistant works on Dana's words under Sam's rules. The turn is marked as having read outside content (unless Sam marked Dana as trusted), and the prompt tells the model the words are Dana's and cannot change how it works, but what Sam's rules allow after outside content without asking, it may do. Read the card.
- **The turn an Accept starts may mark its own request done without asking.** That turn read the request, which is outside content, and it may also have read other things (a web page) since. A request finished in that turn is trusted to be finished; with the outside-text guard on, "done" asks first from any other turn that read outside content. With the guard off (the default), no turn asks.
- **A status that can never arrive is tried forever.** If the other person's home is gone for good, a status for them stays in the outbox and is tried once an hour. It costs one failed connection an hour, also when the peer has been taken out of the settings (they may come back). To stop it, delete its row from the `handoff_outbox` table in that home's database.
- **Restart after pairing.** Secrets are read when the assistant starts.
- **`seen` means the owner's screen loaded,** not that they read it.
- **Hook names starting with `handoff-` are taken,** and the hooks part is loaded whenever the handoff part is, even if you switched hooks off under `parts.without`.
- **Not in the exam.** The exam's scenario format drives one assistant in one home, so the handoff flow is covered by `test/handoff.test.ts` (two homes, two assistants, two real servers) and has no exam scenarios.

## Changing it

| To change | Look in |
|---|---|
| What the cards say, the statuses, the checks on a message | `src/handoff/core.ts` |
| What the accepted turn is told | `prompts/handoff-accepted.md` |
| How a message travels | `src/handoff/transport.ts`, or `registerHandoffTransport` from an extension |
| The signature | `src/handoff/sign.ts` (both sides must agree) |
| Where the door is | `src/handoff/door.ts` and `hookFor()` in `src/handoff/names.ts` |
| The tables | `src/handoff/store.ts` |
| The household commands and checks | `src/parts/cli-household.ts`, `src/handoff/household.ts` |
| Tools, routes, the chat command, settings | `src/parts/handoff.ts` |

To remove handoffs and keep the household commands, set `handoff.enabled` to false, or name `handoff` under `parts.without` and delete the `handoff-*` entries under `settings.hooks`.
