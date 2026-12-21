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
| current | 5 of 6 | not graded |  | 6.7 KB | 1549 | 5.9 ms |
| more-room | 6 of 6 | not graded | 1 won, 0 lost | 9.9 KB | 2356 | 5.3 ms |
| today-first | 6 of 6 | not graded | 1 won, 0 lost | 6.7 KB | 1545 | 5.3 ms |
| asked-day | 6 of 6 | not graded | 1 won, 0 lost | 6.7 KB | 1554 | 4.9 ms |
| passages | 6 of 6 | not graded | 1 won, 0 lost | 2.8 KB | 564 | 5.0 ms |

## fresh cases

Each cell says whether the needed notes reached the model.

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
| dentist time never saved | gap | yes | yes | yes | yes | yes |
| theo's boot size | unrelated | yes | yes | yes | yes | yes |
| lucía sale antes | language | yes | yes | yes | yes | **no** |
| krankengymnastik wieder normal | language | yes | yes | yes | yes | yes |
| qui garde le chat | language | yes | yes | yes | yes | **no** |
| paper collection in two languages | language | **no** | yes | **no** | **no** | **no** |

| Version | Reached | Right answers | Against current | First request | Input tokens | Local work |
|---|---|---|---|---|---|---|
| current | 21 of 24 | not graded |  | 6.7 KB | 1542 | 4.8 ms |
| more-room | 24 of 24 | not graded | 3 won, 0 lost | 8.7 KB | 2060 | 4.7 ms |
| today-first | 21 of 24 | not graded | 0 won, 0 lost | 6.7 KB | 1542 | 4.6 ms |
| asked-day | 22 of 24 | not graded | 1 won, 0 lost | 6.7 KB | 1542 | 4.5 ms |
| passages | 17 of 24 | not graded | 1 won, 5 lost (holiday bins saved in january; which vet on the 9th; yoga next week, two changes in a row; lucía sale antes; qui garde le chat) | 2.8 KB | 555 | 4.3 ms |

Costs are medians. Compared files, by SHA-256:

- `candidate-exceptions` fbe1708bb5eed1e6
- `fresh.toml` 0a228f36b3136a7c
- `nib` a785ec8793c8b12c
- `seen.toml` 907ebfc2ef29b258
