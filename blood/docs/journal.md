# Research journal

How the runtime went from one folder per agent to a million agents in one store, and from sending the
whole conversation to sending what a turn needs. In the order it happened, with what went wrong. The
starting point is commit `3e3c400`, and `bin/baseline` can be built from it with `make baseline`.

Machine for everything here: a virtual machine with 4 cores of a Xeon at 2.1 GHz, 16 GB, ext4, Linux
6.18. Other work was running during most of it. Where that matters it says so, and final numbers come
from [results.json](results.json) and `scale-*.json`, not from here.

## 1. One store for everyone

**Before:** a folder with log files for each agent, mail as files, 4 to 5 flushes a turn.

**Idea:** what costs is not the agent but its files. One history for all, one small table to find anyone,
and one flush for everybody who waits at that moment.

**Result:** an identity costs 114 bytes on disk and 43 bytes of the host's own memory at a million, and
2.8 µs to add. Making an agent went from about 260 to 40 µs, and a turn with a tool call from about 450
to 200 µs.

**What went wrong**

- *Lost records at a change of files.* When a new history file began while the old one was still being
  written, the last frame could go into the wrong file. Found by a test that makes files tiny. Now
  whoever writes has the pen, and two tests cover it.
- *A record on its way to the disk couldn't be read.* Its place was known and its bytes weren't there
  yet. Reads now look at what is under way first.
- *The first plan had a timing wheel in memory.* It wasn't needed: due times are in the same table, and
  resting agents use no CPU either way.

## 2. Agents that wait without a thread

**Before:** an agent waiting for its model held a thread, about 115 KB. 255 could wait at once.

**Now:** its request is a socket in one poller, and it leaves memory. 15,000 waiting take 1 KB each on 20
threads, no CPU, and the owner can call all of them off in under a second.

**What is left:** the calls to a cheaper model that reads outside words still hold a thread.

## 3. What a request holds

**Before:** the whole conversation up to 80,000 tokens, then a handoff. On the 6,682 turns of ten made-up
lives that is 170.9 KB a request on average.

**First look, without a model:** is what a question needs in the request at all? With the whole life it
always is, at 294,633 tokens. With the last 8,000 tokens, for 23% of the questions. With only the
agent's notes, 4%.

**Idea:** keep what was said as it was said, put it out of sight, and look up for each turn what it is
about. Nothing is summarized, so nothing is lost that `recall` can't find again.

**Steps, on the 60 development questions**

| | Evidence in sight | Tokens |
| --- | --- | --- |
| Whole life | 100% | 330,691 |
| As before: 80,000 tokens, then notes | 50% | 58,575 |
| Last 8,000 tokens and notes | 44% | 11,913 |
| Notes alone | 12% | 2,403 |
| Looking up, first version, 4,400 bytes | 88% | |
| Fewer near-copies, owner's rules apart, follow-ups only within an hour | 92% | 2,698 |
| 2,500 bytes looked up and 1,500 of notes | 92% | 2,176 |

These questions were used to tune it, so 92% says how well it can fit them and not how well it does.
The held-out questions say that.

**What it can't do.** The four development questions still missed ask in other words than were used:
the heating and the boiler, flowers and lilies. Words are all it knows, so the agent has to search again
itself. The list of phrases that sound like a rule is English.

**A smaller request can cost more** if it breaks the provider's cache. `iq/cost.py` prices every request
of ten lives under five kinds of cache. The new way costs 6.7 to 8.0% of the old one in all of them. The
exception is a life of one day under a cache that lasts an hour: there it costs half again as much,
because the whole conversation was small and cached.

**It brought deleted things back.** In two development questions the owner had asked to forget something,
and the agent had only dropped its note. The message stayed in the log. The old way let it go out of
sight with time, and the lookup put it right back in front of the model. Now whatever led to a dropped
note is no longer brought up unasked. `recall` still finds it, since most dropped notes are only out of
date, and the tool tells the agent how to wipe the words as well. Exposed went from 2 of 2 to 0 of 2,
and the evidence in sight stayed at 92%. This is in the development set, so it was seen before it was fixed.

