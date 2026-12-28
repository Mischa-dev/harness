# The next tests with real models

What a second model is for, in the order in which it tells us something, and what each step may cost. Mischa has allowed up to $100 of credit that is there already at Anthropic for this. It has an account of its own and nothing to do with the $50 for the other models. Not a cent of it is spent, because the key isn't there yet.

**What it waits for:** a protected secret for `api.anthropic.com` in the environment, next to the one for OpenAI. The proxy adds it on the way out, so no program, log or chat ever holds it.

**Rules for the $100:** every step has its own limit, and the gate stops a run before it could go past one. Nothing is bought and no billing is turned on. All tasks are made up, and the desk they play at is a pretended one. The first step costs cents and can end all others.

| | The question | How | About | At most |
| --- | --- | --- | --- | --- |
| 1 | Does it work at all with Anthropic's newest models? They refuse their own thoughts once anything before them has changed. We know that only from their documents | Haiku 5.5, 24 open tasks, every request read by hand | $0.10 | $1 |
| 2 | Do the findings of [interference.md](interference.md) hold for a model of another maker? | Haiku 5.5, the ten families of the unseen run with new seeds: Harness now and before, with `must`, with a check of its own, without helpers, the plain loop, Pi. 200 tasks for each | $3 | $8 |
| 3 | Is the order of the harnesses the same? Claude Code can take part then | Haiku 5.5, 192 held-out tasks that nobody has seen, six setups, every one thinking as much as the others | $3 | $8 |
| 4 | Is it our tools and words, or the rest of the harness? | The controlled track of the benchmark, where all have the same tools and instructions. 96 tasks, four setups | $1 | $3 |
| 5 | What is a check worth, and who should do it? None, the model itself, a second model that reads the work, and the harness by the owner's `must` | Haiku 5.5, 100 coding tasks with hidden tests, four ways | $2 | $6 |
| 6 | Does a better model gain more from all this, or less? | Sonnet 5.6, 60 tasks of step 2, three ways: Harness, the plain loop, Pi | $5 | $15 |
| 7 | Is work better when a crew does it? | [compare.py](../packs/teams/compare.py), six pieces of work, three ways, four times | $3 | $8 |

Together about $17, and $49 at the very most. The rest stays where it is, for a judgement at the end or for nothing.

**What we wouldn't do:** run today's tasks again and again with the same model. With $20 more a difference of 5 points could be shown instead of 14, and nobody chooses a harness for 5 points.

## How the amounts were made

From the tokens that the same setups took with GPT-6 Luna: $1.20 to $1.80 for 1,000 tasks. Haiku 5.5 costs the same, $0.10 for a million new tokens and $0.50 for a million written ones, and five times that for a request over 100,000 tokens ([price list](https://platform.claude.com/docs/en/about-claude/pricing), read on 27 December 2026). Sonnet 5.6 is twenty times as dear. How much another model thinks is unknown, so each limit is about three times the guess.

## Not with money

- **Harder tasks by somebody else.** The plain loop solves nine of ten of today's, so hardly anything can be above it. We know the harness too well to write them.
- **New seeds for every claim,** from a number that nobody knows before the rules are public. [unseen-1.json](../../agent-bench/lab/plans/unseen-1.json) shows how.
