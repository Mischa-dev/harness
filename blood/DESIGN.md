# Design

## The idea

An agent is a log and one function.

- Everything that happens to an agent is an **event**, added to its log before anything acts on it.
- Its **state** is what you get by applying the events in order.
- **`next(state, now)`** looks at the state and answers with the one thing to do: ask the model, run a call, ask the owner, deliver a message, or rest until a time.
- The runtime does that one thing, adds an event saying how it went, and asks again.

So these are not separate systems. Each is a few event kinds and a rule in `next`:

| Usually its own system | Here |
| --- | --- |
| Crash recovery | Read the log, call `next` |
| Approvals | An answer event for one exact call. The call is in the log, so nothing has to be copied or hashed |
| At-most-once actions | A `Started` event before the call. Started with no result means unknown, and it is never run again |
| Reminders, routines, follow-ups, missions | One kind of due item |
| Budgets and breakers | Sums over events, so a restart can't reset them |
| Steering and stop | An event that `next` sees at the next step |
| Replay and simulation | The same function with a scripted model and a fake clock |
| Idle agents | A file and a due time. Nothing else is in memory |

## Packages

Each part is a Blood package, and its `caps` say what it may touch. The compiler enforces them.

| Package | Does | Caps |
| --- | --- | --- |
| `log` | Append-only file of atomic batches | Fs |
| `core` | Events, state, `next`, context | none |
| `walls` | What a call may do to files, commands and people | Fs (links only) |
| `script` | Code Mode: runs small programs the model writes | none |
| `wire` | Provider formats, SSE and HTTP parsing | none |
| `broker` | Holds the keys and does TLS. A separate process | Net, Fs, native OpenSSL |

## Decisions and why

- **No database.** Linking Blood's SQLite engine makes a 5 MB program. A program that calls the native library is 134 KB, but adds a dependency for something the log already does.
- **Keys and TLS stay outside the agent's process.** This is the boundary the Rust runtime has. TLS is OpenSSL, because Blood's own TLS isn't audited.
- **Code Mode has no sandbox process.** tern and nib run QuickJS on Wasmtime: a 19 MB helper that takes about a second to start. An interpreter with no caps can't reach anything but the tools it is given.
- **Aggregate tools before Code Mode.** In tern and nib's tests, one tool that answers the whole question beat scripts on tokens every time.
- **16 KB of dated notes before cleverer recall.** In nib's tests it found every needed note, and the cleverer rules didn't beat it.

## Carried over from the earlier versions

- Rust runtime: walls, effects declared before a call, stable prompt prefix for caching, one reminder when the model stops without saying when to look again, counts only in the state view.
- nib: `Read`, `Keep` and `Act` effects, unknown outcomes never retried, late approvals still count until they expire, a restored old copy is noticed.
- tern: each part of the context says why it is there.
- Assistant (JavaScript): unprompted messages respect quiet hours and a daily cap, results that were asked for don't. The heartbeat is free unless something is due.
- Personal agent: outside text goes through a reader with no tools.

## Known problems in the earlier versions to avoid

- Rust: one provider error ends the wake for an hour and drops its events. The message limit resets on restart. The agent can't start a conversation.
- tern: an approved message isn't the text that is sent.
- nib: MCP actions aren't in the journal.
