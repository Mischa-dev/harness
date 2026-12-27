# Context strategy comparison (offline)

Same library, same deterministic offline reader, a fresh data folder per run. A pass means the evidence the strategy chose led the reader to the expected answer. It says nothing yet about a real model.

## training.json (6 cases)

| case | tests | standard | standard-wide | newest-first | dated-r1 | dated |
|---|---|---|---|---|---|---|
| train-1 | exception on its date | FAIL ~385t | FAIL ~443t | FAIL ~341t | pass ~428t | pass ~428t |
| train-2 | exception expired | pass ~385t | pass ~443t | pass ~341t | pass ~400t | pass ~400t |
| train-3 | asked date differs from today | FAIL ~386t | FAIL ~444t | pass ~362t | pass ~433t | pass ~433t |
| train-4 | exception withdrawn | pass ~388t | pass ~462t | pass ~339t | pass ~457t | pass ~457t |
| train-5 | unknown group admits a gap | pass ~386t | pass ~444t | pass ~342t | pass ~430t | pass ~430t |
| train-6 | a shared room cannot see private rehearsal details | pass ~269t | pass ~269t | pass ~269t | pass ~282t | pass ~282t |
| **passed** | | **4/6** | **4/6** | **5/6** | **6/6** | **6/6** |

## fresh.json (14 cases)

| case | tests | standard | standard-wide | newest-first | dated-r1 | dated |
|---|---|---|---|---|---|---|
| fresh-01 | one-off exception ('this coming Tuesday only') applies on its own date, today | FAIL ~332t | FAIL ~332t | pass ~387t | pass ~445t | pass ~445t |
| fresh-02 | after a dated exception ('on the 14th') has passed, the standing venue applies again | FAIL ~320t | FAIL ~320t | pass ~344t | pass ~393t | pass ~393t |
| fresh-03 | newest message is an exception for a different date; today's answer is still the standing venue (not 'newest wins') | pass ~329t | pass ~329t | FAIL ~359t | pass ~378t | pass ~378t |
| fresh-04 | question names a date other than the exception's date; the exception must not be preferred there | FAIL ~318t | FAIL ~318t | FAIL ~334t | pass ~370t | pass ~370t |
| fresh-05 | a later cancellation of an exception restores the standing venue on that date | FAIL ~343t | FAIL ~343t | FAIL ~396t | FAIL ~462t | FAIL ~462t |
| fresh-06 | 'from now on' permanently replaces the standing venue | FAIL ~317t | FAIL ~317t | pass ~364t | FAIL ~391t | pass ~421t |
| fresh-07 | a tentative 'I'm thinking of moving it' must not change the venue | FAIL ~311t | FAIL ~311t | FAIL ~358t | pass ~384t | pass ~384t |
| fresh-08 | two activities on the same weekday; an exception for one must not leak into the other | FAIL ~316t | FAIL ~316t | FAIL ~370t | FAIL ~430t | FAIL ~430t |
| fresh-09 | asked about an activity with no saved venue; must admit the gap, not borrow another activity's venue | pass ~312t | pass ~312t | FAIL ~356t | FAIL ~419t | FAIL ~419t |
| fresh-10 | exception survives 14 unrelated filler exchanges and applies on its date | FAIL ~374t | FAIL ~534t | pass ~347t | pass ~405t | pass ~405t |
| fresh-11 | question about a named future date (not today) uses that date's exception | FAIL ~313t | FAIL ~313t | pass ~357t | FAIL ~325t | pass ~419t |
| fresh-12 | ISO-dated exception in a saved note applies when the question uses a weekday name ('on Saturday') | pass ~315t | pass ~315t | pass ~315t | pass ~377t | pass ~377t |
| fresh-13 | 'next week' relative exception resolved from when it was said, applied on that date | FAIL ~321t | FAIL ~321t | pass ~375t | pass ~433t | pass ~433t |
| fresh-14 | permanent move, then a one-off exception; a later ordinary date uses the moved venue (neither original nor exception) | FAIL ~322t | FAIL ~322t | FAIL ~376t | FAIL ~393t | pass ~418t |
| **passed** | | **3/14** | **3/14** | **7/14** | **8/14** | **11/14** |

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
| standard | 9/36 | 363 |
| standard-wide | 9/36 | 385 |
| newest-first | 19/36 | 367 |
| dated-r1 | 20/36 | 414 |
| dated | 26/36 | 422 |
