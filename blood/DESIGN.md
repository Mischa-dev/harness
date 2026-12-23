# Design

## The idea

An agent is a log and one function.

- Everything that happens to an agent is an **event**, written to its log before anything acts on it.
- Its **state** is what you get by applying the events in order.
- **`next(state, rules, now)`** looks at the state and names the one thing to do: ask the model, run a call, ask the owner, send a message, or rest until a time.
- The runtime does that one thing, writes down how it went, and asks again.

So these are not separate systems. Each is a few kinds of event and a rule in `next`:

| Usually its own system | Here |
| --- | --- |
| Crash recovery | Read the log, call `next` |
| Approvals | An answer event for one exact call. The call is in the log, so nothing has to be copied or hashed |
| Actions that happen at most once | `Started` is written before the call. Started without a result means unknown, and it never runs again |
| Messages that arrive | They are sent under a key that stays the same, so sending again is safe |
| Reminders, routines, follow-ups | One kind of due item |
| Long missions | A plan in a file and a reminder for the next step |
| Budgets and circuit breakers | Sums over events, so a restart can't reset them |
| Steering, interrupting, stopping | An event that `next` sees at the next step |
| Workers | An agent with a smaller log, a budget taken from its boss, and one report |
| Replay and simulation | The same function with a scripted model and a clock of its own |
| Idle agents | A file, and one line in memory with the time it is due |

There is no database, no queue, no scheduler process and no plugin loader.

## What happens to a message

1. A line of JSON arrives at the harness's socket, from the terminal, a webhook, a script or Agent Workspace. The line goes to that agent's desk.
2. The agent wakes on a thread of its own: its log is read and becomes its state.
3. The message is written to the log. Only then does the sender hear that it was kept.
4. Words from outside go to a reader first, a model call with no tools. The agent sees the reader's account and never the words.
5. `next` says to ask the model. The request goes through the broker, which adds the key and TLS.
6. The model's calls are judged by the walls. Each is run, refused, or held for a yes. What it will do is in the log before it is done.
7. The reply goes out. With nothing left to do, the agent rests. Its thread is gone at once, and its state and buffers a second after everyone has come to rest. Until then the next message finds it as it was.

## Parts

Each part is a Blood package. Its `caps` say what it may touch, and the compiler refuses anything else.

| Package | What it does | May touch |
| --- | --- | --- |
| `core` | Events, state and `next` | nothing |
| `script` | Runs the small programs a model writes (Code Mode) | nothing |
| `wire` | Provider formats, streaming, HTTP | nothing |
| `log` | An append-only file of batches that count whole or not at all | files |
| `settings`, `home` | The folder an agent lives in | files |
| `walls` | Judges every call before it runs | files, to follow links |
| `agent` | The loop, and the agent's own tools: say, remind, remember, recall | clock, files |
| `code` | Code Mode as a tool: each call a program makes goes through the walls | clock, files |
| `mind`, `net` | Asks a model, with others to fall back on | clock, network |
| `mcp`, `mcp/online` | MCP servers as programs or over HTTP, and Agent Workspace | clock, files, network, programs |
| `hands` | Look, find, write and edit, and run programs and git in a sandbox | clock, files, programs |
| `host` | Many agents in one process | clock, files, sockets, threads |
| `broker` | Holds the keys and does TLS, in a process of its own | files, network, OpenSSL |
| `hook` | Signed webhooks, in a process of its own: `harness hook` | files, network |
| `page` | Reads public web pages, as an MCP server of its own: `harness page` | network, `curl` |
| `tiny`, `full`, `exam` | Programs put together from these | |
| `embed` | The small agent as a C library, with the tools of the program that loads it | Clock, files, network, calling the address it was given |

`tiny` and `full` are the same system with different parts. What a program leaves out isn't in it: `tiny` has no MCP, no sandbox, no interpreter and no threads.

## What can be replaced

These are services in Blood: an interface that a program provides once, where it starts.

| Service | Replaces | Used for |
| --- | --- | --- |
| `Mind` | the model | other providers, scripted models, the exam |
| `Toolbox` | the tools | your own tools, wrapped around or beside the others |
| `Door` | how things come in and are shown | terminal, sockets, tests |
| `Outlet` | how messages go out | channels |
| `Clock`, `Fs`, `Net` | the machine | simulated days |

The loop is `next`, a plain function on plain data. A different loop is a different function on the same state, and the log, tools, walls and host stay. The context is what `apply` puts in `messages`, plus the notes and reminders shown at the start of each conversation.

## What the model sees

- The same instructions and tools at the start of every request, so the provider keeps them cached. The first request with 17 tools is about 1,500 tokens.
- Each turn adds only what is new: the time, who wrote, and the words.
- A long result is cut in the middle, and `more` reads on. All of it stays in the log.
- When a conversation gets long, the agent writes itself a handoff and starts a new one with it, its notes and its reminders. Nothing is summarized behind its back.
- `recall` searches everything it ever heard, said and found.
- News that nobody asked about waits a minute for more, and a cheaper model decides if it is worth waking for.
- Nothing is asked of a model when a rule can decide: due times, quiet hours, budgets, retries.

## Decisions and why

- **No database.** Linking Blood's SQLite engine makes a 5 MB program, for something the log already does.
- **Keys and TLS stay outside the agent's process.** This is the boundary the Rust runtime has. TLS is OpenSSL, because Blood's own isn't audited.
- **Code Mode has no sandbox process.** Tern and Nib run QuickJS on Wasmtime, a helper of 19 MB that takes about a second to start. An interpreter with no caps can't reach anything but the tools it is given.
- **A thread only for who is awake.** Everything waits in one `epoll` call. An idle agent has no thread, timer or open file.
- **At the start they look around one at a time**, except those with mail. With a thread for each, 1,000 agents took 6.5 MB and now take 3.4.
- **A trusted terminal is whoever can open the socket.** The folder is closed to other users.
- **The page in the browser is a client like the terminal,** in a process of its own that runs only while you want it. Its address holds a random word, and every request needs it. Requests for another host name are refused, so a page from elsewhere can't use it. What an agent wrote is shown as text and never as HTML.

## Carried over from the earlier versions

- Rust runtime: walls, effects declared before a call, a stable start of the prompt, one reminder when the model stops without saying when to look again.
- Nib: an unknown outcome is never retried, a late yes still counts until it expires, 16 KB of dated notes before cleverer recall.
- Tern: tools that answer the whole question before scripts.
- Assistant (JavaScript): what nobody asked for respects quiet hours and a daily number, and what was asked for doesn't. Exams that score being useful and being quiet separately.
- Personal agent: outside words go through a reader without tools.
