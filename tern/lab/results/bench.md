# Costs of optional parts, startup and harness overhead

Measured by `tern-lab bench` (debug or release, as noted at the bottom). Token figures are estimates (bytes/4).

## What each optional part adds to every request

| configuration | system bytes | tool-description bytes | tools offered | est. tokens per request before the conversation |
|---|---|---|---|---|
| minimal: reminders off, nothing optional | 185 | 422 | 2 | 151 |
| default | 185 | 1076 | 5 | 315 |
| default + 100 installed, unselected skills | 185 | 1076 | 5 | 315 |
| default + 1 selected skill | 328 | 1284 | 6 | 403 |
| default + messaging others | 185 | 1403 | 6 | 397 |
| default + calendar source | 185 | 2063 | 8 | 562 |
| default + calendar + Code Mode | 561 | 3080 | 9 | 910 |

## Startup (library build of the assistant, n=21)

| state | median ms | max ms |
|---|---|---|
| fresh home | 0.16 | 0.27 |
| home with 2,000 notes and 2,000 messages | 0.15 | 0.30 |

## Harness work per turn with an instant scripted model (n=300 turns, one conversation)

| measure | median | p95 | max |
|---|---|---|---|
| before the model request (context + plan audit), µs | 369 | 559 | 1719 |
| whole turn incl. durable writes (fsync), µs | 615 | 843 | 2094 |

Build profile: release.

## Process-level (release binaries, measured by hand on this container with a Python timer, n=21)

| measure | value |
|---|---|
| `tern status` wall time, median | 3.5 ms |
| `tern ask --temp hello` (offline model, pacing off) | 6.6 ms, peak RSS 13.0 MB |
| `tern ask --temp hello` (offline model, default 30 ms pacing between streamed words) | 36.7 ms |

## Editions: removing an optional part removes its cost

| build | binary | runtime crates (cargo tree, normal deps) |
|---|---|---|
| `tern --no-default-features` (minimal: no Telegram client) | 12.2 MB | 162 |
| `tern` (default: + Telegram) | 15.3 MB | 187 |
| `tern --features mcp` (richer: + MCP client) | 17.9 MB | 197 |
| `tern-dated` (edition built from outside) | 15.4 MB | — |
| `tern-codemode` worker (separate binary; absent = Code Mode unavailable) | 19.3 MB | 187 |
| `tern-ask` (independent consumer of the model crate + adapter) | 8.2 MB | — |
| `tern-model` crate alone | library | 12 |

Code Mode off: no tool, no prompt text, no worker process (see the per-request table: +348 est. tokens when on).
Unselected skills: zero bytes in requests (100 installed = same as none); bodies are read only on `skill_read`.
