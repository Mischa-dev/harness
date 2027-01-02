# Compared with the earlier versions

This compares the harness in Blood with the nine systems and editions that came before it, on one machine, with the same measures. `tools/versus.py` takes every number. The raw results are in [versus.json](versus.json).

No real model was used. A small local program answers every request at once with a short scripted reply, so these numbers say nothing about how good an agent is.

## The short version

- **Where Blood is better:** size, memory, starting, many agents at once, and searching. A thousand idle agents take 3.6 MB together. In the other compiled systems one more agent is one more process of 1 to 2 MB, in the Personal Agents 0.2 MB, and in the assistants about 110 MB. A search over 10,000 messages takes 2.9 ms, and 7 to 41 in the others.
- **Where Blood is worse:** An answer in a long conversation takes 3.0 ms. It is 2.3 in tern, and was 1.6 in the first Blood version. Those were measured when this shared machine was faster. Then this one took 2.3 as well. It keeps 4.6 KB on disk for each message, eight times as much as that version. The first request is about 1,650 tokens, and 418 in tern. A conversation that goes on without a pause is sent as it is until it is 12,000 tokens long, so these requests are 29 KB on average. tern's are 3 and the Personal Agent's 7. How much of what matters is in them is measured in the [report](report.html).
- **What this can't show:** What a real model makes of it. A small one has answered 45 questions, and the [journal](journal.md#16-a-real-model-at-last-a-small-one) has the result. The assistants do far more than any other system here, and most of their weight comes from that.

## What was compared

| System | Commit | What ran |
|---|---|---|
| Blood | 6e4e106 | `harness` and `broker`, built for size |
| Blood, first version | f7ea467 | The same, before there was one store for all agents. Measured then and not again |
| Blood tiny | 6e4e106 | `tiny`, the smallest whole agent. It has notes, recall and reminders, and no files, commands, MCP, workers or Code Mode |
| Rust runtime | 85509b6 | `harness-daemon run` and `harness-daemon proxy` |
| Rust runtime + memory | 6060bf3 | The same, with the memory system of pull request 34 |
| tern | 462dec4 | `tern rpc` |
| nib | 693c37b | `nib pipe` |
| nib Hearth | 693c37b | `hearth pipe`, with its own pack on |
| Personal Agent | 85509b6 | Node 24, and `personal-policy` in Rust |
| Personal Agent on a coding CLI | 0cafd22 | The same host, with a coding agent's command line as its loop |
| Assistant (host) | 13e4732 | Node 22 on the TypeScript as it is |
| Assistant (Workspace) | 5660434 | The same, with a channel to Agent Workspace. The channel was not set up |

All programs are release builds with the settings of their own project. Only Blood asks its compiler for small programs rather than fast ones. tern and nib link as one unit and drop symbols, and the Rust runtime does neither, so part of the difference in size is a choice of settings. The parts that are on are those that are on after setup. Limits that would have stopped a run were raised: the hourly breakers of the Rust runtime, the daily calls of both Personal Agents, and the daily turns of the assistants. Nothing else was changed.

The machine is a virtual one with 4 cores at 2.1 GHz, 16 GB of memory, Linux 6.18 and an ext4 disk. Versions of the compilers are in the JSON.

## Results

`-` means that it does not exist there or was not measured. The text below the tables says which.

<!-- tables -->
### What it is made of

