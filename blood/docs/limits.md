# Limits

## What isn't Blood

All of the runtime's own code is Blood: about 17,200 lines without blanks, comments and tests. Python is used for tests, measuring and the demo, and nothing that is installed needs it.

A running harness also uses these:

| What | Why | Cost | What would remove it |
| --- | --- | --- | --- |
| Linux and glibc | System calls and threads | Part of the system | A static build, which Blood doesn't offer for programs that load a library |
| OpenSSL 3, only in the broker | TLS to providers. Loaded at the first request that needs it | Part of most systems. 6 MB of memory once used | An audit of Blood's own TLS |
| curl, only if an agent may read web pages | TLS to any site, by the `page` program | Part of most systems | An audit of Blood's own TLS |
| bubblewrap, only if an agent may run programs or has a part that is one | The sandbox | 72 KB, and about 6 ms for each program | Setting up namespaces from Blood. The sandbox is where a mistake costs most, so it stays with the tool that many people look at |

## What it can't do yet

- **Linux only.** macOS and Windows would need other sandboxes and other ways to wait.
- **The page is for this machine only.** To see it from elsewhere, use `ssh -L`. Limits, permissions and skills are files, and no face changes them.
- **The page takes 11 MB of files with a message.** It makes large pictures smaller. `/file` in the terminal and `harness ask --file` take 20 MB. Neither the page nor the terminal shows pictures.
- **A note you leave** is in sight when a conversation begins, and later only comes up when its words fit what you say.
- **Taking back** (`/undo`) covers what she changed with her own tools for files, for the last 30 turns that changed any. What a program changed isn't kept, and a file that somebody changed since stays as it is. What was sent or paid can't be taken back.
- **What a stopped answer cost** is never said by a provider. It counts as what went out and 1,000 tokens for each second begun, which is more than nearly every model writes, so her daily limit can only be reached too early.
- **The C library is the small agent.** It has your tools, notes, reminders and history, but no programs, MCP or workers, and a message can't interrupt a call that is under way. It still needs the broker beside it. There is no WASM build.
- **No sound.** A recording is kept, and nothing here listens to it. A part can, and [channels](channels.md#voice) shows how.
- **A question to a file** (`look` with `ask`) reaches the first 200,000 bytes of it in one go. The agent is told where it stopped and can ask again from there. The answer is a model's, and may be wrong.
- **PDFs are read as text,** by `pdftotext` if it is installed. Scans and drawings in them are lost. Office documents can't be read.
- **Pictures were tried with one real model,** in both of OpenAI's formats, and with a stand-in for Anthropic's.
- **The small programs and the C library take no files.**
- **OpenAI's Responses was tried with one model,** GPT-6 Luna, for tasks, tools, pictures and cached conversations. What a model thought is sealed for the account it came from, so after a change of account or provider in the middle of a conversation, requests may be refused until that conversation is put away.
- **Side by side:** what a model asks MCP servers to read in one step goes out at once, up to 16, and so do the readers of what strangers wrote and of files the agent asks something. So do tools of parts that say they only read. What changes something goes one after the other.
- **Channels:** the terminal, the browser, Telegram, webhooks both ways, scripts, Agent Workspace as an example in Python, and any other you write. Mail has a channel in `consumers/mail`, tried with a pretend server only. Files in Agent Workspace aren't carried.
- **`harness phone` serves one agent**, and only in private chats. Albums come as a message each, and changes to a message are ignored. It was tested with a stand-in for Telegram and never with the real service.
- **Pull requests** need [the part for GitHub](../sdk/examples/js/github.js). It sends text files through GitHub's API, as one commit each time, so the commits there aren't the ones here, and your own `main` moves only when you pull. It has been tried with a pretend GitHub on a real git repository, and not yet with the real one.
- **Web pages are read without a browser,** unless you add [the part that has one](../sdk/examples/python/browser). It needs a Chromium on the machine and about 600 MB of memory while it reads a page. It sends nothing, so it can't sign in, and searches that a page does with `POST` stay empty. Some sites refuse it as a robot. The assistant pack has a part that searches with Brave, for which you need a key.
- **Workers share the work area** and can't change what another worker has, or each gets a copy of its own with `git yes`. A copy starts from the last commit, so it has none of what isn't committed. The agent brings what was done there back as a branch, and merges it. It can't push, rebase or throw changes away, and workers have no git. In a repository that keeps track of a file it may not see, such as `.env`, a merge that isn't a plain step forward stops, and you have to do it.
- **No signing in with an account.** Providers need an API key.

## Weak spots

- **One failure of a test has no explanation.** The test kills the harness at random moments while bills are paid. In 2 of some 660 lives an agent stopped answering until the test gave up. No bill was paid twice. A busy provider, many kills in a row and a broker that ends late were tried as causes, and none of them did it. The test now keeps all it needs to explain the next one.
- **Blood is a pre-alpha** and promises no compatibility before 1.0. The compiler is pinned for that reason. Its HMAC is used for webhooks, and it isn't audited either.
- **The limits on a sandboxed program are for accidents:** 4 GB for each process, 1,024 processes, 1 GB in `/tmp`, and 10 minutes. Many processes together can still fill the memory, and root may start any number. The limits need `prlimit` from util-linux. A program can see `/etc`.
- **A part that is a program can fill the memory too.** Its limit is for each of its processes. It sees all that is in `/usr`, and nothing of `/etc` but where libraries are.
- **Every program of the same user can read the keys.** They are in files only that user can open. Agents can't, because of the walls and the sandbox.
- **Whoever can open the socket speaks as the owner.** The same goes for whoever holds the phone that `harness phone` is paired with. Without `approve yes` in `people` they can talk and can't allow anything.
- **Telegram can read what goes through it.** Messages to bots aren't encrypted end to end.
- **A crash right after an answer can show it twice** to whoever is watching. The agent tells it again if it couldn't note that it had. It was 1 of 5,000 in the last run. The files that `harness phone` sends from have a key, so there it comes once.
- **A letter to many at once that is sent twice** with the same key makes those who are waiting for a model ask again. It is still answered once.
- **A crash of `harness phone` right after it sent something** leaves it unsure if that arrived, and Telegram has no way to ask. It tries to change the next 30 messages by their number, which only works on one that is there. If more than 30 came in between, it is sent again. If Telegram ever answers this differently, a message can come twice.
- **If the power fails** and not only the program, the note of what a channel was sending can be older than what it sent. Then something comes twice.
- **Whoever runs the service behind `webhook` can speak as anyone in `people`,** you included. So can whoever has its secret.
- **A picture can have orders in it.** One that the owner sends is shown to the model as it is.
- **An address can carry a message.** An agent that may read any page can put what it knows into the address, and the site sees it. Set the tool to `ask` for an agent that knows secrets.
- **Code Mode has limits on steps and memory, and none on time.** Tools it calls have their own.
- **A model call that an urgent message interrupts is paid for** and its words are dropped.
- **Webhooks in GitHub's style carry no time.** An old one that is sent again is only recognized by its id.
- **A trap in the broker ends every call in progress.** It is started again, and the calls are made again.
- **Each agent that waits for its model holds an open socket, and the broker holds two.** Both programs ask for as many open files as the system allows. With TLS each also takes some 50 KB in the broker. The broker takes 20,000 calls at once, and more wait at its door.
- **It sometimes does things twice.** In 8 sealed lives of six simulated weeks, 14 of 160 promises were carried out twice, and 3 since the reasons that we found were fixed ([journal](journal.md#after-the-judgement-24-december-2026)). Exactly the same order is held back once. The same message in other words isn't.
- **A provider may refuse a harmless request.** OpenAI did that 3 times in about 20,000. The harness asks again, up to four times, and then rests until the next day or until you write.
- **A deletion is only as good as the agent.** If it says that something is gone and hasn't used `forget`, the words can come up again.
- **`forget` takes words out of an agent's sight and not off the disk.** Only `harness remove` does that, for the whole agent.

## Measured, and not as good as hoped

- **The store takes about three times the size of the words.** 159 KB for 54 KB in [Infinity's benchmark](research/speed.md#its-benchmark-on-the-same-machine), where Infinity takes 104. The state repeats the conversation that the log has too.
- An answer takes 2 to 3 ms and not less than one. It waits for the disk, looks through the past, and wakes the agent twice.
- Without a disk it takes about 0.05 ms longer than the fixed baseline, 5 to 7%, though it computes less. [Nobody knows why](journal.md#what-the-last-measurements-found-25-december-2026).
- A burst of messages to 500 agents at once takes 317 ms. The first version, which had no store, took 172.
- A request of a long life has 12.2 KB on average, and had 10.3 before notes and rules grew.
- A search for a word that is in every message still goes through all of them: about 94 ms and 100 MB for a million messages, and under 1 ms for 10,000.
- The lookup before a turn gets slower as a life gets longer: 3.1 ms after 9,900 turns and 5.9 after 29,700, without a disk. At the start of a life it is 0.03.
- It goes by words. On questions that nobody had seen, the answer was in sight for about three in four. [The journal](journal.md) has the details.
- In the first month of a life, sending the whole conversation shows more than looking things up: 38 of 42 answers were in sight, and 29 with the lookup. The setting `keep` gives that back, for about four times the bytes.
- After thousands of turns one agent's process holds up to about 8 MB, from 2.7 at the start. It stops growing there. Most of it is memory that was freed and that the allocator keeps.
- After a burst of 500 agents at once the process holds about 10 MB.
