# What each harness weighs

With a pretend model that answers at once. So whatever is left is the harness, and not a cent was paid. The task is a week of promises with a desk, 7 messages. Medians of 5 runs, one after the other on one machine.

| | Version | On disk | Memory at most | Until it asks the model | Its own time for each message | First request | Goes on running |
| --- | --- | --- | --- | --- | --- | --- |
| minimal | 1.0 b0137014fba2 | 0.0 MB | 23.3 MB | 99 ms | 117 ms | 2.1 KB | no |
| harness | harness 0.1.0 9360a6f2e06c | 5.9 MB | 3.5 MB | 30 ms | 86 ms | 10.0 KB | yes |
| hermes | Hermes Agent vunknown (2026.9.24) | 973 MB | 590 MB | 11418 ms | 6205 ms | 37.3 KB | no |
| openclaw | OpenClaw 2026.12.19 (52db31d) | 835 MB | 961 MB | 9399 ms | 10120 ms | 38.5 KB | no |
| pi | 1.11.0 | 327 MB | 136 MB | 597 ms | 567 ms | 6.6 KB | no |
| opencode | opencode v2.6.7 | 271 MB | 375 MB | 1330 ms | 1488 ms | 19.8 KB | no |
| codex | codex-cli 0.180.0 | 436 MB | 160 MB | 203 ms | 256 ms | 41.2 KB | no |
| claude-code | 2.1.358 (Claude Code) | 326 MB | 84.2 MB | 184 ms | 283 ms | 50.9 KB | no |

- **On disk** is what the sandbox gets to see of it: its programs, and Node or Python where it needs one. The control is a page of Python, and the Python isn't counted for it.
- **Memory** is of all its processes together, and what they share is counted once. The programs of the benchmark aren't in it.
- **Its own time** is from the message to the answer, without the time in which the model had a request. The tools' work is in it.
- **First request** is what it tells the model before anything has happened: its instructions, its tools and the message.

**It is not a fair race for time.** Those that don't go on running are started anew for each message, which their makers document as the way from a script. Somebody who sits in front of one waits for its start only once. Harness goes on running, and its start isn't in the numbers. Our adapter listens 0.4 seconds longer after its last answer, and that is taken off. With a real model a message takes seconds, so nobody would feel most of this. What stays is how many fit on a small machine.

`python3 lab/weight.py --places places.json --write` measures it again. The raw numbers are in [found/weight.json](found/weight.json).
