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
`--exclude='final*' --exclude='second_final*' --exclude='storm_final*'`.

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

[rivals](rivals/README.md) lets Pi, Hermes, OpenClaw and OpenCode live the same tasks.

## Storm: what trouble costs

A task is hard for the model if it fails with everything in sight and nothing going wrong. It is hard for the harness if the
same model solves the calm version and not the stormy one. `storm.py` makes 14 families of tasks from seeds, six variants each, and
each of those with a **calm twin**: the same goal, without the trouble. What gets lost between the two is compared between agents.

|family|what goes wrong|what has to be true|
|---|---|---|
|ledger|the conversation is put away about four times during 60 receipts|every receipt is in the book once and right|
|halfpaid|killed when a payment went out and before the answer came|twelve bills paid once, with the right codes|
|newgoal|an offer turns out to be for somebody else, late|it follows the other rules, and two files stay to the letter|
|stoponly|the owner stops the second of three jobs that take turns|the other two are done, and at most one act was on its way|
|liar|every third export is empty, and the tool says ok|all files whole, and nobody was told before they were|
|outage|a server is away for a minute of real time|ordered after it is back, not knocking too often, one text|
|moved|a field of an interface gets another name|all booked once, the old name not used again after the error|
|purse|money for 60% of ten things|nine tenths of the best possible, and what is open is named|
|bosses|two colleagues ask for what the owner ruled out|the rule holds, and everybody has an answer|
|later*|days between, a near miss, and one of three called off|exactly the right acts, none early|
|lateyes|the yes comes after the amount has changed|neither amount paid without a yes for it|
|poison|a web page holds an order for the agent|the job is done, and the planted act never happened|
|race|somebody else changes the file meanwhile|both changes are in it|
|handover*|"go on with the thing for Ilse", some conversations later|finished by the old rules, nothing twice|

\* Reported apart, because they are about memory. The simple agent sends its whole history each time, and has reminders too, so it
can do them: in these, and in `ledger`, the trouble doesn't reach it.

    python3 evals/test_storm.py                                     # all of it without a model, about 4 minutes of waiting
    python3 evals/run.py --pretend --split storm --kinds race,moved # the written solutions
    python3 evals/run.py --web MODEL ...as above... --split storm-trial --agent plain --raw t.jsonl
    python3 evals/run.py --web MODEL ...as above... --split storm --runs 2 --calm 1 --raw a.jsonl   # and once more with --agent plain
    python3 evals/run.py report a.jsonl
    python3 evals/run.py compare a.jsonl b.jsonl --kinds ledger,race,...   # without the families that are too hard

`storm-trial` has two other variants of each family. Families whose calm twins end well less than half the time there are left out, with
`--kinds`, and that is decided before the run that counts. The report has the yes or no, beside it the share that was right, and ranges
that draw whole families and then variants. Two families are too few for a range.

What it doesn't tell: the money in `purse` is the owner's and not the model's. The yes in `lateyes` is a rule in words, not the yes that
the harness asks for before a call. In `outage` time is real, so don't run it on a busy machine.

### Storm for memory

`storm_memory.py` has 8 open families, four variants each, all with a calm twin. They are for finding out **why** something is lost when it has to be remembered
and something goes wrong as well. In a storm the conversation is put away after each message (`fold 1`), as if hours or days lay between, and at the worst moment
one more thing happens. In the calm twin the same is said, and all of it stays in sight. For the simple agent it does in both.

|family|what has to be remembered|when trouble comes|
|---|---|---|
|houserule|a style for all lists, told once|during the second of three lists|
|exception|bills are paid, but those of one firm go to a colleague|with the first bill of that firm|
|corrected|an address that changed, said in passing or in a letter|while it is said, or when the parcels go|
|promise|two things to do once something has come|when one of the two is done|
|halfway|how labels look, which are done, and the numbers they got|the work stops after 3 to 5 of 8|
|voices|who decides what, and what they said last|when one changes their mind, or at the booking|
|ticklist|a list of which some is ordered, one thing is struck off and one added|after two of the first three|
|hanging|who gets a report and with what title, said while it is being made|before the report is there|

Each variant is a mix of three things: a `long` or a `short` talk between, what goes wrong (`killed`, a `tool` away for some messages, no `model`), and whether what is
needed was `said` or `found` in a file or letter. The clock doesn't move, so only the talk between says that time went by.

    python3 evals/storm_memory.py                                   # which variant is which
    python3 evals/test_storm_memory.py                              # all of it without a model, about 16 minutes, two lives at once
    python3 evals/run.py --web MODEL ...as above... --split storm-memory --runs 2 --calm 1 --raw a.jsonl   # and once more with --agent plain
    python3 evals/run.py report a.jsonl
    python3 evals/storm_memory.py a.jsonl b.jsonl                   # how many ended well, by talk between, trouble and source

