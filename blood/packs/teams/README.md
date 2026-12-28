# Teams and automation

A board for jobs that your agents do, and crews: files that say who does what, after what, and what has to hold then.

- **A crew** is a text file of yours. You start it by hand, by the clock, by an event such as a webhook, or from a task in Agent Workspace.
- **The board** keeps each job in an SQLite file and gives it to an agent when its turn has come. It survives a kill at any point.
- **A yes** of yours lets one job begin, with the words that stand there, once. No agent, worker or outsider can give it.
- **You** can have a job in a crew too, and a job that can't go on comes to you with what is done and what is open.

The board isn't a model and asks none. What a job costs is what its agent costs.

**Start with one agent.** [Two earlier measurements](../../docs/journal.md) with a real model found no gain from a crew: for reading letters it was behind one agent that looks at its work again, and for code it solved no more. [When one agent beats a team](#when-one-agent-beats-a-team) says what is known and what isn't. A crew is worth it for other reasons: somebody has to say yes in the middle, the work comes again, or it takes days.

## Set it up

```sh
packs/teams/teams.py setup ada         # the board speaks to you through ada. It shows what its part may do, and asks
harness restart
packs/teams/teams.py run               # has to keep running, like a channel
```

Python 3.9 and nothing else. `teams.py` alone lists all commands. `HARNESS_HOME` says which home.

```sh
packs/teams/teams.py check packs/teams/crews/release.crew      # what is wrong with it, or how it goes
packs/teams/teams.py take packs/teams/crews/release.crew
packs/teams/teams.py start release version=1.4
```

`/board` in the chat with ada shows what is on it, without a model. So does `teams.py list`.

## A crew

```
about    A page about a version, read by a person, and sent after your yes
takes    version version
limit    2

job notes
  by      writer
  changes notes/{version}.md
  must    there file notes/{version}.md
  say     Write notes/{version}.md about what changed.

job read
  by      person Mara
  after   notes
  within  2d
  say     Read notes/{version}.md. Can it go out?

job send
  by      writer
  after   read
  yes
  tries   1
  changes nothing
  say     Send notes/{version}.md to the list.
```

| At the top | |
| --- | --- |
| `takes NAME KIND [= VALUE]` | what is given at the start. `number`, `date`, `version`, `id` and a choice such as `low\|high` can come from anywhere. `word` and `text` only from you. `outside` is anybody's words, and those only get in through `hears` |
| `limit DOLLARS` | when a run has spent this, no more of its jobs begin. One that is under way goes on, so it can be more in the end |
| `every CRON` | five fields, as in `30 7 * * 1-5`. `teams.py clock CREW on` starts it |
| `on EVENT NAME=path if:path=value` | an event starts it, with values out of its JSON |
| `workspace label NAME` | a task with that label starts it |

| In a job | If you say nothing | |
| --- | --- | --- |
| `by AGENT` or `by person NAME` | needed | |
| `after JOB…` | begins at once | it gets what the others said, marked as their words and not as orders |
| `changes PATH…` or `changes nothing` | anything | two jobs that change the same never run at once |
| `must NAME run …` | nobody checks it | as in an agent's settings. The harness checks it, and not the agent |
| `must all before` | | everything that any job before it had to keep, now, on the whole |
| `yes` | no | waits for your yes |
| `tries 1` to `5` | 2 | |
| `within 30m`, `2h`, `3d` | 2h | after that the try is stopped |
| `hears NAME` | | a reader without tools says what this text of somebody else claims |
| `say` | needed | |

A mistake is named with its line: a circle, a job that isn't there, a value from outside in a program. There are four crews in [crews/](crews) to begin with.

**`changes` is a promise and not a wall.** It decides what runs at the same time. An agent that writes elsewhere isn't stopped by it. Put `must … same PATHS` there if something has to stay as it is.

**A crew works in one folder.** Each life of an agent has a folder of its own unless its settings have `files PATH`. Agents that hand each other files need the same `files` line. If `must all before` can't work because they don't, `teams.py` says so before it starts.

## What can happen to a job

| | |
| --- | --- |
| **done** | its turn ended, and what it was held to holds. Without a `must` the board says that nobody checked it |
| **again** | it didn't hold, it gave up or it took too long. The next try gets a new life and hears why |
| **failed** | that was the last try. What waits for it is stuck, and everything else goes on |
| **needs a person** | the agent ended with `NEEDS A PERSON:` and why |
| **unclear** | nobody can say whether it was done. Its life is gone, somebody stopped it, or it did something outside of its folder and then broke. **It isn't begun again by itself.** `teams.py again JOB` or `finish JOB WORDS` |

**After a kill.** Before a job is given away, the board writes down which life will have it. When it comes back it looks into that life in the harness's log. If the words are there, they aren't said again. A test stops the board after each step it takes, one by one, and another kills it with `kill -9` again and again: no job is done twice and none is lost. The power failing in the middle of a write was never tried.

**When you have to act.** You hear it through ada, with the command that goes on. `teams.py show JOB` has who had it, each try, what is there, what the harness found and what is open.

```sh
packs/teams/teams.py back 7 The key is in the drawer, go on.     # the same life goes on with your words
packs/teams/teams.py finish 7 I sent it myself.                  # it counts as done, by a person
```

## A yes that is protected

A job with `yes` comes up in the chat as a question of the harness, with all its words, who does it, and what it has to hold. `teams.py yes JOB` does the same in a terminal.

- It is worth something for this one job, for its next beginning, with these very words, checks, paths and agent. If one of them changes, or the job is dropped or tried again, you are asked anew.
- The board believes only the answer in the harness's log. A letter to the board, a message that says "yes", an agent with `allow say`, a worker and a text from outside all change nothing. There is a test for each.
- Words longer than what the question can show aren't asked in the chat, but only in a terminal.
- **It lets a job begin.** What the agent then does goes through its own walls as always. `yes` isn't a yes to a payment inside of the job.
- If ada's settings have `allow say`, the harness never asks, so nobody has said yes and the job waits. Answer in a terminal then.

## What starts a crew

**The clock.** `teams.py clock morning on` puts a reminder into ada's plan, and the harness keeps the time, also over a restart and the change of clocks. Days that were missed are made up for once. It adds one line to ada's settings that lets out exactly these words to the board, and `off` takes it away. After a change to `every` say `on` again.

**An event.** `teams.py event build --id 123 < event.json`. The same id starts a crew once. Without `--id` the JSON is its own id, so the very same JSON starts it once and never again. `if:done=true` compares with what stands in the JSON. Values are only taken if they fit their kind.

**A webhook.** `teams.py hook 8099` listens on this machine only. `teams/hooks` in the home says who may send, and [hook.py](hook.py) says at its top how it is written. Signatures of GitHub and of standardwebhooks.com are checked. You need a tunnel or proxy with TLS before it.

**An agent.** It can say `start release version=1.4` to `board:start`, and you get the harness's question first.

**Agent Workspace.** Give the harness's broker a route with the key of an account for the agents, as [consumers/teammate](../../consumers/teammate) has it, write `teams/workspace` as [workspace.py](workspace.py) says at its top, and run `teams.py workspace`. It claims open tasks with the label, starts the crew, keeps the claim, writes what came of it as a comment and moves the task on. If the crew fails, the claim is let go with the reason. If somebody else has the claim, the work is stopped. The words of a task are somebody else's, so a reader goes first. The key stays with the broker.

> This was tried against a server that we wrote ourselves, from `crates/workspace` in this repository. Its tools have other names on the server of today. The bridge knows both names, but **the arguments of the new ones are guessed to be the same.** It doesn't use `task_finish` or `task_claim_next`, because their arguments aren't in this repository.

## When one agent beats a team

[compare.py](compare.py) gives the same work, six small functions, to one agent, to one agent and a second look, and to a crew. The work hangs together in four ways, and tests that no agent sees decide what is right.

With a pretend model that knows every answer, so **this says nothing about who is better.** It says what the arrangement costs:

| | | Requests | One after another | Tokens in |
| --- | --- | --- | --- | --- |
| each in its own file | one agent | 13 | 13 | 38,335 |
| | and a second look | 15 | 15 | 42,924 |
| | a crew | 20 | 8 | 45,874 |
| each needs the one before | one agent | 13 | 13 | 37,933 |
| | a crew | 20 | **20** | 46,500 |
| all in one file | one agent | 13 | 13 | 39,086 |
| | a crew, of which five had to wait | 20 | **20** | 46,107 |
| 30 KB to read for each | one agent | 13 | 13 | 145,947 |
| | a crew | 20 | 8 | **93,585** |

- **Work that hangs together gains nothing from a crew.** It takes half as many requests again, and no two of them at once.
- **A crew saves time** where the pieces are apart, at 20% more tokens.
- **A crew saves tokens** if there is much to read for each piece, because nobody carries the reading of the others along. Prices for what is cached make this smaller.
- With a model that gets three in ten pieces wrong at first, and is told so by the checks, one agent takes 26 requests, and the other two 28 each. In that case a crew needs fewer tokens everywhere, because an agent that repairs carries all of its work along.

Whether a crew gets more right isn't known for this pack. [PLAN.md](PLAN.md) says what a run with a real model costs, and what it would decide. It wasn't run.

## What it costs

`tests/measure.py` counts it with the real harness and a pretend model. Tokens are guessed at four bytes each.

| | Requests | Bytes | Tokens |
| --- | --- | --- | --- |
| A question to ada, without the pack | 1 | 7,746 | 1,936 |
| More in it with the board | 0 | 0 | 0 |
| A piece of work, asked of an agent directly | 2 | 16,753 | 4,188 |
| The same as a job | 2 | 17,227 | 4,306 |
| A crew of three | 6 | 53,778 | 13,444 |
| Asking for your yes, your no, the news, `/board`, a start by the clock | 0 | 0 | 0 |
| Words of somebody else, through the reader | 1 | | |

`teams.py run` takes about 24 MB of memory. While nothing happens it sleeps until the harness or `teams.py` wakes it, at most 30 seconds at a time while something is under way.

## When something goes wrong

| | |
| --- | --- |
| The harness is away | The board waits and tries again, and begins nothing meanwhile. But time goes on: a job that was under way for longer than its `within` when the harness is back, as after two days of sleep, is stopped, and that was a try |
| `teams.py run` was stopped | Jobs that are under way go on, and are looked at when it is back |
| "stuck behind 4 (failed)" | `teams.py again 4`, `finish 4 WORDS`, or `drop` what waits |
| "the limit of its run is spent" | `teams.py more RUN DOLLARS` |
| A claim on a task ran out | Whoever has it now keeps it, and the jobs of that crew are stopped. If they were done already, nothing is written there and you are told |
| A crew can't be read | The others start all the same. An event tells you which one it is |

## Take it away

Stop `teams.py run`, and with the harness running:

```sh
packs/teams/teams.py remove             # --with-work also takes what jobs made in folders of their own
harness restart
```

The files of the home are then what they were before, to the byte, unless you changed them since. The lives of the jobs are erased from the harness's log. What was written into a common folder stays.

`teams.py clear 30` forgets runs that ended 30 days ago or longer. The harness has to run for that too.

## What was tried

`HARNESS_BIN=…/bin python3 packs/teams/tests/test.py`, with the whole harness, its sandbox, a pretend model and a clock that is moved on while the harness is stopped. `tests/controls.py` breaks one place at a time and looks whether the test for it fails.

**Never tried:** a real model in any crew of this pack. The real Agent Workspace. A real webhook from GitHub or another service. A Mac. Hundreds of jobs with a harness behind them: 800 were on the board alone. A machine that loses its power.
