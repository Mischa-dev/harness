# The sandbox

The sandbox makes the operating system, not the assistant's own rules, keep shell commands away from your credentials and from writing outside the assistant's folders. It is off by default, because the assistant works with full power: it runs commands the way you would, as your own account.

The code is `src/parts/sandbox.ts`. To leave the part out, put `"sandbox"` in `parts.without`.

## The three modes

Set `sandbox.mode` in `config.json`.

| Mode | What happens to a shell command |
|---|---|
| `"off"` (the default) | It runs directly, as your account. It can read and write what you can, use the network, use your SSH keys and your logins. The rules in `policy.json` still judge each command before it runs (credentials named on the command line are refused, after outside content effects ask), but nothing stops a program once it runs. |
| `"auto"` | It runs inside a sandbox when this machine has one that works (bubblewrap on Linux, `sandbox-exec` on macOS), and directly when it has none. The activity log says once that it ran without one. |
| `"require"` | It runs only inside a sandbox. Without a working one, every shell command is refused, and says why. |

Inside the sandbox a command gets:

- the whole system, read-only
- write access to the assistant's own folders (its workspace and state) and to the folders in `sandbox.writable`
- an empty folder where each credential folder was (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`, `~/.kube`, `~/.docker`, the model logins and others), where the assistant's own rules and keys are, where agent sockets are, and where each folder in `sandbox.hide` is
- its own empty `/tmp`
- the network, unless `sandbox.network` is `false`

So with the sandbox on, full power becomes smaller: an install into your home folder, a commit in a repository outside the assistant's folders, or a push with your SSH key will fail unless you open the folder with `writable` (and a credential folder you list in `writable` is no longer hidden). That is the trade the sandbox is for.

## Settings

| Key | Default | What it does |
|---|---|---|
| `sandbox.mode` | `"off"` | `"off"`, `"auto"` or `"require"`, as above. The `careful` preset sets `"auto"`, `locked-down` sets `"require"`. |
| `sandbox.network` | `true` | Whether sandboxed commands may use the network. |
| `sandbox.writable` | `[]` | More folders sandboxed commands may write to. `~` is your home folder. |
| `sandbox.hide` | `[]` | More folders sandboxed commands cannot see. |

Example, a sandbox with no network that may also write to one project:

```json
{ "sandbox": { "mode": "require", "network": false, "writable": ["~/code/app"] } }
```

## Checking it

`/sandbox` in the chat, `assistant sandbox` on the command line and `GET /api/sandbox` say the same thing. With the default it is one plain line, `Sandbox: off.`, then what the machine offers ("bubblewrap is installed and works. Set sandbox.mode to "auto" to run them inside it.", or what is missing). Off is a choice, not a fault: only `"require"` without a working sandbox is reported as a problem (and makes `assistant sandbox` exit with an error). `/sandbox check` looks at the machine again after you installed something.

What the sandbox status says is under `sandbox.` in a `words.json`.

## With secrets

A command that names a secret by placeholder (`docs/secrets.md`) has it filled in before the sandbox wraps the command, so the value reaches the command through its environment and is never part of the sandbox's command line.

## Limits, stated plainly

- Only shell commands are sandboxed. The assistant's own file tools, connected tool servers, the browser and the coding agents run outside it; the rules judge those.
- bubblewrap needs unprivileged user namespaces; on some machines they are switched off, and the sandbox then counts as not available.
- On macOS `sandbox-exec` is deprecated by Apple and may stop working in a later version.
- A sandbox protects files and the network. It does not stop a command from using up the machine's time or memory.
