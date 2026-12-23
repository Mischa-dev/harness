# Experiments

What was tried, what it gave, and what was kept. Times are from a virtual machine with 4 CPUs. What was tried for the size of the programs and their start is in [size.md](size.md).

## Kept

| Tried | Result |
| --- | --- |
| A log instead of a database | 246 bytes and one `fsync` for a short turn. Opening an agent with 1,100 turns takes 3 ms |
| An interpreter in the process instead of QuickJS on Wasmtime | A script takes 58 µs, not 10 ms warm and 950 ms cold. No 19 MB helper |
| One waiting thread and a thread per agent that is awake | 1,000 resting agents use no CPU in 10 seconds |
| Agents with mail wake first | With 1,000 agents, 20 ms from start to the first answer, down from 87 |
| At the start, agents without mail look around one at a time | 1,000 agents take 3.4 MB, down from 6.5. The first answer comes after 10 ms |
| Returning freed memory once everyone has rested for a second | 3 to 4 MB less after a long day |
| Starting MCP servers at their first call | 20 servers that aren't used cost 0.4 MB. A repeated call takes 27 µs |
| Loading OpenSSL at the first request | The broker holds 0.4 MB until then |
| Waiting a minute before news wakes an agent | One turn for a lively chat instead of one for each message |
| A cheaper model that decides if news is worth waking for | In the exam, 15 messages in a busy chat lead to two turns, for the two that are meant for the agent |

| Telegram as a program of its own that knows only its own key | 64 KB more in `harness`, and nothing at rest for those who don't use it. What the agent says waits in a folder, so any other channel can be written the same way |
| Reading web pages with curl, told exactly where to connect | 0.4 MB for `page`. A name can't lead to a private address between the check and the connection |

## Dropped

| Tried | Why not |
| --- | --- |
| Blood's SQLite engine | 5 MB, and it couldn't open the Rust runtime's database |
| Blood's regex package | 399 KB more. A small backtracking matcher does what scripts need |
| `pkg/jsonrpc` | 88 KB more for what a few lines do |
| Linking OpenSSL | 1.6 MB more memory when idle. It is loaded when needed |
| Blood's event loop in the broker | 352 KB instead of 204 |
| Reading all certificates at the start | Most of the 6 MB the broker takes after its first TLS connection |
| Setting aside 1 MB for each request | Memory for nothing. The body grows as it arrives |
| Leaving out the check of JSON from servers | Saved nothing that could be measured, and let bad bytes in |
| A new connection to the broker for each call | 25 µs instead of 14 |
| A thread for each stream | Slower and larger than polling |
| Compiling scripts to register bytecode | More code and no faster for scripts of this size |
| `openat2` | Not on every kernel that is in use. Opening folder by folder works everywhere |
| Watching the broker by asking it now and then | Costs CPU when idle. It is restarted when a call finds it gone |
| A message sent twice | Counted once, but it still cut the model call short and was in the log twice. A test of the web page found it |
| Searching 10 steps deep in the model check | Each step more takes 3 times as long. 8 is what fits in a test that runs all the time |
| Pausing an agent that wakes too often | It fell silent for its owner too. Now it only slows down |
| Counting a busy provider as a step of the turn | A long outage used up the turn, and the message was dropped |
| 8 agents awake at once instead of 16 | 2.5 MB less after a burst, but half as many can wait for a slow model |
| Turning off the runtime's own memory cache | 1.5 MB less with 1,000 agents. Unnecessary once they look around one at a time |
| `malloc_trim` against the memory at the start | Nothing came back. The memory was in use by 16 threads' caches |
| Closing an agent the moment it rests | In a lively conversation its log was read again for every message: 2.3 ms of processor time a turn after 500 turns. Now up to 8 agents stay as they are until everyone has rested for a second, and it is 0.8 ms |
| Waiting for events inside a task scope | Blood looks once a second whether the scope was cancelled, so an idle harness woke 60 times a minute. Now there is a scope only while an agent is awake, and an idle harness doesn't wake at all |

## What surprised

- **A check can go blunt without a sound.** One of the 48 deliberate faults no longer matched the code after a cleanup. It was noticed only because a fault that can't be put in counts as missed.
- **The machine changes more than the code.** Three runs of the same program gave 1.25, 1.56 and 1.60 ms for an answer. So systems are only ranked when they were measured one after the other.
- **The reader didn't know the question.** It summed up a page without knowing what the agent had looked for. Now it is told, and starts with that.
- **A green model check proved little** until the core was broken on purpose to see if it noticed.
- **The exam found ten faults** that 200 tests hadn't, all in how days unfold: a handoff that forgot who was waiting, an outage that dropped a message, a flood that silenced the agent for its owner.
- **Starting a program shares every open file with it for a moment.** So a lock can seem taken, or a dead socket alive, for a few milliseconds after a kill.
- **Files that the starter left open reached programs in the sandbox.** Only CI showed it, because its runner leaves some open.
- **Most of the memory of many agents wasn't theirs.** One more agent costs about 0.6 KB. The rest came from the threads that had looked after them.
