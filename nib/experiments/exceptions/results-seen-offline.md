# Exceptions to a habit

Why does it name the usual place when an exception was saved, and what is the smallest change that fixes it without harming ordinary weeks?

Model: none (offline rules, so answers are not graded). Candidates were confined by the kernel to their own copy of the data and one local port.
- **current**: Up to 4 KB of notes. When they do not all fit, those that match the question's words, then the newest.
- **more-room**: The cheap alternative: the same choice with 16 KB of room.
- **today-first**: Notes dated for today go first.
- **asked-day**: Notes dated for the day the question is about go first, then habits of that weekday.
- **passages**: A different strategy: only the few notes that bear on the day or share words, never a summary.

## seen cases

Each cell says whether the needed notes reached the model.

| Case | Kind | current | more-room | today-first | asked-day | passages |
|---|---|---|---|---|---|---|
| tonight, with little saved | exception | yes | yes | yes | yes | yes |
| tonight, after a busy month | exception | **no** | yes | yes | yes | yes |
| next week, after a busy month | ordinary | yes | yes | yes | yes | yes |
| looking back at the exception | past | yes | yes | yes | yes | yes |
| an unrelated question | unrelated | yes | yes | yes | yes | yes |
| nothing is known | gap | yes | yes | yes | yes | yes |

| Version | Reached | Right answers | Against current | First request | Input tokens | Local work |
|---|---|---|---|---|---|---|
| current | 5 of 6 | not graded |  | 6.7 KB | 1549 | 17.2 ms |
| more-room | 6 of 6 | not graded | 1 won, 0 lost | 9.9 KB | 2356 | 18.8 ms |
| today-first | 6 of 6 | not graded | 1 won, 0 lost | 6.7 KB | 1545 | 18.3 ms |
| asked-day | 6 of 6 | not graded | 1 won, 0 lost | 6.7 KB | 1554 | 19.6 ms |
| passages | 6 of 6 | not graded | 1 won, 0 lost | 2.8 KB | 564 | 20.2 ms |

Costs are medians. Compared files, by SHA-256:

- `candidate-exceptions` 5e423b6ae4ef1e7a
- `nib` c88ff533f331ffb8
- `seen.toml` 907ebfc2ef29b258
