# For whoever runs the paid part

The question: does a harness make its model better or worse, and does the answer hold for more than one model? Three of Anthropic's models, the same tasks for everybody, at most $100 of credit that is there already. The runner needs no access to our cloud environment, and nothing here changes a setting of it.

**What is ready:** the trial, the open stages and all checks. **What isn't:** the held-out tasks (`h4`, `s4`, `o4`). Somebody else is writing them, and they come with a later commit, after Harness is frozen. The command says so until then.

## Ten minutes of typing

A Linux machine or container of its own, x86-64, Ubuntu 24.04, 4 cores, 8 GB of memory and 15 GB of disk, with nothing private on it. Then, as an ordinary user:

```sh
sudo apt-get install -y bubblewrap git curl python3 make clang lld       # and node 22.19 or later, with npm
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0            # so that tasks can run in a sandbox. Undo it afterwards
git clone https://github.com/mischa-dev/harness && cd harness && git checkout COMMIT && cd agent-bench
outside/get.sh ~/compared                       # Pi, Claude Code and Harness, in fixed versions
python3 outside/outside.py doctor               # free. Every setup does two tasks with a pretend model that is as strict as the real ones
python3 outside/outside.py open                 # the purse, with a ceiling of $100. Once

read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY      # typed, so it is in no file and no history
python3 outside/outside.py stage h0-wire        # about 3 cents
python3 outside/outside.py status
```

Look at `refused` before going on. If a setup has more than one or two, stop and bring that back: then we have made a mistake in how it is set up, and its results would be ours and not its own. Else:

```sh
for s in h1-open h2-parts h3-effort h3-same; do python3 outside/outside.py stage $s --jobs 4 || break; done
python3 outside/outside.py pack --words         # what to bring back
```

A stage that was broken off goes on with the same command. What has a result is never paid for again.

| Stage | Model | Runs | Guess | At most | |
| --- | --- | --- | --- | --- | --- |
| `h0-wire` | Haiku 5.5 | 8 | $0.03 | $0.50 | trial |
| `h1-open` | Haiku 5.5 | 264 | $1.50 | $6 | finding causes |
| `h2-parts` | Haiku 5.5 | 320 | $1.80 | $7 | which part helps |
| `h3-effort` | Haiku 5.5, thinking more | 80 | $0.80 | $5 | what thinking is worth |
| `h3-same` | Haiku 5.5 | 144 | $0.80 | $5 | the same tools and words for all |
| `h4-held` | Haiku 5.5 | 720 | $4 | $14 | **claims** |
| `s4-held` | Sonnet 5.6 | 180 | $13 | $30 | **claims** |
| `o4-held` | Opus 5.6 | 108 | $14 | $25 | what was seen |

The limits add up to $92.50. The guesses come from the tokens that another model took, so they can be off by several times. After `h0-wire` we know better. If the days run out, leave out `o4` first, then the two `h3`.

## The key and the money

- The key stays in the variable. The benchmark reads it there and puts it on the requests itself. No harness sees it: they run in a sandbox without a network and without that variable, and speak to the benchmark through a socket.
- Best is a key of its own, in a workspace of its own **with a spend limit of $100 in the Console**, and with automatic reloading off. That is a second wall that doesn't depend on our code. Delete the key when it is over.
- Before each request the most that it can cost is set aside in `results/outside/purse.jsonl`: every byte as a token at the dearest rate for input, 2,000 tokens for what the provider adds, the whole answer that it may write, a tenth on top, and all of it at the rate for long requests if it could be one (Haiku 5.5 takes five times as much over 100,000 tokens). If that could go over a limit, the request isn't made.
- A second try after an error that may have been paid for sets aside its own amount, and the first stays spent.
- **What this can't do:** it is one file on one machine. A second copy has a purse of its own, so run it in one place only. The prices are those of 27 December 2026. If a request ever costs more than was set aside, the purse shuts, and by then that one request is paid for.

## What comes back

`pack` makes one file with the numbers of each run, the purse, the versions and the commit. With `--words` the conversations of the open stages are in it too. All tasks are made up. It looks through everything for the key, for what looks like one, and for the name of the machine, of you and of your home, and packs nothing if it finds any. **Don't open or send the conversations of the held-out stages:** whoever works on Harness mustn't see them.

Send it back with its SHA-256. Which tasks, seeds, setups and limits there are is in [stages.json](stages.json), what is asked of the results in [../../blood/docs/next-tests.md](../../blood/docs/next-tests.md), and the rules in [PROTOCOL.md](../PROTOCOL.md).
