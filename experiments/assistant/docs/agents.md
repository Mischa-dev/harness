# Coding agents

The assistant can hand a coding task to a coding agent program on your machine, such as the Codex CLI, and get the result back: the agent's own answer, the test output and the diff. Several can work at once, each in its own git worktree and branch, so they never touch the same files.

Nothing is set up by default. An agent is a program that changes code, so you add one on purpose. Until then the tools do not exist.

The code is `src/parts/agents.ts`, with the machinery in `src/agents/`. What the worker that runs an agent is told is `prompts/code-agent.md`. To leave the part out, put `"agents"` in `parts.without`.

## How a run goes

1. The assistant calls `code_agent` with a folder and a task (and optionally which agent, a branch name and a test command).
2. From the chat or a routine, that call checks the agent and the folder and puts the run in the worker lane as a task of its own. The chat is free again at once.
3. The worker's turn calls `code_agent_run`. It waits for a free slot (`parallel`), makes a worktree on a new branch when the agent has `worktree`, starts the program, runs the tests, and collects the diff.
4. The worker reads the result, checks it, and tells you with a message: whether it worked, what changed, how the tests went, where the branch is.

While it works, the activity log shows when it started and ended, and the task shows the last lines the agent printed, every `progressSeconds`. `tasks` (the model's tool) and the dashboard show it like any other task, and stopping the task stops the agent and everything it started.

Called from a worker turn already (a delegated task), `code_agent` runs the agent right there and waits for it.

## Setting one up

`/agents examples` prints these, ready to copy into `config.json`.

### The Codex CLI

```json
{
  "settings": {
    "agents": {
      "codex": {
        "command": "codex",
        "args": ["exec", "--cd", "{{folder}}", "--sandbox", "workspace-write", "--skip-git-repo-check", "--output-last-message", "{{output}}", "-"],
        "timeoutMinutes": 30,
        "worktree": true,
        "resultFrom": "file",
        "about": "The Codex CLI: good at changes across a repository, with its own sandbox."
      }
    }
  }
}
```

`codex exec` is its non-interactive mode. `--cd` sets the folder it works in, `--sandbox workspace-write` lets it write in that folder only, `--skip-git-repo-check` lets it work in a folder outside a repository, `--output-last-message` writes its final answer to the file the assistant reads, and `-` makes it read the task from standard input. It signs in with your own Codex login (`codex login`) or an API key in its environment (`"env"` below).

These flags were checked against the Codex CLI's published documentation (its "non-interactive mode" and "command line options" pages, December 2026). Codex was not installed where this part was written, so no `codex --help` was compared and no version number can be given. Check `codex exec --help` on your machine. Two differences to look for: a release that still asks for approval in exec mode needs `"--ask-for-approval", "never"` added; newer releases describe `--approve-for-me` for routing approval requests to an automatic review.

### Any program that takes a prompt

```json
"my-agent": {
  "command": "my-agent",
  "args": ["--prompt", "{{task}}", "--dir", "{{folder}}"],
  "timeoutMinutes": 20,
  "worktree": true,
  "resultFrom": "stdout"
}
```

Its answer is what it prints. If it reads the prompt from standard input instead, leave `{{task}}` out of `args`.

Claude Code is deliberately not offered as an example.

## Settings: one agent

Each agent is an entry under `settings.agents`, by a name of your choice (letters, digits, `-`, `_`).

| Key | What it does |
|---|---|
| `command` | The program, by name (looked up on `PATH`) or full path. A shell (`bash`, `sh` and the like) is refused by the settings check: a shell would read the task as commands. |
| `args` | Its arguments, one per item. `{{task}}` is the task text, `{{folder}}` the folder it works in (inside the worktree, when it has one), `{{output}}` a file it writes its answer to, `{{branch}}` its branch. Each is put inside its one argument; nothing is ever read by a shell, and a task that itself contains `{{folder}}` stays as written. With no `{{task}}` anywhere, the task is given on standard input. |
| `env` | Extra environment variables, such as `{ "OPENAI_API_KEY": "{{secret:OPENAI}}" }`. A secret goes in only when its `for` names this agent (`"code_agent(codex)"`, see `docs/secrets.md`). |
| `timeoutMinutes` | It is stopped after this long, and the result says so with whatever it changed. |
| `worktree` | `true`: each run works in a git worktree of its own, on a new branch from the repository's current commit, so runs never collide and your working folder is never touched. The folder must be inside a git repository. |
| `resultFrom` | `"stdout"`: its answer is what it prints. `"file"`: it writes its answer to `{{output}}` (one argument must hold it). |
| `test` | A test command run in its folder afterwards, as a program and its arguments: `["npm", "test"]`. |
| `about` | One line shown to the assistant: what this agent is good at. |

The environment an agent starts with is the assistant's own, without the variables whose names say they hold a secret (`KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL`), the same rule shell commands follow. Add what it needs with `env`.

## Settings: all agents

These sit beside the agents in `settings.agents`, so an agent cannot have one of these names.

| Key | Default | What it does |
|---|---|---|
| `default` | `""` | The agent used when a call names none. Empty: the only one there is. |
| `parallel` | `2` | How many agents may run at once in this home. More wait for a slot. The worker lane must run as many at once: `lanes.worker.concurrency` (2 by default). |
| `worktrees` | `""` | Where worktrees are made. Empty: `worktrees/` in the assistant's workspace. A relative path is taken from the home folder. |
| `removeEmptyWorktrees` | `true` | A run that changed nothing has its worktree and branch taken away again. |
| `resultChars` | `12000` | Most characters of the diff, of the test output and of the agent's answer given back, each. |
| `progressSeconds` | `30` | How often the last lines the agent printed are shown as progress. |
| `testMinutes` | `15` | How long the test command may take. |
| `test` | `[]` | A test command for agents that have none of their own. |

A run takes as long as the worker lane's turn may last. If an agent's `timeoutMinutes` is longer than `lanes.worker.turnMinutes` (or `limits.turnMinutes`), raise that too, or the turn ends first and stops the agent.

The model can also give `test` in its call, which wins over the settings, and `branch` for the new branch's name. A branch that already exists is refused, so no run ever works on top of yours.

## What comes back

```
The coding agent codex finished in 4 minutes.

Worktree: /home/me/.assistant/workspace/worktrees/12-codex-a1b2c3, branch assistant/12-codex-a1b2c3 (from 3f2a9c1d0e4b in /home/me/code/app). Merge it from there, or remove it with: git -C /home/me/code/app worktree remove …

Its answer:
…

Tests (npm test): passed
…

Commits: …
Changed files: …
New files not yet added to git: …
Diff against 3f2a9c1d0e4b: …
```

The diff is against the commit the run started from, so it holds both what the agent committed and what it left uncommitted. The worktree stays until you merge or remove it (unless nothing changed). The assistant does not merge, push or delete it unless the task said so.

## Safety

- The call is judged by the rules like any other. A rule can deny it (`"deny": ["code_agent"]`) or make it always ask (`"alwaysAsk": ["code_agent"]`); the `careful` preset lists it there.
- With the outside-text guard on (`assistant rules guard on`; it is off by default), starting an agent from a turn that has read outside content (an email, a web page, a webhook) asks you first: the task text may carry someone else's instructions, and the agent runs programs. Your yes goes with the run, so the worker does not ask again. With the guard off, it starts without a card.
- Programs are started from their name and an argument list. No setting, task or folder name is ever read by a shell.
- Secrets in the task or the agent's environment are filled in only for agents their settings name, and every result is cleaned of them before it is stored or shown.

## Limits, stated plainly

- An agent runs as your account, outside the assistant's sandbox, with whatever its own settings allow. The Codex example uses Codex's own sandbox; another program may have none. The assistant judges the call to start it, not what it does afterwards.
- The result of an agent is not treated as outside content by default. If your agents work on code other people write (an open-source repository, a pull request from a stranger), the code they read could carry instructions: add `"code_agent"` and `"code_agent_run"` to `outside` in `policy.json`, and effects after a run will ask.
- How many run at once is counted inside one assistant process. Two assistants for one home would each count their own.
- A worktree of a repository with submodules or large files may need more setup than `git worktree add` gives it.
- Nothing here was run against a real coding agent or a real model. The tests use a small script started with Node as a pretend agent, real git repositories in temporary folders, and the scripted engine.
