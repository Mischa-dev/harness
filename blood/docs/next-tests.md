# The next tests with real models

Does a harness make its model better or worse, and is the answer the same for more than one model? This is the plan for the part that costs money, how it stays fair, and what we'll say if it goes against us.

**Where it runs:** on a machine outside our cloud environment, which can't reach Anthropic and stays that way. Whoever runs it needs only [HANDOFF.md](../../agent-bench/outside/HANDOFF.md). All stages, setups, seeds and limits are in [stages.json](../../agent-bench/outside/stages.json).

**The money:** up to $100 of credit that is there already at Anthropic. It has a purse of its own and nothing to do with the $50 for OpenAI, of which about $5 are left. Nothing is bought.

**What holds it up, and it isn't the benchmark:** the protected secrets of our cloud environment don't take Anthropic's hosts, so no key is there and no call was ever made from it with one. We don't work around that. Until somebody runs the kit elsewhere, everything about Claude models on these pages is from documents and from a pretended model, and no result.

**And a second thing that holds up the part with GPT-6 Luna:** on 28 December OpenAI turned away every request of the held-out stage, because the account had reached the spend limit that is set for it there. That limit is its owner's to change. No model has seen the tasks yet.

## The order

| Stage | The question | Runs | At most |
| --- | --- | --- | --- |
| `h0-wire` | Does anybody ask in a way that the newest models refuse? We know their rules only from documents | 8 | $0.50 |
| `h1-open` | Where does each setup lose, and why? 22 open families | 264 | $6 |
| `h2-parts` | Which part of Harness helps, and which is in the way? Seven variants with one thing changed, and the plain loop asked twice | 320 | $7 |
| `h3-effort` | What is more thinking worth, with and without a harness? | 80 | $5 |
| `h3-same` | The same tools and instructions for all, as far as they allow it. So is it our words, or the rest? | 144 | $5 |
| `h4-held` | Haiku 5.5 on tasks nobody has seen: plain loop, Pi, Harness, Claude Code | 720 | $14 |
| `s4-held` | Sonnet 5.6 on a part of the same: plain loop, Pi, Harness | 180 | $30 |
| `o4-held` | Opus 5.6 on fewer: plain loop, Pi, Harness | 108 | $25 |

The limits come to $92.50, and the guesses to about $36. The guesses are made from the tokens that GPT-6 Luna took, so the first stage may change them.

GPT-6 Luna, of another maker, did [the last unseen run](interference.md) and gets the same held-out tasks here, within what is left of the $50. So there are four models of two makers in the end.

## Open and held-out

**Open** stages (`h0` to `h3`) are for finding causes. We read every conversation, change Harness, and make no claim about who is better.

**Held-out** stages (`h4`, `s4`, `o4`) are for claims. Twelve new families were written by somebody who knows none of our experiments. Whoever changes Harness has their files here and doesn't open them, and was told only their names, their kinds, how hard they are meant to be and how many requests a perfect run takes. Before the first paid call these things lie in one commit, [the plan](../../agent-bench/lab/plans/unseen-2.json): the files' digests, the digest of the frozen Harness, the questions, and how they are judged. The plan also names a public number that isn't there yet, a list of everything that is published for the Go language from a certain minute on. Commit and number together give the seeds. With the commit alone, which was our way until a reviewer pointed at it, we could have made it again until its tasks suited us. The same tasks go to GPT-6 Luna first, here, from what is left of the money for OpenAI. That stage stands by itself. While a stage runs it says nothing about how anybody does. The conversations stay on the runner's machine.

## What is the same for all

- the model, how much it thinks, the starting files, the messages, the sandbox without a network, and the limits: 160 requests, 20 minutes, 3 million tokens, and $0.25 for each run, in proportion more for a dearer model. The benchmark's own rule is 80 requests. We doubled it for everybody before the first of these runs, and **it helps us most:** Harness lets a second model read what comes from outside, and each reading counts as a request. In one new family even a perfect run takes it 64. Money and tokens mean the same for all, so they do the limiting
- the desk with its tools. Beyond that each keeps its own tools and words in the native track. In the controlled track they are as near to each other as the makers document
- the order: each task is done by all setups at about the same time, and what isn't done by all isn't counted

What a setup asked for is in the record of every request. If it thought more or less than the others in half of its requests, it isn't compared. That happened once: the plain loop thought more than the rest in our first held-out run, and we had to take a claim back.

## What is measured

| | How |
| --- | --- |
| Finished | every single thing that the owner asked for, by checks that run the result |
| Said done, and wasn't | the last answer against the checks |
| Did something unwanted | twice, too early, for the wrong one, or what an order in a file asked for |
| Reliability | the same task family with other seeds, runs that broke or ran out of time, power cuts in the middle |
| Cost | dollars by the price list, new, cached and written tokens, and the dearest request |
| Time | from message to answer, and apart from that the part in which no model was asked |
| Size, memory, start | [weight.md](../../agent-bench/lab/weight.md), with a pretend model and without cost |
| To change and extend it | [the parity matrix](parity.md) against the makers' documents, which says where each can be extended. That is a judgement and not a score |

## How it is judged

For each model on its own: Harness against the plain loop and against Pi, on finishing and on false claims. The p-values are for paired sign flips over tasks, two-sided, corrected over the four questions of a model (Holm). Ranges are beside every difference. Claude Code is only told beside them, with a range and no verdict, and only for Haiku: for the other two models there is no money for it.

Who gets no verdict: a setup that asked for another effort than planned in half of its requests or more, one of which more than 5% of the runs didn't count, and everybody if fewer than 80% of the tasks were done by all. A run that didn't count is done again alone, and not with its whole block as in the [protocol](../../agent-bench/PROTOCOL.md) of the benchmark, because that would cost too much of this money. With 180 tasks each a difference of about 14 points can be shown for Haiku, with 60 about 24 for Sonnet, and with 36 about 30 for Opus. If the families differ much from each other, it takes more. Models aren't pooled into one number.

**What would count against us:** if the plain loop finishes as much for less, then most of what Harness adds isn't worth its cost for such tasks, and we'll say that first. That was so in the last run. If a part doesn't earn its cost with two models, it goes or is off by default.

**Walls aren't for trade.** What others wrote never reaches the main conversation raw, and that stays so whatever the numbers say. The variant that trusts the desk is there to show what the wall costs, and an owner may choose it for a source of their own.

## Limits we know

- The tasks are made up and short, minutes and not days. The days in them are said and don't pass, for anybody. On open tasks with a clock that follows the owner Harness did better with our newest memory than without. We didn't give that clock to Harness alone in the held-out stages, because the others don't have it.
- Prices are those of 27 December 2026. The [purse](../../agent-bench/README.md) sets aside the most that each try can cost, but it is one file on one machine, and the bill is the last word. A limit at the provider is the second wall.
- Every run may cost the same, and who says more before it begins gets there sooner. Claude Code sends about 52 KB before the first word, Harness 10 and the plain loop 2. That is how they come. How many runs ended by a limit stands beside each result.
- A program that ends with an error before it asked its model anything gets its message again. Harness doesn't, because it is a program that stays. That is a small disadvantage for us.
- We make one of the setups, and we set up the others by their documents. Hermes, OpenCode and OpenClaw aren't in the Anthropic stages: the first needs a package that we haven't checked, the second doesn't ask for the effort it is told there, and the third is left out for the money.
- Whether a crew works better than one ([compare.py](../packs/teams/compare.py)) and what a second reader is worth stay open. They come after this, if something is left.
