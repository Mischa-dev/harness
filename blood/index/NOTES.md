# Finding things in an agent's past

`recall` reads the whole log for every search. This package is an index for it: bytes in, bytes out,
no files. The agent doesn't use it yet.

## Hypothesis

One bit per message per word of the query is enough to rank as `recall` does. If the bits are made
straight from compact lists, and most of the past can be skipped, a search in a million messages
takes less than 10 ms with an index of less than half the text.

That holds. The goal of 1 ms at 10,000 messages holds for one segment, but not always for a past in
several segments with a tail.

## How it works

- A segment has a sorted list of words, a table with every 16th word, the messages of each word, and
  the ids and times. Opening one reads only its head.
- A word in a sixteenth of all messages or more has a bit per message. Other words have an
  Elias-Fano list. A word in one message has its number in place.
- A search makes a bit per message for each word, counts them, and goes from the newest message back,
  512 at a time. It skips what can't be among the best, and stops when nothing can be.
- A word is looked for at the start of words first. Only when that gives nothing: its shorter forms,
  inside words, with one character different, by its first part. The answer says which it was.
- `due` says which segments to merge. A million messages in segments of 100 stay in 13 segments or
  fewer, and each message is rewritten fewer than 7 times.

## Measurements

Virtual machine with 4 cores and other work on it: the load was 4.1 to 5.1. It never got quiet, so
these are medians of three runs, and the slowest searches say as much about the machine as about the
code. The past is made up (`bench/corpus.blood`). 1,000 searches of each kind per run, for the best 8.

"One" is all messages in one segment. "Grown" is a past as an agent would have it: sealed every 1,000
messages, merged when due, and the last 100 not in a segment. That is 2, 3 and 6 segments.

Microseconds, p50 / p99:

| Query | 10k one | 10k grown | 100k one | 100k grown | 1M one | 1M grown |
|---|---|---|---|---|---|---|
| 3 rare words | 34 / 809 | 385 / **1,575** | 15 / 39 | 355 / 416 | 111 / 199 | 445 / 625 |
| 2 to 4 words in 10 to 50% of messages | 7 / 24 | 294 / 388 | 20 / 61 | 361 / 429 | 182 / 445 | 524 / 782 |
| rare and common | 8 / 434 | 327 / 953 | 24 / 71 | 348 / 437 | 170 / 325 | 490 / 754 |
| 16 words | 74 / 125 | 409 / 519 | 216 / 337 | 623 / 725 | 1,510 / 2,274 | 1,994 / 2,611 |
| start of a word | 8 / 20 | 302 / 390 | 26 / 61 | 350 / 447 | 239 / 482 | 488 / 822 |
| a word that isn't there | 289 / 534 | 780 / **1,082** | 612 / 1,575 | 1,624 / 2,508 | 3,169 / 4,150 | 4,945 / 7,901 |
| within a month | 14 / 483 | 343 / **1,009** | 26 / 55 | 342 / 567 | 258 / 431 | 437 / 784 |

Bold is over the goal. An earlier round at load 6 to 12, just before shorter forms became a fallback,
had one more: a missing word at 1M, grown, had a p99 of 12,005.

| | 10k | 100k | 1M |
|---|---|---|---|
| Text | 2.8 MB | 28.0 MB | 281.9 MB |
| Index, one segment | 0.85 MB (30%) | 6.5 MB (23%) | 55.0 MB (19%) |
| Index, grown | 0.93 MB | 7.1 MB | 60.1 MB |
| Building at once | 79 MB/s | 76 MB/s | 68 MB/s |
| Building and all merging, grown | 41 MB/s | 31 MB/s | 29 MB/s |
| Longest merge | 13 ms | 86 ms | 519 ms |
| Memory of the builder | 10 MB | 51 MB | 254 MB |
| Checking a segment (`intact`) | 0 ms | 1 ms | 14 ms |

One search at 1M in one segment allocates 0.4 MB in about 25 pieces, and 1.9 MB with 16 words. It
grows with messages times words. A tail of 100 messages adds some 180 pieces and 0.34 MB.

## Does it find what was meant?

`index-bench MESSAGES finds`: 500 times, two less common words of one message, with none, one or three
words that are everywhere. The number is the mean of one over the place of that message in the best 8.

| | 10k: none | one | three | 50k: none | one | three |
|---|---|---|---|---|---|---|
| `recall` as it is now | 0.723 | **0.699** | 0.310 | 0.587 | **0.503** | 0.226 |
| Index, most words first | 0.723 | 0.687 | 0.192 | 0.587 | 0.492 | 0.112 |
| Index, rarest words first | 0.723 | 0.687 | **0.578** | 0.587 | 0.492 | **0.454** |

- With only words that say something, the index is as good as `recall`. With one common word it's a
  little worse, and with three much better, if rare words count for more.
