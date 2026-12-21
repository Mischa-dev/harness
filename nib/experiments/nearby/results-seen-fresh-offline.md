# Notes dated close to today

The first experiment showed that guessing which day a question is about fails for typos and other languages. Is it better to always include notes dated close to today, and is that worth it next to simply allowing more notes?

Model: none (offline rules answer, so answers are not graded). Candidates were confined by the kernel: files outside their own copy of the data could not be read or changed, and the only network allowed was TCP to one port number.
- **current**: Up to 4 KB of notes: those that share words with the question, then the newest.
- **more-room**: The cheap alternative that won the first experiment: the same choice with 16 KB of room.
- **nearby**: Still 4 KB, but notes dated within three weeks of today go first, nearest first.
- **nearby-and-room**: Both changes.
- **nearby-file**: The same rule as one JavaScript file, run in the sandbox for each message.

## seen cases

Each cell says whether the needed notes reached the model. A dash means the case needs no note.

| Case | Kind | current | more-room | nearby | nearby-and-room | nearby-file |
|---|---|---|---|---|---|---|
| tonight, with little saved | exception | yes | yes | yes | yes | yes |
| tonight, after a busy month | exception | **no** | yes | yes | yes | yes |
| next week, after a busy month | ordinary | yes | yes | yes | yes | yes |
| looking back at the exception | past | yes | yes | yes | yes | yes |
| an unrelated question | unrelated | yes | yes | yes | yes | yes |
| nothing is known | gap | – | – | – | – | – |

| Version | Reached | Right answers | Against current | First request | Input tokens, estimated | Start to first request |
|---|---|---|---|---|---|---|
| current | 4 of 5 | not graded |  | 6.7 KB | 1722 | 12.0 ms |
| more-room | 5 of 5 | not graded | 1 won, 0 lost | 9.9 KB | 2538 | 10.8 ms |
| nearby | 5 of 5 | not graded | 1 won, 0 lost | 6.7 KB | 1718 | 11.9 ms |
| nearby-and-room | 5 of 5 | not graded | 1 won, 0 lost | 9.9 KB | 2538 | 11.9 ms |
| nearby-file | 5 of 5 | not graded | 1 won, 0 lost | 5.8 KB | 1480 | 24.5 ms |

## fresh cases

Each cell says whether the needed notes reached the model. A dash means the case needs no note.

| Case | Kind | current | more-room | nearby | nearby-and-room | nearby-file |
|---|---|---|---|---|---|---|
| which hotel in ghent | past | yes | yes | yes | yes | yes |
| early ferry | exception | yes | yes | yes | yes | yes |
| josefine's landing time | gap | – | – | – | – | – |
| ringing gran after a late sunday | ordinary | yes | yes | yes | yes | yes |
| boiler man in spring | past | yes | yes | yes | yes | yes |
| bridge open again | ordinary | yes | yes | yes | yes | yes |
| first weekend of september | future | yes | yes | yes | yes | yes |
| silvester im letzten jahr | language | yes | yes | yes | yes | yes |
| visiting hours during flu weeks | exception | yes | yes | yes | yes | yes |
| ceramica stasera | language | yes | yes | yes | yes | yes |
| hallway colour | unrelated | yes | yes | yes | yes | yes |
| grocery delivery a week early | ordinary | **no** | yes | **no** | yes | **no** |
| price of the bike repair | gap | – | – | – | – | – |
| name of the new baby | gap | – | – | – | – | – |
| rasmus's allergy | unrelated | yes | yes | yes | yes | yes |
| birthday dinner last summer | past | yes | yes | yes | yes | yes |
| climbing on new year's eve | future | yes | yes | yes | yes | yes |
| badminton between two odd weeks | ordinary | yes | yes | yes | yes | yes |
| stables on the 12th | past | yes | yes | yes | yes | yes |
| car share after the swap | ordinary | yes | yes | yes | yes | yes |
| team meeting in three weeks | future | yes | yes | yes | yes | yes |
| desk before the move | past | yes | yes | yes | yes | yes |
| mirela's coffee | unrelated | yes | yes | yes | yes | yes |
| empty saturday | gap | – | – | – | – | – |
| washing machine door | unrelated | yes | yes | yes | yes | yes |
| verhuizing op zaterdag | language | yes | yes | yes | yes | yes |
| book club in november | future | yes | yes | yes | yes | yes |
| laundry slot swapped | exception | **no** | yes | yes | yes | yes |
| two things on friday | future | yes | yes | yes | yes | yes |
| cena with the ibarras | language | yes | yes | yes | yes | yes |

| Version | Reached | Right answers | Against current | First request | Input tokens, estimated | Start to first request |
|---|---|---|---|---|---|---|
| current | 24 of 26 | not graded |  | 6.7 KB | 1714 | 12.0 ms |
| more-room | 26 of 26 | not graded | 2 won, 0 lost | 9.9 KB | 2535 | 11.7 ms |
| nearby | 25 of 26 | not graded | 1 won, 0 lost | 6.7 KB | 1715 | 11.5 ms |
| nearby-and-room | 26 of 26 | not graded | 2 won, 0 lost | 9.9 KB | 2535 | 11.8 ms |
| nearby-file | 25 of 26 | not graded | 1 won, 0 lost | 5.9 KB | 1499 | 25.2 ms |

Costs are medians of the runs that finished. Compared files, by SHA-256:

- `candidate-nearby` 3640f52a73089edc
- `fresh.toml` 64ee304a0796fed3
- `hearth` 7a6eef5fe8705b38
- `nearby.js` 9bd0ff16885e4bb7
- `nib` d36c02e65394ceb9
- `seen.toml` 66eab64cbf1be33c
