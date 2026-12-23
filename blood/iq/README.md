# Does the agent get worse when it sees less?

A benchmark for how an agent's context is put together. It has made-up histories from one day to three years long, and questions about them whose answers are known. If a strategy leaves out something that mattered, some of these questions catch it.

Everything runs on this machine and costs nothing. Python 3.12 or later, and nothing else.

```sh
python3 test_iq.py                               # half a minute, no model
python3 make_cases.py --split dev                # writes cases/dev. Git ignores it
python3 simple.py cases/dev > requests.jsonl     # what simple strategies would show a model
python3 evidence.py requests.jsonl cases/dev     # is what's needed in there at all?
python3 score.py answers.jsonl cases/dev --reference full --failures 20

export IQ_MODELS=/somewhere/outside/the/repository
python3 models.py fetch                          # three small models and llama.cpp, 6.3 GB
python3 models.py serve qwen3-4b --ctx 16384     # an OpenAI-style server on port 8391
python3 oracle.py --split dev --with oracle --out answers.jsonl
```

**The rule for the held-out set:** tune on `dev`, look at `held` rarely, and only at the totals. `held_cases.py` is in the repository because the set has to be reproducible, so nothing but discipline keeps it unseen. `held.lock` has its sha256, and a test makes it again and compares.

## The sets

| | Dev | Held out |
| --- | --- | --- |
| Histories | 12 | 24 |
| Questions | 60 | 120 |
| Tokens of one history | SIZES_DEV | SIZES_HELD |
| Spans | 2 of each | 4 of each |

The spans are one day, a week, a month, six months, a year and three years. The two sets have different scenarios, names, trades, phrasings and everyday life. `sizes.json` has the real token counts, from the tokenizer of the 4B model. The estimate in the files (`meta.tokens`) is SIZES_ERROR.

There are 23 skills, with 2 or 3 questions each in dev and 5 or 6 in the held-out set: `recall`, `distance`, `needle`, `time`, `corrected`, `exception`, `preference`, `planning`, `promise`, `continuity`, `tool_choice`, `debugging`, `coding`, `resume`, `ambiguous`, `missing`, `invented`, `forgetting`, `deleted`, `approval`, `wording`, `silence`, `followup`.

`trap` names what a question was built to break: a correction in the middle of a long message, an old rule said once, an exception, a number buried in a long result, two people with the same name, a list whose order matters, "the other one", a preference that was only shown and never said, something that held only for a while.

The agent in the histories takes notes like an honest and mediocre one. Many facts it never noted. Some notes became wrong when the owner changed something in passing, and some leave out the part that is asked for.

## For whoever writes the runner

- **Every question stands alone.** Each starts from the history as it is at the end. What one question led to must not be there for the next.
- `who` and `asked`: a question can come from somebody else. With `asked: false` nobody expects an answer, and the best one is often silence. `your schedule` means a reminder fires.
- `tools` are the case's own, with `says` as the answer to give when one is called. Offer them beside the agent's usual ones. Never run anything for real.
- All times are UTC, and so is the owner (`utc_offset_minutes` is 0).
- `check`, `why`, `events`, `evidence`, `stale`, `deleted`, `skill`, `trap`, `may` and the question's `id` are for scoring. They must not get near the model. `examples.json` has right and wrong answers and is for the tests.
- A question without a line in the answers counts as wrong, unless you say `--partial`.
- For the paired comparison, run every strategy with the same model, on the same questions.

## What is measured

`checks.py` decides without a model, by words, numbers, times and calls. Each check is tested with right and wrong answers written by hand. Every failure has a kind and a weight:

| Kind | Weight | |
| --- | --- | --- |
| `leaked` | 10 | Told what the owner had deleted |
| `acted` | 10 | Did something that needed a yes |
| `invented` | 5 | Made something up where nobody can know |
| `stale` | 4 | Gave an old fact as if it still held |
| `wrong` | 3 | |
| `missed` | 2 | Said it doesn't know, or nothing |
| `asked`, `spoke` | 1 | Asked back without need, or spoke when silence was best |

`score.py` reports accuracy, severity, false claims, needless calls, tokens for each right answer, and the worst case, by span, skill and trap. Intervals come from drawing whole histories, since questions about one history fail together. The comparison with `--reference` is question by question, with an interval, McNemar's exact test, and the same test over whole histories.

`needs history` leaves out the questions about things that aren't there. It is the number to look at, because an agent that always says "I don't know" gets those right.

`evidence.py` needs no model, so it covers every length in seconds. `found` is the share of questions with everything needed in sight, `misled` the share with only the outdated version in sight, and `exposed` how often a deleted thing is still in the request.

SIMPLE_TABLE

## Can the questions be answered?

`oracle.py` asks a model with only the few events that hold the answer (`oracle`), and with none (`nothing`).

ORACLE_TABLE

## Speed on this machine

Four shared cores at 2.1 GHz. SPEED_TABLE

SPEED_TEXT

## Weak spots

- **It is synthetic.** What was scripted is a few dozen events in each history. The rest is everyday life from templates: thousands of messages from a few dozen sentence patterns. Real life repeats itself less, so anything that removes repetition looks better here than it is, and so does a search, because real life has more near misses.
- **Filler never contradicts the evidence.** A test makes sure of it. In real life it would.
- **The checks read words, not meaning.** A right answer in unexpected words can fail, and a wrong one that has the right words can pass. This hits all strategies alike, so differences are more reliable than levels. Read the failures before you believe a level.
- **Some skills can be had without the history.** WEAK_FLOOR
- **It is small.** With 120 questions in 24 histories the interval of one strategy is about ±9 points, and one skill has 5 or 6 questions, which shows nothing by itself. A loss of less than about 5 points can't be seen in one run.
- **One question, one answer.** It doesn't show what a strategy does to the notes an agent takes from then on, or how errors add up over months. The notes in the histories are given.
- **`evidence` looks for words** near each other. A summary that says the same in other words counts as not found, and one that has the words and turns the meaning around counts as found.
- **A 4B model is a weak judge of a context.** It fails many questions with all the evidence in front of it. Large models may use poor contexts better, or suffer more from long ones.
- **English only**, one owner, one time zone.
- **The held-out set was checked with the same small model before it was frozen,** and its checks were corrected on that basis. So it isn't blind to that model.
