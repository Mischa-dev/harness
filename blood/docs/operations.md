# Running several agents

What `harness status`, `log`, `usage`, `doctor` and `reminders` show is one agent now. This is about the rest: what they cost,
what they did and how long it took, whether they are well, and what you can show to others when something is wrong. All of it is in
`harness-keep`, reads the store while everyone goes on, writes nothing there, and wakes nobody. Nothing here runs unless you type it.

## What it cost

```
harness cost [NAME]            by day, kind, model, part, channel, and by what it was for
harness cost --by part,day     one table by what you name
harness cost --days 7 --json   a line of JSON for each row, day and agent
```

Every row has these, and `--by` takes any of them, with a comma between them:

| | |
|-|-|
| `agent` | whose bill it is. A worker is on the bill of whoever hired it |
| `day` | the owner's day whose allowance it came from |
| `kind` | `turn`, `handoff`, `job` (code of a part that asks a model), `reader`, `sorter`, `worker` |
| `about` | the tool whose result a reader read, or who wrote. The entry of a job. `set aside` is what a worker at work may still use |
| `model` | what the provider calls it. `not noted` for readers and sorters, as the log doesn't say which model they are |
| `part` | the part whose job it was |
| `channel` | through what the answer goes: `here` (terminal, page, scripts), `telegram`, `agent` (a teammate), or nothing |
| `woke` | what the turn was about: `you`, a teammate, `outside`, `a worker`, `reminder KEY`, `part NAME`, `looking around` |
| `worker` | its number |

It adds up. The program goes through the life again with the code that an agent runs with, and takes each change of what the store
says it spent. `test_the_costs_add_up_to_what_the_store_says_and_the_provider_counted` compares three sums that don't know of each
other: this bill, the store, and what the pretend provider counted. A call that was cut short or lost counts at the most that it can
have cost, as it does for the limits, so the provider's own bill can be lower. Prices come from your settings: without them all is 0.

With `--json` costs are millionths of a dollar. After the rows there is a line for each day (`limit_of`: what counted against the
limit, the limit as it is now, how often the money ran out, how often you gave it more), and one for each agent (`total_of`). The
log doesn't say what the limit was on an earlier day.

What a copy brought along stays on its bill as `before it was a copy`, since the store says so. It isn't in sums over several agents.