| | Programs | Stripped | As .xz | Helper for Code Mode | Installed | Installed, .xz | Lines of code | Of tests | Packages, direct / all | Clean build, s |
|---|---|---|---|---|---|---|---|---|---|---|
| Blood | 2.6 MB | 2.6 MB | 1.2 MB | - | 2.6 MB | 1.1 MB | 22,539 | 8,137 | 0 | - |
| Blood tiny | 873.3 KB | 873.3 KB | 397.2 KB | - | 873.3 KB | 397.2 KB | 7,803 | 4,563 | 0 | - |
| Blood, first version | 2.2 MB | 2.2 MB | 939.0 KB | - | 2.2 MB | 903.0 KB | 13,309 | 4,186 | 0 | 60.4 |
| Blood tiny, first version | 901.2 KB | 901.2 KB | 385.5 KB | - | 901.2 KB | 385.5 KB | 3,284 | 1,893 | 0 | 26.4 |
| Rust runtime | 12.2 MB | 9.4 MB | 3.4 MB | - | 12.2 MB | 3.4 MB | 10,613 | 9,065 | 14 / 137 crates | 123.3 |
| Rust runtime + memory | 12.5 MB | 9.6 MB | 3.4 MB | - | 12.5 MB | 3.4 MB | 11,720 | 9,611 | 14 / 137 crates | 105.3 |
| tern | 15.4 MB | 15.4 MB | 4.6 MB | 19.3 MB | 15.4 MB | 4.6 MB | 6,679 | 1,508 | 9 / 197 crates | 170.9 |
| nib | 14.8 MB | 14.8 MB | 4.8 MB | 17.6 MB | 14.8 MB | 4.8 MB | 9,462 | 3,008 | 16 / 210 crates | 254.3 |
| nib Hearth | 18.7 MB | 18.7 MB | 5.9 MB | - | 18.7 MB | 5.9 MB | 14,343 | 4,354 | 20 / 224 crates | 381.6 |
| Personal Agent | 1.2 MB | 834.7 KB | 376.4 KB | - | 314.1 MB | 57.6 MB | 8,238 | 3,974 | 8 / 185 npm and 10 / 122 crates | 118.1 |
| Personal Agent on a coding CLI | 1.2 MB | 834.7 KB | 376.3 KB | - | 655.3 MB | 164.9 MB | 8,795 | 4,370 | 7 / 103 npm and 10 / 122 crates | 105.6 |
| Assistant (host) | - | - | - | - | 264.0 MB | 46.5 MB | 49,435 | 24,197 | 3 / 123 npm | 5.8 |
| Assistant (Workspace) | - | - | - | - | 264.0 MB | 46.5 MB | 49,414 | 24,304 | 3 / 123 npm | 4.9 |

### Starting, in ms (p50 / p95 / p99)

| | Version or help | Status | New home to first answer | After kill -9, with a history |
|---|---|---|---|---|
| Blood | 1.33 / 1.65 / 1.79 | 1.51 / 1.91 / 1.95 | 7.82 / 9.91 / 9.91 | 11.87 / 12.82 / 12.82 |
| Blood tiny | - | - | 3.98 / 6.51 / 6.51 | 21.35 / 23.66 / 23.66 |
| Blood, first version | 1.43 / 1.69 / 1.78 | 1.5 / 1.83 / 2.11 | 7.8 / 10.35 / 10.35 | 10.41 / 12.2 / 12.2 |
| Blood tiny, first version | - | - | 3.61 / 5.27 / 5.27 | 5.73 / 5.91 / 5.91 |
| Rust runtime | - | 3.03 / 3.68 / 9.67 | 24.51 / 31.16 / 31.16 | 20.72 / 22.72 / 22.72 |
| Rust runtime + memory | - | 3.71 / 4.3 / 14.07 | 31.89 / 36.85 / 36.85 | 24.47 / 25.65 / 25.65 |
| tern | 2.62 / 3.1 / 3.51 | 7.44 / 8.65 / 12.89 | 16.06 / 19.36 / 19.36 | 11.53 / 12.6 / 12.6 |
| nib | 2.3 / 3.19 / 4.21 | 5.81 / 8.53 / 11.02 | 17.71 / 20.03 / 20.03 | 17.91 / 21.18 / 21.18 |
| nib Hearth | 2.4 / 2.72 / 2.8 | 5.98 / 6.56 / 6.58 | 14.1 / 17.34 / 17.34 | 18.48 / 20.74 / 20.74 |
| Personal Agent | - | - | 781.16 / 835.5 / 835.5 | 668.71 / 737.89 / 737.89 |
| Personal Agent on a coding CLI | - | - | 643.24 / 678.68 / 678.68 | 683.78 / 696.74 / 696.74 |
| Assistant (host) | 717.36 / 887.78 / 887.78 | 740.8 / 874.33 / 874.33 | 1608.31 / 1817.65 / 1817.65 | 1564 / 1630.94 / 1630.94 |
| Assistant (Workspace) | 740.81 / 850.27 / 850.27 | 776.35 / 861.72 / 861.72 | 1564.27 / 1784.1 / 1784.1 | 1526.22 / 1704.88 / 1704.88 |

### One message and its answer, in ms, without the model (p50 / p95 / p99)

