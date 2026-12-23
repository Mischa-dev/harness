# The harness in Blood

A small runtime for agents that live for years: they remember, wake when something happens, use tools, hire helpers, ask before they do something risky, and survive being killed at any moment. It is written in [Blood](https://blood-lang.org).

**Status:** complete enough to use, and never yet used with a real model. The Rust runtime in this repository is still the one that is deployed.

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
```

The last run, on a virtual machine with 4 cores at 2.1 GHz and with a pretend model that answers at once:

| | Aim | Measured |
| --- | --- | --- |
| Smallest agent, `tiny` | 1 MB | 0.90 MB |
| Everything installed | 5 MB | 3.0 MB: `harness` 2.0, `page` 0.4, `hook` 0.3, `broker` 0.2 |
| Memory at rest, both programs with their code | 5 MB | 3.3 MB. With 1,000 agents 3.8 |
| Start | under 10 ms | 2.5 ms, and 8.1 to the first answer |
| Processor at rest | none | none, and it never wakes up |
| The harness's part of an answer | under 1 ms | **missed:** 1.4 ms at p50, 2.3 at p95, 3.5 at p99 |

All of it is in [docs/results.json](docs/results.json).

How it compares with the earlier versions: [size and speed](docs/versus.md), and [what each can do](docs/capabilities.md).

## What it does

- **Remembers.** Everything goes into a log, notes stay across conversations, and `recall` searches all of it.
- **Has a sense of time.** Reminders, routines, quiet hours, and a number of unasked messages for each day.
- **Works.** Files, web pages, programs in a sandbox, MCP servers, small scripts over many files or results, and workers that go on side by side.
- **Is where you are.** In the terminal, in the browser, on your phone through Telegram, and inside your own programs as a C library.
- **Asks first.** What each tool may do is your choice. A yes is for one exact call, and it happens once.
- **Keeps strangers at a distance.** Mail and web pages go through a reader that can't do anything.
- **Watches the money.** Limits for a day, for good, and for each piece of work it gives away.
- **Costs nothing at rest.** An agent is a folder. A thousand of them fit in one small process.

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
agents/ada/1.log         everything that ever happened to her
```

`harness` alone lists the commands. `harness check` finds mistakes in the settings.

## Read on

- [DESIGN.md](DESIGN.md): how it works and why
- [docs/building.md](docs/building.md): make an assistant of your own
- [docs/evidence.md](docs/evidence.md): what is established, tested and only assumed
- [docs/limits.md](docs/limits.md): what isn't Blood, what is missing, weak spots
- [docs/experiments.md](docs/experiments.md): what was tried, also without success
- [docs/moving.md](docs/moving.md): coming from an earlier version
- [PROGRESS.md](PROGRESS.md): where the work stands
