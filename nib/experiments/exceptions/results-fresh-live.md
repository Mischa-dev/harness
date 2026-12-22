# Exceptions to a habit

Why does it name the usual place when an exception was saved, and what is the smallest change that fixes it without harming ordinary weeks?

Model: qwen3-4b at http://127.0.0.1:18080/v1/. Candidates were confined by the kernel: files outside their own copy of the data could not be read or changed, and the only network allowed was TCP to one port number.
- **current**: Up to 4 KB of notes. When they do not all fit, those that match the question's words, then the newest.
- **more-room**: The cheap alternative: the same choice with 16 KB of room.
- **passages**: A different strategy: only the few notes that bear on the day or share words, never a summary.

## fresh cases

Each cell says whether the needed notes reached the model, then whether the answer was right. A dash means the case needs no note.

| Case | Kind | current | more-room | passages |
|---|---|---|---|---|
| nursery pickup by someone else | exception | yes, yes | yes, yes | yes, yes |
| early bakery start tomorrow | future | **no**, **no** | yes, **no** | **no**, **no** |
| holiday bins saved in january | exception | yes, yes | yes, yes | **no**, **no** |
| dog walker away for two weeks | exception | yes, yes | yes, yes | yes, yes |
| permit rule after the roadworks | ordinary | yes, yes | yes, yes | yes, yes |
| italian tonight, online next week | ordinary | yes, yes | yes, yes | yes, yes |
| my tablets, not mum's | ordinary | yes, yes | yes, yes | yes, yes |
| swimming the week after a change | ordinary | yes, yes | yes, **no** | yes, yes |
| rent day, only an idea to move it | ordinary | yes, yes | yes, yes | yes, yes |
| therapy moved for good | ordinary | yes, yes | yes, yes | yes, **no** |
| normal school day between two odd ones | ordinary | yes, yes | yes, **no** | yes, yes |
| cleaner's old day | past | yes, yes | yes, yes | yes, yes |
| which vet on the 9th | past | yes, yes | yes, yes | **no**, **no** |
| what aunt solveig drinks | unrelated | yes, yes | yes, yes | yes, yes |
| yoga next week, two changes in a row | future | yes, **no** | yes, **no** | **no**, **no** |
| commute with two disrupted days | exception | **no**, **no** | yes, **no** | yes, yes |
| december invoice is due early | exception | yes, **no** | yes, yes | yes, yes |
| parking on regatta saturday | future | yes, yes | yes, yes | yes, yes |
| dentist time never saved | gap | –, **no** | –, yes | –, **no** |
| theo's boot size | unrelated | yes, yes | yes, yes | yes, yes |
| lucía sale antes | language | yes, **no** | yes, yes | **no**, **no** |
| krankengymnastik wieder normal | language | yes, yes | yes, yes | yes, yes |
| qui garde le chat | language | yes, yes | yes, yes | **no**, **no** |
| paper collection in two languages | language | **no**, **no** | yes, **no** | **no**, **no** |

| Version | Reached | Right answers | Against current | First request | Input tokens, estimated | Start to first request |
|---|---|---|---|---|---|---|
| current | 20 of 23 | 17 of 24 |  | 6.7 KB | 3389 | 12.3 ms |
| more-room | 23 of 23 | 18 of 24 | 3 won, 2 lost (swimming the week after a change; normal school day between two odd ones) | 8.7 KB | 3760 | 12.7 ms |
| passages | 16 of 23 | 15 of 24 | 2 won, 4 lost (holiday bins saved in january; therapy moved for good; which vet on the 9th; qui garde le chat) | 2.8 KB | 1540 | 12.9 ms |

Costs are medians of the runs that finished. Compared files, by SHA-256:

- `candidate-exceptions` 9beb92caabb1f736
- `fresh.toml` 0a228f36b3136a7c
- `nib` 6fb49290430b6599
