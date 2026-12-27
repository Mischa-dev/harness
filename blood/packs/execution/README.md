# Where programs run

By itself, an agent runs programs in the harness's sandbox, for ten minutes at most. This pack gives it places that you set up: this machine, a container, or another machine over ssh. Each gets a copy of the agent's files. What it made comes back when the agent brings it.

Boxes on this machine, Docker and ssh were tried for real. Podman never was, and for the cloud there is only a template. [What was tried](#what-was-tried) has the list.

## Set it up

You need Linux, and Python 3.11 or newer (tried with 3.11 and 3.13). A box needs bubblewrap. For the agent `bea`:

```sh
packs/execution/setup.py box bea here --run make --run python3
packs/execution/setup.py container bea clean python:3.12-slim --run python3 --engine docker
packs/execution/setup.py ssh bea big build@big.example.com --run make
harness restart
```

- **`box`** is this machine: no network unless you name [hosts or ports](#a-network-for-a-box), nothing of your home, and none of your variables.
- **`container`** is made anew for each job and thrown away. It has no network, no folder of this machine, and no rights. The image has to be here already, since nothing is fetched. Your account's right to use Docker is worth as much as root on this machine. The agent doesn't get it: it can only name the place, a program and its arguments.
- **`ssh`** goes over your own ssh, with your settings and keys, and never forwards them. It needs Linux with Python 3 on the other machine, and nothing is installed there.

`--run` names the programs it may start, and `--run "*"` is any. **You are not asked before each start** unless you add `--ask`.

## A network for a box

```sh
packs/execution/setup.py box bea web --run npm --run node --line "reach npm" --line "port 3000-3010"
```

**`reach npm`** lets programs in this box get to the npm registry over https, and to nobody else. There are lists for `pypi`, `crates`, `go`, `debian` and `ubuntu`, and any host can be named: [the same line](../../docs/settings.md#where-its-programs-may-go) as for what the agent runs itself. What such a box says goes to a reader first, like a web page. `harness reach bea` shows what was reached and refused.

**`port 3000-3010`** lets the agent open one of these ports of a job: `start` then takes a `port`. What listens there, on 127.0.0.1 or ::1 in the box, is at `http://127.0.0.1:3000` on this machine until the job ends. Nobody else in your network gets there, but every program on this machine does. If the port is taken here, the job says so and nothing is run. Two jobs at once need two ports.

- You look at it with your own browser.
- The agent's browser from the [research pack](../research/README.md) needs `packs/research/setup.py site bea http://127.0.0.1:3000 private`, once for each port.
- `harness page 127.0.0.1` in `servers` reads it as text. It can then read every port of this machine, not only this one.
- The page is written by whoever wrote the program, and it runs in a browser that has a network. So what is in the box can get out by that way.

Both need `harness-reach` beside `harness`.

## What the agent does

| | |
| --- | --- |
| `start` | a program with its arguments, in a place. There is no shell unless you allow one |
| `job` | what it does, the end of what it said, and which files it changed |
| `stop` | ends it, with all that it started |
| `bring` | takes files from it into the work area |

A job goes on while you talk, and the agent is told when it is over. For you there is `/jobs`, `/jobs 3` and `/jobs stop 3` in the chat, and `setup.py jobs bea` in a terminal.

`bring` leaves a file alone if it changed here since the job began, if you protected it, or if it is a link that leads out of the work area. A link that goes down and then up again counts as one, because the folder in between may be a link itself. As soon as one of the places has a network or a `port`, a reader goes over all that a job says, and over what `bring` and `stop` answer too: a program there chose the names of the files, and any website open in your browser may ask your dev server for words that land in its log.

## When nobody knows

If the line is cut, the machine goes away, or the program that looks after a job is killed, the job may have ended, or not. The agent is told `unknown`, and that it should look before it does anything again. It is never told that it failed, and nothing is started a second time by itself. A container and another machine are asked again later, and then the real end is told.

When the harness ends, its jobs end too. `outlives yes` keeps them.

## Lines you can add

They stand in `execution/NAME/places` in the harness's home. `--line "memory 2000"` adds one while you set a place up.

| Line | Unless you say so | |
| --- | --- | --- |
| `seconds 3600` | 600 | a job ends then, at most a day |
| `memory 2000` | 4096 | MB. In a container for all together, and elsewhere for each process |
| `processes 100` | 512 | |
| `cpus 1` | 2 | **only in a container** |
| `output 5` | 20 | MB that it may say. More ends it |
| `at_once 1` | 2 | jobs at the same time |
| `aside NAME …` | `.git node_modules target __pycache__ .pytest_cache .venv` | isn't sent. `.git` never is |
| `env NAME=VALUE` | | a variable for it. The agent can't see it here, but the program can say it. Not for keys |
| `reach npm` | | **only for a box**: a host, or a list of them, that it gets to over https |
| `port 3000-3010` | | **only for a box**: ports of it that a job may open on this machine |
| `see FOLDER` | | a box can read this folder too |
| `network NAME` | none | a container's network |
| `box no` | yes | on another machine, runs it without bubblewrap there. It can then read what that account can |
| `ssh -p 2222` | | more for ssh |
| `outlives yes` | no | it goes on without the harness |

At the top, `tell no`: the agent isn't told when a job is over.

What you marked `secret` isn't sent. At most 1 GB and 200,000 files go there or come back. Nothing here limits the disk of a box while it runs, only what comes back from it.

## What it costs

From `tests/measure.py`. Bytes are the same anywhere. The times are of a busy machine.

| | |
| --- | --- |
| each request of the agent | 1,777 bytes more with one place, 1,802 with two, on 7,669 |
| the server | 92 ms to start, 12 MB, and it ends after 5 minutes without a question |
| each job that runs | 12 MB beside the program |
| a program that does nothing, from start to end | box 0.2 s, real Docker 1.1 s, real ssh on this machine 2.2 s |
| a box, with 2,000 files to copy | 0.7 s |

## The cloud

`setup.py cloud` is **a template and works with no service**. It speaks to a stand-in in `tests/standins.py`. To make one for a real service, change the class `Cloud` in `servers/backends.py`. Its head says which six questions a place has to answer, and the tests for the other places show what has to hold. The key stays with the broker.

## Take it away

```sh
packs/execution/setup.py off bea big
packs/execution/setup.py remove bea
```

Jobs are stopped first. If something may be left on another machine, it says what it is called there. Afterwards the files of the harness are what they were before, byte for byte.

## What was tried

| | |
| --- | --- |
| **For real** | boxes. Docker, with a daemon of its own. OpenSSH, to a server on this same machine |
| **With a stand-in** | the template for the cloud. In CI also Docker and ssh |
| **Never** | Podman. A machine far away, with a slow or bad line. A box on a real other machine: the real server here couldn't have one inside, so `box yes` was only tried over the stand-in. Any cloud. macOS and Windows |

```sh
EXECUTION_STANDIN=1 python3 packs/execution/tests/test.py          # stand-ins for Docker and the other machine
EXECUTION_ENGINE=docker python3 packs/execution/tests/test.py       # with a real Docker, and a real sshd if one is installed
python3 packs/execution/tests/broken.py                                    # takes guards out, and shows that a test fails
```