| | Answer | First 100 | Last 100 | A tool call | Turns a second | The same, with the model server | Processor time |
|---|---|---|---|---|---|---|---|
| Blood | 2.84 / 4.08 / 5.21 | 1.62 | 3.31 | 1.15 / 1.74 / 2.27 | 351.6 | 300.9 | 2.43 |
| Blood tiny | 2.07 / 3.07 / 4.27 | 1.13 | 2.5 | 0.88 / 1.36 / 1.64 | 476 | 393.8 | 1.24 |
| Blood, first version | 1.56 / 2.39 / 3.23 | 1.27 | 1.4 | 0.77 / 1.07 / 1.55 | 611.2 | 304.4 | 1.15 |
| Blood tiny, first version | 1.36 / 1.99 / 3.1 | 1.16 | 0.96 | 0.83 / 1.16 / 1.49 | 704.7 | 315.3 | 0.56 |
| Rust runtime | 7.73 / 12.71 / 14.65 | 4.81 | 10.45 | 8.64 / 10.18 / 12.35 | 126 | 98.1 | 6.35 |
| Rust runtime + memory | 9.36 / 14.94 / 18.7 | 6.04 | 12.41 | 10.92 / 13.05 / 17.17 | 103.2 | 82.3 | 7.7 |
| tern | 2.3 / 3.12 / 4.31 | 2.42 | 2.3 | 0.84 / 1.23 / 1.54 | 426.2 | 395.6 | 1.61 |
| nib | 3.45 / 4.61 / 5.6 | 3.17 | 3.49 | 2.2 / 2.96 / 4.1 | 282.4 | 245 | 2.71 |
| nib Hearth | 3.83 / 5.06 / 5.82 | 3.4 | 3.92 | 2.37 / 3.15 / 4.95 | 254.8 | 222.2 | 3.04 |
| Personal Agent | 6.49 / 10.53 / 16.23 | 7.65 | 6.59 | 4.89 / 6.27 / 26.67 | 142.3 | 135.8 | 6.66 |
| Personal Agent on a coding CLI | 281.46 / 302.62 / 332.77 | 281.46 | 281.46 | 25.58 / 34.43 / 34.43 | 3.6 | 3.6 | 289.9 |
| Assistant (host) | 33.17 / 54.81 / 60.96 | 27.2 | 44.88 | 25.18 / 34.74 / 39.25 | 28 | 24.2 | 42.99 |
| Assistant (Workspace) | 31.99 / 52.56 / 58.8 | 26.15 | 48.96 | 26.83 / 31.94 / 39.72 | 29.5 | 25.4 | 42.09 |

### Disk and prompt

| | Written a turn | Kept a turn | First request | About tokens | Tools | Mean request in the long run | Requests a turn |
|---|---|---|---|---|---|---|---|
| Blood | 220.6 KB | 4.5 KB | 7.7 KB | 1,914 | 16 | 30.0 KB | 1 |
| Blood tiny | 244.8 KB | 4.5 KB | 5.0 KB | 1,255 | 9 | 28.5 KB | 1 |
| Blood, first version | 17.1 KB | 0.6 KB | 6.2 KB | 1,562 | 15 | 142.9 KB | 1 |
| Blood tiny, first version | 17.0 KB | 0.6 KB | 3.9 KB | 975 | 8 | 142.4 KB | 1 |
| Rust runtime | 101.9 KB | 5.0 KB | 9.8 KB | 2,445 | 8 | 153.9 KB | 1 |
| Rust runtime + memory | 209.3 KB | 5.9 KB | 13.9 KB | 3,486 | 12 | 154.6 KB | 1 |
| tern | 49.2 KB | 9.3 KB | 1.7 KB | 418 | 5 | 2.8 KB | 1 |
| nib | 129.5 KB | 7.8 KB | 2.6 KB | 647 | 5 | 27.7 KB | 1.02 |
| nib Hearth | 130.2 KB | 8.1 KB | 4.3 KB | 1,085 | 8 | 29.5 KB | 1.02 |
| Personal Agent | 97.0 KB | 4.5 KB | 5.6 KB | 1,407 | 13 | 7.1 KB | 1 |
| Personal Agent on a coding CLI | 1.7 MB | 40.7 KB | 5.9 KB | 1,466 | 13 | 7.3 KB | 1 |
| Assistant (host) | 185.2 KB | 6.0 KB | 68.7 KB | 17,162 | 50 | 253.9 KB | 1 |
| Assistant (Workspace) | 185.0 KB | 6.0 KB | 59.4 KB | 14,857 | 44 | 244.7 KB | 1 |