**The earlier systems**, by their own rules and numbers on the same questions (`iq/rivals.py`): tern has
the evidence in sight for 23% at about 300 tokens, and nib for 46% at 5,200 tokens, not counting the
summary that a model writes for it. This counts what comes from the history, without instructions and tools.

## 4. The lookup that got slower with age

**The mistake.** The new requests were committed with a bench that still looked good: 200 µs a turn. It
measured the wrong thing twice. Its settings left the lookup out, and its pretend model always said that
it had read 1,000 tokens, so no conversation was ever put away. With both put right, a turn took 9 ms
with 1,100 turns behind it, 45 ms with 3,300, and about 135 with 9,900. Every turn read the whole life.

**The planned answer didn't fit.** The search index in `index` answers in under 10 ms for a million
messages. But it ranks messages by which words they have, and the lookup ranks passages by how often and
how long. Using it would have changed what the agent sees.

**What was built.** A number for each word of each passage, in a file beside the store. It is still a
scan, over about a thirtieth of the work, and finds exactly what reading everything finds.

| With 9,900 turns behind it | One turn |
| --- | --- |
| Reading the life | about 135 ms |
| Marks | 11.3 ms |
| No objects for each hit, a list of the best 128, words compared as numbers | 3.2 ms |

**What went wrong on the way**

- Marks left by someone who had the name before would have looked valid. The first of them now has to
  lead to a record that is still the agent's own. The test for it was written before the check was.
- Looking at 64 texts at most instead of 128 was faster and lost one development question in 60.
- The small sort, which had come in to save bytes, doesn't keep the order of equals. Passages of one
  text could change places. Every comparison is now total.

The index stays in the repository, with its measurements, and is not part of any program.

## 5. Programs a third smaller

See [size.md](size.md). Installed went from 3.00 to 2.03 MB. The goals of 250 KB and 1.5 MB weren't
reached, and why is written there.

## 6. Checks that were wrong

- The scale test lost answers given before it had connected again after a kill, and counted them as
  forgotten. It now reads the agent's log before it says so.
- It waited for a word from agents that were stopped. They say nothing, so it reported that none had
  stopped. It now gives all threads to agents who think, and proves that others get an answer only
  after those are stopped.
- "Stopped." was printed a moment before the socket was gone, so a command right after it could say
  "Running." It took one failure in some hundred runs to see.

## 7. What an independent reviewer found

A reviewer who hadn't written the code got the store, the lookup and the host, and was asked to break
them. All tests were green at the time. It found 15 mistakes, each with a program that showed it. The
worst ones:

- **Data loss.** `harness list` could cut off a table that a running host was making. After one failed
  write, nothing could be saved until a restart. A letter for very many agents at once made a frame of
  more than 128 MB, which was confirmed and couldn't be read again. An agent that was waiting for its
  model when the program was killed could be forgotten if the table had been written meanwhile.
- **Two names, one life.** Names are found by a number, and anyone who may choose names could compute two
  with the same one. The number now needs a secret that each store makes for itself.
- **Wiped words came back**, in four ways: with what the agent said while it wiped them, in its reminders,
  in messages that were still waiting, and in what a helper was shown of the conversation.
- **A teammate named "owner"** counted as the owner when the past was looked up.
- **An agent went round without rest** when no model could be reached.

- **Silence about damage.** A damaged record in an old part of a life was left out without a word.

Every one of them now has a test that fails without its fix. What it tried and couldn't break: some 2,400
random crashes with one thread, many threads at once, approvals, spending and the walls.

**What this says about the tests before.** They checked what I had thought of. Seven of 73 breakages
also went unnoticed at that point. Both lists were closed before anything was measured again.

## 8. Marks from another life

The first run on the held-out questions ended with a crash in two of its 24 histories. The benchmark puts
an earlier copy of a store back for each question, and the marks beside it were from a later point of the
same life. They passed the check, because it looked at the first record they tell of, and that was the
same. Putting back a backup would have done it too.

Each piece of marks now names the last record it covers, with a checksum. If that isn't there, the marks
count as missing. The crash was fixed from its backtrace. Nobody looked at the questions or the histories,
and no result had been shown.

