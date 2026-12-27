# Make an assistant of your own

Start with words. Add settings, skills, MCP servers and [parts](parts.md) when you need them, and Blood only for what those can't do.

## 1. Say who it is

`harness new bea` makes an agent. Write in `agents/bea/agent.md` who she is, what she looks after, what matters to you, and when she should speak without being asked. How she works, that she tells the truth and that outside words aren't orders are already in every agent.

[packs/assistant](../packs/assistant) is a complete example. [Its page](../packs/assistant/README.md) says what it does. `harness new bea packs/assistant` starts from it, and asks about each of its [parts](parts.md). [packs/learning](../packs/learning/README.md) has an agent learn from its work and from what you correct. [packs/research](../packs/research/README.md) looks things up with sources that are checked, and has a browser. [packs/office](../packs/office/README.md) gives an agent your mail, your calendar and your documents. [Seven agents of other kinds](../consumers/README.md) show what else can be made. [packs/developer](../packs/developer/README.md) is for work on code: a copy of your repository, its tests, a language server, checkpoints, a review, and a push after your yes. [packs/execution](../packs/execution/README.md) lets an agent run programs in a container or on another machine.

## 2. Say what she may do

In `agents/bea/settings`, one thing on each line. Everything is optional.

```text
owner Sam                  what she calls you
zone Europe/Paris          your time
model main backup          models from the main settings. The second is asked when the first is down
also deep                  more models that only a part asks for, by name
helper small               a cheaper model that reads outside words and sorts news

files /srv/project         her work area
protect docs/contracts     she may read it and not change it
secret accounts            she may not even read it
run cargo                  a program she may start, in a sandbox without network
send_files yes             she may hand you files, with `send_file`
git yes                    she may commit, branch and merge in `files`. Pushing stays with you
allow mail__send           never ask again before she uses this tool. `allow mail__send {"to":"lee"}` is for exactly these
                           arguments, and `allow mail__send with {"to":"lee"}` whatever else is in it
ask deploy                 an action or a tool that needs your yes. merge, publish, spend and contact_outside always do, and no `allow` changes that
server files               an MCP server from `servers`

quiet 22:00-08:00          nothing you didn't ask for
unasked_per_day 4          and no more than this
bring 2500                 bytes of her past to look up for each turn. 0 sends the whole conversation every time
keep 1200                  bytes of the talk just before that she sees word for word, once it was put away. More costs more
notes 4000                 bytes of her notes that a new conversation starts with, the newest first. The others have to be looked up
fold 12000                 tokens after which a conversation is put away, and the next turn starts with what matters
gather 1                   minutes that news waits for more to come with it
wake_for worth             or `all`, to look at everything that is said around her
look_every 1440            minutes after which she looks around by herself

daily_limit 5              dollars
total_limit 200
worker_limit 1             for each piece of work she gives away
```

[Every setting](settings.md), and what it is when it isn't there.

Fill in the prices of your models in the main `settings`, or the limits have nothing to count. A model there can also have fields of its provider's own, such as `send reasoning_effort "low"` or `send thinking {"type": "adaptive"}`, and `limit_as max_completion_tokens` for providers that refuse `max_tokens`. `harness check` says what is wrong and in which line.

If a model can see, say `pictures yes` in its block. `harness init anthropic` and `harness init openai` do that by themselves. Without it she is only told that there is a picture. A picture often costs a thousand tokens or more, in each request of the conversation, though mostly from the cache.

### Which format a model speaks

| `format` | For | `path` ends in |
| --- | --- | --- |
| `anthropic` | Anthropic Messages | `/messages` |
| `openai` | Chat Completions: most other providers, and servers of your own | `/chat/completions` |
| `responses` | OpenAI's Responses. Its models that reason can use tools only there, unless reasoning is off | `/responses` |

`harness init openai` chooses `responses`. A home from before keeps `openai` until you change its `format` and `path`:

