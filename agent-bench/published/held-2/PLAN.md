# The held-out run, said before it is run

Written on 27 December 2026, before the seeds can exist. [PROTOCOL.md](../../PROTOCOL.md) says why this has to come first. The commit that brought this file is what counts, and its time on the server. It takes the place of [held-1](../held-1/PLAN.md), which was never run.

| | |
|---|---|
| Lock | version 6, `1e8a885468380037dd52521b6e6c205da8f89836b5f4ed6fbb9a005463928eba` |
| Where the seeds come from | the SHA-256 of `https://index.golang.org/index?since=2026-12-27T11:30:00Z&limit=1000`, fetched after 12:00 UTC on 27 December 2026 |
| Tasks | 192, 16 of each family, once with each setup |
| Track | native: each harness as it comes |
| Setups | minimal (the control), harness, pi, codex, hermes. And in a group of its own, harness with `must` (`harness+check`) against harness without |
| Harness | commit `428e827`, built for size with Blood 0.0.24. The checksums are below |
| The others | Pi 1.11.0, Codex 0.180.0, Hermes 2026.9.24 |
| Model | GPT-6 Luna (`gpt-6-luna`) at OpenAI, effort `low` |
| Money | at most $6, held by the purse. It ends sooner if that is gone |
| Machine | nothing else of ours runs on it at that time, two runs at once |

```sh
./bench plan held-2 --split held --beacon THE_NUMBER --count 16 --track native \
    --setups minimal,harness,harness+check,pi,codex,hermes \
    --address https://api.openai.com/v1 --model gpt-6-luna --kinds responses,chat --effort low \
    --key OPENAI_API_KEY --price 0.10,0.01,0.125,0.50 --priced "price list used since 24 December 2026"
./bench run held-2 --pay --most 6 --purse PURSE --jobs 2
```

What is different from held-1: the lock, where the number comes from, and the harness, which is the one of today. Tasks, judges, limits, setups, the other harnesses and the model are the same. Between the two, Codex and Harness did three open tasks each with the real model, to see whether the provider takes what Codex sends (6 of 6 done, 1.2 cents).

What it can show: with about this many tasks a difference of some 5 points at the least, and one of 14 or so four times in five. In the pilot the control solved 20 of 24, so there isn't much room above it, and that a harness is worth having may not show here at all.

What is expected, so that it can be held against us: no difference in tasks solved between any two. Harness costs more than Pi and the control, and less than Hermes. With `must`, "said done, and wasn't" is rarer than without, and the tasks solved are the same or a few more. These are the words of the first announcement. For Codex we expected nothing there, and don't now.

Everything it gives is published here, also if it is broken off or lost.

The programs of Harness, by SHA-256:

| | |
|---|---|
| `harness` | `5ae2f92e5201e6fc38c891762f83385a024043d75a8db85b78c201d17f07f058` |
| `broker` | `1489a08e91a4c55036cbcfed55ace6a6264dbcfef2cf15b1d5556c0d407cf3ec` |
| `chat` | `91548b124b82f01cd00bc67e2487bb7a396c0221dbbaf2a1930f36be781ae3af` |
| `harness-part` | `08f2793e66a55698a8feb7cde4e118888f364ba52371a965a2a688f0b64809ba` |
| `harness-prove` | `cd17fd2648e779e5e7c61f27490300faaed15f78541312f431c2723f1c4c3645` |

## The number, before the first call

Added on 27 December 2026 at 22:47 UTC. The list was fetched twice, with the same 1,000 lines both times.

| | |
|---|---|
| The number | `5d218aceac1f38fbb8df4b3b75799ca848f7ca2989b5dbbe9a3506af630d74f2` |
| `plan.json` | 192 blocks, 1,152 runs. SHA-256 `413efbdd1036ac93f87c4497cedf58ba61ab3d21a3a9c6706a3312b1c93ed8ca` |

The programs in the table above were checked once more against their checksums. The guess for all of it is $3.30 in the lowest case, which is the one that was right in the pilot, and $13.51 in the middle one. If the $6 are gone first, the run ends there, and what isn't finished is said with the result.

*Corrected on 28 December: the time above should be 22:45, as the commit has it. 22:47 was a mistake in writing.*

## The end, before anybody looked at a number

Added on 28 December 2026 at 01:19 UTC. The run ended at 01:17 with all 192 blocks, for $2.60. It was cut off once, at 00:46 after 154 blocks, because a command may take two hours where it ran. The same command went on from there.

| | |
|---|---|
| `raw.jsonl` | 2,501 lines. SHA-256 `f189f5d4b7fe54bf7bd310d76130b7295e41037e3c7f847920a7ceb007d39dd4` |
| Its last line | `df6c8b70c6f49cc8e555a03bfccc1f6e05d471925165dd1109ce1dea5d6a9cee` |

`./bench verify` judged all 1,152 runs again from this record, and all of it holds. No result has been read yet. They come next, whatever they are.
