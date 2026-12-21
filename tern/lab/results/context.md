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

## Totals

| strategy | passed | mean est. tokens per request |
|---|---|---|
| standard | 7/20 | 337 |
| standard-wide | 7/20 | 360 |
| newest-first | 12/20 | 351 |
| dated-r1 | 14/20 | 401 |
| dated | 17/20 | 409 |
