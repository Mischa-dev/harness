# A personal assistant

An agent that looks after your days: reminders, a morning overview, goals that take months, answers that should have come, and quiet at night. Most of it is in the harness already. The pack brings the words, the settings and what was missing.

**None of this has been tried for a week with a real model and a real person yet.** [What was tried](#what-was-tried) has the list.

## Set it up

```sh
harness new bea packs/assistant       # shows each part, and asks whether you agree to it
packs/assistant/setup.py add ada      # the same for an agent that you have. Its own words stay, above these
packs/assistant/setup.py remove ada   # and out again. What you wrote stays
```

The settings that the pack suggests stand in `agents/bea/settings` with a `#` in front. Take it away from those you want.

```text
quiet 22:00-07:30        nothing that you didn't ask for
unasked_per_day 4        and this many of those in a day
look_every 1440          looks around once a day, which costs a request each time
```

For corrections and for ways of working that it learns, add [the learning pack](../learning/README.md): `packs/learning/setup.py add bea`.

## What you say, and what happens

| You | It |
| --- | --- |
| "Remind me tomorrow at seven to put the bins out" | comes then, once. If the machine was off at seven, it comes when it is on again |
| "Give me an overview at a quarter to eight on weekdays" | sets that up with the skill `morning`: at most five lines, and none if there is nothing to say |
| "I want to renew my passport" | keeps it as a goal with steps, and comes back to it by itself until it is closed. `/goals` shows them |
| "If Eve hasn't answered by Thursday, tell me" | comes back on Thursday at 18:00 and knows whether Eve has written to it since. `/waiting` shows whom it waits for |
| "I like it short" | keeps a note. `harness memory bea` shows all of them, and changes and forgets them |

It is one conversation, in the terminal and in a chat that you [paired](../../docs/channels.md). What you say in one it knows in the other, also after a restart.

## Whose answer has come

The part `followup` sees who writes to the agent, through a chat or as a colleague. If it was the one you wait for, the agent is told at once, and again at the time. **It doesn't see your mailbox.** For that the agent needs a tool that reads mail, such as [the office pack](../office/README.md) has, and is told to look there first. Without one, "nothing has come" means only that nothing came to the agent, and it is told so.

- It goes by the name in the file `people`. A stranger who calls themselves Eve isn't Eve.
- Whether what she wrote is the answer, the model has to judge.
- What nobody settled within a week after its time ends by itself.
- `harness part set followup evening 17:00 bea` says when a day is over.

## Quiet hours

What you ask is always answered, and a reminder that you asked for comes at its time, at night too. Everything else waits until the quiet hours end, and then comes as one message. It also waits if the day's number of messages is used up. This is in the harness, and a model can get around it in two ways. It may call something urgent. Then it comes at night, up to three a day more than `unasked_per_day`. And it may write to your own account by its address, such as `telegram:7`. The harness takes that for a person like any other, so it comes at once and isn't counted.

With the part `urgent` the second way is closed, as soon as you have written from that account once, and what is urgent is for you to say:

```sh
harness part set urgent if "school, hospital, burst pipe" bea
```

Only a message with one of these words in it, as a whole word, may be urgent. Without that line nothing may. `/held` shows what waits, and `/held now` brings it at once. **It goes by words.** So "Tim broke his arm" doesn't come at night with the list above, and an advertisement with the word `school` does if the model calls it urgent. Name people and places too. A language that puts no spaces between its words, such as Chinese, has no whole words to find, so there it lets nothing through.

## What it costs

`tests/measure.py` counts it with the real harness and a pretend model. Tokens are guessed at four bytes each.

| | Requests | Bytes | Tokens |
| --- | --- | --- | --- |
| A question | 1 | 9,231 | 2,307 |
| More in each request with `followup` | 0 | 739 | 184 |
| More in each request with `goals` | 0 | 1,170 | 292 |
| More in each request with `urgent` | 0 | 0 | 0 |
| "If Eve hasn't answered by Thursday, tell me" | 2 | 20,459 | 5,114 |
| Thursday evening, without an answer | 2 | 22,553 | 5,638 |
| A morning with something to say | 3 | 32,437 | 8,109 |
| A weekend on which nothing is due | 0 | 0 | 0 |

## Take it away

`harness part remove followup` takes one part away from all agents, with what it kept, and `harness part off followup bea` from one. Reminders that it made stay planned: `harness reminders bea` shows them. `harness remove bea` erases the agent with all it knew. After the parts are gone, the files are what they were before, to the byte. An empty folder `parts` stays.

## What was tried

`HARNESS_BIN=…/bin python3 packs/assistant/tests/test.py`, with the whole harness, a pretend model, a pretend chat, and a clock that is moved on while the harness is stopped (`full/days.py`). Between most steps it is ended with `kill -9`.

- a reminder whose time passed while the machine was off
- a week of mornings, with a weekend
- messages at night, held and brought once, also over a kill
- urgent messages with and without the part
- an answer that comes, one that doesn't, and one from a stranger with the same name
- a goal after three days
- one conversation in the terminal and in the chat, over a kill and four days

`reviews/daily.py` has what somebody else found who looked for holes, such as a goal set in the evening, a change to summer time, and names with line breaks in them.

`tests/controls.py` breaks ten places, one at a time, and looks whether the test for it fails. The parts `calendar` and `search` are tested with a server on this machine (`consumers/test.py`).

**Never tried:** a real model, so nobody knows how well it judges what to say in the morning. A real chat, mailbox or calendar with these parts. A real week.