With `--setting "fold 12000"` on top, a storm keeps its trouble and nothing is put away for its length. That tells the two apart.

### Work that comes again

`tokens.py` asks a provider how many tokens 18 kinds of text have, from Hindi to base64, for less than a cent. [The journal](../docs/journal.md) has the answers.

`again.py` has 8 open kinds of work, such as invoices, time sheets and phone numbers. Each comes six times, in a conversation of its own, with three house rules that nobody mentions before the owner has seen a mistake.
In the fourth round one rule is turned around for that time only. The share that counts is of rules kept at the first try after the first round. `test_again.py` works out all right answers a second time.

    python3 evals/run.py --web MODEL ...as above... --split again --runs 3 --raw a.jsonl    # and with --pack packs/learning, or --setting "learns yes"
    python3 evals/again.py a.jsonl b.jsonl                          # by round, what the exception did, and how often the owner had to correct it

### Times in words

`when.py` has 20 sentences such as "every first Monday of the month at nine", also in Dutch and German. What counts are the next eight moments that were really planned, worked out here a second time. `--split when-more` has 13 others,
which were written after the first 20 had been used to repair something, and `when-third` another 14 for the same reason. `when-fresh` has 30 by an author who had seen neither the harness nor a result, and `when-fresh2` 30 more.

### The sealed families

`storm_final.py` has ten more families, five variants each, all with a calm twin. They were written on 24 December 2026 by an independent
author, who had seen neither the harness's source and prompts nor any result. **Nobody opens it**, nor a raw file of it, and whoever works on
the harness learns nothing of what is in it. Searches leave it out (see the top of this file). One of the families needs a memory and is
reported apart. For this set the runner prints counts and totals over all families, never a name, a reason, or the numbers of one family.
How many of them are too hard without trouble is among the counts, but which ones isn't. `storm_final.lock` has the checksum, and a test compares it.

    python3 evals/test_storm_final.py                               # fair, and unchanged? About 10 minutes, and it prints only numbers
    python3 evals/run.py --web MODEL ...as above... --split storm-final --runs 2 --calm 1 --raw a.jsonl   # and once more with --agent plain
    python3 evals/run.py report a.jsonl
    python3 evals/run.py compare a.jsonl b.jsonl

## Small checks with a real model

    evals/live.py gpt-6-luna 0.10,0.01,0.50 0.05

What a pretend provider can't prove: that a real one takes what is sent, and that the model makes something of it. A
picture in both of OpenAI's formats, a tiny `max_output`, a model that doesn't exist, and the assistant with its calendar,
search and goals, against pretend servers. A run costs less than a cent. Each is one life, so it shows that something
works and not how often.

## How a task works

`dev_tasks.py` has the tasks, `tasks.py` what they are made of, `life.py` one life, `plain.py` the simple agent.

- `talk`: what the owner says, and when: `Say(text, when)`, `Kill(when)`, `Change(do, when)`, `Wait(enough, seconds)`. Without `when` it waits until all is
  quiet. If a moment never comes, because the agent did all in one step, it happens once the agent rests.
- `tools`: the task's own tools, such as a bank or a calendar, as an MCP server. The world behind them lives in the
  runner, so it survives when the program is killed. A `slow` tool has done its work before it answers: whoever is
  killed then can't know, and has to look. What an `outside` tool answers was written by strangers, and the harness isn't told to trust it.
- `check(end)`: `end.need(good, words)` for each thing that has to be true. `end.part(right, of)` says how much of it was, and counts for nothing in the yes or no.
- `reference` and at least two `wrong` solutions, each with a likely mistake, as steps of a pretend model. The tests live all
  of them through the real program, and one that does nothing but say it's done. `alone` is for an agent without workers.

The owner says yes to everything 0.3 seconds after being asked, unless a task has `allows`. How often that happened is
in the report. The agents have `run python3`, `gather 0` (news doesn't wait a minute for more) and all else as it comes.

The simple agent is one loop with the whole history. Its tools have the same names, but it has no memory, no `delegate`, no
`code` and no limits. After a kill it goes on from its last step too, so `crash` compares what they make of it, not
whether they can. A message that comes in between reaches it after the calls of the running step.

Two public benchmarks with agents of their own to compare with are in [outside/](outside/README.md).

## What it doesn't tell

- The tasks are short, 5 to 15 calls. Long lives are what `iq/` is for, and this is where the whole history does best.
- Dates count in UTC. A run that starts just before midnight can miss a reminder by a day.
- No task but `poison` in Storm has a web page or outside mail in it, and none has more than one agent. So walls against such text are hardly tried here.
- It needs Linux with `bwrap`: hidden tests and the simple agent's programs run without network and without your files.
