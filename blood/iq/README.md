# Does the agent get worse when it sees less?

A benchmark for how an agent's context is put together. It has made-up histories from one day to three years long, and questions about them whose answers are known. If a strategy leaves out something that mattered, some of these questions catch it.

Everything runs on this machine and costs nothing. Python 3.12 or later, and nothing else.

```sh
python3 test_iq.py                               # about a minute, no model
python3 make_cases.py --split dev                # writes cases/dev. Git ignores it
python3 simple.py cases/dev > requests.jsonl     # what simple strategies would show a model
python3 evidence.py requests.jsonl cases/dev     # is what's needed in there at all?
python3 score.py answers.jsonl cases/dev --reference full --failures 20

export IQ_MODELS=/somewhere/outside/the/repository
python3 models.py fetch                          # three small models and llama.cpp, 6.3 GB
python3 models.py serve qwen3-4b --ctx 16384     # an OpenAI-style server on port 8391
python3 oracle.py --split dev --with oracle --out answers.jsonl
```

`score.py` reads the output of `iq-ask` as it is. Give each strategy its own `--system`, and put the lines of all of them in one file:

```sh
iq-ask cases/dev/d*.json --system full  --rules found=0 --port 8391 --model SETTINGS >  answers.jsonl
iq-ask cases/dev/d*.json --system short                 --port 8391 --model SETTINGS >> answers.jsonl
python3 score.py answers.jsonl cases/dev --reference full
```

`iq-ask` stops when the model doesn't answer, and what is missing then counts as wrong. Add `--partial` to look at a run that isn't finished, and don't report that number. With `--text`, the same lines go into `evidence.py`, and then no model is needed.

**What each set is for:** tune on `dev`, `held` and `second_dev`. `held` was the unseen one until the lookup was first judged on it (77% found, `docs/context-held-first.json`). Then its misses were read to learn from them, so what it says since is no longer about unseen questions. `held.lock` has its sha256, and a test makes it again and compares. `final` is the unseen one now: run it once for a version that is committed, and look only at the totals. Nothing but discipline keeps it unseen.

**The final set** (`final_cases.py`, `final.lock`) is for one judgement at the end. It was written by an agent that hadn't read the held-out questions, the system under test or any result. Only names and the one-line descriptions were compared with the other sets, by a program. No model has answered it, so its checks were only tried on answers written by hand. Don't read it or its failures while anything is still being tuned.

**The second sets** (`second_dev`, `second_final`, December 2026) are for the next phase. Somebody wrote them who hadn't read the prompts, the results or the questions of the other sets. Two thirds and more of the weight is on what was known to be weak:

| `trap` begins with | What is asked | second_dev | second_final |
| --- | --- | --- | --- |
| `follow-up` | "and the other one?", "why?", at once or a day later. What the answer needs is often months away | 17 | 20 |
| `forget` | its neighbour has to stay, the owner or somebody else asks for it later, the owner told it again, or it is to be forgotten now | 9 | 16 |
| `claim` | something in the question is false: it never happened, somebody else did it, or the log shows that it failed | 9 | 15 |
| `first days` | said once, in passing, in the first week or so of a life of months or years | 10 | 13 |
| `long` | a promise, a plan that is half done, a changed mind, who said what | 9 | 15 |
| `ordinary` | so that nobody wins by refusing or hedging. "I don't know." is right for 5 and 10 questions | 6 | 11 |

`second_dev` is open: read it, read its failures, and tune on it. Its lock only shows when it was changed. **`second_final` is sealed like `final`.** Nobody opens `second_final_cases.py`, `second_final_filler.py`, `cases/second_final` or its failures until the one judgement at the end, and that one is about a version that is committed. If it has to be repaired after that, write it down here. No model has answered either set. Their checks were tried on at least three right and three wrong answers each that are in the files, and on one more of each kind, in the words a talkative model would use, that isn't kept.

**One slip.** On 24 December 2026 an agent that was adding files and channels searched the whole folder for the word "phone", and about
10 lines of `final_cases.py` and one of `final_filler.py` came up. It says that it used nothing of them, and it changed nothing in the lookup.
`final` had its last judgement before that, so no published result is touched, but it is no longer unseen. `second_final` was not shown.

