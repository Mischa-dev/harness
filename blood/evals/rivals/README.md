# The same tasks, lived by other harnesses

`run_rivals.py` is `evals/run.py` with four more kinds of agent: Pi 1.11.0, Hermes Agent 1.0.6, OpenClaw 2026.12.19 and OpenCode 1.19.6. They get the same
tasks, office, checks, model, effort and output limit, in one conversation that goes on, as a person would have it.

|file|what it does|
|---|---|
|`rival.py`|a life with somebody else's program, in a sandbox without network. Its only way out is to the meter before the model|
|`bridge.py`|speaks our socket on one side and theirs on the other|
|`pretend_rival.py`|translates the written solutions into the names of their tools, to try all of it without a model|
|`openclaw.mjs`, `openclaw_copy.py`, `inner.py`|small helpers inside the sandbox|

## Setting it up

None of their code is in this repository, and no install script of a download is run. Two folders are needed:

- `RIVALS_OTHERS`: the packages as npm and GitHub have them, unpacked: `earendil-works-pi-coding-agent-1.11.0/package`, `opencode-linux-x64-1.19.6/package`, `hermes-main/hermes-agent-main`.
- `RIVALS_DEPS`: `pi/node_modules` and `openclaw/node_modules`, made with `npm install --ignore-scripts` from the two `*.package.json` here,
  `openclaw/package` made by `openclaw_copy.py`, `hermes/venv` with `hermes.requirements.txt` (wheels only), and `python`, the Python that the environment belongs to.

Node 24 is expected in `/opt/node24`, or where `RIVALS_NODE` says. Then, from `blood/`, one life at a time:

    python3 evals/rivals/run_rivals.py --agent hermes --pretend --jobs 1 --minutes 2 --model gpt-6-luna --model-setting 'format responses'

OpenClaw starts for 25 seconds, so it needs `--minutes 4`. Pi and OpenCode have no reminders of their own. `--setting 'lend reminders'` gives them ours.

## What isn't equal

| | Better for |
|---|---|
| The first request, instructions and tools: Pi 5 KB, OpenCode 23, Hermes 42, OpenClaw 48 | who sends less, in money. It is theirs, so it stays |
| They have a shell over `/usr`. Ours runs Python in its own sandbox | them |
| Ours asks before it pays or sends, and the runner says yes. They never ask | them, in time |
| After a kill Hermes goes on by itself. The other three get a message that says "go on" | those three |
| Hermes and OpenClaw keep some tools behind a search. OpenClaw wants a plan before a reminder | us. It is how they come |
| Their web tools are off, because there is no network | nobody: no task needs them |
| OpenClaw didn't take its conversation up again after a kill. That may be this bridge and not OpenClaw | us, so tasks with a kill are counted apart |
| These tasks were written by whoever wrote our harness | us. They are the open set, which ours was tuned on |

Their memory, skills and long conversations aren't tried by any of this, because the tasks are short. Times can't be compared either.
