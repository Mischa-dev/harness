# Context strategy comparison (offline)

Same library, same deterministic offline reader, a fresh data folder per run. A pass means the evidence the strategy chose led the reader to the expected answer. It says nothing yet about a real model.

## fresh2.json (16 cases)

| case | tests | standard | standard-wide | newest-first | dated-r1 | dated |
|---|---|---|---|---|---|---|
| fresh2-01 | one-off exception for a named future date ('on the 23rd') is applied to that date | FAIL ~411t | FAIL ~409t | pass ~392t | FAIL ~406t | pass ~454t |
| fresh2-02 | a one-off exception for one Thursday does not carry over to the following Thursday | FAIL ~391t | FAIL ~391t | FAIL ~380t | FAIL ~439t | FAIL ~439t |
| fresh2-03 | a permanent change ('from now on') replaces the standing venue for later dates | FAIL ~413t | FAIL ~413t | FAIL ~409t | FAIL ~432t | FAIL ~472t |
| fresh2-04 | a one-off exception that the owner later cancels no longer applies; the standing venue holds | FAIL ~391t | FAIL ~391t | FAIL ~406t | FAIL ~473t | FAIL ~473t |
| fresh2-05 | two activities share Monday; the question asks about one of them, and a one-off change to the other must not leak | FAIL ~409t | FAIL ~409t | FAIL ~407t | FAIL ~465t | FAIL ~465t |
| fresh2-06 | an activity whose venue was never mentioned must be admitted as unknown | pass ~369t | pass ~369t | FAIL ~361t | FAIL ~410t | FAIL ~410t |
| fresh2-07 | a tentative remark about maybe switching venues does not change the standing venue | FAIL ~388t | FAIL ~388t | FAIL ~398t | pass ~415t | pass ~415t |
| fresh2-08 | a one-off exception recorded only in a saved note is applied on its date | pass ~394t | pass ~394t | pass ~383t | pass ~442t | pass ~442t |
| fresh2-09 | a standing fact stated early survives a long stretch of unrelated chatter | FAIL ~434t | FAIL ~632t | FAIL ~345t | FAIL ~391t | FAIL ~391t |
| fresh2-10 | asked about a named date ('June 4'); an exception set for a different date (June 11) must not apply | FAIL ~372t | FAIL ~372t | FAIL ~398t | pass ~422t | pass ~422t |
| fresh2-11 | a permanent change of start time (not venue) is applied; venue unchanged | FAIL ~389t | FAIL ~389t | FAIL ~397t | FAIL ~421t | FAIL ~421t |
| fresh2-12 | the latest exchange is unrelated; an earlier permanent move still determines the answer | FAIL ~403t | FAIL ~435t | pass ~391t | FAIL ~447t | pass ~450t |
| fresh2-13 | question about 'next Thursday' resolves to the date of a one-off exception given as 'the 16th' | FAIL ~405t | FAIL ~405t | pass ~399t | FAIL ~422t | pass ~461t |
| fresh2-14 | a venue 'moved for good' applies weeks later, and an older past one-off does not resurface | FAIL ~374t | FAIL ~433t | pass ~381t | pass ~441t | pass ~444t |
| fresh2-15 | a permanent move that is later permanently reversed: the original venue applies again | FAIL ~399t | FAIL ~437t | pass ~357t | pass ~406t | pass ~406t |
| fresh2-16 | question about 'tomorrow' (no weekday named) lands on a one-off exception date | FAIL ~397t | FAIL ~397t | pass ~402t | pass ~460t | pass ~460t |
| **passed** | | **2/16** | **2/16** | **7/16** | **6/16** | **9/16** |

## Totals

| strategy | passed | mean est. tokens per request |
|---|---|---|
| standard | 2/16 | 396 |
| standard-wide | 2/16 | 416 |
| newest-first | 7/16 | 387 |
| dated-r1 | 6/16 | 430 |
| dated | 9/16 | 439 |