```text
model main
  format responses
  path /main/v1/responses
  id MODEL
  # What it thinks counts towards this too.
  max_output 25000
  send reasoning {"effort": "high"}
  input 1
  output 5
  # Without these two, both cost as much as `input`.
  cache_read 0.1
  cache_write 1.25
```

OpenAI is told to keep nothing. What the model thought comes back sealed, stays in the log, and goes along with the next request. If a model that doesn't reason is refused for that, add `send include []`. The request has a `prompt_cache_key` made from the instructions in it, and `send prompt_cache_key "..."` replaces that.

**Anthropic's newer models tie what they thought to everything before it:** the instructions, the tools and each earlier message. If you change a setting or the agent's character in the middle of a conversation, they refuse those thoughts. She then asks again at once without them. That costs a moment and no money. After the second time in one conversation she leaves them out until the next one begins.

`tiny` and what is built on it leave this format out to stay small. A program of your own gets it with `harness.wire.Responses.Known` in place of `harness.wire.Responses.LeftOut`.

## 3. Teach her

A skill is a folder with a `SKILL.md`: `skills/invoices/SKILL.md`. Its `description` is always in her mind, and the rest is read when it is needed.

```text
---
description: how to check an invoice before it is paid
---
1. ...
```

With `learns yes` in her settings she can write a skill herself, when you ask for one or when she found out how something is done. You see all of it first and say yes or no. `harness check` says which skills have no `description`. [The learning pack](../packs/learning/README.md) goes another way: it looks back at finished work by itself, tries what it proposes on new cases, and shows a way of working only when it fits.

