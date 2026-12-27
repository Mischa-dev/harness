# Eight things to see for yourself

Each is one command, and ends with 1 if anything isn't as it says. The model is a few rules on this machine, and everything else is real. First: `make small-now` and `export HARNESS_BIN=$PWD/bin/small`.

| What | How | About |
| --- | --- | --- |
| Somebody takes an agent out of Git, looks at what it wants, gives it a model of their own, updates it, refuses what the update wants more, and goes back. It knows them all the time | `python3 demo/git.py`, and with `--say` every answer of the programs | 5 s |
| Somebody comes from Hermes, sees what stays behind, goes on over two channels, gets a way of working noted, and restarts | `python3 packs/learning/tests/test.py "from hermes"`, and for the report of each file and setting `python3 full/e2e.py "a profile of hermes"` | 20 s |
| Somebody makes a channel, a model and a loop with the SDK alone. Somebody else, with the smallest installation, takes them at fixed versions, looks at them, uses all three and takes them away without a trace | `python3 demo/developer.py` | 15 s |
| A server without a screen: three agents share a part, each with its own budget and plans. One part breaks, and nobody else notices | `python3 demo/server.py` | 1 min |
| Other agents on the same core, which nobody changed for them: the smallest one inside another program, a coder, a teammate, a crew | `python3 examples/embedded/test.py` and `python3 consumers/test.py` | 1 min |
| Work counts only when it was checked. Change the work, the rules, the check or have another worker at it, and it doesn't count any more. Kill the harness while it looks, and nothing is done twice | `python3 demo/assurance.py` | 1 min |
| What is really installed: the smallest set and the full one, in a room without compilers, provers, Python or this repository. They answer the same, and nothing for developing comes along | `python3 demo/ships.py` | 1 min |
| The numbers of the benchmark, made again from the raw record | `python3 ../agent-bench/published/check.py` | 15 s |

`python3 demo/demo.py` is the short one for the front page.
