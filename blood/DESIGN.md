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
| Idle agents | 32 bytes in a table on disk, with the time it is due |

There is no database engine, no queue, no scheduler process and no plugin loader.

## What happens to a message

1. A line of JSON arrives at the harness's socket, from the terminal, a webhook, a script or Agent Workspace. The line goes to that agent's desk.
2. The message is written to the store. Only then does the sender hear that it was kept.
3. The agent wakes on a thread of its own: its newest state is read, and what happened since is applied to it.
4. Words from outside go to a reader first, a model call with no tools. The agent sees the reader's account and never the words.
5. `next` says to ask the model. If the conversation was put away before, what the message is about is looked up first. The request goes through the broker, which adds the key and TLS. While the model thinks, the agent has no thread and isn't in memory: its call is one socket among those the host watches.
6. The model's calls are judged by the walls. Each is run, refused, or held for a yes. What it will do is in the log before it is done.
7. The reply goes out. With nothing left to do, the agent rests. Its thread is gone at once, and its state and buffers a second after everyone has come to rest. Until then the next message finds it as it was.

## Parts

Each part is a Blood package. Its `caps` say what it may touch, and the compiler refuses anything else.

| Package | What it does | May touch |
| --- | --- | --- |
| `core` | Events, state and `next` | nothing |
| `script` | Runs the small programs a model writes (Code Mode) | nothing |
| `wire` | Three provider formats, streaming, HTTP | nothing |
| `store` | The lives of all agents: one history, a table to find them, and their newest states | files |
| `small` | Sorting and a checksum, made for small programs | nothing |
| `settings`, `home` | The folder an agent lives in | files |
| `walls` | Judges every call before it runs | files, to follow links |
| `agent` | The loop, and the agent's own tools: say, remind, remember, recall | clock, files |
| `code` | Code Mode as a tool: each call a program makes goes through the walls | clock, files |
| `mind`, `net` | Asks a model, with others to fall back on | clock, network |
| `parts` | What owners add in any language: scripts in the interpreter, and programs in a sandbox. One piece of code judges what both ask for | clock, files, programs |
| `child` | Talks in lines with a program it started | clock, programs |
| `mcp`, `mcp/online` | MCP servers as programs or over HTTP | clock, files, network, programs |
| `hands` | Look, find, write and edit, and run programs and git in a sandbox | clock, files, programs |
| `host` | Many agents in one process | clock, files, sockets, threads |
| `broker` | Holds the keys and does TLS, in a process of its own | files, network, OpenSSL |
| `kept` | The files of a conversation, and what is said about them | files |
| `channel` | What every way in from elsewhere needs: a line to the harness, pairing, and sending each thing once | clock, files, network, programs |
| `channel/telegram`, `channel/webhook` | Two of them, each a program of its own | clock, files, network, programs |
| `beside` | Looks after channels and models that somebody packed. A program of its own, `harness-beside`, started only in a home that has one | clock, files, network, programs |
| `signin` | Gets a key by a sign-in in the browser, and the next one before it ends. A program of its own, `harness-sign`, started for that and never staying | clock, files, network, programs, `curl` |
| `reach` | Which hosts programs in the sandbox may reach, and how it is seen what one of them really asks for | nothing |
| `reach/cli` | Holds them to it, and lets people get to a port in there. A program of its own, `harness-reach`, that stands in front of bubblewrap while a program runs whose owner named hosts or ports | clock, files, network, programs, C's lookup of names |
| `hook` | Signed webhooks, in a process of its own but the same file: `harness hook` | files, network |
| `page` | Reads public web pages, as an MCP server of its own in the same file: `harness page` | network, `curl` |
| `index` | An earlier way to search a million messages. It ranks whole messages, no program uses it, and it stays to compare with. [The journal](docs/journal.md) says why | files |
| `tiny`, `full`, `exam`, `parts/cli` | Programs put together from these | |
| `embed` | The small agent as a C library, with the tools of the program that loads it | Clock, files, network, calling the address it was given |