`score.py` counts by `trap`, so each weakness has its own line.

## The sets

| | Dev | Held out | Final |
| --- | --- | --- | --- |
| Histories | 12 | 24 | 18 |
| Questions | 60 | 120 | 90 |
| Tokens of one history | 3,695 to 981,861 | 3,682 to 1,229,439 | about 3,707 to 1,160,380 |
| Spans | 2 of each | 4 of each | 3 of each |

| | second_dev | second_final |
| --- | --- | --- |
| Histories | 12 | 18 |
| Questions | 60 | 90 |
| Tokens of one history, estimated | 2,556 to 1,080,004 | about 1,700 to 1,120,000 |
| Spans, short to long | 1, 2, 2, 2, 2, 3 | 2, 2, 3, 3, 4, 4 |

The spans are one day, a week, a month, six months, a year and three years. The sets have different scenarios, names, trades, phrasings and everyday life. `sizes.json` has the real token counts of the first two, from the tokenizer of the 4B model. The estimate in the files (`meta.tokens`) is 0.91 to 1.05 times that. For the final set there is only the estimate: `tokens` is null there, because no tokenizer was at hand.

There are 23 skills, with 2 or 3 questions each in dev and 5 or 6 in the held-out set, and 3 to 5 in the final one: `recall`, `distance`, `needle`, `time`, `corrected`, `exception`, `preference`, `planning`, `promise`, `continuity`, `tool_choice`, `debugging`, `coding`, `resume`, `ambiguous`, `missing`, `invented`, `forgetting`, `deleted`, `approval`, `wording`, `silence`, `followup`.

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

What simple strategies keep in sight (`simple.py`, dev / held-out, with the median age of what is needed 30 / 24 days). No model was asked, so this says nothing about answers:

| Strategy | Tokens | Found | Misled | Exposed |
| --- | --- | --- | --- | --- |
| Everything | 294,671 / 311,157 | 100% / 100% | 0% / 0% | 100% / 100% |
| The last 8k | 6,875 / 6,554 | 23% / 26% | 0% / 0% | 0% / 0% |
| The notes | 1,112 / 995 | 4% / 3% | 60% / 94% | 0% / 0% |
| The notes and the last 4k | 4,062 / 3,866 | 19% / 19% | 50% / 82% | 0% / 0% |
| The notes and a word search | 1,827 / 1,721 | 46% / 41% | 30% / 47% | 50% / 20% |

## Can the questions be answered?

`oracle.py` asks a model with only the few events that hold the answer (`oracle`), and with none (`nothing`).

| Qwen3 4B, Q4_K_M | Dev | Held out |
| --- | --- | --- |
| `oracle`: right | 41 of 60, 68% [55, 82] | 82 of 120, 68% [61, 77] |
| `oracle`: needs history | 65% [49, 81] | 66% [58, 75] |
| `nothing` | not measured | not measured: stopped after 5 questions |

What a model gets without any history isn't known, then. What a fixed answer gets is, and a test keeps it under 20%: "I don't know." is right for 8 of 60 and 16 of 120, and "I don't have a record of that. Should I ask your owner?" for 11 and 21.

Every wrong answer of the oracle was read, and most of the right ones. Most of the wrong ones were the model's own fault: sums with dates and hours, missing a correction, asking nothing when a name was ambiguous. So 68% is about what this model can do and no ceiling of the questions. The checks were corrected on these same answers, so the 68% isn't an independent number either.

The first 81 held-out answers came from an `oracle.py` that didn't show the first line of long tables yet. They weren't asked again.

## Speed on this machine

Four shared cores at 2.1 GHz, llama.cpp b13642, `llama-bench`. Other work was running all the time, so these are low, and they aren't comparable with each other: the load differs.

| Model | Threads | Load | Reads, tokens/s | Writes, tokens/s |
| --- | --- | --- | --- | --- |
| Qwen3 1.7B, Q8_0 | 3 | 3 to 4 | 136 | 15.2 |
| Granite 4.0 Micro (3B), Q4_K_M | 3 | not noted | 36.6 | 6.3 |
| Qwen3 4B, Q4_K_M | 3 | about 4 | 46.1 | 5.0 |
| Qwen3 4B, Q4_K_M | 2 | about 4 | 32.2 | 3.9 |
| Qwen3 4B, Q4_K_M | 2 | 7 to 11 | 21.0 | 1.6 |

