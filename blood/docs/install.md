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

```sh
harness update harness-minimal-0.2.0-linux-x86_64.tar.gz    # or the folder it lies in, or one that is unpacked
harness update back                                         # the programs from before that
```

You get the archive yourself, and `SHA256SUMS` lies beside it. Nothing is fetched. The programs of before stay in `~/harness.last`, which takes as much room again. `sh install.sh ARCHIVE` from the new archive does the same, and is the way for a harness that is too old to know `update`.

1. The new programs are put together beside the old ones and checked, as at the first time.
2. They look at each home that runs with the old ones, and at your own, and only read. If something is wrong with them that wasn't before, such as a setting they don't know or a store they can't read, it ends there. Nothing was stopped.
3. The two folders change places in one step. So there is a whole set at `~/harness` at every moment, and what names that folder, such as the units of systemd and the settings of packs, stays right.
4. Each harness that ran is started again, by systemd if that looks after it. It has to answer, to run with the new programs, and to be [as well as before](operations.md#whether-everyone-is-well), and still be so three seconds later. It has 40 seconds for that. `HARNESS_TRIAL=120 harness update …` gives it more.
5. If it isn't, the folders change places again, everyone is started with the programs of before, and it says why. It ends with 1.

No model is asked. So an update that starts well and then answers badly isn't noticed by this. That is for you to see, and `harness update back` is for that.

If the machine goes off in the middle, one of the two sets is there and starts with it. The next `harness update`, or `sh ~/harness/install.sh --back`, goes on from there first. When it was only this command that was ended while everyone was being started again, nobody may run until then.

A file that you changed is kept as `NAME.yours`, and what you put there comes along, both ways. The archive of another profile goes over the first one in the same way, and what the new one hasn't goes away. That is how `minimal` becomes `personal`. **Don't move the folder:** take the harness away and install it again elsewhere. What runs beside the harness and was started by you, such as `harness web`, goes on with its old program until you start it again. The command names it.

### And back

`harness update back` does the same with the programs in `~/harness.last`: they look first, the folders change places, and it goes back again by itself if they don't work. Typed twice, you are where you were. Only the last set is kept. For an older one, give its archive to `harness update`. If the new programs are so broken that they don't even start, type `sh ~/harness/install.sh --back`.

**Going back changes the programs and never what your agents know.** What happened since the update stays, and the older programs go on from there. How far they can depends on what was written:

| What the newer one wrote | What the older one does |
| --- | --- |
| what both know | goes on, with everything that happened since |
| in the life of one agent, something the older one doesn't know | says `its life is from a newer version of this program` for that agent, and leaves its life and its letters as they are. The others go on. Nothing is lost, and the newer programs go on where it was |
| the store in a newer format | nothing at all. The way back is refused before anything is stopped, and an older program that is started there by hand refuses too and changes no byte |

The number of the format is in `~/.harness/store/format`, and what a set of programs knows is in its file `NEEDS`. There is only format 1 so far. **Programs from before 27 December 2026 don't look at that file,** and take a letter to an agent that has something unknown in it for read. That does no harm while there is only this one format and nothing new in letters.

When an update brings a newer format, the way back is a backup. So the update makes one first, `~/.harness/before-VERSION.tar`, with files and **with keys**, and says so. If the new programs then don't work, that backup comes back with the old ones by itself, and what came in between is in the home that was put aside. Later you do it by hand, and lose from your agents' minds what happened since:

```sh
harness stop
cp ~/.harness/before-VERSION.tar ~ && mv ~/.harness ~/newer-home     # put aside, not away
harness update back
harness restore ~/before-VERSION.tar
```

`profiles/test_update.py` does all of this with agents that live: versions that don't start, hang, or lose their broker, a store that is too new, and an end before each step of the script and at many moments between. A newer format was only pretended there, since none exists.

## Take it away

```sh
harness service remove       # if it starts with the machine
harness stop
sh ~/harness/install.sh --remove
```

It takes away what it put there, also `~/harness.last`, and nothing else. Your agents stay in `~/.harness` until you erase that folder.

## Profiles

A profile is a set of programs and packs for one purpose. `harness` alone works with the smallest one, and packs can be added to it later.

| Profile | For | To fetch | Programs | All files |
| --- | --- | --- | --- | --- |
| `minimal` | talking, reminders, settings, backups. Everything else can be added | 3.71 MB | 6.68 MB | 6.82 MB |
| `developer` | your code, in a copy of your repository, checked with its tests | 5.44 MB | 9.49 MB | 10.17 MB |
| `personal` | your days: reminders, goals, quiet nights, sources, sound, your phone and browser | 5.19 MB | 8.78 MB | 9.87 MB |
| `server` | several agents where nobody sits: jobs, webhooks, messengers, an API | 5.28 MB | 9.10 MB | 9.89 MB |
| `embedded` | an agent inside your own program: the library, its header, the broker | 0.70 MB | 1.22 MB | 1.30 MB |
| `complete` | all of it, with the page in the browser and the kit for parts | 9.92 MB | 16.54 MB | 19.09 MB |

On x86-64, built with `make archives` on 2026-12-28, and a MB is a million bytes. ARM64 is some 2 to 3 % smaller to fetch.

What an agent with it costs, on 2026-12-28, with a pretend model. The bytes are exact. Four of them are about one token, which is a guess:

| Profile | At rest, after a first answer | Sent to the model for `Hello`, the second time |
| --- | --- | --- |
| `minimal` | 2 processes with 3.6 MB together, woken 1 time in 10 s | 8,277 bytes, 6,151 of them for 16 tools |
| `developer` | 3 processes with 21.1 MB together, woken 1 time in 10 s | 15,849 bytes, 12,656 of them for 29 tools |
| `personal` | 2 processes with 4.3 MB together, woken 1 time in 10 s | 15,135 bytes, 10,965 of them for 24 tools |
| `server` | 2 processes with 3.9 MB together, woken 1 time in 10 s | 10,050 bytes, 7,924 of them for 20 tools |
| `complete` | 3 processes with 21.6 MB together, woken 1 time in 10 s | 21,908 bytes, 16,741 of them for 35 tools |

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

NixOS has no `/usr/bin/bwrap` and no `/usr/bin/prlimit`. Give the first in `~/.harness/settings` with `bwrap /run/current-system/sw/bin/bwrap`. The second is found in both places. The module below does that by itself.

### NixOS

```nix
{
  inputs.harness.url = "git+https://example.com/you/harness?dir=blood";
  outputs = { nixpkgs, harness, ... }: {
    nixosConfigurations.box = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [ harness.nixosModules.default {
        services.harness = {
          enable = true;
          profile = "server";
          homes.main = {
            settings = ''
              model main
                format anthropic
                path /main/v1/messages
                id NAME-OF-A-MODEL
            '';
            routes.main = { upstream = "https://api.anthropic.com"; header = "x-api-key"; key = "/run/secrets/anthropic"; };
            agents.news = {
              source = "https://github.com/someone/agents//news";
              revision = "1d9a454f4eb7369c395f7b7f6c60672e63b29c37";
              give = [ "part shelf" ];
            };
          };
        };
      } ];
    };
  };
}
```

Then `harness-main` is `harness` for that home, as in `harness-main ask news "what's new?"`. Each name in `homes` has a service, a folder `/var/lib/harness/NAME` and a command of its own. Without `settings` a home is one that you set up by hand: `sudo harness-main init …`, put `bwrap /run/current-system/sw/bin/bwrap` into its `settings`, and `systemctl start harness-main`.

- **Keys are only paths.** systemd reads the file and hands it to the broker (`LoadCredential`). It is never copied, and a path in the store is refused, because every program and every agent can read the store. So don't write a key into `settings` or `environment` either. A new key counts after `systemctl restart harness-main`.
- **Agents come at a whole commit,** and get what `give` names and nothing else. What you take out of `give` is taken away. An agent that you take out altogether stays with all it knows, until `harness-main agent remove`. If its source can't be reached, it stays as it was, but for what you took away, the others go on, and `harness-main-agents.service` has failed.
- **Before other programs start, there is a backup** in `/var/lib/harness/NAME/backups`, made by the programs of last time if they are still there. The last five stay. If it can't be made, nothing starts, and the log says why. `backup.enable = false` goes on without one. It has [what a backup has](moving.md#a-backup): not the files that agents work on, unless you say `backup.withFiles`. Going back to an older generation of the system brings back the programs, and never what your agents knew.
- **Nothing is deleted.** Take a home or the module out, and `/var/lib/harness` stays.
- `harness-main ask` and its like only work while the service runs, and say so. Another harness that was started by hand in the same home is stopped when the service starts.
- **What an agent may run has to be there.** Python, Git and a shell are. For anything else, name its package in `programs`, such as `programs = [ pkgs.nodejs ];`.
- A setting that you changed by hand in a home with `settings` is replaced at the next start. Yours is beside it as `settings.yours`, and one from before that as `settings.yours.~1~`.

The service is started, stopped and started again as the one of `harness service` is, and has walls that a service of a user can't have: it sees no home folder, writes only below its own, has no devices, no rights of root, and only the calls to the kernel that it needs. Four that you may miss are left out, because the kernel lets nobody make the sandbox of an agent's program behind them, or because programs of agents need what they forbid: `ProtectKernelTunables`, `ProtectKernelLogs`, `ProtectHostname`, and `MemoryDenyWriteExecute`.

## ARM64

```sh
sudo apt install gcc-aarch64-linux-gnu qemu-user-static
make archives-arm64
make clean-machine ARM=1             # the whole way, through qemu-user. Needs Linux 6.7, and leaves this machine as it is
```

The pinned Blood and its LLVM build for ARM64 on x86-64, and the whole way from the archive to the first answer and out again passes through qemu-user with Ubuntu's ARM64 base. CI also runs its tests on a real ARM64 machine. qemu says nothing about speed, and **no board was tried**.

## Mac and Windows

**Nothing was tried on either.** What follows was read in the sources and asked of the compiler.

**A Mac:** Blood 0.0.24 itself supports macOS 15 on Apple Silicon (its README, line 57), and it takes `--target arm64-apple-macos` here. For that target `web` and `harness` get through the compiler as far as LLVM's language. `broker` stops at `epoll_create1` and `chat` at `signalfd`, which Blood knows as Linux only. `harness` would stop later, when it is linked, since its own two calls below don't exist there. What a port needs. The right column is from memory and wasn't checked:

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