- So `.Rare` is the default. **This isn't the order of `recall`**; that is `.Most`. With `.Most` and
  common words the index is worse than `recall`: there "de" is inside nearly every message, so it
  changes nothing, and here it's a word that only some have.
- The first version of this test had only the queries with three common words. It made the index look
  better everywhere, and hid that it was worse without them (0.476 against 0.587 at 50k). The cause
  was that shorter forms always counted too. They are now a fallback, and the index then does as well
  as `recall`. The price: "bookings" no longer finds "booking" when some message has "bookings".
- The corpus was changed after the first look: half of the most common words got a third letter. That
  makes `recall` look worse with three common words. Without the change it has 0.433 at 10k and 0.321
  at 50k, against 0.573 and 0.452 for `.Rare`. The conclusions are the same.
- Made-up words have no meaning. This says nothing about real questions.

## What lost

At 1M, p50 in ms, from `index-bench 1000000 rivals` (load 4 to 11, one run; 100 searches for the
first, 5 for the others, so take these as sizes and not as percentiles):

| Design | rare | common | mixed | 16 words | Extra bytes |
|---|---|---|---|---|---|
| This index | 0.11 | 0.18 | 0.17 | 1.5 | 55 MB |
| A number per message to add weights to, lists already read | 1.2 | 9.0 | 4.4 | 9.0 | – |
| Signs per 64 messages (Bloom), then a scan | 4.8 | 328 | 83 | 737 | 32 MB and the text in lowercase |
| Scan of all text in lowercase | 144 | 334 | 148 | 952 | the text in lowercase |
| What `recall` does, without reading the log | 567 | 667 | 385 | 1,612 | none |

- **Scans** are simple, find any part of a word, and need nothing kept right. At 10,000 messages a
  scan takes 0.8 to 7 ms, which may well be good enough. They grow with the text.
- **Signs** help only for rare words. A common word is in every group.

Ways to write the lists, at 1M, for words in 2 messages or more that have no bit per message:

| Code | Bytes | Reading, ns per message |
|---|---|---|
| Varint gaps | 39.9 MB | 5.3 |
| Blocks of 128, each as wide as its widest | 38.5 MB | 2.7 |
| **Elias-Fano** | 34.8 MB | 4.2 |
| Rice gaps | 33.8 MB | 6.4 |

The index had Rice first. Elias-Fano makes it 2% larger (54.0 to 55.0 MB) and reads faster in this
test. In whole searches the difference is within the noise of this machine. Blocks are faster still,
but 4 MB larger.

Smaller choices, at 1M, measured while the code was still changing:

- Bits per message from an eighth of all messages: 52.2 MB, but common words 760 µs. From a
  sixteenth: 54.0 MB and 186 µs. From a 32nd: 58.9 MB and no faster.
- Without skipping 512 messages at a time, rare words took 168 µs instead of 91.
- Putting bits together with a loop the compiler can vectorize: common words 186 to about 55 µs.
- Checking the time range per group of messages first: 502 to 260 µs for a month.
- Cutting text into words 64 bytes at a time: adding 20,000 messages went from 78 to 57 ms (medians of
  three, load 5).

## How it was checked

- Against a plain search that looks at every word of every message: same messages, order, scores and
  counts, for random pasts, segments, tails, ranges and queries. Also on pasts of 5,000 messages where
  much is skipped.
- Merging gives exactly the bytes of building at once.
- Damaged bytes, and random bytes behind a good head, never trap. Search, merge and all readers run.
- The six tests with random input passed with 300 seeds each in release.
- The code was broken on purpose in 19 ways, one at a time. That showed four things no test noticed:
  two in what is skipped, swapped letters in the middle of a word, and messages out of order in a
  merge. All have tests now. Four of the 19 still change no test, and they shouldn't: they give the
  same answers, with a little more or less work.
- It builds for ARM64 as a library. It hasn't run there.

## Limits

- Nothing can be deleted. To forget a message, its segment has to be built again without it.
- No phrases and no nearness: "boiler code" doesn't prefer the two words next to each other.
- Parts inside a word ("ketel" in "cvketel") are found only when no word starts with them. `recall`
  always finds them.
- Words of one byte aren't kept, and words over 64 bytes only by their start. Shorter forms are English.
- Chinese, Japanese and Thai are cut into overlapping pairs of characters.
- "Newer" means a higher id.
- A word that isn't there costs the most, since all other ways are tried on all words.
- A tail costs about 3 µs per message in every search. Keep it short, or keep it as a small segment.
- Damage is found with `intact`. A search doesn't check the sum: it doesn't trap, but it can give
  wrong answers without saying so.
- A segment is at most 4 GB. The hash in the builder has no secret, so someone who picks the words can
  make building slow.
- One merge of a large past takes half a second and should not be in the way of a turn.