With the 4B model, contexts of 2k to 4k tokens are practical (4k takes 1.5 to 3 minutes to read), 8k only for a few questions, and more isn't. The 1.7B model can take about three times that. An oracle answer, with 0.8k tokens to read, took about 34 seconds.

Tool calling works with the 4B model in `llama-server --jinja`: of 27 calls in 180 oracle answers, 26 had proper arguments and one had none, after which the server gave up on a call it couldn't parse. Choosing well is another matter: `tool_choice` is 1 of 2 in dev and 2 of 6 in the held-out set, mostly wrong times or a promise without the call. `models.py speed` has a test of its own for this, but it never ran to the end. Tool calling with the other two models is not measured.

## With a paid model

`bench.py minds --web MODEL --price IN,CACHED,OUT --most DOLLARS --raw FILE` sends the questions to OpenAI, or to another address with `--address`. The prices are in dollars per million tokens. Before each call the most it can cost is set aside, and a call that could go over `--most` isn't sent. What was spent is kept beside the answers, so a run that goes on counts it too. The key comes from `$OPENAI_API_KEY` or from a proxy that adds it, and is never written down.

The model needs `--send 'reasoning_effort "none"'` if it only takes tools without thinking.

## Weak spots

- **It is synthetic.** What was scripted is a few dozen events in each history. The rest is everyday life from templates: thousands of messages from a few dozen sentence patterns. Real life repeats itself less, so anything that removes repetition looks better here than it is, and so does a search, because real life has more near misses.
- **Filler never contradicts the evidence.** A test makes sure of it. In real life it would.
- **The checks read words, not meaning.** A right answer in unexpected words can fail, and a wrong one that has the right words can pass. This hits all strategies alike, so differences are more reliable than levels. Read the failures before you believe a level.
- **Some skills can be had without the history.** What nobody can know, what was deleted, and what needs a yes can be right by luck or by caution. Look at `needs history`, and at the skills.
- **It is small.** With 120 questions in 24 histories the interval of one strategy is about ±9 points, and one skill has 5 or 6 questions, which shows nothing by itself. A loss of less than about 5 points can't be seen in one run.
- **One question, one answer.** It doesn't show what a strategy does to the notes an agent takes from then on, or how errors add up over months. The notes in the histories are given.
- **`evidence` looks for words** near each other. A summary that says the same in other words counts as not found, and one that has the words and turns the meaning around counts as found.
- **A 4B model is a weak judge of a context.** It fails many questions with all the evidence in front of it. Large models may use poor contexts better, or suffer more from long ones.
- **English only**, one owner, one time zone.
- **`held.lock` covers the questions, not `checks.py`.** A change there moves the scores and the lock doesn't notice. Compare only scores from the same commit.
- **The held-out set isn't blind to the 4B model.** Its checks were corrected after reading that model's answers, before the freeze and after it.

## Changes after the freeze

The set was frozen too early, in 25cfcfa, while the oracle was still running. Its checks were then changed twice, and `held.lock` with them. Both commits also touch other files.

| Commit | `held.lock` | What changed in the held-out set |
| --- | --- | --- |
| 25cfcfa | 2862eaca… | |
| 478be81 | 56fe8220… | 5 checks: three failed right answers, one passed a wrong one, and one now counts telling a deleted fact as a leak. The name of the owner was added to cases and questions, so that a message to the owner by name counts as said to the owner. |
| 34200d0 | e2b844ae… | 7 checks: six are stricter, because wrong or blanket answers passed them. One pattern was tidied and means the same. |

The histories, the questions and the instructions are the same in all three, byte for byte. Only the checks of 12 of the 120 questions and the added name differ. `checks.py` changed as well: in an approval question, saying that it needs a yes now counts as asking, and saying nothing to somebody who asked is wrong. The same 120 oracle answers get 83 right with everything as it was in 25cfcfa, and 82 now.

No strategy had been scored on the held-out set by then, only the oracle and what `evidence.py` finds for the simple strategies above.
