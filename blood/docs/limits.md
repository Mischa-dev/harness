# Limits

## What isn't Blood

All of the runtime's own code is Blood: about 45,000 lines without blanks, comments and tests, for all its programs together. Python is used for tests, measuring and the demo. The programs that are installed don't need it, and [some of the packs](../packs) do.

A running harness also uses these:

| What | Why | Cost | What would remove it |
| --- | --- | --- | --- |
| Linux and glibc | System calls and threads | Part of the system | A static build, which Blood doesn't offer for programs that load a library |
| OpenSSL 3, only in the broker | TLS to providers. Loaded at the first request that needs it | Part of most systems. 6 MB of memory once used | An audit of Blood's own TLS |
| curl, only if an agent may read web pages | TLS to any site, by the `page` program | Part of most systems | An audit of Blood's own TLS |
| bubblewrap, only if an agent may run programs or has a part that is one | The sandbox | 72 KB, and about 6 ms for each program | Setting up namespaces from Blood. The sandbox is where a mistake costs most, so it stays with the tool that many people look at |

## What it can't do yet

- **Linux only.** macOS and Windows would need other sandboxes and other ways to wait. [Which parts, and what a port takes](install.md#mac-and-windows). WSL 2 and a Linux machine inside a Mac weren't tried.
- **No archive is offered for download,** none is signed, and this repository has no licence yet. [What there is](install.md#build-the-archives).
- **The page is for this machine only.** To see it from elsewhere, use `ssh -L`. Limits, permissions and skills are files, and no face changes them.
- **The page takes 11 MB of files with a message.** It makes large pictures smaller. `/file` in the terminal and `harness ask --file` take 20 MB. Neither the page nor the terminal shows pictures.
- **A note you leave** is in sight when a conversation begins, and later only comes up when its words fit what you say.
- **Taking back** (`/undo`) covers what she changed with her own tools for files, for the last 30 turns that changed any. What a program changed isn't kept, and a file that somebody changed since stays as it is. What was sent or paid can't be taken back.
- **What a stopped answer cost** is never said by a provider. It counts as what went out and 1,000 tokens for each second begun, which is more than nearly every model writes, so her daily limit can only be reached too early.
- **The C library is the small agent.** It has your tools, notes, reminders and history, but no programs, MCP or workers. A program can stop it, and has to wait to say something new. It still needs the broker beside it. There is no WASM build.
- **No sound by itself.** A recording is kept, and nothing listens to it until you set up [Voice and media](../packs/voice/README.md), with a speech engine of yours or a service. No calls, and nothing live.
- **A question to a file** (`look` with `ask`) reaches the first 200,000 bytes of it in one go. The agent is told where it stopped and can ask again from there. The answer is a model's, and may be wrong.
- **PDFs are read as text,** by `pdftotext` if it is installed. Scans and drawings in them are lost. Office documents need [the pack for them](../packs/office/README.md).
- **Pictures were tried with one real model,** in both of OpenAI's formats, and with a stand-in for Anthropic's.
- **The small programs and the C library take no files.**
- **OpenAI's Responses was tried with one model,** GPT-6 Luna, for tasks, tools, pictures and cached conversations. What a model thought is sealed for the account it came from, so after a change of account or provider in the middle of a conversation, requests may be refused until that conversation is put away.
- **Side by side:** what a model asks MCP servers to read in one step goes out at once, up to 16, and so do the readers of what strangers wrote and of files the agent asks something. So do tools of parts that say they only read. What changes something goes one after the other.
- **Channels:** the terminal, the browser, Telegram, webhooks both ways, scripts, [seven messengers from a pack](messengers.md) that were only tried with stand-ins, Agent Workspace as an example in Python, and any other you write. Mail has a channel in `consumers/mail`, tried with a pretend server only. Your own mail and calendar are in [packs/office](../packs/office/README.md), which says what it can't do. Files in Agent Workspace aren't carried.
- **A channel or a model in a package reaches the world by HTTP only,** through its broker, which can't keep a WebSocket open and speaks no IMAP. Such a channel asks for news again and again, or lets the other side hold the request. Nobody can call it from outside. There is an SDK for Python, and for everything else the protocol in [channels.md](channels.md#the-narrow-socket-for-any-other-language). It was tried with two services that are only pretended.
- **`harness phone` serves one agent**, and only in private chats. Albums come as a message each, and changes to a message are ignored. It was tested with a stand-in for Telegram and never with the real service.
- **Pull requests** need [the part for GitHub](../sdk/examples/js/github.js). It sends text files through GitHub's API, as one commit each time, so the commits there aren't the ones here, and your own `main` moves only when you pull. It has been tried with a pretend GitHub on a real git repository, and not yet with the real one.
- **Web pages are read without a browser,** unless you add [the part that has one](../sdk/examples/python/browser). It needs a Chromium on the machine and about 600 MB of memory while it reads a page. It sends nothing, so it can't sign in, and searches that a page does with `POST` stay empty. Some sites refuse it as a robot. [The pack for research](../packs/research/README.md) has a browser that fills in forms and stays signed in, and has a list of what it can't recognise, such as a link that changes something when it is only opened. The assistant pack has a part that searches with Brave, for which you need a key.
- **Workers share the work area** and can't change what another worker has, or each gets a copy of its own with `git yes`. A copy starts from the last commit, so it has none of what isn't committed. The agent brings what was done there back as a branch, and merges it. It can't push, rebase or throw changes away, and workers have no git. In a repository that keeps track of a file it may not see, such as `.env`, a merge that isn't a plain step forward stops, and you have to do it.
- **No signing in with an account for a model.** Providers need an API key. [For services and MCP servers](signin.md) there is a sign-in, which was never tried with a real one.
- **[Agents in Git](agents.md) are looked at in the terminal** and through `--json`. The page shows no plans, and there is no library for other languages. There is no module for NixOS.
- **Two agents with the same name for a key use the same key.** A definition can only name it, and `route` lines in `broker.settings` are for the whole home. To keep them apart, one of the parts needs another name for its key.
- **An archive behind an https address** is fetched by the program that also reads web pages. That was tried with a repository on this machine and a folder, and never with a real server for archives.
- **A backup isn't encrypted,** and one agent comes back from it only while the harness is stopped. Keys stay out of it only where the harness knows them for keys ([what is in it](moving.md#a-backup)).
- **What only the log knows is only as good as the log** ([operations](operations.md)). It doesn't say which model a reader was, what the daily limit was last week, or by which settings a decision was made. So `harness cost` says `not noted`, and `harness replay` goes by the settings of now. All of these go through the whole life each time. For one of 2,000 turns `cost` took 0.03 seconds and `replay` 2, on a busy machine, as it packs the state at each event.
- **`harness health` sees what is on the disk.** A clock that jumped ahead and was never set back can't be told from a right one. A store that is damaged far back is found by `harness replay` and not by it. It asks no provider, so one that went down while nobody asked is found by `harness doctor`.
- **Traces go out when somebody calls `harness trace --otel` or `--send`,** and not by themselves while something happens. No real collector has received any from here.
- **`harness service install` knows systemd only,** and one harness for each user. It was tried with systemd 255 of Ubuntu 24.04 in a container that was restarted and cut off (`container/machine.py`), and not on a machine with a kernel of its own, nor with another systemd.
- **An update is as good as what is looked at.** `harness update` sees whether everyone starts, answers and is well for some seconds ([install](install.md#update)). It asks no model and doesn't see bad answers. It knows the harness that runs and the home of whoever types it, and no other home that rests. One that a unit of your own runs is started again without that unit, as `harness restart` does it. Everyone is away for a moment, and for up to a minute if it goes wrong.
- **Programs change places in one step only where the file system can do that,** which was tried on ext4, tmpfs and overlayfs. Elsewhere, such as on NFS, there is an instant without a folder at the old name, and after an end just then you type `sh ~/harness.turn/install.sh --back`. The archive `embedded` has no program for that step, so there it is always so. The folder above has to be one that you can write to.

## Weak spots

- **A clock that is set back by an hour while an agent waits for a busy provider** adds that hour, unless the owner writes. A question that was on its way to a model when the machine went to sleep can take up to five minutes more until it counts as lost, because the connection looks alive for that long.
- **A provider that is down makes an agent wait** for 2 seconds, then 4, up to 10 minutes. `harness status` says so, and when it asks again. It asks at once when its owner writes something new, which doesn't make the next pause longer, and not when the same message is sent again under its key.
- **Blood is a pre-alpha** and promises no compatibility before 1.0. The compiler is pinned for that reason. Its HMAC is used for webhooks, and it isn't audited either.
- **The limits on a sandboxed program are for accidents:** 4 GB for each process, 1,024 processes, 1 GB in `/tmp`, and 10 minutes. Many processes together can still fill the memory, and root may start any number. The limits need `prlimit` from util-linux. A program can see `/etc`.
- **What `reach` lets through is held to a host, and not to what is said there.** The harness sees the name of a host and how much goes there. All else is encrypted from the program to the host, and we don't break that open. So it can't see:
  - what is sent. A registry that takes uploads is a way out for data, and so is a name that is asked for at one that looks it up elsewhere, as Go's proxy does
  - whether a program asks for another site after the greeting. Where many sites share one front, such as at a large CDN, a program can greet the one you named and ask for another. The front may refuse that. We can't tell
  - which address a name leads to, if you go out through a proxy of your own
- **A server in a box that you look at** is a page like any other, written by whoever wrote the program. It runs in your browser, which has your network, and it could tell somewhere else what it was given. Every program on this machine can open that port while the job runs.
- **An answer for a channel that nobody opens waits for ever.** What an agent wants to tell somebody on a channel lies in `agents/NAME/out` until that channel's program fetches it. That is on purpose, so nothing is lost while a channel is down. After you take a channel away for good, delete what is left there.
- **A message that is longer than the model takes** is shown to it by its start and end, and it reads on with `more`: always past 256 KB, and earlier if the provider says that it was sent too much. So with 1 MB she reads what she looks for and not all of it. For a model with a small window, set its `context` too, or each long conversation is refused once before older results are put away.
- **A program that outlives a kill.** A sandbox asks the system to be ended with whoever started it, a moment after it began. If the harness is killed within that moment, the program stays. A packaged channel then finds its door shut, so it gets no key and no letter, and it ends by itself within seconds if it uses our library. A command of an agent goes on to its end.
- **The program that looks after packaged channels** waits 30 seconds after a start that went wrong, and only then it is tried again. If it can't be started at all, or is killed each time, it is tried three times within 1.3 seconds, and then again when an agent wakes or a channel changes.
- **A channel from a package is believed about who wrote,** as any channel is, and a model from a package about what it cost. One that says it used no tokens is never stopped by a limit in dollars. Nobody checks either. What it may reach is held from outside. Its key is taken out of an answer only as it is: a host that means to give it away can write it in another way.
- **What isn't noticed about a program that stays:** a channel that still takes what agents say but doesn't hear people any more, and a folder of data that grows without end. Its memory is counted for each process, as for parts. It can use the processor as much as it likes.
- **What takes longer than 10 minutes** needs [packs/execution](../packs/execution/README.md): up to a day, on this machine, in a container or on another machine. In a box the memory is still counted for each process, and nothing limits its disk while it runs. Podman was never tried, and there is only a template for the cloud.
- **Merge requests on GitLab, Gitea and Forgejo** were only tried with stand-ins, and [coding programs as workers](../packs/developer/README.md) only with a pretend model. What such a worker costs isn't in the agent's limit.
- **A part that is a program can fill the memory too.** Its limit is for each of its processes. It sees all that is in `/usr`, and nothing of `/etc` but where libraries are.
- **An agent can't be given files around its own rules,** but these aren't seen: a home that is mounted a second time somewhere else, a link in one of more than 5,000 folders of a home, and what an MCP server does that you wrote into `servers` by hand or added with `--outside`, which runs with your rights. [`harness server add`](servers.md) puts it into the sandbox. A link that you add while it runs counts at once in the home itself, in `parts/`, and in the agent's own folder with its `parts/` and `checks/`. Anywhere deeper it counts from the next start on.
- **Between the look at a work area and the start of a program in it** there is an instant. Another agent that can write in the folder above it could put a link there in that instant. Each start looks again, so it would have to hit it each time. To close it, every mount has to come from a folder that was opened before the look. Bubblewrap can do that, and this harness doesn't yet.
- **`harness copy` that is killed halfway** leaves a folder `.copy-NAME` in the home, and maybe a life that nobody has. Both do nothing, and the name is still free. `harness agent doctor` finds the folder. The life stays in the store.
- **An agent whose usual `files` is a link into another agent's folder** is only noticed when a line `files` says so.
- **A part can't ask everything it would need to know.** At `call` it isn't told whether the turn has read words from outside. It can't plan its own next look for a time that comes up later, only leave a reminder that wakes the agent. And it doesn't hear of a note that is changed with `harness memory` or on the page, only of one that is forgotten there.
- **Words that are only in a kept file** and never came up in a conversation can't be forgotten by naming them: the harness says that nothing has these words. Files go with the words of the message they came with, with their name, or with what was read from them.
- **What comes up by itself can't come from a service on the web.** `recall` of a part gives back only words that count as the owner's own, so whatever stands there has to be an MCP server that you call `trusted`.
- **Tools of a server that only a part needs are offered to the model too.** The part has to take them out of the request and refuse them, as [the memory in the learning pack](../packs/learning/memory/recall.js) does. One whose arguments aren't flat isn't there for a part by its name at all.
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

- **A check runs the work that it checks.** Code that is made to deceive its own test can do so, because both run in one process. The history of a repository isn't in the copy, so a check can't use `git`. Code beside a test can also print what a test runner prints.
- **A verdict knows the checker as far as its line names it.** Of a program and of each absolute path in the line, it notices when one is replaced. It doesn't see what such a program loads by itself, or a path inside quotes, as in `bash -c "/opt/x"`.
- **What a part saw outside may be different by now.** The verdict says "holds as of when it was asked".
- **Letters from another alphabet that look like ours aren't noticed.** An agent can write a line that looks like the verdict with a Cyrillic "е" in it. `harness proof` and the field `proof` can't be imitated.
- **`same` is about one turn.** The next one starts from how things are then.
- **Workers are held to a `must` only once.** A worker is held to the lines in its own task when it is done, and with a copy of its own (`git yes`) to yours as well. What a later one breaks shows only in what you asked of the whole, unless you add [the check `delegation`](../checks/delegation/README.md).
- **Files of your checks aren't secret from the work that they check.** They lie beside it while a check runs, and what the check prints when it fails goes back to the agent. A program that an agent wrote could read and print them there. No agent can open them, and no line that an agent writes for a worker gets them. A test that has to stay secret belongs behind a program or a part of yours that only says yes or no.
- **What workers reported isn't in `.did.json`.** A check that wants to know has to bring a part of its own.

## Measured, and not as good as hoped

- **The store takes 7 to 20 times the size of the words.** 7 with long answers and 20 with short ones, after 1,100 turns and after 9,900: 67 MB for a year of 27 short turns a day. What was looked up for a turn is kept with it, about 2.5 KB, so that it can be seen later and sent again as it was. Old states are only cleared away once there are 64 MB of them. This page said "about three times" before, from [a benchmark](research/speed.md#its-benchmark-on-the-same-machine) in which nothing is looked up.
- An answer takes 2 to 3 ms and not less than one. It waits for the disk three times, one after the other, looks through the past, and wakes the agent twice. The disk of the machine that was measured says after 0.04 ms that something is safe. On one that needs 10 ms, an answer takes 33.
- A burst of messages to 500 agents at once takes 323 ms. The first version, which had no store, took 168.
- A request of a long life has 12.2 KB on average, and had 10.3 before notes and rules grew.
- A search for a word that is in every message still goes through all of them: about 94 ms and 100 MB for a million messages, and under 1 ms for 10,000.
- **A turn gets slower as a life gets longer.** With a model that answers at once and without a disk, half of all turns take less than 1.7 ms after 1,100 turns and 4.7 after 9,900 with short answers, or 14 with long ones. Nearly all of it is the lookup, going through the lists of common words.
- It goes by words. On questions that nobody had seen, the answer was in sight for about three in four. [The journal](journal.md) has the details.
- In the first month of a life, sending the whole conversation shows more than looking things up. In the sealed judgement 38 of 42 answers were in sight, and 29 with the lookup of that time. With today's it is 93 of 103 on the three open sets, where everything would be 103. The setting `keep` gives that back, for about four times the bytes.
- After thousands of turns one agent's process holds up to 11 MB while it talks, and 2 to 4 MB when it rests, from 1.3 at the start. All threads take their memory from one place for that, which costs 0.15 ms per turn when eight agents work at the same moment. With TLS, which a real provider needs, the broker takes about 1 MB of its own more, and 6 MB with the shared pages of OpenSSL.
- After a burst of 500 agents at once the process holds about 10 MB.
- A message of 4 MB takes 0.4 s in the turn after it. Then its words are sorted, and a turn takes as long as any other.
- Each note adds about 10 microseconds to every turn, because all of them are looked through.
- `harness show` and the search in the page read a whole life: 0.1 s after 9,900 turns. While several clients do that without a pause, other agents take 14 to 18 ms for a turn and not 2.
- A file of 20 MB in a message holds up all others for some 70 ms, once.
- After `harness rename` other agents and your own programs still use the old name, until you tell them. If it is killed right before it changes a channel's settings, that channel leads to nobody, and you write its `to` line yourself.
- A life whose folder you deleted by hand stays in the store. `harness remove` is what erases one.
- `harness copy` of a life of 9,900 turns takes 2 s.
