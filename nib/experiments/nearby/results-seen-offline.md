# Notes dated close to today

The first experiment showed that guessing which day a question is about fails for typos and other languages. Is it better to always include notes dated close to today, and is that worth it next to simply allowing more notes?

Model: none (offline rules, so answers are not graded). Candidates were confined by the kernel to their own copy of the data and one local port.
- **current**: Up to 4 KB of notes: those that share words with the question, then the newest.
- **more-room**: The cheap alternative that won the first experiment: the same choice with 16 KB of room.
- **nearby**: Still 4 KB, but notes dated within three weeks of today go first, nearest first.
- **nearby-and-room**: Both changes.
- **nearby-file**: The same rule as one JavaScript file, run in the sandbox for each message.

## seen cases

Each cell says whether the needed notes reached the model.

| Case | Kind | current | more-room | nearby | nearby-and-room | nearby-file |
|---|---|---|---|---|---|---|
| tonight, with little saved | exception | yes | yes | yes | yes | yes |
| tonight, after a busy month | exception | **no** | yes | yes | yes | yes |
| next week, after a busy month | ordinary | yes | yes | yes | yes | yes |
| looking back at the exception | past | yes | yes | yes | yes | yes |
| an unrelated question | unrelated | yes | yes | yes | yes | yes |
| nothing is known | gap | yes | yes | yes | yes | yes |

| Version | Reached | Right answers | Against current | First request | Input tokens | Local work |
|---|---|---|---|---|---|---|
| current | 5 of 6 | not graded |  | 6.7 KB | 1549 | 4.7 ms |
| more-room | 6 of 6 | not graded | 1 won, 0 lost | 9.9 KB | 2356 | 4.5 ms |
| nearby | 6 of 6 | not graded | 1 won, 0 lost | 6.7 KB | 1545 | 4.3 ms |
| nearby-and-room | 6 of 6 | not graded | 1 won, 0 lost | 9.9 KB | 2356 | 4.2 ms |
| nearby-file | 6 of 6 | not graded | 1 won, 0 lost | 5.8 KB | 1310 | 17.2 ms |

Costs are medians. Compared files, by SHA-256:

- `candidate-nearby` 3640f52a73089edc
- `hearth` 7a6eef5fe8705b38
- `nearby.js` 9bd0ff16885e4bb7
- `nib` d36c02e65394ceb9
- `seen.toml` 66eab64cbf1be33c