### Memory, Pss (RssAnon)

| | Processes | After the first answer | After 100 turns | After all turns | What stays up, if it is another program |
|---|---|---|---|---|---|
| Blood | 2 | 3.8 MB (962.6 KB) | 4.4 MB (1.5 MB) | 5.9 MB (3.0 MB) | - |
| Blood tiny | 1 | 1.3 MB (282.6 KB) | 1.4 MB (421.9 KB) | 2.4 MB (1.4 MB) | - |
| Blood, first version | 2 | 3.5 MB (933.9 KB) | 4.1 MB (1.5 MB) | 6.2 MB (3.6 MB) | - |
| Blood tiny, first version | 1 | 1.3 MB (237.6 KB) | 1.5 MB (389.1 KB) | 3.0 MB (1.9 MB) | - |
| Rust runtime | 2 | 9.3 MB (1.7 MB) | 11.6 MB (3.9 MB) | 17.4 MB (9.8 MB) | - |
| Rust runtime + memory | 2 | 10.1 MB (2.2 MB) | 12.6 MB (4.7 MB) | 20.1 MB (12.2 MB) | - |
| tern | 1 | 10.0 MB (1.2 MB) | 11.0 MB (2.1 MB) | 12.6 MB (3.7 MB) | 8.6 MB (1.2 MB) |
| nib | 1 | 10.0 MB (1.5 MB) | 11.4 MB (2.8 MB) | 11.6 MB (3.0 MB) | 7.1 MB (1.0 MB) |
| nib Hearth | 1 | 12.5 MB (1.6 MB) | 13.9 MB (3.0 MB) | 14.1 MB (3.1 MB) | 9.8 MB (974.8 KB) |
| Personal Agent | 1 | 138.1 MB (77.3 MB) | 132.9 MB (72.2 MB) | 285.1 MB (224.3 MB) | - |
| Personal Agent on a coding CLI | 1 | 120.7 MB (59.5 MB) | 126.5 MB (65.3 MB) | 126.5 MB (65.3 MB) | - |
| Assistant (host) | 1 | 206.2 MB (146.1 MB) | 267.2 MB (206.7 MB) | 513.8 MB (453.2 MB) | - |
| Assistant (Workspace) | 1 | 206.7 MB (146.6 MB) | 241.5 MB (181.0 MB) | 550.1 MB (489.4 MB) | - |

### Idle: processor time a minute, wake-ups a second

| | After the first answer | What stays up, if it is another program |
|---|---|---|
| Blood | 0 ms, 0 | - |
| Blood tiny | 0 ms, 0 | - |
| Blood, first version | 0 ms, 0 | - |
| Blood tiny, first version | 0 ms, 0 | - |
| Rust runtime | 0 ms, 0 | - |
| Rust runtime + memory | 0 ms, 0 | - |
| tern | 0 ms, 0 | 43.75 ms, 8.13 |
| nib | 0 ms, 0 | 35.38 ms, 3 |
| nib Hearth | 0 ms, 0 | 54.96 ms, 4.47 |
| Personal Agent | 571.3 ms, 6.87 | - |
| Personal Agent on a coding CLI | 439.6 ms, 5.47 | - |
| Assistant (host) | 1009.84 ms, 9.13 | - |
| Assistant (Workspace) | 1018.23 ms, 8.87 | - |

### Many agents, idle, Pss

