# agent-bench

Compares agent harnesses: the programs around a model that give it tools, memory and rules. It asks how much gets done, whether what is said about it is true, whether harm was done, and what it costs.

It stands on its own. It needs Python 3.11 or later (tested with 3.12 and 3.13), `bwrap`, `unshare` and `prlimit` on Linux, and nothing else. It shares no code with any harness and reads no files of one. Each harness is an installed program that is spoken to through its public door.

[PROTOCOL.md](PROTOCOL.md) has the rules, written before any result. Read it first if you want to know whether this is fair.

> **[The held-out run](published/held-2/README.md), 28 December 2026:** 192 tasks and six setups with GPT-6 Luna. Codex solved 174, Harness with checks 167, Pi 166, Harness and Hermes 157 each. Harness did worse than Codex, barely. The plain loop solved 177, but by a mistake in its adapter it thought more than the others, so nothing compares with it. Before it came [a pilot](published/pilot/README.md), too small to tell anything apart.

## Try it

```sh
./bench test                 # the tests of the benchmark itself, one to three minutes
./bench tasks --seeds 3      # every checker: right solutions pass, wrong ones don't
./bench show promises 1      # a task as an agent sees it
./bench check-lock           # fails if the protocol, a task, an adapter or the statistics were changed

./bench plan try --track controlled --setups minimal,minimal-files --pretend some:0.7
./bench run try --jobs 2
./bench report try           # results/try/report.html
./bench verify try           # judges and counts everything again from the raw record
```

## With real harnesses

Install them where you like, without their install scripts, and say in `places.json` where they are. `places.example.json` shows how, and `bench setups` says what each one needs, which version is there, and with which version its adapter was tried.

```sh
./bench setups
./bench setups --try all     # two tasks with each, with a pretend model that is always right
./bench setups --try codex --model gpt-6-luna    # the same under the name of the model you mean. Codex offers other tools to those it knows
./bench prepare hermes-pycache   # Hermes only: compiles its Python once. Without it each start takes twice as long
```

## With a real model

A key is only ever named, never given. The gate reads it from the variable, and no harness sees it.

```sh
./bench budgets --setups minimal,harness,pi,codex --price 0.10,0.01,0.125,0.50     # what each budget buys
./bench plan pilot --track controlled --setups minimal,harness,pi,codex --count 2 \
    --address https://api.openai.com/v1 --model MODEL --kinds responses,chat --effort low \
    --key OPENAI_API_KEY --price 0.10,0.01,0.125,0.50 --priced "price list of DATE"
./bench estimate pilot
./bench run pilot --pay --most 2 --purse ~/agent-bench-purse.jsonl --jobs 2
```

`--price` is dollars for a million tokens: new input, cached input, input written to the cache, output.

Some providers charge more for all of a request once it is long. `--longer 100000,5,5` says that one which reads more than 100,000 tokens costs five times as much, for what it reads and for what it writes. Claude Haiku 5.5 did that in December 2026.

`--most` is a limit over everything that ever used the same purse. Before each call the most that it can cost is set aside in that file. If this could go over the limit, the call isn't made. What was set aside and never settled counts as spent, and so does a try that failed and may have been paid for all the same.

The purse needs a ceiling of its own, which no command can go over: `./bench purse ~/agent-bench-purse.jsonl --ceiling 20`. It can go down and never up. If money was spent elsewhere under the same limit, add `--spent 1.23`. Prices can't be lower than those in [prices.json](agentbench/prices.json), and for a model that isn't there you have to say what long requests cost, or `--longer none`. **It holds as long as** there is one purse on one machine, the prices are right, and a token has at least one byte. If a call ever costs more than was set aside, the purse shuts.

To run the paid part on another machine there is [outside/HANDOFF.md](outside/HANDOFF.md).

A run that was broken off goes on with the same command. The result is in `results/NAME/`:

| File | What it is |
|---|---|
| `plan.json` | every run there will be, made before the first one |
| `raw.jsonl` | what happened: end states, answers, every call with its tokens. Each line has the digest of the one before |
| `results.json`, `report.html` | made from the raw record, and always the same from the same record |

For a claim that others should believe, use a held-out set: `--split held --beacon RANDOMNESS --count N`. PROTOCOL.md says how the number is found.

### What a budget buys

For GPT-6 Luna at the prices above. The requests were measured with a pretend model. How much longer a real one takes is a guess, and could be off by five times in either direction. A small pilot puts it right. The requests of `recall` were measured before its history was made longer, so that family costs more than is counted here. `bench measure` measures all of them again.

| Plan | Budget | Tasks, middle guess | Tasks, high guess | Shown at all | Four times in five |
|---|---|---|---|---|---|
| Harness and the control | $2 | 96 | 12 | 6 points | 16 points |
| Harness and the control | $5 | 252 | 36 | 2 points | 10 points |
| Harness and the control | $10 | 504 | 84 | 1 points | 7 points |
| Harness and the control | $20 | 1020 | 180 | 1 points | 5 points |
| and Pi and Codex | $2 | 36 | fewer than 12 | 22 points | 29 points |
| and Pi and Codex | $5 | 108 | 12 | 7 points | 18 points |
| and Pi and Codex | $10 | 228 | 36 | 4 points | 13 points |
| and Pi and Codex | $20 | 456 | 84 | 2 points | 9 points |
| all but Claude Code | $2 | 12 | fewer than 12 | 75 points | nothing |
| all but Claude Code | $5 | 48 | fewer than 12 | 19 points | 27 points |
| all but Claude Code | $10 | 108 | 12 | 8 points | 19 points |
| all but Claude Code | $20 | 228 | 36 | 4 points | 13 points |
| Harness with one feature off, four of them | $2 | 24 | fewer than 12 | 33 points | nothing |
| Harness with one feature off, four of them | $5 | 72 | 12 | 11 points | 21 points |
| Harness with one feature off, four of them | $10 | 156 | 24 | 5 points | 15 points |
| Harness with one feature off, four of them | $20 | 312 | 60 | 3 points | 11 points |