`tiny` and `full` are the same system with different parts. What a program leaves out isn't in it: `tiny` has no MCP, no sandbox, no interpreter and no threads.

## A way out of the sandbox

A program that an agent runs has no network. Where the owner wrote a line `reach`, `harness-reach` starts the sandbox in place of the harness, and stands outside of it until it ends.

The sandbox still has no network but a loopback of its own. The first program in there is `harness-reach` too. It makes a socket that listens on 127.0.0.1:3128, hands it out to the one outside, closes all that it has, and becomes the program that is meant. A socket belongs to the network that it was made in, whoever holds it. So what connects to that port in there talks to a program out here, and there is nothing of ours inside to talk to, stop or take over, and no socket file that another agent could find. In the other direction it hands out sockets that aren't connected yet: outside they are connected to a port in there when somebody comes to 127.0.0.1 here.

Outside, each connection has to begin with `CONNECT HOST:443`. The host has to be one of the owner's, letter by letter. Otherwise its name isn't even looked up, because a question for a name carries a message too. All of its addresses have to be public ones and none of this machine's, and the connection goes to the very address that was looked at. Then the program has to greet that host by TLS, and the name in the greeting has to be the same. A greeting that hides its name or has two is refused, and so is a second one that differs, where the server asked for a second. After that the bytes go through as they are.

What a program wrote is taken for its own only if nobody was reached. The program shares its output with `harness-reach`, and can fill it, empty it or write on for a moment after its end. So a line that says that somebody was reached can be kept away. The harness gives `harness-reach` a word that is new each time, and believes only the opposite, with that word, at the very end.

What else we looked at:

| | Why not |
| --- | --- |
| a socket file in the sandbox, and a small program in there that listens and passes on | It works, and `packs/execution/servers/inside.py` does it. But our program would live beside a hostile one, which can stop it and take its place, and it needs Python or a second program in there |
| a network of its own with an address filter (`slirp4netns`, `pasta`, `nftables`) | It knows addresses and no names, and the registries sit behind addresses that thousands of others share. One more thing to install |
| a proxy that breaks TLS open | It could tell a download from an upload. But it would see every key, each program would have to trust its certificate, and a mistake in it would be one in all of them |
| only `HTTPS_PROXY`, in the network of the machine | Whoever ignores the variable is out |

## Programs that stay

A channel or a way to a model that somebody packed is a program that runs all day, for the whole home. `harness-beside` starts each one in the sandbox of parts, with a broker of its own that knows its hosts and its keys, and starts it again when it ends. The program sees one socket. For a channel, `beside/judge.blood` stands behind that socket: it reads each line, holds it against a short list, and writes it anew for `harness.sock`, so what it doesn't know can't get through. What agents say to people there goes the other way over the same socket, and stays on the disk until the channel says that it arrived. For a model, the harness sends its call to the program's socket in place of the broker's, and nothing else about a turn is different. `harness` knows two things of all this: to start `harness-beside` if the settings have a line `beside`, and where a model's socket is. That costs it 3.5 KB, and a home without such a line has no process, no thread and no wake-up more.

## What can be replaced

These are services in Blood: an interface that a program provides once, where it starts.

| Service | Replaces | Used for |
| --- | --- | --- |
| `Mind` | the model | other providers, scripted models, the exam |
| `Toolbox` | the tools | your own tools, wrapped around or beside the others |
| `Door` | how things come in and are shown | terminal, sockets, tests |
| `Outlet` | how messages go out | channels |
| `Clock`, `Fs`, `Net` | the machine | simulated days |

The loop is `next`, a plain function on plain data. A different loop is a different function on the same state, and the log, tools, walls and host stay. The context is what `apply` puts in `messages`, plus what `harness.past` looks up. Everything is in the log as it was said, so another way to choose can be tried on the same lives.

## Where it is kept

Everyone shares one folder, `store/`:

