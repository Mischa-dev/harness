# Tests of others

Two public benchmarks, lived by our agent next to the benchmark's own agents, with the same model, the same limit on output and the same
effort. Tasks, world, checker and their agents run as they were published. Only the bridge is here, and nothing of theirs.

| | Asks | Worlds | Their agents | Score |
| --- | --- | --- | --- | --- |
| [PM-Bench](https://github.com/genglinliu/PMBench) | Does it remember what it was to do later? | weeks from their generator, by seed: about 78 steps | `baseline`, `ledger` with a to-do list in every request, `heartbeat` | F1 of what was done against what was due, step by step |
| [tau2-bench v1.0.1](https://github.com/sierra-research/tau2-bench/tree/v1.0.1) | Does it work well with somebody else's 43 tools and rules? | 114 tickets of a telecom, without a user | `solo`, and `solo-workflow` with their better manual | solved or not |

PM-Bench has no licence, so ask its authors before you publish a week. tau2-bench is under the MIT licence.

## Set up

```sh
git clone --depth 1 https://github.com/genglinliu/PMBench ~/pmbench
git clone --depth 1 -b v1.0.1 https://github.com/sierra-research/tau2-bench ~/tau2          # 730 MB, mostly old results
pip install --target ~/outside-packages --only-binary :all: 'litellm>=1.80.15,<1.82.7' loguru docstring-parser tenacity 'deepdiff>=8.4.2' \
    addict PyYAML toml python-dotenv rich audioop-lts                                       # 150 MB. For Python 3.13
export HARNESS_BIN=$PWD/bin                                                                 # bwrap and a C compiler have to be there
```

## Without a model

```sh
python3 evals/outside/pmbench.py check --checkout ~/pmbench --packages ~/outside-packages    # their published runs, scored again
python3 evals/outside/tau2.py check --checkout ~/tau2 --packages ~/outside-packages          # their own solutions, a minute
python3 evals/outside/pmbench.py --pretend perfect --checkout ~/pmbench --packages ~/outside-packages
PMBENCH=~/pmbench TAU2=~/tau2 OUTSIDE_PACKAGES=~/outside-packages python3 evals/outside/test_outside.py
```

A made-up player knows what is due. `perfect` has to get full marks through every arm and `silent` none.

## With a model

```sh
python3 evals/outside/pmbench.py --web MODEL --price NEW,CACHED,OUT --most 2.5 --worlds 101-112 --raw raw/pmbench.jsonl --checkout … --packages …
python3 evals/outside/tau2.py --web MODEL --price NEW,CACHED,OUT --most 4 --runs 2 --raw raw/tau2.jsonl --checkout … --packages …
python3 evals/outside/pmbench.py report raw/pmbench.jsonl --blind                            # how much the differences vary, and not what they are
```

The same command goes on where it stopped. All arms are in one file and under one `--most`, world after world, so that a run that ends early has
whole pairs. Calls go through `iq/forward.py` and are in `evals/account.json`. `--effort` is `none` unless you say otherwise. tau2 with
thinking needs `--format responses`. Weeks 101 to 112 weren't looked at while this was made, but for 101, which the tests use.

`iq/forward.py` expects streams, so it prints "an unusual answer" for every answer to one of their agents. It is counted and paid for correctly.

What a life sends, measured with made-up players. Their tokens are bytes divided by four, so a real model's bill will differ.

| | Requests | Bytes in all | Tokens |
| --- | --- | --- | --- |
| PM-Bench `baseline`, `ledger` | 84 | 2.6 and 2.8 million | 660,000 and 700,000 |
| PM-Bench `harness` | 160 | 2.3 million | 570,000 |
| tau2 `solo`, 21 calls | 22 | 1.06 million | 265,000 |
| tau2 `harness`, 21 calls | 22, and more for looking tools up | 0.86 million | 215,000 |

## How it works

- **Their code runs in a sandbox** without a network ([inside.py](inside.py)). Their agents reach the model through one socket, and the meter behind it writes the
  limit on output and the effort into their requests.
- **Our agent is the real program**, reached over its socket. Their tools are an MCP server. Their rules are its `agent.md`, with
  the sentences about JSON replaced by one about tools.
- **It lives at their time.** The harness and its broker get a clock from a small library in front of libc ([clock.c](clock.c)). `exam/` replaces the clock inside the
  program, but has no socket and no MCP server. Between two steps of a week hours go by, so conversations are put away and reminders come due.
- **PM-Bench:** their `run_llm` leads through the week for us too. In place of asking a model it asks our agent: a step is a
  message, `query_state` and `choose` are tools. If the agent ends its turn without choosing it is asked once more, and then the step counts as nothing done.
- **tau2:** their conductor runs our agent as if it were theirs, and gets one call at a time. The end of its turn is their `done`.

## What to know when reading a result

- **Our agent sees the time and theirs has to look.** That is part of what we want to know, but not all of it. `baseline-clock` and
  `ledger-clock` use PM-Bench's own switch that shows the time in every step. Compare with them before you credit our reminders.
- **PM-Bench gives marks away.** When their single agent's answer can't be read, their code does what was due in its place. The report counts these
  gifts and says what the F1 is without them. An error of the provider isn't one: that life is dropped.
- An agent that gives up in the middle keeps what it did until then. The report counts these. tau2's own runner would try again and then leave the life out.
- In tau2 20 of the 114 tickets are solved by handing them to a human at once, so an agent that always gives up has 18 of 100.
- 43 tools are too many for our agent to have in every request. It sees their names and looks them up with `tools_find`, where theirs has all
  descriptions at once and has to call a tool in every answer (`tool_choice: required`).
- With thinking and `--format responses`, our agent gets its earlier thoughts back in the next request. Theirs doesn't, because its code doesn't ask for them.
- tau2 v1.0.1 can't start its agent without a user by itself, because its `build_user` fails for it. The bridge puts the same pieces together.
- Both benchmarks are public, so a model may know the tasks. New seeds help with PM-Bench only.
