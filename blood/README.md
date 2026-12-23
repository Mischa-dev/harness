# The harness in Blood

A small runtime for agents that live for years: they remember, wake when something happens, use tools, hire helpers, ask before they do something risky, and survive being killed at any moment. It is written in [Blood](https://blood-lang.org).

**Status:** complete enough to use, tried with a small model on one machine, and never yet with a large one. The Rust runtime in this repository is still the one that is deployed.

## Try it

```sh
tools/get-blood.sh                      # the pinned compiler, in ~/.blood
export PATH="$HOME/.blood/bin:$PATH"
blood pkg fetch
make demo                               # a tour with a pretend model. No key, no cost
```

With Nix, `nix develop` in this folder gives you the compiler and everything else, and `nix build` makes the programs.

With a model:

```sh
make small && export PATH="$PWD/bin:$PATH"
harness init anthropic MODEL            # or openai, or the address of a server of your own
harness talk                            # or: harness web, for your browser. harness phone, for your phone
```

## Check it

```sh
make evaluate                           # every check and measurement, with a report. QUICK=1 is shorter
make report                             # docs/report.html: all results on one page, with what was missed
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

The last run, on a virtual machine with 4 cores at 2.1 GHz and a pretend model that answers at once:

| | Aim | Measured |
| --- | --- | --- |
| A million agents at rest | possible | @MILLION@ |
| Each more agent, with 1,000 | 128 bytes | @EACH@ |
| Memory of one agent, both programs | 2 MB | @ONE@ of their own. **Missed** if shared pages count: @SHARED@ |
| Opening an agent with 1,100 turns | 250 µs | @OPEN@ |
| Searching 10,000 and 1,000,000 messages | 1 and 10 ms | @SEARCH@ |
| Processor at rest | none | none |
| Average request in a long life | 5 KB | **missed:** 10.3 KB. It was 171 |
| Smallest agent, and everything installed | 250 KB, 1.5 MB | **missed:** @SIZE@ |
| Start | 1 ms | **missed:** @START@ |
| The harness's part of a turn | 250 µs | **missed:** @TURN@ |

[The journal](docs/journal.md) says why each was missed, and what else went wrong.

How it compares with the earlier versions: [size and speed](docs/versus.md), and [what each can do](docs/capabilities.md).

## What it does

- **Remembers.** Everything is kept word for word. Before each turn it looks up what matters now, and `recall` searches all of it.
- **Has a sense of time.** Reminders, routines, quiet hours, and a number of unasked messages for each day.
- **Works.** Files, web pages, programs in a sandbox, MCP servers, small scripts over many files or results, and workers that go on side by side.
- **Is where you are.** In the terminal, in the browser, on your phone through Telegram, and inside your own programs as a C library.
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
store/                   everything that ever happened to anyone
```

`harness remove ada` erases her life for good. `harness` alone lists the commands. `harness check` finds mistakes in the settings.

## Read on

- [DESIGN.md](DESIGN.md): how it works and why
- [docs/building.md](docs/building.md): make an assistant of your own
- [docs/evidence.md](docs/evidence.md): what is established, tested and only assumed
- [docs/limits.md](docs/limits.md): what isn't Blood, what is missing, weak spots
- [docs/journal.md](docs/journal.md): how it got small and fast, with the mistakes. [docs/experiments.md](docs/experiments.md) has what was tried before that
- [docs/moving.md](docs/moving.md): coming from an earlier version
- [PROGRESS.md](PROGRESS.md): where the work stands