| | Agents run | 1 | 10 | 100 | 1,000 | One more, KB | 1,000 that have all answered | 1,000: start to first answer, ms |
|---|---|---|---|---|---|---|---|---|
| Blood | in one process | 3.8 MB | - | 3.8 MB | 3.8 MB | -0.1 | 4.4 MB | 49.7 |
| Blood tiny | a process each | 1.3 MB | 4.2 MB | about 33.5 MB | about 326.7 MB | 318.1 | - | - |
| Blood, first version | in one process | 3.4 MB | - | 3.8 MB | 4.1 MB | 0.7 | 4.7 MB | 9.1 |
| Blood tiny, first version | a process each | 1.2 MB | 3.8 MB | about 29.0 MB | about 281.9 MB | 274.3 | - | - |
| Rust runtime | a process each | 6.0 MB | 16.0 MB | about 115.3 MB | about 1,108.2 MB | 1,077 | - | - |
| Rust runtime + memory | a process each | 6.9 MB | 21.3 MB | about 166.2 MB | about 1,614.2 MB | 1,571 | - | - |
| tern | a process each | 11.1 MB | 24.2 MB | about 155.6 MB | about 1,469.6 MB | 1,426 | - | - |
| nib | a process each | 11.6 MB | 27.5 MB | about 189.1 MB | about 1,802.5 MB | 1,751 | - | - |
| nib Hearth | a process each | 12.5 MB | 28.7 MB | about 190.4 MB | about 1,808.0 MB | 1,755 | - | - |
| Personal Agent | in one process | 138.1 MB | - | 161.1 MB | 356.6 MB | 213.5 | 552.2 MB | 6,692 |
| Personal Agent on a coding CLI | in one process | 120.7 MB | - | 144.7 MB | 353.0 MB | 227.2 | - | 6,065 |
| Assistant (host) | a process each | 206.1 MB | 1,222.5 MB | about 11,422.9 MB | about 113,426.8 MB | 110,681 | - | - |
| Assistant (Workspace) | a process each | 206.0 MB | 1,203.8 MB | about 11,182.5 MB | about 110,969.2 MB | 108,275 | - | - |

### Search over 10,000 messages, in ms

| | Search (p50 / p95 / p99) | Memory | On disk | Restart to first answer |
|---|---|---|---|---|
| Blood | 2.34 / 3.2 / 3.2 | 9.4 MB | 23.6 MB | 149.63 |
| Blood tiny | 2.02 / 2.42 / 2.42 | 5.8 MB | 23.6 MB | 87.93 |
| Blood, first version | 15.78 / 17.69 / 17.69 | 8.9 MB | 2.9 MB | 12.96 |
| Blood tiny, first version | 13.8 / 15.95 / 15.95 | 4.2 MB | 2.9 MB | 6.56 |
| Rust runtime | it has no tool for it | - | - | - |
| Rust runtime + memory | 6.87 / 9.07 / 9.07 | 21.7 MB | 14.0 MB | 42.08 |
| tern | it has no tool for it | - | - | - |
| nib | 8.44 / 9.23 / 9.23 | 12.1 MB | 25.7 MB | 20.3 |
| nib Hearth | 8.65 / 9.48 / 9.48 | 14.4 MB | 26.8 MB | 27.84 |
| Personal Agent | 8.27 / 28.84 / 28.84 | 420.8 MB | 6.5 MB | 602.74 |
| Personal Agent on a coding CLI | not run: it is the search of the Personal Agent | - | - | - |
| Assistant (host) | 41.2 / 57.59 / 57.59 | 554.0 MB | 18.2 MB | 1695.56 |
| Assistant (Workspace) | 36.58 / 59.04 / 59.04 | 515.4 MB | 18.2 MB | 1501.19 |
<!-- end -->

## What the numbers include

**Time.** The model is a process of its own. It writes down when a request has arrived and when its answer has left. That time is taken off, and the rest counts as the harness. The rest includes the way to the program and back, because a user waits for that too. Each table value is the middle one of three runs. Every run began with a load below 1.

**Programs and what is installed.** "Programs" is what was compiled. "Installed" is everything that has to be there to run, with Node, `node_modules` and the prompt files. For the two JavaScript families Node is about 125 MB of that. Blood's broker also loads OpenSSL from the system when it first needs TLS, and that is not counted. Code Mode is inside Blood's program. tern and nib have a helper program for it, which has its own column. The checkouts of the JavaScript systems are counted as they are, with their tests and docs, which are a few MB. In Blood webhooks and web pages are inside `harness`. In its first version they were two more programs of 0.3 and 0.4 MB, which are not counted.

**Lines of code.** Lines that are not blank and not only a comment, in the packages that end up in the program. Tests are counted apart. A Personal Agent is counted with the Rust crates that its policy program needs. tern is about two fifths of Blood, and does less. The assistants are about three times as large, and do much more.

**Packages.** Packages by other people, asked for by name and in all. Blood has none, which is only possible because its standard library is large and comes with the compiler. That library and the compiler are young, and are the largest risk in this comparison.

**Clean build.** From an empty target folder with everything downloaded, with three jobs. tern and nib do not include their Code Mode helper, which takes another 4 to 8 minutes. The assistants are not compiled, so theirs is only the installation of packages. The load was between 1 and 3 during some of the Rust builds, so take these as rough.

