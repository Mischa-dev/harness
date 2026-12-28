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

## Another time, named at 23:05 UTC on 26 December 2026

At 23:00 the file was the same as at 17:00: `b96239c0…`. So nobody could draw a number then that wasn't known when this was written. Ubuntu makes a new one each day between 3:00 and 6:00 UTC. We looked at the last three days.

- **The seeds now come from** the SHA-256 of `https://snapshot.ubuntu.com/ubuntu/20261227T060000Z/dists/noble-updates/InRelease`, fetched after 6:00 UTC on 27 December 2026. If that is still `b96239c0…`, the next full hour counts, and so on, until it is another one.
- **The harness stays the one that was pushed before 23:00 UTC**, commit `e2a1564`. What is mended in the hours between isn't measured. Its programs, by SHA-256:

| | |
|---|---|
| `harness` | `e20d40692ad33b6d703bb86a7ccd812025275f18eb9e997ee28c29e11abc3a0a` |
| `broker` | `4df7e8a6d6f744a9ad214b7c95b626202b68e19830cc07508ecc6efc91f917f5` |
| `chat` | `0e979ea8a90b0bee6ab9c1db3c2cd9debf1cad7ad97b24938733fd73020a5746` |
| `harness-part` | `0e05b66aaf6cb44cd528dbf729bc74da3d477d3c232f40b85df6294632c21fb0` |
| `harness-prove` | `968be644e4b57c37d3162ac333ed94d7ac7bfdb4eb3b48551361226dd09cce30` |

Everything else is as it was said above.

## The number, on 27 December 2026

The file was still the old one at 6:00, 7:00 and 8:00 UTC, fetched within a minute or so after each hour. At 9:00:17 it was another one:

| | |
|---|---|
| `https://snapshot.ubuntu.com/ubuntu/20261227T090000Z/dists/noble-updates/InRelease` | `d408e7c877a72bccb62caefb9231353c35f509d2c47bfb389417fa17b11db1bb` |
| `plan.json`, made from it with the command above, 192 tasks and 1,152 runs | `6468512e6d11a546ab1c8323f093642d75eb2bbbd1222b73768c0bc4567ac47f` |

Its server says that the file is from 7:41, and we saw it for the first time at 8:54, under the address for 9:00. The address for 8:00 gives it now as well. So whichever hour is taken, the number is the same.

No run of it was made before this was written.

## It was never run

The trial that comes before every paid run stopped it on 27 December at 10:00 UTC, before the first call. Every setup does two open tasks there with a pretended model that is always right, and Codex failed both. The mistake was ours. To GPT-6 models Codex offers its tools in another way than to others: as one tool that runs JavaScript, and in the conversation instead of the list for tools. The pretended model didn't know that way. The adapter had been tried under a made-up model name, so nobody saw it.

Mending it changes the lock, and by the rules a new lock needs a new number. So this plan and its number are used up. Nothing was spent on it and no task of it was looked at. [The next one](../held-2/PLAN.md) takes its place.
