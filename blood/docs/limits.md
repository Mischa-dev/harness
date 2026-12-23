# Limits

## What isn't Blood

All of the runtime's own code is Blood: about 12,500 lines without blanks, comments and tests. Python is used for tests, measuring and the demo, and nothing that is installed needs it.

A running harness also uses these:

| What | Why | Cost | What would remove it |
| --- | --- | --- | --- |
| Linux and glibc | System calls and threads | Part of the system | A static build, which Blood doesn't offer for programs that load a library |
| OpenSSL 3, only in the broker | TLS to providers. Loaded at the first request that needs it | Part of most systems. 6 MB of memory once used | An audit of Blood's own TLS |
| bubblewrap, only if an agent may run programs | The sandbox | 72 KB, and about 6 ms for each program | Setting up namespaces from Blood. The sandbox is where a mistake costs most, so it stays with the tool that many people look at |

## What it can't do yet

- **Linux only.** macOS and Windows would need other sandboxes and other ways to wait.
- **The page is plain.** `harness web` shows conversations and open questions, for this machine only. Settings, skills and notes are files. The page has no Markdown and no pictures.
- **The C library is the small agent.** It has your tools, notes, reminders and history, but no programs, MCP or workers, and a message can't interrupt a call that is under way. It still needs the broker beside it. There is no WASM build.
- **No pictures, sound or files in messages.** Text only.
- **Channels:** the terminal, webhooks, scripts and Agent Workspace. Anything else, such as Telegram, needs an MCP server or a small program that talks to the socket.
- **Workers share the work area** and can't change what another worker has. There are no separate git worktrees. The agent can commit and change branches with `git yes`. It can't push, merge, rebase or throw changes away, and workers have no git.
- **No signing in with an account.** Providers need an API key.

## Weak spots

- **Blood is a pre-alpha** and promises no compatibility before 1.0. The compiler is pinned for that reason. Its HMAC is used for webhooks, and it isn't audited either.
- **The limits on a sandboxed program are for accidents:** 4 GB for each process, 1,024 processes, 1 GB in `/tmp`, and 10 minutes. Many processes together can still fill the memory, and root may start any number. The limits need `prlimit` from util-linux. A program can see `/etc`.
- **Every program of the same user can read the keys.** They are in files only that user can open. Agents can't, because of the walls and the sandbox.
- **Whoever can open the socket speaks as the owner.**
- **Code Mode has limits on steps and memory, and none on time.** Tools it calls have their own.
- **A model call that an urgent message interrupts is paid for** and its words are dropped.
- **Webhooks in GitHub's style carry no time.** An old one that is sent again is only recognized by its id.
- **A trap in the broker ends every call in progress.** It is started again, and the calls are made again.

## Measured, and not as good as hoped

- A turn costs more as the conversation grows, about 0.3 ms at the start and 1.2 ms at 250 KB, because an agent is read from disk each time it wakes and the whole conversation is sent to the model.
- After thousands of turns one agent's process holds up to about 8 MB, from 2.7 at the start. It stops growing there. Most of it is memory that was freed and that the allocator keeps.
- After a burst of 500 agents at once the process holds about 10 MB.