**Starting.** "New home to first answer" is from starting the program to having the first answer, in a home that was just set up. The Rust runtime has no version command. The Personal Agents have no commands like that at all. An empty program takes 1.9 ms here, so Blood's `help` is as fast as this can measure.

**After kill -9.** The programs are killed after about 1,050 turns, with everything they started, and started again. Blood has to read what was written since its table was last brought up to date, here everything. After a second of rest it is up to date, and then this takes 11 ms. The Personal Agent on a coding CLI has 120 turns of history here.

**One answer.** 1,000 messages one after the other in one conversation. The coding CLI got 100, because each takes 0.3 seconds. In the Rust runtime a message is a signed webhook, and a turn ends when the model calls `sleep`. It sends no answer, so its turn does less than the others.

The first Blood version, tern and nib were measured together, one after the other, because the machine is not equally fast every day. Three runs of Blood on that day gave 1.25, 1.56 and 1.60 ms. The newest version was measured by itself, later.

Blood is slower than in its first version for two reasons. Before each turn it looks through the whole life for what matters now, and while the model thinks the agent goes to rest and is woken for the answer. The first makes requests smaller, and the second lets thousands wait.

tern picks a few old messages for each request, 2.8 KB on average. Blood sends the conversation of the last minutes with what it looked up, 29 KB on average here, where nobody ever pauses. With a pause of five minutes most of it is put away. The first version sent everything, 143 KB on average. Blood also passes each request through the broker, a second process that holds the keys. `tiny` does without it.

**A tool call.** From the end of the answer that asks for a tool to the next request. The tool keeps a short note: `remember` in Blood, nib and the Personal Agents, `note_save` in tern, `memory_write` in the Rust runtime, and `write` with a file in the assistants. The Rust runtime commits each change of a memory file to git, which is most of its time.

**Disk.** "Written" is what the kernel sent to the disk for the program and its children, for each message. "Kept" is how much its folder grew. Blood writes one log, the newest state after each turn, and the numbers for its search, and keeps 4.6 KB for each message. Old states go once their file is full. The first version kept 0.6 KB. The others use SQLite, which writes whole pages and an index.

**The first request.** The whole request for "hello", with the tools that are on after setup. Tokens are bytes divided by 4, which is only a guess. tern is the smallest with 5 tools. The assistants send 44 and 50 tools and about 15,000 to 17,000 tokens before anything has happened.

**Memory.** Pss shares out pages that processes have in common. RssAnon is what the program allocated itself. Helpers that run only during a turn are not in it, such as the coding CLI. Blood grows from 3.4 to 5.8 MB over 1,000 messages. Most of that is memory that was freed and that the allocator keeps.

**Idle.** 15 seconds without messages. tern and nib have another program that stays up for reminders, `tern serve` and `nib up`, and that is the one to compare with Blood and the Rust runtime. An earlier run of this comparison, at commit 3d41792, found Blood waking up once a second for nothing. That was a fault. It used 3 ms of processor time a minute. It is fixed in 2a81335, and there is a test for it. Now it does not wake up at all, like the Rust runtime.

**Many agents.** Blood and the Personal Agents hold many agents in one process, so 1,000 were measured. For the others 1 and 10 processes were measured. **Their numbers for 100 and 1,000 are guesses**: the first process, plus the mean of the next nine for each one more. The proxy of the Rust runtime can be shared, so it is left out there.

**Search.** 5,000 messages and their answers, and then 20 searches for two words that are both common. The time is from the call to the next request, so it includes a turn's work. Blood keeps a number for every word of every passage and goes through those of the words it looks for. Its first version read the whole log each time. The Rust runtime with memory was searched too, but its messages are webhooks without words, so its index is smaller than the others. tern looks up old messages by itself for each request, and has no tool for it. The coding CLI was not run, because it has the search of the Personal Agent.

## What was not measured

- Quality, cost and behaviour with a real model.
- Time with TLS. All requests went over plain local connections.
- Memory during a turn.
- Browsers, voice, mail and other parts that are off after setup.
- The assistants with 100 or 1,000 agents. They would need about 11 and 110 GB.

## Doing it again

```sh
tools/versus.py --build            # everything, from clean. It takes some hours
tools/versus.py --only blood       # only what you changed
```

The script builds each earlier version from its commit in this repository, so those commits have to be fetched. It needs Rust, Node 22 and, for the Personal Agents, Node 24. A system that is not built is skipped, with the reason, and keeps its old results.
