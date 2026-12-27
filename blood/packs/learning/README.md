# Memory and learning

Two parts for one of your agents, and an example of a memory of another kind.

- **`learning`** looks back at finished work once a day. If something in it is worth keeping, it writes a way of working and tries it on new cases, with and without it. Then it asks you. Nothing counts before your yes.
- **`corrections`** makes a note of what you correct, and of what you said no to. What the agent wants to note after it has read a page or a mail waits for your yes.
- **A memory of another kind** looks things up in an SQLite file instead of in the harness's log. It shows how a memory is replaced, for one agent, without a change to the harness.

**You most likely don't need it.** With GPT-6 Luna, on eight kinds of work that came six times each, an agent without this pack kept 89% of the rules it had been told once. With it, 94%, and it cost 1.53 times as much. That isn't the 10 points we had
asked for beforehand, so none of our [profiles](../../profiles) switch it on any more. [What was tried](#what-was-tried) has the numbers. It may do more for longer work, or with another model, and nobody has tried that. That a skill can also do harm is why each is tried first, and why it is easy to be rid of.

## Set it up

```sh
packs/learning/setup.py add ada        # both parts. It shows what they may do, and asks for each
harness restart
```

`harness new bea packs/learning` begins an agent with a few words about how to learn. The parts come with `setup.py add bea` there too.

## Ways of working

Work counts if you asked for it and it took six calls or more, or three with one that failed. The last three such pieces are kept until 20:40. Then a model reads what was asked and done, and proposes one way of working or nothing. You get this:

> From work I did I could keep this for the next time:
>
> invoice-check. For: checking whether the total of an invoice is right
> Not for: writing a new invoice
>
> 1. Read the lines and add them up.
> 2. Add the freight after the discount, never before. …
>
> Tried on 3 new cases: 0 right without it, 3 with it. It cost $0.0034 without and $0.0038 with it. So few cases are a hint and no proof.
> /learned yes invoice-check or /learned no invoice-check

| | |
| --- | --- |
| `/learned` | all of them, how often each was used and how that went |
| `/learned show NAME` | the whole text, where words in it may be somebody else's, and the versions before |
| `/learned yes NAME`, `no NAME` | takes a proposal or drops it |
| `/learned off NAME`, `on NAME` | |
| `/learned back NAME` | the version before. It keeps two, or fewer if twelve long ones would need too much room |
| `/learned change NAME TEXT` | write it yourself |
| `/learned forget NAME` | away, with its versions. What was said about it is still in the log, and a file that `share` wrote stays |
| `/learned case NAME TASK => ANSWER` | a case of your own |
| `/learned try NAME 0.50` | tries it again, with your model, for at most about 50 cents |
| `/learned share NAME` | writes it as a `SKILL.md` into the work area, for you to give away. Nothing else writes it into a file |
| `/learned now` | looks back right away |

### How it is tried

The model that proposes also writes four cases: three where the way should help, and one that looks alike and where it would mislead. Two workers do each case, one with the text and one without, in an order drawn by lot. They can look and change nothing. Code compares the answers, not a model.

- A case is thrown out if it repeats the work, or if its answer stands in the text. If neither worker gets it right, it doesn't count, because the case may be wrong itself.
- If the text made one answer worse, or made no difference, you aren't asked. `/learned` lists it all the same.
- A case only starts if twice what the dearest worker so far cost still fits under the limit. So the first two workers aren't held back by it, and `worker_limit` in the agent's settings holds for each. If you gave the model no prices, nothing is counted and all four cases run.
- **The same model writes the text, the cases and the answers.** So it can be wrong in the same way three times. Cases of your own, with an answer that you know, say much more.

### Where learned skills do harm, and what is done about it

| | |
| --- | --- |
| **It crowds the prompt** | Nothing of it is in a request unless it fits. A way fits if one word of its name, or two of what it is for, stand in what came in. Words count by their first six letters. Then it is one line, for at most three ways, and the text comes only when the agent reads it. There may be twelve |
| **It is out of date** | Its date stands below it, with the advice to do what fits now. After 120 days without use it is switched off, and you are told |
| **It is used where it doesn't fit** | `Not for` stands beside it, and one of the four cases tries just that |
| **It goes wrong** | It counts as badly if half of the calls failed after it was read, at least two, or if your next message begins like a correction. After two of the last three it is switched off, and you are told |
| **Somebody slips something in** | Words from outside that were read during the work are named in the proposal. So are those from before it, also when the conversation was made shorter since. So is an address or a long number that you never said. None of these is ever let on by `auto` |
| **It claims rights** | It is a text and nothing else. The walls and your yes stand where they stood |
| **The same thing twice** | A proposal with a name that is there is a new version. The old one stays on until your yes |

What it can't recognise: a text that is wrong in a way that no case shows, an answer that is wrong and that nobody corrected, and bad advice from a page that the model put into its own words without an address in it. The proposal then only says that something from outside was read. So read the text before you say yes. Corrections are recognised by how they begin, in English, Dutch and German.

### Settings

`harness part set learning KEY VALUE ada`

| | If you say nothing | |
| --- | --- | --- |
| `after` | 6 | calls in one piece of work before it is worth a look |
| `try_for` | 0.25 | dollars for trying one proposal. 0 tries nothing, and says so |
| `auto` | `no` | `yes` lets one on by itself if it got two cases more right, none worse, and the agent has read nothing from outside, ever: what it knows from earlier may come from that. You are told |
| `model` | the usual one | who proposes. It has to be one of the agent's models, or stand there as `also NAME` |
| `rest_after` | 120 | days without use |

A number that can't be read counts as if you had said nothing.

This is another thing than `learns yes` in the agent's settings, with which it writes files into `skills/`. Their names and descriptions are in every request, and nothing tries them or counts how they went.

## Corrections and notes

They are the agent's ordinary notes, so `harness memory ada` shows them too, and they stay when the part goes.

- **A correction.** The agent is told that this may be one. If it keeps no note, it is sent back once, which costs two requests. `harness part set corrections insist no ada` saves those.
- **A no** to a question becomes a note `no TOOL` with what it was about. Two different things that you said no to for the same tool share one note, and the later one counts.
- **After a page or a mail**, and as long as that is in sight, a note waits: `/notes` shows it, `/notes yes KEY` keeps it. If it is a whole sentence of what you just said, word for word, it is kept at once. One word more or less can turn a rule around. Once the conversation was made shorter the page isn't in sight any more, but what is left may come from it: then a note is kept, and you are told in the evening. `harness part set corrections outside mark ada` does that always.
- `/notes change KEY: TEXT` and `/notes forget KEY`.
- **Words that you have the harness forget** go from what waits here too. A note that waits with them goes as a whole, and so does a way of working that has them in its name.

A note that says something else than an older one under another key doesn't replace it. The agent sees both, with their dates.

## A memory of another kind

```sh
packs/learning/setup.py memory ada     # and `memory ada off`
harness restart
```

From then on `memory/shelf.py`, an MCP server for ada alone, answers what fits the words of a turn. Everything is in `learning/ada/memory.sqlite` in the harness's home, which only you can read, and the server has no way to the network in its code. `/recall fill` brings in what the agent has now, `/recall WORDS` looks for something, and `/recall forget WORDS` erases it.

It keeps what you said, what was answered and the notes. It doesn't keep what a reader said of a page or a mail. If the server is away, the harness looks in its own log as before.

**To put another one there,** write an MCP server with the four tools of `shelf.py` and name it in `setup.py`. It has to be `trusted`, because what is looked up can't go through a reader. So it may only give back what was put in. A service on the web that others write to must not stand there. The harness has no way to use one, except as a tool that the agent asks by itself.

- What you erase with `harness memory ada forget KEY` is erased there too. A note that you changed there is shown as it is now.
- The agent's own tool `recall` still searches the log.
- **It isn't better than what is built in.** Nobody has compared them. It is an example.

## What it costs

`tests/measure.py` counts it with the real harness and a pretend model. Tokens are guessed at four bytes each.

| | Requests | Bytes | Tokens |
| --- | --- | --- | --- |
| A question without the pack | 1 | 7,697 | 1,924 |
| More in each request with `learning` | 0 | 1,028 | 257 |
| More in each request with `corrections` | 0 | 275 | 68 |
| Looking back at one piece of work | 1 | 2,835 | 708 |
| Trying one proposal on four cases | 8 | 27,108 | 6,777 |
| The line about a way that fits | 0 | 222 | 55 |
| A correction, if it notes it by itself | 2 | 18,884 | 4,721 |
| A correction, if it has to be sent back | 3 | 25,442 | 6,360 |
| A question with the other memory | 1 | 7,697 | 1,924 |

A real worker looks around before it answers and asks more than once, so a trial costs more than here. On a day without work worth a look nothing is asked.

## When something goes wrong

| | |
| --- | --- |
| The machine stops during a trial | It goes on where it was. Answers that came aren't paid again. What was on its way counts with all it could have cost, so the trial may end sooner and says “Not all cases were done” |
| “the limit was reached before a case was done” | `/learned try NAME 1` with more |
| “there are 12 ways already” | `/learned forget` one |
| The memory's server doesn't start | `harness part log recall-ada` says why. Until then the log is searched |

## Take it away

```sh
packs/learning/setup.py remove ada
harness restart
```

If the harness wasn't running, it runs after this, because it has to erase what the parts kept.

The files of the home are then what they were before, to the byte, unless you changed them since. What was learned and the other memory are erased. Notes stay. If another agent has the parts too, what ada learned stays in its log, out of its sight, until nobody has the part any more.

`harness copy` and `harness backup` take along what an agent learned, because it is part of its life. The folder `agents/ada` has nothing of it, so whoever gets that as a pack gets nothing private. `harness agent export ada` takes none of it along either, also with `--learned`, which is about the skills in its folder.

## What was tried

`HARNESS_BIN=…/bin python3 packs/learning/tests/test.py`, with the whole harness, a pretend model and a clock that is moved on while the harness is stopped (`full/days.py`):

- from finished work to a proposal, a yes, a `kill -9`, three days later, and its use
- a harness that is killed three times during a trial
- a page and a mail that want to become a way of working or a note, with a model that falls for it
- an agent that comes from Hermes: half of its work comes from a terminal and half from a pretend chat, it learns from that, and is killed. The report of `harness import` says that MCP servers stay behind, and doesn't name them, nor channels and plugins
- a home before and after, byte for byte

`tests/controls.py` breaks one place at a time, 21 in all, and looks whether the test for it fails.

**With a real model, once** (27 December 2026, GPT-6 Luna, 24 lives on each side, [what was asked](../../evals/plan.md)). Invoices, time sheets, phone numbers and five more come six times, with three house rules that the owner only names once a
result was wrong:

| | Rules kept at the first try, rounds 2 to 6 | Times the owner had to correct it | A life costs |
| --- | --- | --- | --- |
| without the pack | 88.6% | 1.92 | $0.0078 |
| with it | 94.4%, +5.8 points (1.4 to 10.8) | 1.58 | $0.0119, 1.53 times |
| `learns yes` instead, no pack | 91.1%, +2.5 points (-4.7 to 9.4) | 1.79 | $0.0076 |

Which of the two parts the gain comes from wasn't looked at.

**Never tried:** another model. A real person who corrects it for a week. An agent with thousands of messages in the other memory. A Mac.