## 9. The first look at questions nobody had seen

The lookup had the evidence in sight for 92% of the 60 questions it was tuned on. On 120 others, looked at
once: 77%. The difference is what was learned about those 60 questions and about nothing else.

## 10. A second round, and what it was worth

After that look the 120 questions were opened to learn from. Someone who knew neither the lookup nor any
result wrote 90 new ones, which were frozen before the first change was committed.

**What the misses showed, and what was done.** The line that matters hides in a long result: lines unlike
the others are now found and shown. A rule ends in other words, "only by hand until the big machine is
back" and later "the big machine is back": what a rule holds until is looked up as well. Remarks on how the
agent answers weren't taken for rules, and "it's always the same tune" was. Names were not cut at `_`.

| Evidence in sight, and bytes of a request | Before | After |
| --- | --- | --- |
| The 60 it was tuned on first | 92%, 10,547 | 92%, 8,688 |
| The 120 whose misses were read | 77%, 10,430 | 92%, 8,619 |
| **The 90 nobody had seen** | **73%, 10,631** | **74%, 9,223** |

**So the second round was worth almost nothing for new questions**, apart from a request that is an eighth
shorter. The gain of 15 points on the questions that were read is a warning about every number that is
measured on what one has tuned on. Without the third set it would have been reported as progress.

About three quarters is what a search by words gets in one step, when questions are asked in other words
than the answers were given. The agent can search on with `recall` in words of its own. Whether it does can
only be seen with a real model.

**Dropped: word vectors.** Twenty pairs of words would have had to meet, such as `ship` and `berth` or
`heating` and `boiler`. In the vectors of spaCy's `en_core_web_md`, over 35,000 English words, only
`flowers` and `lilies` were among the 50 nearest. At a megabyte or more in the program, for one language, that
isn't worth it.

**Dropped: results that count for less than talk.** No difference on 180 questions.

## 11. A test that compared less than it said

The random test that compares the quick lookup with a full read never ended a turn, because the answers in
it were never delivered. So the whole life counted as in sight, and most comparisons were of nothing with
nothing. It now fails if nothing is brought up at all. Thirty random lives agree.

## 12. The turn that got slower again

**Found by** timing the program at the start and the one now in turns. Late turns had gone from 0.55 to
1.18 ms. The lookup had learned to look at more, and nobody had timed it since.

**What it did.** After 1,100 turns it read 136 texts to choose about 30. Most were thrown out because they no
longer fitted, or said the same as two others.

| Without a disk, after 1,100 turns | One turn |
| --- | --- |
| Before | 724 µs |
| The marks hold how long a passage is and 128 bits of its words, so most are never read | 342 µs |
| The best 128 kept in a heap instead of sorting again and again | 300 µs |
| Rules looked for at the beginning of words instead of 62 searches through the text | 292 µs |
| A mark's word found in one step instead of up to 48 | no difference here, less in long questions |

At first the fingerprint left out common words, which tells passages apart better than the old comparison.
That lost two of 161 open questions. It now has all words, as the old comparison had, and loses one.

Marks are now made from 64 events on instead of 256. Until then every turn read the whole life.

**Also:** searching 10,000 messages went from 16 ms to 0.56, and a million takes 39 ms with a peak of 14 MB.
It goes through 58 MB of marks. Sorting them by word would read far less.

**What is left** of a late turn is about 320 µs of lookup and 400 of disk: four writes that have to be there
before the turn goes on. So the goal of 250 µs isn't reachable on this disk without giving up that promise.

## 13. A second look at the sealed questions

The changes for speed touched which passages count as alike, so the finished program was scored once more:
73%, one question fewer than before. Nothing was tuned in between or after.

**Found:** for lives up to a week the program at the start has every answer in sight, 27 of 27, and this one
22. It sends the whole conversation until that is about 80,000 tokens long. Keeping 16,000 bytes of the last
talk instead of 1,200 gives 26 of 27, and 83% over all, at 35 KB a request instead of 9. On the open sets
the same was worth 2 to 3 points. The default stays, because choosing it by the sealed set would spoil that set, and
owners now have a setting for it, `keep`.
