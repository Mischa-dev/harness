# Notes dated close to today

**What happened.** The first experiment (`../exceptions`) ended with the
simplest version winning: more room for notes. It works until the notes outgrow
the room again. Guessing the day a question is about failed on typos and other
languages.

**What was fixed before the test cases were opened.** The rule in
`candidate/src/main.rs`, the same rule as one file in `nearby.js`, and the list
in `experiment.toml`. The rule never reads the question: notes dated within
three weeks of today go first. Its author had seen `seen.toml` and all of the
first experiment's cases. `fresh.toml` is new, was written by someone who was
not told what the candidate does, and was not read by the candidate's author
until the hashes in `frozen.txt` were recorded.

**What changed.** Nothing in the version you use.

**Where it helped, on 26 new cases** (`results-seen-fresh-offline.md`):

| Version | The needed notes reached the model | Won and lost against current | Tokens |
|---|---|---|---|
| current | 24 of 26 | | 1714 |
| **more-room** | **26 of 26** | 2 won, 0 lost | 2535 |
| nearby | 25 of 26 | 1 won, 0 lost | 1715 |
| nearby-and-room | 26 of 26 | 2 won, 0 lost | 2535 |
| nearby-file, the rule as one JavaScript file | 25 of 26 | 1 won, 0 lost | 1499 |

**Where it hurt.** Nothing lost a case. The JavaScript version starts 13 ms
later, because each message runs it in the sandbox.

**What remains unknown.** More room only moves the limit. With about 16 KB of
notes, some 150 of them, the same failure returns. There `nearby-and-room` may
earn its place, and no case here is that large. One or two cases decide each
comparison, which is weak evidence.

**Recommendation.** The same as in `../exceptions`: 16 KB delivers the right notes most
reliably, and that is not yet a reason to change the default. The rule I proposed is
worth nothing on top of it here. It is worth having only for someone who must
keep requests small.
