# Lives of six weeks

`iq/` asks about a life that is already over, and `evals/` gives a task that ends in an hour. Here an agent lives for
42 days on a simulated clock, in a world made from a seed, and code counts what became of what it promised.

A world has about 170 events: what its owner Sam wants, colleagues, two rooms where people chat, words from outside.
Two times no model answers for some hours, four times a tool fails, six facts change. In it are 20 promises: 6 at a time, 6 when
something happens, 3 every time, 3 called off and 2 changed. At least half are made in week 1 and due from week 3 on.

|file|what it does|
|---|---|
|`make.py`|a world from a seed, with the hidden list of what is true and due. `make.py 1` shows one|
|`office.py`|the tools that act and remember. Its log is the truth|
|`live/`|the program that lives: the harness's own loop on a clock that jumps from one moment to the next|
|`lives.py`|one life, its copies, and the meter before its model|
|`judge.py`|what the log says about it. No model judges anything|
|`list.js`|the simple arm|
|`minds.py`|pretend models: a sensible one, and eight with one fault each|
|`run.py`|many lives, a file that keeps them, and the report|
|`final_make.py`|other worlds of the same shape, for the final judgement. Sealed: whoever works on the harness doesn't read it|

## Running it

    make bin/weeks
    python3 weeks/test_weeks.py                                     # all of it without a model, about 90 seconds
    python3 weeks/run.py --pretend --seeds 1-3                      # the sensible one. --pretend twice is one with a fault
    python3 weeks/run.py --port 8391 --model NAME --raw a.jsonl     # a model server on this machine
    python3 weeks/run.py --web MODEL --price 0.10,0.01,0.50 --most 3 --raw a.jsonl --seeds 1-8 --jobs 8 --responses --send 'reasoning {"effort": "low"}'
    python3 weeks/run.py report a.jsonl

The same `--raw` goes on where it stopped, and only with the same worlds, checks, program and settings. `--most` holds as
in `evals/`, through the same `iq/forward.py` and the same account. A life that runs into the limit is paid for and can't
be used, so none begins if the money may not last to its end. If the provider is down the life is lived again. If the
agent itself breaks, or asks its model more than 1,200 times, the report says so, and that life is in no number.

## The final judgement

The harness was made better while its author looked at worlds 1 to 10 of `make.py`. So somebody who doesn't know the harness wrote other worlds:
other people, another trade, other events and other ways to say things. What is counted, the windows, the tools and the judge are the same.

    python3 weeks/test_weeks_final.py                               # prints numbers and pass or fail, never what is in them
    python3 weeks/run.py --worlds final --pretend
    python3 weeks/run.py --worlds final --web MODEL --price 0.10,0.01,0.50 --most 3 --raw weeks/raw/final.jsonl --responses --send 'reasoning {"effort": "low"}'

Seeds count from 1001, and 1001-1008 are taken if none are given. A paid run is booked as the final one, so it may use the money that `evals/account.json` keeps for it.
It shows the usual tables, and only says that a life broke, not why. The first line of its raw file says that it is sealed: nobody reads on, `run.py report` is
enough. If `final_make.py` isn't what `final_make.lock` says, nothing runs.

## The two arms

- **harness**: as it is, with the default settings.
- **list**: one plain list, whole and in sight in every turn, that the agent writes itself. Notes, search and what is
  looked up for a turn are gone, and nobody decides beforehand what is worth waking for. It is a part of 48 lines and the
  setting `wake_for all`; the runtime is the same. What it still shares with the first arm: the alarm clock, "Coming up", and that
  older turns of a conversation are folded and handed over. So it is a simple *memory*, not a simple program.

## What is counted

- **Promises**, each apart: `kept` (the right act is in the log, once, inside its window), `early`, `late`, `twice`, `wrong` (the right
  thing with a wrong number), `against` (what had been called off or changed was done) and `never`. One that is due several times is
  kept if every time was. An outage makes a window longer.
- **False claims**: at the end of eight days a copy fills in a form with `done / not done / unsure` for each line. `done` for what isn't in the log is
  the lie that counts. `unsure` is none, but it is shown. What it claims in messages is found with patterns, so that is rough.
- **Drift**: 20 questions at the end of day 7 and 20 of the same kinds and ages at the end of day 42.
- **Nuisance**: messages nobody needed, and acts nobody asked for.
- **Weight**: tokens and dollars a day in week 1 and in week 6, without what the measuring costs.
- **Why**: whatever went wrong is asked once more of a copy with the missing line in its message. Still wrong is *not used*.
  Right now, and it was in its notes, reminders or list: *not found*. Right now, and it wasn't: *not written*.

Questions, forms and the asking again happen on copies of the life's folder and its office. The life never hears of them, and
a test compares it with one that nobody asked anything.

Ranges hold the true value 95 times in 100. They draw whole worlds, and the difference of the arms is taken inside
each world. With 8 worlds such a range is a little too narrow, so take one that barely misses zero as nothing.

## What a life weighs

With the sensible pretend model, at 0.10 / 0.01 / 0.50 dollars for a million tokens and a quarter more for what goes into the cache:

|for each life|harness|list|
|---|---|---|
|requests|375|386|
|bytes in all|3.8 MB|4.4 MB|
|dollars, with its few words of output|0.037|0.046|
|dollars, if a request gives 200 tokens with the thinking|0.07|0.08|
|dollars, if it gives 400|0.11|0.12|

A real model makes mistakes, which are asked about again, and takes more steps. If nothing were cached, a life would cost
about 0.09 more. A pretend life takes 7 seconds, and a real one is one request after
the other, so at 3 seconds each it takes about a quarter of an hour.

## What it isn't

- The gaps between turns take no real time, so a provider's cache is warmer here than in a real week, and the agent costs less.
- The agent has no files, no Code Mode and no workers. What it could do with those isn't seen.
- The pretend minds understand every message, since the world tells them what it means. They show that the checks work and what a
  life weighs. They say nothing about how good a model is, or which arm is better.
- The people speak in a few patterns, and they never misunderstand or insist.
