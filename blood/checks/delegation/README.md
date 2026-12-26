# Long-running delegation

For an agent that gives work away to workers, over days. When it says that it is done, this looks at every piece again, by what its worker was held to, on the work as it is now. Then it looks at the whole.

**That a worker is through proves nothing, and that all agree proves nothing.**

A `must` in a worker's task is checked by the harness already, once, when that worker is done. [Checks](../../docs/proof.md#workers) says how. This adds what is missing if the work is longer:

| | |
| --- | --- |
| A later worker, or the agent itself, broke what an earlier one had finished | each criterion is tried again at the end, and the answer names the worker whose piece it was |
| Days, restarts and new requests lie in between | the part `children` keeps who was hired for what. A `kill -9` changes nothing |
| A worker was replaced, or its task was written anew with less in it | the new task needs all that the earlier one had, for the same files. Otherwise it isn't given away, and the agent is told which lines are missing |
| A worker was stopped | what it was held to still counts |
| A worker says "done, and it works", and nothing could show it | a task that changes files isn't given away without a `must … run` or `must … file` |
| Two say different things | `FACT currency = euro` in a report. If two workers, the answer or you say another value for the same name, it doesn't hold. The word of one whose files somebody else took over doesn't count |
| All pieces hold, and the whole doesn't | `whole` in your `plan.json` |

Only you can take a criterion away: `/children drop 3 tests`.

## Set it up

```sh
checks/delegation/setup.py add ada             # or: add ada plan.json
harness restart
```

It adds the part, a folder in `agents/ada/checks/`, and one line to ada's settings. ada needs `run python3` there. If you allow ada other programs later, put them behind `--may` in that line too, or a criterion that uses them can't be looked at.

`plan.json` is yours, and no agent gets at it:

```json
{"pieces": [{"name": "prices", "must": ["prices run python3 -m unittest test_prices"]}],
 "facts": {"currency": "euro"},
 "whole": ["whole run python3 -m unittest whole"]}
```

`/children` lists all workers and what they are held to. `/children forget` begins anew. Do that when a project is over, because forty pieces are the most that it keeps, and because old criteria go on counting.

## What it says

`Doesn't hold`, and the agent is sent back to it. `Can't be told` makes the answer unclear, for example if the record is missing. If nothing was changed in a request, nothing is looked at.

A criterion with `same`, `with before` or `with did` is about the moment when its worker began. It can't be tried again, so what the harness found then has to do, and the check says so.

## What it can't tell

- **Whether a criterion is worth anything.** `must there file x.md` holds for a bad `x.md`.
- **A worker's own tests can be changed by a later worker.** Tests that count belong in your folder, and into `plan.json`.
- **A contradiction that nobody writes as a `FACT`.** It doesn't read the reports.
- **Criteria run one after another in the same copy.** One that changes files there could make another hold.
- **A program that is tested runs as the same user as this check.** One that is made to deceive it could try. It can't reach the network or the real work area from there.
- What a worker did outside of the work area. For that there is [actions](../actions/witness.js).

## What it costs

`measure.py`, with the real harness and a pretend model:

| | Requests | Bytes |
| --- | --- | --- |
| One worker, without the check | 5 | 33,179 |
| The same with it | 5 | 35,972 |
| Five workers, without | 21 | 146,029 |
| The same with it | 21 | 157,166 |

That is 707 bytes, about 176 tokens, in each request, and no request more as long as everything holds. A task that is refused costs one more. Your criteria run again at each end of a request that changed something, so they should be quick: together they have nine minutes.

## Take it away

`checks/delegation/setup.py remove ada`, then `harness restart`. The files are then as before, to the byte, unless you changed the settings since. `.children.json` stays in the work area.

## What was tried

`HARNESS_BIN=…/bin python3 checks/delegation/test.py`, with the real harness, its sandbox and a clock that is moved. `controls.py` takes away one guard at a time, 17 in all, and the test for it has to fail.

**Never tried:** a real model, so nobody knows how often one is sent back for nothing, or whether it finds its way out of a refusal.
