# What a run with a real model would cost, and what it would decide

Written on 26 December 2026, before any such run. Nobody has started one. Whoever does needs a key and the owner's word.

**The question.** For which kind of work does a crew of this pack get more right than one agent that looks at its work a second time? The second look is the fair opponent, because it costs about as much. One agent without it is counted too.

**The work.** [compare.py](compare.py): six small functions, each with a page that says what it does, laid out in four ways: apart, in a chain, all in one file, and with 30 KB to read for each. The agents may run two cases for each function. Forty others that they never see decide. A run gives 0 to 6 functions right.

**First two trial seeds, 101 and 102,** to see that nothing is broken and what it costs. They don't count. If one agent gets all 48 functions right in them, the work is too easy, and the run can't show anything. Then it has to be made harder first, and this plan changed.

```sh
OPENAI_API_KEY=… python3 packs/teams/compare.py --web gpt-6-luna --price 0.10,0.01,0.50 --most 1 --raw trial.jsonl --seeds 101-102
OPENAI_API_KEY=… python3 packs/teams/compare.py --web gpt-6-luna --price 0.10,0.01,0.50 --most 5 --raw teams.jsonl --seeds 1-12
```

**What it costs.** The second command is 12 seeds × 4 shapes × 3 ways = 144 runs.

| | |
| --- | --- |
| Tokens in, for one seed, counted with a pretend model that slips three times in ten | 1.68 million |
| for all twelve | 20.2 million |
| at $0.10, if nothing is read from the cache | $2.02 |
| Requests for all twelve | 3,936 |
| at 500 tokens out for each, **which is a guess**, and $0.50 | $0.98 |
| **Together** | **about $3.00** |

A real model looks around more than the pretend one, and reads much from the cache. The first makes it dearer and the second cheaper, and neither was measured. `--most 5` stops it at $5, and then the shapes that aren't finished decide nothing. The trial is about a sixth of that: $0.50, stopped at $1. The price is the one that `evals/live.py` and `weeks/README.md` were run with. Look at it again before you start.

**What it would decide.** For each shape by itself, in pairs of the same seed, crew against the second look, with 4,000 draws for the range of 95%:

| | Then the README says for this shape |
| --- | --- |
| The crew gets 10 points or more of the functions more right, the low end of the range is above 0, and it costs at most 1.5 times as much | a crew |
| Otherwise, the low end is above −5 points, it takes at most half the time, and it costs at most 1.5 times as much | a crew, if time matters |
| Anything else, also if it is unclear | one agent |

`compare.py` works this out itself. With 12 seeds a difference of 10 points may well stay unclear. That then counts for one agent, because it is the simpler of the two.

**What it wouldn't decide.** Anything about another model, about longer work, about writing or research, or about crews whose agents have different tools. Four shapes are four chances to be lucky, so a single win of a crew is a reason to run that shape again with new seeds, and not yet a result.
