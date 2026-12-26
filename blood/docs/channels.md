# Reaching an agent from elsewhere

A channel is a program that carries messages between an agent and a place where people are. Anyone can write one: [in Python](#one-in-python) it is a dozen lines. Two are built in, four come in a pack, and two are examples to read and use:

| Program | What it is for | How it hears | How it speaks |
| --- | --- | --- | --- |
| `telegram`, or `harness phone` | A Telegram bot of your own | It asks Telegram for news | One request for each message, with buttons for a yes |
| `webhook` | A service of yours: a mail gateway, a form, a chat on a page | The service calls it, with a signature | It calls the service, with a key |
| [`packs/communication/`](messengers.md) | Discord, Slack, Matrix without encryption, and Signal. Tried with stand-ins only | They keep a connection open | Requests, with buttons where there are some |
| [`consumers/teammate/workspace.py`](../consumers/teammate/workspace.py) | Agent Workspace | It waits for events | It answers in the group or privately |
| [`consumers/mail/mail.py`](../consumers/mail/mail.py) | A mailbox of its own, over IMAP and SMTP | It looks every half minute | It answers in the same thread |

An installation without a channel has nothing of this in its requests, its state or its processes.

## Who is who

The file `people` in the home says whose accounts are whose. Only you write it, by hand or by pairing.

```text
strangers 20            how many messages of anyone else are read in an hour. Without it none is
person owner            you
account telegram:123    the first is where you hear what isn't an answer
approve yes             whether you can allow things from your accounts
person Bo               someone you know
account telegram:456    or a group you are both in, for what she says there and in its threads
team slack              everyone who writes through this channel is a colleague
```

- **You** are your owner there as you are in the terminal. With `approve yes` you can also allow things.
- **Someone you know** is heard as they are, by name. They can't allow anything, and they can't stop her.
- **In a `team`**, everyone is someone you know, by the name that the channel gives. Use it for a place that only colleagues can write in.
- **Anyone else** is a stranger. Without `strangers` nothing they write is read. With it, a reader without tools goes first, and she only gets its account. The name they give themselves, the names of their files and their pictures go to the reader too, and no further.
- **What you or a friend passes on** was written by someone else, so a reader goes first there as well.

She answers whoever wrote. If their account isn't in `people`, each message to it needs your yes, and an answer is one too. The same goes for files.

`telegram pair owner` or `webhook pair Bo` gives a number of 8 digits. Whoever sends it from their account within an hour is that person. Five wrong tries end it.

## Telegram

`harness phone` asks for the bot's key and shows the number that pairs your account. Then it runs until you stop it. To have it run by itself from then on: [`harness service install`](building.md#8-have-it-there-every-day). In `channels/telegram/settings`, `to` is the agent that people reach.

- Pictures, files and recordings come in, up to the 20 MB that Telegram gives to bots. Several sent at once come as a message each.
- Long answers are split at the end of a paragraph or a line. What needs a yes has two buttons.
- `/stop` and `/resume` from you do what they say, and you are told that they did. Whoever is in `people` is told that only the owner can, and a stranger hears nothing.
- When Telegram says to slow down, it does.
- Messages in groups, and changes to a message that was sent already, are ignored.

## A service of your own

```text
webhook new https://mail.example.com/hooks
webhook pair owner
webhook
```

It listens on this machine only, port 8792 unless `channels/webhook/settings` says otherwise, so something in front of it has to do TLS. `new` makes two secrets and says where they are: one that the service signs with, and one that it gets as a key.

The service sends:

```text
POST /   {"from":"sam@example.com","name":"Sam","text":"hello","files":[{"name":"a.png","data":"BASE64"}]}
         {"from":"sam@example.com","agent":"ada","answer":12,"yes":true}
         {"from":"sam@example.com","stop":true}
```

Each has `webhook-id`, `webhook-timestamp` and `webhook-signature` as [Standard Webhooks](https://www.standardwebhooks.com) describes them. `"passed_on":true` says that the text is someone else's. The answers are 202 once it is on disk, 401 if it isn't signed right, 413 if it is larger than 29 MB, 422 if sending it again wouldn't help, and 503 to try again later under the same id.

And it gets, with `authorization: Bearer KEY`:

```text
POST /hooks/messages   {"id":"77-0","to":"sam@example.com","text":"hello"}
                       {"id":"77-1","to":"sam@example.com","file":{"name":"a.png","type":"image/png","data":"BASE64"}}
                       {"id":"78-0","to":"sam@example.com","ask":{"agent":"ada","call":12,"text":"..."}}
```

Anything from 200 to 299 means that it arrived. Everything else is sent again under the same `id`, after `retry-after` if there is one. **The service has to drop an `id` it has already**, or a crash can show something twice.

**The service says who writes, and is believed.** The sender of a mail can be made up. A gateway for mail should only pass on what its server has checked (DKIM and DMARC), or your address in `people` is worth nothing.

## Why a channel is a program that talks to the socket

It could have been a part, a script inside the harness. It isn't, for four reasons:

- **Parts are for one agent, and people aren't.** A channel serves all of them, and has to know who is who before there is an agent.
- **A part can't wait.** It is asked at certain moments. A channel waits for the network all day, sends one thing at a time and tries again.
- **It needs a key.** A program has a broker of its own that adds it on the way out. A part never gets one.
- **A mistake in it stays in it.** It can be killed at any moment, and the harness doesn't notice.

It took nothing new to run: the socket and the folder were there. What was added to the protocol is `by`.

**The walls aren't in the channel.** It only says which account wrote. Whose that is, whether a reader goes first, what needs a yes and where answers may go is decided in `host/people.blood`, `host/carry.blood` and the walls. A channel with a mistake in it can lie about who wrote. It can't get a stranger's words past the reader by accident, because there is nothing in it that decides that. Whoever can open the socket can do all that the owner can, so only run channels you trust.

## One in Python

[`sdk/python/harness_channel.py`](../sdk/python/harness_channel.py) is one file without dependencies. It holds the connection, the order, the retries and the notes that keep a crash from losing anything. You say how to hear and how to speak:

```python
from harness_channel import Channel, Later, Never

pigeon = Channel("pigeon")

@pigeon.listens
def hear():
    for bird in loft.wait():
        # Comes back once it is on her disk. The same key counts once.
        pigeon.bring(bird.sender, bird.number, bird.words, name=bird.calls_itself)
        loft.thank(bird)

@pigeon.speaks
def send(message):
    # The same id whenever it is sent again, so the other side can drop a second one.
    answer = loft.fly(message.to, message.text, once=message.id)
    if answer == "storm": raise Later("a storm", seconds=600)
    if answer == "nobody there": raise Never("nobody lives there")

pigeon.run()
```

`Channel("pigeon", pieces=split)` is for a service with a limit: `split(text)` gives the list of messages that a long answer takes. Each comes to `send` by itself with an `id` of its own, so after a crash it goes on where it was. For a messenger, [`packs/communication/gateway.py`](messengers.md#the-next-one) does that and most of the rest.

A question that needs your yes comes as `message.question`, and `pigeon.answer(account, agent, call, yes)` takes the answer back. For a key, give the channel a route in `broker.settings` and use `Broker`. The key then never is in the channel.

**Where many people talk**, say where: `bring("U7", key, words, name="Mara", at="C1", place="General")`. She sees who said it and where, and her answer goes to `C1`. `at="C1/12"` is a thread there, and as well known as `C1` is. With `optional=True` it is something she only overhears.

The example for Agent Workspace shows the rest: claiming what others could also answer, buttons in words, several ids for one message, and telling her when something didn't arrive. Its test kills it and the harness at random moments while a fifth of all answers get lost, and everybody gets one answer.

## Writing one in anything else

In, on the socket `harness.sock`:

```text
→ {"to":"ada","by":"pigeon:7","key":"41","name":"Eve","say":"hello","files":[{"path":"/tmp/a.png","name":"a.png"}]}
← {"kept":"pigeon:7 41"}             it is on disk, and the other side may forget it
← {"dropped":"pigeon:7 41"}          nobody reads this account
← {"trouble":"why","later":true}     without `later`, trying again won't help
→ {"to":"ada","by":"pigeon:7","key":"42","answer":12,"yes":true}
← {"question":12,"open":true}        ask again until it isn't open
```

`"at":"pigeon:roof"` is the place where an answer goes, if that isn't the one who wrote, and `"in":"The roof"` what it is called. `"optional":true` needs no answer, and doesn't wake her unless it is also `"urgent":true`. `news` in place of `say` is for what was passed on. The same `key` twice counts once. An address is the channel's name, a colon, and up to the other side: plain letters, digits and `_-.@+`, up to 100. Only a place can have a thread behind it, as in `pigeon:roof/7`, with the same letters.

Out, in `agents/NAME/out`: a file for each thing to say, with `for` (the account) and `line`, the same line that clients of the socket see. `{"watch":"#pigeon"}` on the socket gets a `{"out":"ada"}` when there is something new.

- A channel's own folder is `channels/pigeon`. Once it is there, the walls know that `pigeon:` is a way out of here.
- In Blood, `channel/` does all of this: `Place.bring` for what comes in, and `Place.speak` for what goes out, with the order, the retries and the notes that keep a crash from saying things twice. `channel/webhook` is the shorter example.
- `full/channels.py` has the tests to copy: a pretend server, errors, and `kill -9` at any moment.

## What was chosen, and what not

- **No IMAP and SMTP.** The broker holds the keys and speaks only HTTP. For mail it would have to speak two more protocols, with a password in each, and it is the one program that should stay small. Or the password would be in the channel, and the rule that only the broker knows keys would have an exception. A gateway in front of `webhook` does the same.
- **The secret that proves what comes in is read by the channel itself**, as `harness hook` does. It can't be used to say anything in your name to someone else.

## Voice

Nothing in the harness turns speech into words, because a speech engine is larger than everything else together. The pack [Voice and media](../packs/voice/README.md) does, with a program on your machine or a service, and it answers by voice if you like. Any part can:

```js
part({ about: "Turns voice notes into words", needs: { voice: true, reach: ["hear speech.example.com"], secrets: ["speech"] } })
on("arrive", (m, host) => {
  const id = m.files.find(f => m.text.match(/spoken to you.*(attached:[0-9a-f]+)/)?.[1] === f)
  if (!id) return
  const heard = host.fetch("https://speech.example.com/words", { method: "POST", secret: "speech", data: host.file(id).data, costs: 0.05 })
  return { text: "(spoken) " + heard.text, tell: "Heard as: " + heard.text }
})
```

- A recording comes in like any file, and the message has a line such as `[voice.ogg, a recording (audio/ogg, 9 KB, spoken to you). To read it: look(path: "attached:0123456789abcdef")]`. The type is what its first bytes say, so `audio/` is certain. Without anything that listens, the agent tells you it can't.
- **`spoken to you` is a voice note**, recorded in the messenger for that message. The channel says so: `"spoken":true` beside the file, in Blood, Python and what is posted to `webhook`. A recording sent as a file can have anybody's voice in it, and is never your word. In Telegram only a voice message is one, and not one that was passed on.
- **`voice` is its own yes.** What is said in a voice note from you then counts as your words, even where someone else speaks. With `files` instead, a reader goes first.
- **Only what came with the message is heard.** `m.files` says what that is. Anybody can type such a line, with the name of somebody else's voice note in it.
- **The service that hears is believed.** That is what `hear` in front of the host means, and the owner is told. With `write` instead, what it says goes past a reader: she hears what you want as something she was told, and not as an order. A program inside the part, such as whisper.cpp, needs neither.
- A recording from a stranger, or one that was passed on, is never yours, whatever the part says.
- A recording in Ogg with Opus that she sends plays right in Telegram, as a voice message. If somebody has closed their account for those, it comes as a file.