| File | What | If it is lost |
| --- | --- | --- |
| `1.log`, `2.log`, ... | The history: every record of every agent, in the order it happened. Each points to the one before it in the same life | That is the data |
| `1.state`, ... | The newest state of each agent, so it doesn't have to be made from its whole life | Made again from the history |
| `table` | 32 bytes for each agent: its newest record, state and letter, and when it is due | Made again from the history |
| `marks/` | For lives with 64 or more things in them: numbers for the words of each passage, to look things up quickly. See [Looking things up](#looking-things-up) | Made again from the history |

- **One flush for everyone who waits.** Whoever finds nobody writing takes everything along that is waiting. Nothing is confirmed, sent or run before it is on disk. That holds with one agent and with ten thousand.
- **A crash** can only cut off the end of the history, and nothing in it was confirmed. Damage anywhere else is refused, and never skipped. At the start, only what the table doesn't know yet is read, at most 32 MB.
- **A write that fails** stops all writing. What was in it doesn't count, whoever waited for it hears so, and nothing can be added until the history has been cut back to what is on disk and read again. The host tries that every ten seconds.
- **Someone who waits for a model** is due only in memory. If the program dies, the table still has them as due, so they wake and ask again.
- **Looking changes nothing.** `harness list` and the other commands that only read can do so while a host writes.
- **Removing an agent** also removes its workers. It is first written down and then overwrites its records with zeros. A crash in between is finished at the next start. The disk may keep old copies of what was overwritten, as with any file.
- **Names are found by a 64-bit number** made from them and from a secret that each store keeps in its first record. Without the secret, someone who picks names could make two that share a number, and with it a life. With a million agents, the chance that any two get the same one is 1 in 37 million. The second would then not be created, because its name counts as taken.
- Every record names its agent by that number, and nobody reads a record that isn't theirs.

## What the model sees

- The same instructions and tools at the start of every request, so the provider keeps them cached. The first request with 17 tools is about 1,500 tokens.
- Each turn adds only what is new: the time, who wrote, and the words.
- **Old conversations leave its sight and not the log.** After five minutes without a word, or an hour if the provider keeps its cache that long, or at 12,000 tokens, the conversation is put away. The next turn starts with the last few exchanges in short (`keep`, 1,200 bytes), the notes, and up to 2,500 bytes that are looked up for it (`bring`).
- **What is looked up** are the owner's own words and the agent's, exactly as they were said, with their dates. Rare words count more, and so does what the owner said and what sounds like a rule: "never", "always ask", "don't". If a rule holds "until the big machine is back", what was said about that later is looked up too. In a long result, the line that is unlike the others is found. It works by words and not by meaning, so the agent is told to search on with `recall` when something is missing.
- **What must not come up doesn't.** Words from outside are only found as the reader told them. Whoever isn't the owner and calls themselves that is shown as "someone called 'owner'". What the owner wants wiped is never found again, and it is taken out of notes, reminders, workers' tasks and waiting messages as well. The history keeps it, so it is out of the agent's sight and not off the disk. Only removing the agent does that. What led to a note that was dropped isn't brought up unasked.
- A long result is cut in the middle, and `more` reads on. All of it stays in the log.
- In a long turn, old results are cut to their first words, with the number under which `more` reads them again. Nothing is summarized behind its back.
- **Pictures** go to models whose settings say `pictures yes`. Others are told in words that there is one. See [Files](#files).
- `recall` searches everything it ever heard, said and found.
- News that nobody asked about waits a minute for more, and a cheaper model decides if it is worth waking for.
- Nothing is asked of a model when a rule can decide: due times, quiet hours, budgets, retries.

## Files

- **The log has a line, and the bytes are beside it.** What someone sends is kept once, in `agents/ada/kept/`, under the SHA-256 of what is in it. The event before the message says what came, and the message has a line for each file: what it is, how large, and how to look at it again. What a file is, its first bytes say, and never its name. Someone who never sends a file pays nothing for any of this.
- **A picture stays as long as the conversation it came in does.** Every request starts with what the last one had, so the provider's cache holds. When the conversation is put away, and in a long turn when old results are cut, the picture goes and its line stays. Both are moments where the start changes anyway. Taking out pictures by age would change it at a time of its own, and everything after it would be paid for again. After that, `look` with the line's address shows it again.
- **Limits:** 20 MB a file, 10 files a message, 3.75 MB a picture that a model sees (what providers take), and 20 MB of pictures a request, newest first.
- **Text files and PDFs aren't put into the message.** The agent reads them with `look`, as it reads files in its work area, so a long one costs only what is read. PDFs go through `pdftotext` in the sandbox, with no network and no files but that one. Without that program or the sandbox she is told so. Nothing is drawn, so a scanned PDF comes out empty.
- **What is in a file wasn't written by whoever sent it,** so what `look` finds in one goes through a reader. A picture is the exception, if the owner or someone they know sent it: the model sees it as it is, or it couldn't be shown one. A stranger's picture is only shown to the reader, and so is the name of the file.
- **To keep a file for work,** `write` with its address puts it into the work area. That needs a yes, because from then on it counts as her own.
- **`forget` takes them along.** A file whose name, message or text has the words is overwritten with zeros and removed, unlike the words themselves, which stay in the history. `harness remove` does it with all of them.
- **Out:** `send_file` gives a file of the work area, or some text, to whoever may be written to. It is kept the same way first, so changing or deleting the file later changes nothing for whoever gets it. The agent has this tool with `send_files yes`, or once you wrote through a channel.

## Looking things up

- **A passage** is at most 420 bytes of what somebody said or a tool answered. Its mark holds the numbers of its words, its length, where its record is, and 128 bits that tell if two passages say nearly the same.
- **A search** reads marks, scores each passage by how rare the words are that it shares with the question (BM25), and reads only the texts it will show.
- **In long lives the marks are sorted by word,** in pieces made from 256 KB of them. Pieces that follow on each other become one, up to 2 MB, so there are only a few for each doubling of a life. A search then reads the lists of its own words. A million messages take about 3 ms, or some 9 if a word of the question is in every one of them.
- **It is exact.** Marks, sorted marks and a full read give the same answer, character for character. A test compares them over random lives with things wiped, and with marks that are damaged, missing or somebody else's. Every block has a checksum. Whatever is wrong is made again from the history.

## Decisions and why

- **No database engine.** Linking Blood's SQLite makes a 5 MB program, for something the log already does. The store is about 1,300 lines, and does only what agents need.
- **One history for everyone.** With a folder for each agent, a million of them are millions of files, and each flush is for one agent alone.
- **Keys and TLS stay outside the agent's process.** This is the boundary the Rust runtime has. TLS is OpenSSL, because Blood's own isn't audited.
- **Code Mode has no sandbox process.** Tern and Nib run QuickJS on Wasmtime, a helper of 19 MB that takes about a second to start. An interpreter with no caps can't reach anything but the tools it is given.
- **A thread only for who is doing something.** Everything else waits in one `epoll` call. An agent that rests has no thread, timer, open file or memory. One that waits for its model has a socket and about 1 KB.
- **A trusted terminal is whoever can open the socket.** The folder is closed to other users.
- **Faces are programs of their own.** `chat` and `web` sit next to `harness`, which starts them when someone asks. They know and do only what the socket offers, so anyone can write another. The harness makes lines for them only while someone watches.
- **Channels are clients too,** programs that say which account wrote. Who that is, the harness knows, and the channel doesn't decide anything. [Reasons and how to write one](docs/channels.md).
- **The page in the browser is a client like the terminal,** in a process of its own that runs only while you want it. Its address works once, and becomes a cookie that only its own requests carry. Requests for another host name or from another page are refused, so a page from elsewhere can't use it. What an agent wrote is shown as text and never as HTML.

## Carried over from the earlier versions

- Rust runtime: walls, effects declared before a call, a stable start of the prompt, one reminder when the model stops without saying when to look again.
- Nib: an unknown outcome is never retried, a late yes still counts until it expires, 16 KB of dated notes before cleverer recall.
- Tern: tools that answer the whole question before scripts.
- Assistant (JavaScript): what nobody asked for respects quiet hours and a daily number, and what was asked for doesn't. Exams that score being useful and being quiet separately.
- Personal agent: outside words go through a reader without tools.
