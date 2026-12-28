# For whoever runs the paid part

The question: does a harness make its model better or worse, and does the answer hold for more than one model? Three of Anthropic's models, the same tasks for everybody, at most $100 of credit that is there already. The runner needs no access to our cloud environment, and nothing here changes a setting of it.

**What is ready:** the trial, the open stages and all checks, tried from a fresh clone as an ordinary user. **What waits:** the held-out stages (`h4`, `s4`, `o4`). Their tasks and [their plan](../lab/plans/unseen-2.json) are here. They begin only after somebody has looked at what the open stages say, with a commit that you get for that. Until then don't start them.

## Ten minutes of typing

A Linux machine or container of its own, x86-64, Ubuntu 24.04, 4 cores, 8 GB of memory and 15 GB of disk, with nothing private on it. You need COMMIT from whoever sent you here. Work in `tmux` or something like it, so that a lost connection doesn't end a stage. Then, as an ordinary user, in bash:

```sh
sudo apt-get install -y bubblewrap git curl python3 make clang lld       # and node 22.19 or later, with npm
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0            # so that tasks can run in a sandbox. Set it back to 1 afterwards. If there is no such setting, it isn't needed
git clone https://github.com/mischa-dev/harness && cd harness && git checkout COMMIT && cd agent-bench
outside/get.sh ~/compared                       # Pi, Claude Code and Harness, in fixed versions. Ten minutes or more
#   with the kit that you got in private: PROGRAMS=~/runner-kit-3dc1ad15/bin outside/get.sh ~/compared     # one minute, and no compiler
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

What you may see on the way:

- **It takes hours.** With another model a run took 15 to 25 seconds, and it may take 20 minutes. Four go at once, so `h1-open` takes half an hour at best. Nobody knows yet how fast these models are here.
- **Ctrl-C** lets the runs that are under way end, up to 20 minutes, and begins no new one. Pressed twice it stops at once. What was set aside for those stays spent, and they are done again.
- **`Not all of them`:** start the same command again. If it says that the limit of the stage is all but spent, and starting again adds no run, that's the end of it: go on with the next one and `--anyway`, and say so when you bring it back. Never give a stage more money.
- **`takes nothing with this key`:** the key is wrong or shut, the credit is used up, a spend limit is reached, or it may not use this model. Nothing was counted against anybody. Put it right and start the same command again.
- **`the provider gave no answer`** again and again, with many `failed` in `status`: it's too many requests at once for your account. Use `--jobs 1`, or wait.
- **`the runs here cost …, and the purse knows of only …`,** or anything about a purse that can't be used: stop and bring that back. Don't mend `purse.jsonl` and don't open a new one.
- **`doctor` has to be run again after every change of the commit.** Stay in this folder for that (`git fetch && git checkout COMMIT`), because the purse is in it. What is compared stays the same: `outside/get.sh` takes Harness from the commit that the held-out plan froze, whichever one is checked out, and checks it against [frozen.sha256](frozen.sha256). All of Pi and Claude Code is fixed in [locks](locks).
- **If you began with `3dc1ad1`:** what has run counts, and you can go on with the newer commit. Only this was wrong there: when an account reaches its spend limit in the middle of an answer, that commit takes the run for a failed task. If `status` shows calls that cost something and brought nothing, say so when you bring it back. We can tell them apart from the numbers.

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
- If an answer says that it came from another model, in a dearer way or with tools of the provider, the purse shuts too. Work that a workspace keeps in the US costs a tenth more, and is counted so.
- **What this can't do:** it is one file on one machine. A second copy has a purse of its own, so run it in one place only. The prices are those of 27 December 2026. If a request ever costs more than was set aside, the purse shuts, and by then that one request is paid for.

## What comes back

`pack` makes one file with the numbers of each run, the purse, the versions and the commit. With `--words` the conversations of the open stages are in it too. All tasks are made up. It looks through everything for the key, for what looks like one, and for the name of the machine, of you and of your home, also in a few encodings, and packs nothing if it finds any. Pack in the window that still has the key, or it can only look for what looks like one. If it finds something in a conversation, pack without `--words` and say so. **Don't open or send the conversations of the held-out stages:** whoever works on Harness mustn't see them.

Send the file and its SHA-256 back to whoever sent you here, not to a public place. Which tasks, seeds, setups and limits there are is in [stages.json](stages.json), what is asked of the results in [../../blood/docs/next-tests.md](../../blood/docs/next-tests.md), and the rules in [PROTOCOL.md](../PROTOCOL.md).
