# The harness in Blood

A small runtime for agents that live for years: they remember, wake when something happens, use tools, hire helpers, ask before they do something risky, and survive being killed at any moment. It is written in [Blood](https://blood-lang.org).

```text
$ harness
There is nothing at ~/.harness yet, so this sets it up. It takes a minute, and ctrl-c leaves nothing behind.

Whose models?
  1  Anthropic
  2  OpenAI
  3  anything that speaks like OpenAI, such as a model on this machine
```

After that you talk with it. Tell it "every weekday at eight, tell me what is due today", and it does. It is there when you close the terminal, on your phone and in your browser as well, and it is small: 6.7 MB on disk for the usual five programs and 12.5 for all of them, 1.1 MB of memory of its own while it waits, and no processor.

**Status:** complete enough to use, tried with a small model on one machine and with no real account. What it adds is that it remembers, wakes, asks and survives. It doesn't make the model cleverer: on new tasks it finished no more than a plain loop and cost about twice as much ([the report](docs/phase-two.md)). The Rust runtime in this repository is still the one that is deployed.

## Try it

You need Linux with glibc on x86-64 or ARM64, and an archive with its `install.sh` and `SHA256SUMS`. **Nothing is offered for download yet**, so somebody [builds the archives](docs/install.md#build-the-archives) once. The machine that gets one needs no compiler, no Python and no root:

```sh
sh install.sh harness-minimal-0.1.0-linux-x86_64.tar.gz
export PATH="$HOME/harness/bin:$PATH"
harness init http://127.0.0.1:11434 pretend </dev/null
harness ask "Are you there?"
harness doctor
```

The third line is for a model on this machine that needs no key, and `pretend` is its name there. For Anthropic it is `harness init anthropic MODEL < key`. Or type only `harness`, and it asks whose model and which, tries it, and then you talk.

These five commands took less than half a second together on a plain Ubuntu 24.04 without a network, with a pretend model that answers at once. `profiles/clean.py` types them there as they stand here. [docs/install.md](docs/install.md) has the rest: other profiles, updates, taking it away, Nix, ARM64, Mac and Windows.

From this repository, `make demo` is a tour with a pretend model, without a key or cost.

| You want | |
| --- | --- |
| to talk | `harness`, `harness web` in the browser, `harness phone` on your phone |
| to see everything in a browser, and change most of it | `harness desk`. [More about it](docs/desk.md) |
| it in a script | `echo "What changed?" \| harness ask`, with `--file PATH` for a file |
| no questions at the start | `harness init anthropic MODEL < key` |
| to change something | `harness set quiet 22:00-08:00`, or [any other setting](docs/settings.md) |
| what you had in Hermes, OpenClaw, Codex or Claude Code | `harness import ~/.hermes --preview`, then without `--preview` |
| to try something out | `harness copy ada try`: another agent that knows and remembers the same |
| it there after the machine was off | [`harness service install`](docs/building.md#8-have-it-there-every-day) |
| newer programs, and the last ones back if they are worse | [`harness update ARCHIVE`](docs/install.md#update) |
| to be safe when the disk breaks | `harness backup FILE`, and [`harness restore FILE`](docs/moving.md#a-backup) |
| to teach it something new | `harness part new NAME`, and the [guide to parts](docs/parts.md) |
| an agent from a folder or from Git | `harness agent install SOURCE`, and [how to write one](docs/agents.md) |
| to know what is wrong | `harness doctor` |
| several agents on a server | [`harness cost`, `health`, `trace`, `replay` and `report`](docs/operations.md) |

In a conversation, enter sends, also in the middle of its work. Esc stops it. `y` or `n` answers what it asks, and `/always` is a yes for good. `/` shows the commands, and `/help` the keys.

## Check it

```sh
make evaluate                           # every check and measurement, with a report. QUICK=1 is shorter
make report                             # docs/phase-two.html and docs/report.html: all results, with what was missed
```

One part at a time:

| | |
| --- | --- |
| `make benchmark` | This version and the one the work began with, timed in turns |
| `make scale AGENTS=1000000` | A real population of that size: made, woken, flooded, killed, cleaned up |
| `make context-bench SPLIT=held` | What an agent gets to see after days or years, and what it costs. No model |
| `make intelligence-bench` | The same questions answered by a small model on this machine. Slow, and free |
| `make compare` | Beside the earlier systems |
| `make stress` | Kills, floods and random input |
| `make proofs`, `make explore`, `make conformance`, `make controls`, `make mutants`, `make faults` | [What is proven](proofs/README.md), and whether each check fails when what it checks is broken |

The last run, on a virtual machine with 4 cores at 2.1 GHz and a pretend model that answers at once:

| | Aim | Measured |
| --- | --- | --- |
| A million agents at rest | possible | yes: 43 MB, and 0.5 ms from a message to the answer (99% under 1.5), in the test host |
| Each more agent, with 1,000 | 128 bytes | 131 (33 to 152) bytes: with so few it is lost in the noise. 44 with a million |
| Memory of one agent, both programs | 2 MB | 0.9 MB of their own. **Missed** if shared pages count: 3.5 MB. Both without TLS, for which OpenSSL takes several more |
| Opening an agent with 1,100 turns | 250 µs | **missed** since an agent keeps ten times as much of the last talk: 491 (483 to 666) µs |
| Searching 10,000 and 1,000,000 messages | 1 and 10 ms | 0.4 and 2.8 ms. For a word that is in every message 11 ms |
| Processor at rest | none | none |
| Average request in a long life | 5 KB | **missed:** 12.2 KB. It was 172 |
| Smallest agent, and everything installed | 250 KB, 1.5 MB | **missed:** 978 KB, 2.7 MB for `harness` and `broker`, and 12.5 MB with every face, channel and tool. The page for everything is 0.8 MB more |
| Start | 1 ms | **missed:** 2.9 (2.7 to 3.0) ms |
| The harness's part of a turn | 250 µs | **missed:** 732 (660 to 767) µs after 100 turns, with writes that must reach the disk, which this one confirms in 0.04 ms. 333 without a disk |

[The journal](docs/journal.md) says why each was missed, and what else went wrong.

How it compares with the earlier versions: [size and speed](docs/versus.md), and [what each can do](docs/capabilities.md).

## What it does

- **Remembers.** Everything is kept word for word. Before each turn it looks up what matters now, and `recall` searches all of it.
- **Has a sense of time.** Reminders, routines, quiet hours, and a number of unasked messages for each day.
- **Works.** Files, web pages, programs in a sandbox, MCP servers, small scripts over many files or results, and workers that go on side by side.
- **Is where you are.** In the terminal, in the browser, on your phone and in a group through Telegram, behind a service of your own, and inside your own programs as a C library. Each is a program of its own, so a server without anyone at it doesn't carry them.
- **Sees and hands over.** Pictures, text files and PDFs come in, and files go out. Voice notes need [a pack](packs/voice/README.md).
- **Can't call its own work verified.** You say what has to hold, and [the harness checks it](docs/proof.md) before the answer goes out.
- **Grows without a rebuild.** A tool, a command, a routine or another way to run a turn is a [part](docs/parts.md): one JavaScript file, or a program in Python, TypeScript, Rust or anything else, in a sandbox. `harness part new NAME` writes a first one.
- **Asks first.** What each tool may do is your choice. A yes is for one exact call, and it happens once.
- **Keeps strangers at a distance.** Mail and web pages go through a reader that can't do anything.
- **Watches the money.** Limits for a day, for good, and for each piece of work it gives away.
- **Costs nothing at rest.** A resting agent is a row of 32 bytes in a file. A million of them were tried in one process.

## Where things are

`harness init` makes a folder, `~/.harness` unless `HARNESS_HOME` says otherwise:

```text
settings                 the models, and what they cost
broker.settings          providers. The only place that knows where the keys are
keys/                    the keys
servers                  MCP servers, and what each tool may do
agents/ada/agent.md      who Ada is, in plain words
agents/ada/settings      what differs from the defaults
agents/ada/skills/       how to do particular things
agents/ada/files/        her work area
parts/                   what was added to agents, and what each part complained about
agents/ada/life          which life in store/ is hers, so that her folder can get another name
agents/ada/kept/         files she was given in a message
agents/ada/back/         her last changes to files, for `/undo`
people                   whose accounts are whose, if anyone writes from elsewhere
channels/                a folder for each way that they do
store/                   everything that ever happened to anyone
```

`harness rename ada bea` calls her something else, and she remembers everything. `harness remove ada` erases her life for good. `harness help` lists the commands. [Every setting](docs/settings.md) is one line. `harness check` finds mistakes in them, and `harness doctor` also tries everything out.

## Read on

- [docs/install.md](docs/install.md): archives, profiles, updates, Nix, ARM64, and what there is for Mac and Windows
- [DESIGN.md](DESIGN.md): how it works and why
- [docs/building.md](docs/building.md): make an assistant of your own
- [docs/embedding.md](docs/embedding.md): an agent inside your own program, in C, Rust or Python
- [docs/parts.md](docs/parts.md): add tools, commands, routines and loops, in any language
- [docs/agents.md](docs/agents.md): agents as files in Git, to share, check and bring up to date
- [docs/proof.md](docs/proof.md): say what has to hold before work counts as done
- [docs/clients.md](docs/clients.md): write another face, or have your own program talk to it
- [consumers/README.md](consumers/README.md): a coder, a crew, a shop with an agent for every customer, and others to start from
- [docs/servers.md](docs/servers.md): MCP servers and skills that somebody else made, in one command, and which were tried
- [docs/signin.md](docs/signin.md): signing in to Google, GitHub or an MCP server, instead of making a key
- [docs/t3os.md](docs/t3os.md): one agent on a server at home, with a page for its owner's other machines, from nothing to a backup every night
- [docs/channels.md](docs/channels.md): Telegram, a service of your own, and how to write another
- [docs/guarantees.md](docs/guarantees.md): every claim about safety, how it is held, and what isn't covered
- [docs/messengers.md](docs/messengers.md): Discord, Slack, Matrix, Signal, WhatsApp, text messages and Google Chat, so far only tried with stand-ins
- [docs/phase-two.md](docs/phase-two.md): the report on the last phase: what works, how it compares, what is proved, and what isn't known
- [docs/evidence.md](docs/evidence.md): what is established, tested and only assumed
- [docs/limits.md](docs/limits.md): what isn't Blood, what is missing, weak spots
- [docs/changelog.md](docs/changelog.md): what changed for you, day by day
- [docs/journal.md](docs/journal.md): how it got small and fast, with the mistakes. [docs/experiments.md](docs/experiments.md) has what was tried before that
- [docs/operations.md](docs/operations.md): what they cost, whether they are well, what a turn did, and a file for a bug report
- [docs/moving.md](docs/moving.md): coming from Hermes, OpenClaw or an earlier version
- [PROGRESS.md](PROGRESS.md): where the work stands
