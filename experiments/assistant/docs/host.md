# Real work on its machine

The assistant does real work on the machine it runs on, the way you would with a terminal and a few days: it keeps programs running, works on repositories, installs services, deploys things, and puts them on the internet. It does all of this without asking, like everything else in full power. What makes that safe enough is that **every change to the machine is written down with how to reverse it**, and most can be reversed with one command.

Everything here is the `host` part (`src/parts/host.ts`, machinery in `src/host/`). To switch it off, name `host` in `config.parts.without`.

## What it can do

| Tool | What it does |
| --- | --- |
| `process` | Keeps a program running beyond the turn and beyond the assistant's own restarts: a dev server, a worker, a watcher, a long build. Output goes to a log it reads back. When the program ends, `restart` decides: `no`, `on-failure` or `always`. |
| `repo` | Clones a repository once (or takes in a clone already on the machine), then opens a **job** for each piece of work: a git worktree on a branch of its own, fetched fresh. Building, testing, committing and pushing happen in the job's folder with the ordinary shell, with your git settings and credentials. |
| `service` | Installs a program as a service, started with the machine and again when it fails: under systemd (Linux) or launchd (macOS) when they are there, under the assistant's own supervisor otherwise. |
| `deploy` | Releases a repository (at a branch, tag or commit) or a folder: a new release folder, the build steps, `current` pointed at it, the service started or restarted, a health check. When the build or the check fails it goes back to the release before by itself. |
| `expose` | Gives a local port a public address through a tunnel, kept running across restarts. |
| `host` | The machine report, the journal of changes, undo, and notes of its own changes made with the shell. |

The shell is still how it runs short commands. These tools are for what should keep running, and for changes that need to be reversible.

## Processes that survive restarts

A kept process is started in a session of its own with its output in `state/host/logs/<name>.log`, and its record (pid, how to tell it is still the same process, what to do when it ends) in `state/host/processes.json`. When the assistant restarts it reads the record, finds the process still running, and carries on watching it. Processes with `restart: always` that are not running are started again when the assistant starts.

When the assistant itself runs as a systemd service, a plain child would be inside the assistant's own unit and be ended on every restart, so it starts kept processes as transient units with `systemd-run` instead (`settings.host.launcher`, `auto` by default).

A process that ends is started again after a back-off that doubles each time. One that ends `maxRestarts` times in ten minutes is given up on. Then, by default, a worker turn is started to read its log and fix it, or tell you what is wrong (`settings.host.onFailure`: `fix`, `tell` or `nothing`).

## Repositories and jobs

```
workspace/host/repos/<repo>          the clone
workspace/host/jobs/<repo>/<job>     one worktree per job, on branch assistant/<job>
```

Several jobs on one repository never share files or a branch, so the assistant, a coding agent and a deploy can all work at once. Closing a job removes its worktree and keeps its branch, so pushed or committed work is never lost; work not committed keeps the worktree unless closed with `force`. `settings.host.folder` moves all of this elsewhere.

## Services and deploys

A service under systemd is a user unit, `~/.config/systemd/user/assistant-svc-<name>.service`; under launchd a user agent, `~/Library/LaunchAgents/local.assistant.svc.<name>.plist`. Its environment values (which may name secrets, `{{secret:NAME}}`) are written to a file in `private/host/` that only you can read and the model never reads; they never appear in the unit, the plist, the records or the report. Installing again with the same name changes it, and the old unit is kept for undo. To keep user services running while you are logged out on Linux: `loginctl enable-linger $USER`.

A deploy keeps its releases in `workspace/host/deploys/<name>/releases/` and points `workspace/host/deploys/<name>/current` at the live one; its service runs in `current`. The last `settings.host.keepReleases` releases stay on disk for rollback. What is checked after the switch is the deploy's `ready`: a port that takes connections, an address that answers, or words in its output; with none, the service must stay up.

## Tunnels

`expose` starts a tunnel as a kept process and reads its public address from what it prints. The kinds are settings, `settings.host.tunnels`, each a program, its arguments (`{{port}}` is the local port) and a pattern that finds the address. Four come ready: `cloudflared` (a quick tunnel, no account), `tailscale` (Funnel), `ngrok`, and `ssh` (localhost.run). Anything on an exposed port can be reached by anyone with the address.

## The journal and undo

Every host tool writes a line to `state/host/changes.json` before it returns: what changed, and the steps that reverse it. A step is a program to run, a file to put back from a copy taken before, a folder to remove, a process to stop or restart, a link to point back, or, for what no program can reverse, words for a person.

```sh
assistant host changes     # the last changes, each with its undo
assistant host undo 12     # reverse change 12
```

When it changes the machine with the shell (installs a package, edits a system file, adds a cron line, opens a firewall port), it records that too with `host note`, and copies a file aside with `host backup` before editing it, so undo can put it back.

## The machine report

`assistant host` (or `/host` in chat, or `GET /api/host`) shows the machine: resources and disks, what it keeps running, services, deploys, tunnels, open jobs, listening ports, its last changes and anything that failed. `assistant host json` prints the same as data, in the format `machine-report/1`.

When the assistant is connected to Agent Workspace (`settings.workspace.url` and its token), it sends this report there every `settings.host.report.everyMinutes` minutes through the Workspace tool `machine_report`, where it shows as the **Machine** view in the agent's home. Nothing in that view is specific to this assistant: any agent with a machine can send the same report. Switch it off with `settings.host.report.toWorkspace: false`.

### machine-report/1

```json
{
  "format": "machine-report/1",
  "at": "2026-12-16T03:00:00.000Z",
  "machine": { "name": "studio", "os": "linux 6.8.0", "arch": "x64", "cpus": 8, "uptimeSeconds": 86400, "load": [0.4, 0.3, 0.2], "memory": { "totalMb": 16000, "freeMb": 9000 }, "disks": [{ "path": "/", "totalGb": 500, "freeGb": 210 }] },
  "processes": [{ "name": "dev", "role": "process", "about": "", "command": "npm run dev", "state": "running", "pid": 4120, "since": "…", "restarts": 0 }],
  "services": [{ "name": "blog", "manager": "systemd", "state": "active", "command": "node server.js", "about": "" }],
  "deploys": [{ "name": "blog", "live": "003-20261216T025900-a1b2c3d", "releases": 3 }],
  "tunnels": [{ "name": "tunnel-8080", "port": 8080, "via": "cloudflared", "url": "https://….trycloudflare.com", "state": "running" }],
  "jobs": [{ "repo": "blog", "job": "fix-rss", "branch": "assistant/fix-rss", "path": "…", "since": "…" }],
  "ports": [{ "port": 8080, "address": "127.0.0.1", "pid": 4120, "program": "node" }],
  "changes": [{ "id": 12, "at": "…", "kind": "deploy", "what": "Deployed blog a1b2c3d", "undo": ["point … back at …"], "undone": false }],
  "recent": [{ "at": "…", "text": "git push origin assistant/fix-rss" }],
  "problems": ["The process flaky gave up: ended 6 times in ten minutes."]
}
```

Commands and log lines are scrubbed of secret values before they go into it.

## What still holds

Full power changes nothing about the refusals: it never reads your keys or another person's home, never writes its own rules, and after reading outside text it cannot change its own setup. With the outside-text guard on (`assistant rules guard on`), starting, installing, deploying, exposing and undoing ask first in a turn that read outside text.
