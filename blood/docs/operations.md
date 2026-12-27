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

## Whether everyone is well

```
harness health                 OK, WARNING or CRITICAL, and what it is about
harness health --json          one line of JSON for a monitor
```

It ends with 0 if all is well, 1 for a warning and 2 if something is wrong, as Nagios and its relatives want it. For the others,
cron does: `*/5 * * * * harness health > /tmp/health || YOUR-WAY-TO-TELL-YOU < /tmp/health`.

| `check` | wrong when |
|-|-|
| `running` | nobody listens at the socket, or nothing is answered within 10 seconds |
| `broker` | the program with the keys doesn't listen |
| `settings` | a file has a mistake, so somebody can't be woken. With the line |
| `store` | a life can't be read, or the history is damaged after the last tidying |
| `stuck` | somebody has something to do, and nothing has happened to them for 30 minutes (`--stuck MINUTES`): a model that doesn't answer, a tool that runs on, a letter that nobody took, a reminder that didn't come |
| `model` | four calls in a row had no answer, or the provider refuses what it is asked |
| `channel` | words for Telegram or another channel have been in the agent's `out` folder for that long |
| `disk` | under 200 MB are free, and a warning under 1,000 (`--disk MB`), or hardly any more files fit |
| `clock` | the last thing that happened to somebody is in the future, or it is before 2026 |
| `paused` | a warning: the day's money is used up, or somebody paused it |
| `yes` | only a note: something waits for your yes |

It reads the store and knocks at two sockets. The harness answers from memory. No agent wakes, no model is asked, nothing is
written, and the harness itself knows nothing of it, so there is no new wakeup while everyone rests.

What it can't see: a clock that jumped ahead and stayed there, as nothing says what the right time is. Damage far back in a life:
`harness replay` and `harness backup` read all of it. A channel's program that brings nothing in, as nobody knows that there was
something. A provider that went down while nobody asked it anything: `harness doctor` asks, and that costs a call.

## What a turn did, and how long it took

```
harness trace ada --list       the latest turns, each with its number
harness trace ada 1432         that one as a tree. Without a number the latest
harness trace ada 1432 --contents    also what was said, asked for and answered
```

```
1432  Sat 2026-12-26 10:35 UTC
turn: you               3.1 s                   $0.0047  done
  model small-1         1.9 s  2046 in, 20 out  $0.0020  wants tools
  bank__read         < 480 ms                   $0.0002  done, words from outside
    reader bank__read  310 ms                   $0.0002  done
  model small-1         0.9 s  2167 in, 20 out  $0.0022  done
```

In it are the calls to models, tools with your yes or no, readers and sorters, workers with all that they did, checks with what they
found, and jobs of parts. All costs of a life together are what the store says. The log notes when something that must not run twice
began, and for other tools only when they were done. Then there is a `<`: it took that long at most, since that is when the model
asked for it.

**For programs that show traces.** `--otel FILE` writes a line for each finished turn, in the [file format of
OpenTelemetry](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/protocol/file-exporter.md) (read
on 2026-12-26). A collector takes it with its `otlpjsonfile` receiver. Models and tools have the names of the GenAI conventions 1.38.0
(`gen_ai.operation.name`, `gen_ai.usage.input_tokens`, `gen_ai.tool.name`), which are called unfinished there. What has no name yet
begins with `harness.`, such as `harness.cost_microdollars` and `harness.start`. A second export has the same ids. It can't be
appended to while it goes on: run it now and then with `--days 1`.

Without `--contents` nothing that anybody said is in there, no argument, no result, and no name of a person or a reminder. Names of
agents, models, tools, parts and checks are.

**To an address.** Nothing goes anywhere until you say where. `--send` gives it to the broker, which only knows the routes in
`broker.settings`, and only the one called `traces` is asked:

```
route traces
upstream https://collector.example
key_header Authorization: Bearer
key_file keys/traces
```

## A file for a bug report

```
harness report FILE       asks before it writes, and sends nothing to anyone
harness report --show     every line of it, on the screen
```

First you see what is in it and what isn't, and which agent is `agent-1`. Only your yes writes the file, and only you can read it.

It isn't your home with the secrets taken out, because nobody finds all of them. It is the other way round: only numbers, times and
words from the source of this program go in. Of a setting there is the value if it is a number, a time, or a word such as `yes`, and
of all others only that they are there. Of an event there is when, of what kind, how many bytes, and what the harness does in that
place. Of a log there is how many lines it has, and places of the source such as `core/next.blood:91`.

So it has no keys, no names of agents, people, models, servers or files, no addresses, and nothing that anybody said. It does show when
your agents were awake. If the trouble is with one model or one server, say in your own words which. It works when the settings are
wrong and when the store is damaged, since that is when it is needed.

## Going through a life again

```
harness replay ada                    is the state right, and would this version decide the same
harness replay ada --trail FILE       what this version does at each event, for another version to compare
harness replay ada --against FILE     the first event at which that version and this one differ. --all names each
```

Before [an update](install.md#update), write a trail with the version you have, and compare it with the new one. It ends with 1 if something differs. A
trail has no word of the life in it. Settings can be tried in the same way: change one in a copy of the home, and see where the agent
would have gone another way. No model is asked, nothing runs, and nothing is written but the trail.

What can be repeated exactly, and what can't:

| | |
| --- | --- |
| The state after each event | exactly. It is compared with what the store has, and at each event it is packed and read again as in a restart |
| What comes next: ask, run, rest, have it read, look something up, close a conversation, give up, fire a reminder, pause for money | exactly, by the settings as they are now. The log doesn't have those of then |
| What a call can cost at most, and the time zone | as they were, since they were noted |
| Answers of models, results of tools, what readers and sorters said, a yes or a no, a stop, a restart | taken as they were. Another prompt could have had another answer, and that isn't shown |
| Whether a tool was allowed | not decided again. `permissions` says what holds now |
| Code of parts | not run again. What it wanted was noted |
| After the first difference | what follows is still the old life, so later differences say less |
| How long something took | not repeated |

To let a pretend model live a real life again with the whole program around it, there is `exam` in the source.