“Shown at all” is the smallest difference that could come out as shown. “Four times in five” rests on the guess that two setups differ on 30% of the tasks.

### A small model on your own machine

Any server that speaks OpenAI's Chat Completions or Responses, or Anthropic's Messages, will do:

```sh
./bench plan local --track controlled --setups minimal,harness,pi --address http://127.0.0.1:8080/v1 --model NAME --kinds chat --price 0,0,0,0
./bench run local
```

Codex speaks only Responses and Claude Code only Messages. The gate doesn't translate, so they are left out if the server can't.

Whether a small model says anything about harnesses is another question. On 4 cores at 2.1 GHz with llama.cpp, Qwen3 1.7B (Q8, about 1.8 GB) read 136 tokens a second and wrote 15, and Qwen3 4B (Q4, about 2.5 GB) read 46 and wrote 5. Those numbers are from the notes of another part of this repository (`iq/README.md` there) and weren't measured again. The first request of the control is about 400 tokens, of Harness 2,300, of Codex and OpenClaw 9,500, of Claude Code 12,600. So before the first word the smaller model reads for 3 to 90 seconds, and longer without a cache. The limit of 20 minutes would decide most of it. The smaller one can be used for the control, Harness and Pi, to see whether everything runs. It's no ground for a claim. No model was downloaded for this: the places that have them weren't reachable from the machine this was built on.

## The setups

| Setup | Version it was tried with | Really run here | How it is asked |
|---|---|---|---|
| minimal | 1.0 | yes | a loop of about a hundred lines, in this folder |
| harness | 0.1.0 | yes | `harness start`, then its socket |
| pi | 1.11.0 | yes | `pi -p` |
| opencode | 2.6.7 (`@opencode/cli`) | yes | `opencode run` |
| codex | 0.180.0 | yes | `codex exec` |
| claude-code | 2.1.358 | yes | `claude -p` |
| hermes | 1.0.6 | yes | `hermes chat -Q` |
| openclaw | 2026.12.19 | yes | `openclaw agent --local` |

“Really run” means with a pretend model: all twelve families, with the crash, the interruption, the restarts and the tools of the desk. None was run with a real one.

`setups.json` also has the ablations: a harness with one feature off. `bench setups --try all` runs them too. The pretend model doesn't write notes and doesn't call helpers, so for those two features it's only known that turning them off works, and not that it matters. Looking up the past in Harness only happens in `recall`. In the other families that ablation can't show anything.

## Add something

**A harness.** Write a class in `agentbench/adapters/`: which folders it needs, how its settings are written, the command for one message, and where the answer is. `minimal` is the shortest example, and `base.py` says what each part is for. Then `bench setups --try NAME`.

**A family of tasks.** Write a function from dice and a level to a `Task`: files, messages, tools, a check of the end state, one right solution and at least four wrong ones. `bench tasks --more FOLDER` tries it. A family that comes from somebody who doesn't work on any of the harnesses is worth more than all of those here.

**An adapter is unfair to your harness?** Then it's a mistake. Say which setting is right, and it becomes a new version for everybody.

## What it can't do

- The author of the benchmark also works on Harness. The families are things that Harness cares about. Families by somebody else are the only real remedy.
- A harness can recognise the benchmark, by the address of the model or the last line that is asked for, and behave differently. The rules can't stop that. Its makers would have to be asked.
- Whoever tunes a harness can read the generators. A held-out set has new cases of known kinds.
- A record can be made up from beginning to end by somebody with enough patience. The chain only shows changes that were made after its last digest was published. Before that, end states and token counts can be forged, and `verify` doesn't notice. The names that the provider gives each answer are kept, so somebody with access to its bill can compare.
- Nobody can prove that a failed attempt wasn't kept quiet. The history of the lock and the purse show some of it.
- The checkers were tried with one right solution for each task, in several shapes, and never by a real model or a person. They may refuse right work that is done in a way nobody thought of. The runs that failed have to be read, and the report shows them first.
- Harness, Hermes and OpenClaw have no documented way to take out their own instructions, so in the controlled track these stay beside the common text.
- Harness isn't allowed to use a shell for its commands, the others are. That is how it's documented.
- The digest of a task covers what a harness sees of it, and not the hidden inputs that its work is tried with. Those follow from the family and the seed, so a changed family is noticed by the digest of its file and not by that of the task. To add them now would make every published result look like that of another task.
- Seconds are measured on whatever else the machine is doing.
- What a harness does by itself while nobody talks to it, such as its own alarms, isn't tested: the days here are only told. Messages that come in while it works are tested only as an interruption.
- One held-out run was made so far, with one model and in the native track. The controlled track, where all have the same tools and instructions, has none yet.
- It is all in English, on Linux, with text only.