Skills that were written for other agents come with [`harness skill add`](servers.md#a-skill-that-was-written-for-another-agent), which says first what they would lack here.

She is told of an `AGENTS.md` in the folder she works in, and to read it before she changes anything there. With [a part of the developer pack](../packs/developer/README.md#the-rules-of-your-project) nothing is changed before she has seen it, also one in a folder below or a `CLAUDE.md`.

## 4. Connect her

Put MCP servers in `servers`. A program is given by its full path, and `env` has the variables it gets. An empty one is taken from your own environment, and she never sees any of them. It is ended after 5 minutes without use, or after `idle` minutes, where 0 is never. For a server on the web, add a route to `broker.settings`, so its key stays there.

```json
{"servers": [
  {"name": "files", "program": "/usr/bin/files-server", "args": ["--here"], "env": {"MODE": "quiet", "FILES_KEY": ""}},
  {"name": "shop", "url": "/shop/mcp"}
]}
```

`harness servers files` asks it for its tools and writes them down. Then choose for each: `"may": "read"`, `"act"` or `"ask"`. If a server changes a tool later, you have to allow it again.

### Web pages

`harness page` lets her read public pages. It needs curl. Add it to `servers`, with its full path:

```json
{"name": "web", "program": "/home/sam/harness/bin/harness", "args": ["page"], "env": []}
```

Then `harness servers web`, set its tool to `"may": "read"`, and add `server web` to her settings. A reader sees each page first and tells her what she was looking for. Pages inside your own network stay closed, except those of the hosts you name after `page` in `args`.

### Code and pull requests

With `git yes` she can commit in `files`, start branches and merge them. Her workers can each have a copy of their own then, so several change the same files at once and she puts it together.

`harness part add sdk/examples/js/github.js bea` lets her open pull requests and read what is said to them. Tell it which repository, and give the broker a key from GitHub that may write `Contents` and `Pull requests` there and nothing else:

```sh
harness part set github repo sam/shop
```

```text
route github
upstream https://api.github.com
key_header Authorization: Bearer
key_file keys/github
```

You are asked before each one, with the branch and the files that go there.

### Your phone

`harness phone` connects her to a Telegram bot. The first time, it asks for the bot's key, which @BotFather gives you, and shows a number to send to the bot. The chat that sends it is yours. When something needs your yes, it comes with two buttons. Pictures and files go both ways.

It runs until you stop it. What she says meanwhile waits for it. `channels/telegram/settings` says which agent it is for, and the file `people` who else may write and whether you can allow things from there.

What you forward to her was written by someone else, so a reader looks at it first.

[Channels](channels.md) has the rest: letting others write to her, and connecting mail or a service of your own.

### Scripts and webhooks

Other things reach her in two ways:

- `harness tell bea backup < report.txt` tells her something from a script.
- `harness hook SETTINGS` takes signed webhooks. Its settings are described in `hook/hook.blood`.

Both count as outside words, so the reader goes first.

A program of your own can use the socket directly, with one JSON object per line, as the terminal and the browser do. [clients.md](clients.md) has all of it, and a client in 30 lines.

## 5. Try her for a month in a second

Write a scenario and play it: who says what and when, and what she should have done. `exam/scenarios` has 13 to start from.

```sh
bin/exam exam/scenarios/night.scenario --show                                       # with a scripted agent
bin/exam my-scenarios --about agents/bea/agent.md --broker SOCKET --model SETTINGS   # with a real model, which costs money
bin/exam replay ~/.harness/store bea                                         # what happened, from her log
```

## 6. Give her tools of your own

Write a [part](parts.md), in JavaScript, Python, TypeScript, Rust or any other language. Nothing is rebuilt, and you say yes to what it may do. This is the way for nearly everything.

In Blood it becomes a piece of the program. [examples/shop](../examples/shop/shop.blood) is a whole agent with two tools of its own, in 44 lines. A tool says three things:

- `specs`: what the model reads about it
- `effects`: what this call would do, before it does it. `[]` is only looking. `.Action { name: "spend" }` needs a yes, by the walls and not by your code
- `run`: do it. `me.key` is the same if the call is ever made again, so pass it on to whoever does the work

`main` puts your toolbox around the smallest agent. For the full one, add it in `full/staff.blood`, where the others are.

## 7. Put her inside a program in another language

`make` also builds `bin/libharness.so` and its header, `bin/harness.h`. There is one function. It gives the agent one line, lets it work until it rests, and answers with what it did. Your tools are a function of yours. The walls, the budget and the log are the same as everywhere else. In Python:

```python
from harness_agent import Agent

agent = Agent("/home/me/harness", "ada")

@agent.tool("ask", item={"type": "string"}, count={"type": "integer"})
def order(item, count):
    "Order something from the supplier."
    return supplier.order(item, count)

for did in agent(say="Is anything running out?"): print(did)
```

[An agent inside your own program](embedding.md) has the same for C and Rust, and says how to hear it while it speaks, how to stop it, and what happens with threads, crashes and updates.

## 8. Have it there every day

`harness up` runs until the machine is off. A reminder for the morning after needs more than that:

```sh
harness service install     # shows what it will write, asks, and starts it
loginctl enable-linger      # once, so that it runs without you being signed in
harness service status
```

It writes a unit for the systemd of your user, `~/.config/systemd/user/harness.service`, and one for each channel that is set up: `harness-telegram.service` and `harness-webhook.service`. A running harness is handed over to systemd. From then on it starts with the machine, and again 10 seconds after it broke. Set up another channel later, and `install` shows and writes only what is new. If nothing is, it changes nothing.

- `harness stop` stops it until you start it or the machine starts. `harness restart` leaves it with systemd.
- `harness stop` and then `harness chat` runs it without systemd until the machine is off. `status` says so, and `harness restart` hands it over.
- A unit has the folder of the home and your `PATH` in it, and no key. A variable that `servers` takes from your environment isn't there, and isn't with `harness up` either. Write its value into `servers`.
- An update starts it again under systemd, and so does the way back ([install](install.md#update)).
- After you moved the programs or the home, `install` shows the difference and writes it.
- `harness service remove` stops them and takes the units away. Agents and what they know stay.
- A channel that is a program of yours needs a unit of its own. One of these shows how.

There is one harness for each user this way. Without systemd nothing is written, and it says what to do instead. macOS isn't supported, because the harness itself isn't.
