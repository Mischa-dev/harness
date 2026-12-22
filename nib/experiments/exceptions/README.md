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

**What remains unknown.** These numbers say whether the right notes reached the
model. They do not say whether it then answered well. Notes were short and in
one style, and nobody's real notes were used.

**Recommendation.** Give notes 16 KB. Two of the three cleverer ideas were worse
than that or no better, and the third won one case where more room won three.

A correction: the first version of the runner also counted cases that need no
note as successes. The tables here were made again with the fixed runner.
