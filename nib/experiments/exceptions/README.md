# Exceptions to a habit

**What happened.** With 90 later notes saved, "Where am I going tonight?" on
April 3 was answered without the April 3 exception. The question shares no word
with any note, so the newest notes filled the 4 KB budget first.

**What was fixed before the test cases were opened.** The candidates in
`candidate/src/main.rs`, the strategy in `../../examples/passages`, and the list
in `experiment.toml`. `seen.toml` holds the cases they were written against.
`fresh.toml` was written by someone who had seen neither the candidates nor this
code, and was not read by the candidates' author until their hashes were
recorded in `frozen.txt`.

**What changed.** Nothing in the version you use. Each candidate is a separate
program that got a throwaway copy of the data and could not read anything else.

**Where it helped, on 23 cases nobody had tuned for** (`results-seen-fresh-offline.md`):

| Version | The needed notes reached the model | Won and lost against current | Tokens |
|---|---|---|---|
| current | 20 of 23 | | 1714 |
| **more-room**, 16 KB instead of 4 | **23 of 23** | 3 won, 0 lost | 2239 |
| today-first | 20 of 23 | 0 won, 0 lost | 1714 |
| asked-day | 21 of 23 | 1 won, 0 lost | 1714 |
| passages | 16 of 23 | 1 won, 5 lost | 715 |

**Where it hurt.** `passages` costs less than half as much and lost five cases.
Two were in Spanish and French, where its idea of a shared word fails.
`today-first` was built for the incident and fixed only the incident. More room
costs about 500 more tokens for each question.

**With a real model, it did not clearly help** (`results-fresh-live.md`). A small
local model, Qwen3 4B, answered the same 24 fresh cases once for each of three
versions:

| Version | Needed notes reached it | Right answers |
|---|---|---|
| current | 20 of 23 | 17 of 24 |
| more-room | 23 of 23 | 18 of 24, 3 won and 2 lost |
| passages | 16 of 23 | 15 of 24, 2 won and 4 lost |

In the three cases where more room delivered a missing note, the model still
answered wrongly. The cases it won were ones where the note was already there or
none was needed. In both cases it lost, it used an exception for another day.
One of those losses is softer than it looks: the current version's answer
said 10:00 and was marked right because it also mentioned the correct 8:25. A
difference of one answer in 24, from one run, is no evidence either way.

**What remains unknown.** Whether a more capable model turns the extra notes into
better answers. Notes were short and in one style, and nobody's real notes were
used.

**Recommendation.** If the right note must be able to reach the model, 16 KB is
the best of the five. That alone does not justify changing the default: repeat
the live comparison with the model you use first. A next idea to test, on new
cases, is marking plainly which dated notes are over and which apply today.

A correction: the first version of the runner also counted cases that need no
note as successes. The tables here were made again with the fixed runner.
