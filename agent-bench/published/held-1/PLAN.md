# The first held-out run, said before it is run

Written on 26 December 2026, before the seeds can exist. [PROTOCOL.md](../../PROTOCOL.md) says why this has to come first. The commit that brought this file is what counts, and its time on the server.

| | |
|---|---|
| Lock | `0089d5ef78639e028c88e8e6835409a4c942f24ff64f7b7712edfe98afc086ff` |
| Where the seeds come from | the SHA-256 of `https://snapshot.ubuntu.com/ubuntu/20261226T230000Z/dists/noble-updates/InRelease`, fetched after 23:00 UTC on 26 December 2026 |
| What that file was at 17:00 UTC | `b96239c0b42ea62ab8d72c251c299620e20a88c5e40464c7631be6d8d21a09c6`. If it is the same at 23:00, another time will be named in a commit of its own, before it has come |
| Tasks | 192, 16 of each family, once with each setup |
| Track | native: each harness as it comes |
| Setups | minimal (the control), harness, pi, codex, hermes. And in a group of its own, harness with `must` (`harness+check`) against harness without |
| Harness | the programs of the last commit on `claude/blood-phase-2` that was pushed before 23:00 UTC, built for size |
| The others | Pi 1.11.0, Codex 0.180.0, Hermes 2026.9.24, as they were tried |
| Model | GPT-6 Luna (`gpt-6-luna`) at OpenAI, effort `low` |
| Money | at most $6, held by the purse. It ends sooner if that is gone |
| Machine | nothing else of ours runs on it at that time, two runs at once |

```sh
./bench plan held-1 --split held --beacon THE_NUMBER --count 16 --track native \
    --setups minimal,harness,harness+check,pi,codex,hermes \
    --address https://api.openai.com/v1 --model gpt-6-luna --kinds responses,chat --effort low \
    --key OPENAI_API_KEY --price 0.10,0.01,0.125,0.50 --priced "price list used since 24 December 2026"
./bench run held-1 --pay --most 6 --purse PURSE --jobs 2
```

What it can show: with about this many tasks a difference of some 5 points at the least, and one of 14 or so four times in five. In the pilot the control solved 20 of 24, so there isn't much room above it, and that a harness is worth having may not show here at all.

What is expected, so that it can be held against us: no difference in tasks solved between any two. Harness costs more than Pi and the control, and less than Hermes. With `must`, "said done, and wasn't" is rarer than without, and the tasks solved are the same or a few more.

Everything it gives is published here, also if it is broken off or lost.
