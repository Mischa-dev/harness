# Agents of other kinds

Everything here uses only what anyone can use: parts, channels, the socket and the C library. Nothing in the harness knows about them, and when a test here fails, a part of somebody else would have failed too. Take one as a start for your own.

| | What it is | What it puts in place of ours | What it adds |
| --- | --- | --- | --- |
| [assistant](../packs/assistant) | One long life with its owner | nothing | goals over days, your calendar, web search |
| [coder](coder) | A programmer who has to show that it is done | the loop: checks and a reviewer decide, not the model | a model that thinks harder for the review |
| [reader](reader) | An agent that sees one page and never its history | the loop, and all of what a request is made of | |
| [crew](crew) | Several workers under a plan | the loop: a durable function that plans, hands out, checks and puts together | |
| [desk](desk/desk.py) | A help desk in a web shop, an agent for every customer | the whole host: it lives in the shop's process through `libharness.so`, with no broker and no server | the shop's own functions as tools |
| [teammate](teammate) | A member of a team in Agent Workspace | | a channel: people ask it there, and it answers there |
| [mail](mail/mail.py) | A mailbox of its own | | a channel over IMAP and SMTP |

A part that takes the place of something also saves its work: the reader's requests hold no history, because nobody puts one together for it.

## Use one

An agent with a loop of its own is its words, its settings and a part:

```sh
harness new kit                                    # then copy agent.md and the lines of settings
harness part add consumers/coder/parts/coder.js kit
```

The assistant comes as a pack. Its parts are shown one after another, and you agree to those you want:

```sh
harness new bea packs/assistant
```

Goals work at once. The calendar and the search need a key, which stays with the broker. The first lines of [calendar.js](../packs/assistant/parts/calendar.js) and [search.js](../packs/assistant/parts/search.js) say what to write there.

### A teammate in Agent Workspace

1. Make an account for the agent there, and put its key into a file that only you may read.
2. Add to `broker.settings`:

   ```text
   route workspace
   upstream https://workspace.example.com
   key_header Authorization: Bearer
   key_file /home/you/.harness/keys/workspace
   ```

3. Add to `people`, so that everyone there counts as a colleague: `team workspace`.
4. Make the agent with the `agent.md` and `settings` from [teammate](teammate). For `server workspace`, add the service to `servers`, so it can look at tasks and pages.
5. Run `python3 consumers/teammate/workspace.py`, and keep it running.

When using `say`, keep the whole reply address, including the claim number in `workspace:r.ID/GENERATION`. A reply queued by an older channel with only `workspace:r.ID` comes back undelivered. Send a fresh answer from the current offer.

For an optional offer the channel reads the message and its context before showing it to the agent. If someone answers while the agent thinks, `reply_send` with `checkFirst` can return `not_sent`. The agent hears what changed and can revise the answer or `/pass`. If a reply is still unconfirmed after a restart and the same optional claim is open, the agent gets another look.

### A mailbox

The start of [mail.py](mail/mail.py) shows its settings. Give the agent an address of its own. Anybody can write any sender into a mail, so an account counts only if your mail server vouches for it (`dmarc=pass`, under the name you set as `verifier`). Everything else is a stranger's.

## Test them

```sh
make small && python3 consumers/test.py            # a pretend model, no key and no cost
python3 consumers/test.py teammate                # just the Workspace channel with a local server
harness part test packs/assistant/parts/goals.js   # the tests of one part. Needs no agent
```

## What was tried, and what wasn't

- The coder solved 25 of 42 tasks where the plain agent solved 21, with a small real model. [The journal](../docs/journal.md) has the numbers.
- The reader solved 6 of 12 small tasks with the same model, for a tenth of a cent each. It is an experiment, and not a better agent.
- For crews that you write down in a text file, with a board that keeps their jobs over restarts and days, there is [the teams pack](../packs/teams/README.md).
- The crew did one small job with a real model, right, in 84 seconds and for $0.011. One agent alone did the same in 11 seconds and for $0.001. A crew is for work that is too much for one, or that needs a second look.
- The teammate, the mailbox and the assistant's parts have only met pretend models and pretend servers. No real mailbox, calendar, search or Agent Workspace has seen them.
- A calendar's times in another time zone than yours are shown as if they were in yours.
