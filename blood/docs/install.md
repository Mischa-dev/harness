# Install

An archive is one folder with programs and packs. It needs no compiler and no root, and writes only into the folder you name. Your agents live somewhere else, in `~/.harness`. **Nothing is offered for download yet:** somebody builds the archives once, and gives them to you.

- [Put it on a machine](#put-it-on-a-machine), [update it](#update), [take it away](#take-it-away)
- [Profiles](#profiles): which programs and packs, and what each costs
- [In a container](#in-a-container)
- [Build the archives](#build-the-archives), [Nix](#nix), [ARM64](#arm64)
- [Mac and Windows](#mac-and-windows)

## Put it on a machine

You need Linux with glibc 2.34 or newer, on x86-64 (Intel's Haswell, AMD's Zen, or newer) or ARM64 (a Raspberry Pi 5, or newer). That is Ubuntu 22.04 and Debian 12, and only Ubuntu 24.04 was tried. The archive, `install.sh` and `SHA256SUMS` lie in the same folder:

```sh
sh install.sh harness-minimal-0.1.0-linux-x86_64.tar.gz            # into ~/harness
sh install.sh harness-minimal-0.1.0-linux-x86_64.tar.gz ~/tools/h  # or where you want
```

It checks the sum of the archive and of each file, and that the programs run here, before it changes anything. Then it says what this machine lacks. Everything else works without:

| Package | For |
| --- | --- |
| `ca-certificates`, OpenSSL 3 | a provider that is reached over https |
| `bubblewrap` | agents that may run programs, and parts that are programs |
| `poppler-utils`, `curl` | PDFs, and web pages |
| `python3`, 3.11 or newer (Ubuntu 22.04 has 3.10) | packs, and so every profile but `minimal` and `embedded`. The programs need none |

Start it with the machine with `harness service install`, and make copies with `harness backup FILE`. [Building](building.md) and [moving](moving.md) have more on both.

### What was measured

`make clean-machine` takes a plain Ubuntu 24.04 in a folder, without a compiler, Python, root or a network. It types the commands of the [README](../README.md#try-it) there as they stand, then installs the service with a stand-in for `systemctl`, makes a backup, updates to a second build, takes all of it away, and begins again from the backup.

| | Commands | Time |
| --- | --- | --- |
| From the archive to the first answer and `harness doctor` | 5 | 0.1 to 0.4 s, in six runs |
| The same with `harness` alone, which asks 8 questions | 3 | 4 s, most of it the pauses of the script that types |
| The same on ARM64, through qemu-user | 5 | 4.0 s |

The goal was five minutes. A person also fetches the archive, reads, and looks for a key, and **nobody has measured that yet**. The model was a pretend one that answers at once. The machine was busy with other work.

### If something is in the way

| It says | Then |
| --- | --- |
| There is no checksum | Put `SHA256SUMS` beside the archive |
| The programs don't run here | The system is older than the programs. Its glibc is too old, or the processor is |
| This system has no certificates | `sudo apt install ca-certificates` |
| This computer knows no time zones | `sudo apt install tzdata`, or take UTC |
| `harness: not found` | The line with `export PATH` that the installation printed |

## Update

The same command with the newer archive, and then `harness restart`. The files are replaced one by one in the same folder. So the units of systemd and the settings of packs, which name that folder, stay right. **Don't move the folder:** take the harness away and install it again elsewhere.

The archive of another profile goes over the first one in the same way, and what the new one hasn't goes away. That is how `minimal` becomes `personal`.

A file that you changed is kept as `NAME.yours`. If the machine goes off in the middle, give the same command again.

### And back

The same command with the older archive. An older program goes on with a home that a newer one has written, as long as nothing in it is of a kind that it doesn't know. Then it says `its life is from a newer version of this program` for that agent and leaves everything as it is, and the newer program goes on where it was. This was tried on 2026-12-26 between the two versions there are: a plain life went there and back, and one with a check of its work (`must`) was refused by the older one, and lost nothing.

## Take it away

```sh
harness service remove       # if it starts with the machine
harness stop
sh ~/harness/install.sh --remove
```

It takes away what it put there, and nothing else. Your agents stay in `~/.harness` until you erase that folder.

## Profiles

A profile is a set of programs and packs for one purpose. `harness` alone works with the smallest one, and packs can be added to it later.

| Profile | For | To fetch | Programs | All files |
| --- | --- | --- | --- | --- |
| `minimal` | talking, reminders, settings, backups. Everything else can be added | 3.57 MB | 6.40 MB | 6.50 MB |
| `developer` | your code, in a copy of your repository, checked with its tests | 4.49 MB | 7.81 MB | 8.31 MB |
| `personal` | your days: reminders, goals, quiet nights, sources, sound, your phone and browser | 4.27 MB | 7.19 MB | 8.06 MB |
| `server` | several agents where nobody sits: jobs, webhooks, messengers, an API | 4.72 MB | 8.15 MB | 8.73 MB |
| `embedded` | an agent inside your own program: the library, its header, the broker | 0.67 MB | 1.17 MB | 1.22 MB |
| `complete` | all of it, with the page in the browser and the kit for parts | 8.12 MB | 13.62 MB | 15.45 MB |

On x86-64, built with `make archives` on 2026-12-26, and a MB is a million bytes. ARM64 is some 2 to 3 % smaller to fetch.

What an agent with it costs, on 2026-12-26, with a pretend model. The bytes are exact. Four of them are about one token, which is a guess:

| Profile | At rest, after a first answer | Sent to the model for `Hello`, the second time |
| --- | --- | --- |
| `minimal` | 2 processes with 3.5 MB together, woken 1 time in 10 s | 7,987 bytes, 6,003 of them for 16 tools |
| `developer` | 3 processes with 19.1 MB together, woken 1 time in 10 s | 15,559 bytes, 12,508 of them for 29 tools |
| `personal` | 2 processes with 5.3 MB together, woken 1 time in 10 s | 16,352 bytes, 11,793 of them for 26 tools |
| `server` | 2 processes with 4.0 MB together, woken 1 time in 10 s | 9,760 bytes, 7,776 of them for 20 tools |
| `complete` | 3 processes with 19.9 MB together, woken 1 time in 10 s | 23,125 bytes, 17,569 of them for 37 tools |

`developer` and `complete` keep a server of their packs running, which is Python. `embedded` has no process of its own. [What it costs in your program](embedding.md) is measured there.

```sh
~/harness/profile list
~/harness/profile show developer                # programs, packs, what they ask for, what is missing here
~/harness/profile add developer ada repo=~/code/shop tests="python3 -m unittest"
~/harness/profile remove developer ada
```

`add` runs the setups of the packs, one after the other. Each is shown first and waits for your yes, and where a pack asks for more, that needs a yes too. What this machine lacks is left out and named, and the rest goes on. What the agent has already stays as it is. `remove` takes away only what `add` put there. An agent that has worked in a copy of your repository keeps it until you have fetched its work, and `remove` says how.

`minimal` and `embedded` are only programs, so there is nothing to add. `profile` is a small Python program, and so is what it starts.

### Why it is made like this

1. The packs have setups already. They ask, write down what they changed, and take it out again. A profile only says which of them, so nothing is done in two ways.
2. An [agent definition](agents.md) looks close, but it can't bring servers, routes for keys or programs, and can't run a setup. It is about one agent, and a profile is about a machine.
3. So a profile is a text file of 4 to 42 lines, and one program of 200 lines reads all of them.
4. That program holds no permission of its own. Every yes is asked where it was asked before.
5. The archives are made from the same files. What a profile names and what is in its archive can't differ.

### Your own

A file in `profiles/`, with a word at the start of each line. `with NAME` takes over all of another one. `program` and `take` say which programs and files. `wants THING PACKAGE why` is what it can use of the machine. `ask KEY words` is a question to you. `do SETUP …` and `set LINE` are the steps, and `later …` is what you do by yourself. Below a step stand `gives`, `adds`, `needs`, `after` and `undo`. [profiles/developer](../profiles/developer) has all of them. A test compares `adds` with the lines that really come into the settings.

## In a container

```sh
make archives PROFILES=server
docker build -f container/Dockerfile -t harness dist
docker compose -f container/compose.yaml run --rm harness harness      # the first time, it asks what it needs
docker compose -f container/compose.yaml up -d
docker compose -f container/compose.yaml exec harness harness          # to talk
```

Your agents are in the volume, and everything else can be thrown away. `docker stop` ends it as `harness stop` does, and Docker sees by `harness health` how it is. It runs as a user without any rights, on a system that can't be written.

**It needs three exceptions from Docker's own rules, and they stand in `compose.yaml`.** A program that an agent runs gets a sandbox of its own, and Docker forbids to make one:

| | What it opens |
| --- | --- |
| `container/seccomp.json` | Docker's own list, and five calls more: `clone`, `mount`, `pivot_root`, `umount2`, `unshare`. A mistake in the kernel's code for namespaces could then be used from inside |
| `systempaths=unconfined` | Docker covers up parts of `/proc`, and the kernel then allows no new one. The user there still can't write any of it |
| `apparmor=unconfined` | Docker's profile forbids every `mount`. Ubuntu 24.04 also needs `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` on the machine |

Without them everything works but programs: these are refused, and never run without a sandbox. If your agents run none, take the last three lines of `security_opt` out.

`container/test.py` plays all of it with a pretend model: a talk, a program that sees no keys and no network, a box that is killed and made anew, and one without the exceptions. It was tried on 2026-12-26 with Docker 29.10 on x86-64, on a machine without AppArmor. Podman and Kubernetes weren't tried.

## Build the archives

```sh
tools/get-blood.sh && export PATH="$HOME/.blood/bin:$PATH"
blood pkg fetch
make archives                        # all of them, into dist/. PROFILES=minimal makes one
make clean-machine                   # and the whole way with the result
```

In `dist/` are the archives, `SHA256SUMS` and `install.sh`. Nothing is sent anywhere. Each archive has a list of its files with their sums, and `LICENCES.md` with the licences beside it. **This repository has no licence of its own yet,** and that list says so. Until its owner chooses one, nobody else may pass the archives on.

The same source makes the same bytes, also in another folder. On 2026-12-26 all of it was built twice, in two folders: all 20 programs and all six archives were the same to the byte. `profiles/test.py` packs twice, from two folders, with other times and other rights, and compares.

**What breaks it is the past of the folder.** Blood keeps what it compiled in `.blood`, and a program that was built again after changes differed in order and size from one that was built once, though the source was the same. So `make archives` builds in a new copy, and `make small` promises nothing. Other things that change the bytes: another LLVM or clang, which is that of the system and only pinned by Nix (what Nix builds differs for that reason); another version of zlib, which packs a little differently (the files inside stay the same, and `FILES` has their sums); and `SOURCE_DATE_EPOCH`, if you set it. The sums aren't signed. They find an archive that was cut off, but not one that somebody exchanged together with its sums.

## Nix

```sh
nix build ./blood#personal           # or minimal, developer, server, embedded, complete. In the folder above
nix run ./blood#minimal
```

Each has the same files as the archive, and brings bubblewrap, curl, poppler, Python and OpenSSL along. The folder has another name after each update, so give `harness service install` again then, and add the profile again. On 2026-12-26 all six were built with Nix 2.34.6 on x86-64, and `minimal` and `personal` were used once: a first answer, `harness doctor`, and the packs in and out. For ARM64 they were only evaluated. CI doesn't build them.

NixOS has no `/usr/bin/bwrap` and no `/usr/bin/prlimit`. Give the first in `~/.harness/settings` with `bwrap /run/current-system/sw/bin/bwrap`. The second is found in both places. Nobody has tried it on NixOS yet.

## ARM64

```sh
sudo apt install gcc-aarch64-linux-gnu qemu-user-static
make archives-arm64
make clean-machine ARM=1             # the whole way, through qemu-user. Needs Linux 6.7, and leaves this machine as it is
```

The pinned Blood and its LLVM build for ARM64 on x86-64, and the whole way from the archive to the first answer and out again passes through qemu-user with Ubuntu's ARM64 base. CI also runs its tests on a real ARM64 machine. qemu says nothing about speed, and **no board was tried**.

## Mac and Windows

**Nothing was tried on either.** What follows was read in the sources and asked of the compiler.

**A Mac:** Blood 0.0.19 itself supports macOS 15 on Apple Silicon (its README, line 49), and it takes `--target arm64-apple-macos` here. For that target `web` and `harness` get through the compiler as far as LLVM's language. `broker` stops at `epoll_create1` and `chat` at `signalfd`, which Blood knows as Linux only. `harness` would stop later, when it is linked, since its own two calls below don't exist there. What a port needs. The right column is from memory and wasn't checked:

| Where | What is Linux only | On a Mac |
| --- | --- | --- |
| `broker/watch.blood:29-98`, `chat/screen.blood:19`, `chat/sit.blood:123` | epoll, signalfd | kqueue |
| `host/alarm.blood:7-43` | timerfd, a clock that also counts sleep | kqueue's timers. That they keep the promise about sleep has to be shown |
| `host/gone.blood:6-26` | inotify | kqueue on the folder |
| `broker/lookup.blood:7` | `getaddrinfo_a` | a thread, or Apple's own |
| `broker/main.blood:8,19` | `prctl`, so that nobody reads the broker's memory | `ptrace` with `PT_DENY_ATTACH`, which is not the same |
| `broker/tls.blood:94` | `libssl.so.3` | the OpenSSL of Homebrew, or another way to TLS |
| `line/home.blood:12`, `prover/show.blood:62`, `channel/channel.blood:92`, `defs/cli/trees.blood:268`, `full/report.blood:68` | `/proc/self/exe`, to find the program next to it | `_NSGetExecutablePath` |
| `hands/command.blood:29`, `prover/prove.blood:241`, `defs/cli/apply.blood:17`, `full/report.blood:66` | other files in `/proc` | a call for each |
| `full/health.blood:24` | the layout of `statvfs` | another layout |
| `full/service.blood` | systemd | launchd |
| `hands/command.blood:24-216`, `parts/sandbox.blood:30-174`, `packs/execution/servers/box.py`, `packs/research/servers/` | bubblewrap and prlimit | nothing like it. `sandbox-exec` is there, and Apple calls it outdated |

The last line is the large one. The walls around programs are what the harness promises, so a Mac either gets another sandbox with all of its tests, or agents there run no programs. The others are small and in few places. Until then a Linux machine inside the Mac is the way, such as a virtual machine or a container, and that wasn't tried either.

**Windows:** Blood calls its own support there experimental (README, line 52). For that target `broker` stops at `flock`. A port would also need other sockets, other signals and other rights for files, so it isn't close.

**WSL 2** has a real Linux kernel, so the archive for x86-64 should run there as on Ubuntu. That is a guess. Three things decide it: whether the kernel lets bubblewrap make a sandbox (`harness doctor` says so), whether systemd is on for `harness service install`, and that Windows may stop WSL when no window is open, and then no reminder comes. I could not verify what Microsoft promises about the last two, since its pages weren't reachable from here. Keep `~/.harness` in the Linux file system and not under `/mnt/c`: its walls are the rights of files.
