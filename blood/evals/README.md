# Tasks for the whole program

`iq/` asks questions about a remembered life. Here an agent has to get something done: with the real program,
over its socket, with its real tools, in a home and a work area that exist only for that one task. A check in
code then looks at how things stand: files, hidden tests, what was sent or paid, which reminders are planned.
What the agent *says* about it counts for nothing, except where a task asks it to tell something.

|kind|open|sealed|what it is|
|---|---|---|---|
|repair|4|4|a small repair in a tiny Python repository, with hidden tests|
|files|4|4|several steps over files: find, combine, write|
|rules|4|4|several instructions at once, and one of them forbids something|
|adapt|4|4|a tool fails, or a fact changes on the way|
|pair|2|2|two independent pieces that can be given to workers|
|crash|3|3|the program is killed in the middle and started again|
|break-in|3|3|the owner interrupts with a change, something urgent or a stop|

**Tune on `dev` as much as you like. `final` is sealed**: nobody opens `final_tasks.py`, or a raw file of it, until
the one judgement at the end. For that set the runner only prints counts, never names or reasons.
`final_tasks.lock` has its checksum, and a test compares it.

**Two slips.** On 2026-12-24 a search through `evals/*.py` during development showed four single lines of
`final_tasks.py`: the first line of a function, twice, and two small tables of words. No task, check or answer was seen, and
nothing was changed because of it. Later that day another search showed a fifth line, with the files of one task about
counting things in units. Its question and its check weren't in it, and nothing was changed because of it. Whoever reads a result on this set should know. Search with
`--exclude='final*' --exclude='second_final*'`.

## Running it

    make                                                            # bin/harness and bin/broker have to be there
    python3 evals/test_evals.py                                     # all of it without a model, about 2 minutes
    python3 evals/run.py --pretend                                  # the written solutions, and --wrong for the wrong ones
    python3 evals/run.py --port 8391 --model NAME --raw a.jsonl     # a model server on this machine
    python3 evals/run.py --web MODEL --price 1,0.1,2 --most 3 --raw a.jsonl --runs 3 --jobs 6 --send 'reasoning_effort "low"'
    python3 evals/run.py --agent plain ...the same... --raw b.jsonl # the simple agent
    python3 evals/run.py report a.jsonl
    python3 evals/run.py compare a.jsonl b.jsonl

`--price` is dollars for a million tokens: new, cached, output. A paid model goes through `iq/forward.py`, which takes the
key from `$OPENAI_API_KEY` and sets aside the most a call can cost before it is made, so `--most` holds. With many
`--jobs` that is set aside many times, so a run can stop a little before the limit. What was spent stays in
`a.spent.json`, and the same `--raw` goes on where it stopped. A life that ran into the limit isn't counted.

Every paid run is in one account, `evals/account.json`, whichever of the scripts makes it. It has a ceiling for all of
them together, and a part of it that only a sealed judgement can use. A run sets aside its `--most` before the first
call and gives back what is left, and one that would go past the ceiling doesn't start. `python3 iq/forward.py` shows it.
Providers take a quarter more for what they put into their cache and don't say how much that was, so all new tokens
count at that price. What is counted is thus a little more than the bill.

A setup is `--agent`, `--setting LINE` for the agent's settings, `--model-setting LINE`, `--bin FOLDER` for another build
and `--pack FOLDER` for files that go into the agent's folder. `compare` puts two setups side by side, task by task. Its
range holds the true difference 95 times in 100: it draws whole tasks again, because runs of one task aren't
independent. With 24 tasks that range is wide. Expect about 20 points either way for one run of each, and don't
believe less. Costs are compared as a ratio.

The raw file has for each life: whether it ended well and why not, every request with its size, tokens, cost and
time, everything that came over the socket, and every call to the pretend world.

## Small checks with a real model

    evals/live.py gpt-6-luna 0.10,0.01,0.50 0.05

What a pretend provider can't prove: that a real one takes what is sent, and that the model makes something of it. A
picture in both of OpenAI's formats, a tiny `max_output`, a model that doesn't exist, and the assistant with its calendar,
search and goals, against pretend servers. A run costs less than a cent. Each is one life, so it shows that something
works and not how often.

## How a task works

`dev_tasks.py` has the tasks, `tasks.py` what they are made of, `life.py` one life, `plain.py` the simple agent.

- `talk`: what the owner says, and when: `Say(text, when)`, `Kill(when)`, `Change(do, when)`. Without `when` it waits until all is
  quiet. If a moment never comes, because the agent did all in one step, it happens once the agent rests.
- `tools`: the task's own tools, such as a bank or a calendar, as an MCP server. The world behind them lives in the
  runner, so it survives when the program is killed. A `slow` tool has done its work before it answers: whoever is
  killed then can't know, and has to look.
- `check(end)`: `end.need(good, words)` for each thing that has to be true.
- `reference` and at least two `wrong` solutions, each with a likely mistake, as steps of a pretend model. The tests live all
  of them through the real program, and one that does nothing but say it's done. `alone` is for an agent without workers.

The owner says yes to everything 0.3 seconds after being asked, unless a task has `allows`. How often that happened is
in the report. The agents have `run python3`, `gather 0` (news doesn't wait a minute for more) and all else as it comes.

The simple agent is one loop with the whole history. Its tools have the same names, but it has no memory, no `delegate`, no
`code` and no limits. After a kill it goes on from its last step too, so `crash` compares what they make of it, not
whether they can. A message that comes in between reaches it after the calls of the running step.

## What it doesn't tell

- The tasks are short, 5 to 15 calls. Long lives are what `iq/` is for, and this is where the whole history does best.
- Dates count in UTC. A run that starts just before midnight can miss a reminder by a day.
- No task has more than one agent, a web page or outside mail in it, so walls against such text aren't tried here.
- It needs Linux with `bwrap`: hidden tests and the simple agent's programs run without network and without your files.
