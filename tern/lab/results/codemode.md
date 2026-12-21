# Code Mode comparison

Model turns are **scripted fixtures** (the same plausible action sequence a model might take). They test the host, the runner and the costs of each path. They do not show that a model would write these calls or this script. Token counts are estimates (bytes/4) of what each request carried, including tool descriptions and generated code.

## rehearsal week (cold worker cache)

| path | model rounds | downstream calls | est. tokens | tool-description tokens/request | names or titles disclosed to model | wall ms | result seen by model |
|---|---|---|---|---|---|---|---|
| direct | 4 | 3 | 2772 | 427 | 11 | 5.1 | `{"events":[{"ref":"cal:p2:0","id":"A","rev":1,"status":"confirmed","start_ms":193345650000` |
| code_mode | 2 | 3 | 2067 | 669 | 0 | 962.4 | `{"ok":true,"result":{"nights":[{"date":"2031-04-08","conflicts":1},{"date":"2031-04-10","c` |
| aggregate_tool | 2 | 1 | 1071 | 427 | 0 | 1.9 | `{"complete":true,"nights":[{"local_date":"2031-04-08","conflicts":1},{"local_date":"2031-0` |

## rehearsal week (warm)

| path | model rounds | downstream calls | est. tokens | tool-description tokens/request | names or titles disclosed to model | wall ms | result seen by model |
|---|---|---|---|---|---|---|---|
| direct | 4 | 3 | 2772 | 427 | 11 | 3.9 | `{"events":[{"ref":"cal:p2:0","id":"A","rev":1,"status":"confirmed","start_ms":193345650000` |
| code_mode | 2 | 3 | 2071 | 669 | 0 | 12.1 | `{"ok":true,"result":{"nights":[{"date":"2031-04-08","conflicts":1},{"date":"2031-04-10","c` |
| aggregate_tool | 2 | 1 | 1071 | 427 | 0 | 1.8 | `{"complete":true,"nights":[{"local_date":"2031-04-08","conflicts":1},{"local_date":"2031-0` |

## 400 extra irrelevant events (6 pages)

| path | model rounds | downstream calls | est. tokens | names or titles disclosed | results cut at 16 KiB | wall ms | result seen by model |
|---|---|---|---|---|---|---|---|
| direct | 8 | 7 | 79049 | 11 | 4 | 38.8 | `{"events":[{"ref":"cal:p6:0","id":"A","rev":1,"status":"confirmed","start_ms":193345650000` |
| code_mode | 2 | 7 | 2145 | 0 | 0 | 54.2 | `{"ok":true,"result":{"nights":[{"date":"2031-04-08","conflicts":1},{"date":"2031-04-10","c` |
| aggregate_tool | 2 | 1 | 1071 | 0 | 0 | 9.4 | `{"complete":true,"nights":[{"local_date":"2031-04-08","conflicts":1},{"local_date":"2031-0` |

## Easy task: "When are my rehearsals this week?" (Code Mode should lose)

| path | model rounds | downstream calls | est. tokens | wall ms |
|---|---|---|---|---|
| direct | 2 | 1 | 1021 | 1.9 |
| code_mode | 2 | 1 | 1786 | 11.7 |

## Worker runs (this script, real worker process)

| run | wall ms (host) | engine start ms | guest ms | guest memory bytes | worker peak RSS KB |
|---|---|---|---|---|---|
| cold (empty cache) | 1057.0 | 1044.2 | 1.00 | 4915200 | 114404 |
| warm #1 | 11.7 | 5.1 | 0.99 | 4915200 | 20432 |
| warm #11 | 10.5 | 4.9 | 0.71 | 4915200 | 20216 |

Warm runs (n=11): median 11.2 ms, max 12.0 ms (process spawn + engine load from cache + script + 3 host calls).
Worker binary: 19.3 MB (separate from `tern`).
