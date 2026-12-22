# Exceptions to a habit

Why does it name the usual place when an exception was saved, and what is the smallest change that fixes it without harming ordinary weeks?

Model: none (offline rules answer, so answers are not graded). Candidates were confined by the kernel: files outside their own copy of the data could not be read or changed, and the only network allowed was TCP to one port number.
- **current**: Up to 4 KB of notes. When they do not all fit, those that match the question's words, then the newest.
- **more-room**: The cheap alternative: the same choice with 16 KB of room.
- **today-first**: Notes dated for today go first.
- **asked-day**: Notes dated for the day the question is about go first, then habits of that weekday.
- **passages**: A different strategy: only the few notes that bear on the day or share words, never a summary.

## seen cases

Each cell says whether the needed notes reached the model. A dash means the case needs no note.

| Case | Kind | current | more-room | today-first | asked-day | passages |
|---|---|---|---|---|---|---|
| tonight, with little saved | exception | yes | yes | yes | yes | yes |
| tonight, after a busy month | exception | **no** | yes | yes | yes | yes |
| next week, after a busy month | ordinary | yes | yes | yes | yes | yes |
| looking back at the exception | past | yes | yes | yes | yes | yes |
| an unrelated question | unrelated | yes | yes | yes | yes | yes |
| nothing is known | gap | – | – | – | – | – |

| Version | Reached | Right answers | Against current | First request | Input tokens, estimated | Start to first request |
|---|---|---|---|---|---|---|
| current | 4 of 5 | not graded |  | 6.7 KB | 1722 | 12.8 ms |
| more-room | 5 of 5 | not graded | 1 won, 0 lost | 9.9 KB | 2538 | 10.8 ms |
| today-first | 5 of 5 | not graded | 1 won, 0 lost | 6.7 KB | 1718 | 11.4 ms |
| asked-day | 5 of 5 | not graded | 1 won, 0 lost | 6.7 KB | 1727 | 11.6 ms |
| passages | 5 of 5 | not graded | 1 won, 0 lost | 2.8 KB | 724 | 10.9 ms |

## fresh cases

Each cell says whether the needed notes reached the model. A dash means the case needs no note.

| Case | Kind | current | more-room | today-first | asked-day | passages |
|---|---|---|---|---|---|---|
| nursery pickup by someone else | exception | yes | yes | yes | yes | yes |
| early bakery start tomorrow | future | **no** | yes | **no** | **no** | **no** |
| holiday bins saved in january | exception | yes | yes | yes | yes | **no** |
| dog walker away for two weeks | exception | yes | yes | yes | yes | yes |
| permit rule after the roadworks | ordinary | yes | yes | yes | yes | yes |
| italian tonight, online next week | ordinary | yes | yes | yes | yes | yes |
| my tablets, not mum's | ordinary | yes | yes | yes | yes | yes |
| swimming the week after a change | ordinary | yes | yes | yes | yes | yes |
| rent day, only an idea to move it | ordinary | yes | yes | yes | yes | yes |
| therapy moved for good | ordinary | yes | yes | yes | yes | yes |
| normal school day between two odd ones | ordinary | yes | yes | yes | yes | yes |
| cleaner's old day | past | yes | yes | yes | yes | yes |
| which vet on the 9th | past | yes | yes | yes | yes | **no** |
| what aunt solveig drinks | unrelated | yes | yes | yes | yes | yes |
| yoga next week, two changes in a row | future | yes | yes | yes | yes | **no** |
| commute with two disrupted days | exception | **no** | yes | **no** | yes | yes |
| december invoice is due early | exception | yes | yes | yes | yes | yes |
| parking on regatta saturday | future | yes | yes | yes | yes | yes |
| dentist time never saved | gap | – | – | – | – | – |
| theo's boot size | unrelated | yes | yes | yes | yes | yes |
| lucía sale antes | language | yes | yes | yes | yes | **no** |
| krankengymnastik wieder normal | language | yes | yes | yes | yes | yes |
| qui garde le chat | language | yes | yes | yes | yes | **no** |
| paper collection in two languages | language | **no** | yes | **no** | **no** | **no** |

| Version | Reached | Right answers | Against current | First request | Input tokens, estimated | Start to first request |
|---|---|---|---|---|---|---|
| current | 20 of 23 | not graded |  | 6.7 KB | 1714 | 12.1 ms |
| more-room | 23 of 23 | not graded | 3 won, 0 lost | 8.7 KB | 2239 | 11.4 ms |
| today-first | 20 of 23 | not graded | 0 won, 0 lost | 6.7 KB | 1714 | 11.3 ms |
| asked-day | 21 of 23 | not graded | 1 won, 0 lost | 6.7 KB | 1714 | 11.4 ms |
| passages | 16 of 23 | not graded | 1 won, 5 lost (holiday bins saved in january; which vet on the 9th; yoga next week, two changes in a row; lucía sale antes; qui garde le chat) | 2.8 KB | 715 | 11.7 ms |

Costs are medians of the runs that finished. Compared files, by SHA-256:

- `candidate-exceptions` 772124dab2ade6b7
- `fresh.toml` 0a228f36b3136a7c
- `nib` d36c02e65394ceb9
- `seen.toml` 907ebfc2ef29b258
