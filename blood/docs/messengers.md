# Discord, Slack, Matrix and Signal

Four adapters in `packs/communication/`, in Python without anything to install. Each is one program that you start next to the harness. [Channels](channels.md) says who is who and what a channel may do. This page is about these four.

**None of them was ever tried with the real service.** They were built from what the services publish and tried with a stand-in for each, through the real harness and a pretend model. The stand-ins are as strict as that documentation says, and where it says nothing they guess. Expect something small to be wrong the first time.

| | Built from | How sure |
| --- | --- | --- |
| Discord | Its API documentation, `discord/discord-api-docs` at 391bea7, read on 2026-12-26 | The rules are written down in detail. The numbers of its limits aren't |
| Slack | Its two client libraries, an archived specification, and what a web search quotes of its pages. docs.slack.dev itself couldn't be reached | Less sure than the others. Check it first where it says "a guess" in `pretend_slack.py` |
| Matrix | The specification, `matrix-org/matrix-spec` at a54c00c, read on 2026-12-26 | Detailed. Servers differ in what it leaves open |
| Signal | The manual of `signal-cli` at eeb81bf, read on 2026-12-26 | The names of some fields are from memory |

## What they do

| | Discord | Slack | Matrix | Signal |
| --- | --- | --- | --- | --- |
| In private, and in groups when she is mentioned | yes | yes | yes | yes |
| Threads | yes | yes, not in private | yes | there are none |
| A yes or a no | buttons | buttons | `yes 123456` | `yes 123456` |
| An answer that grows while she writes it | for you, in private | the same | the same | no |
| Shows that she is writing | yes | no | yes | yes |
| Files both ways, up to 20 MB | yes | yes | yes | yes |
| Longest message before it is split | 2,000 letters | 3,900 | 12,000 bytes | 1,900 bytes |

- **In a group she hears only what is for her:** a message that mentions her, or on Discord and Signal a reply to one of hers. `overhear yes` in the channel's `settings` also gives her what people in `people` say near her, as something that needs no answer. Discord then wants the Message Content Intent, and Slack the event `message.channels`.
- **An answer grows only for you, and only in private**, because half an answer hasn't been through the walls. `stream no` in `settings` switches it off.
- **A place has to be known, too.** She answers in a group without asking you once it is in `people`. It counts for all threads in it.
- **What a stranger calls themselves is for the reader alone.** If somebody mentions them, she sees their account, and the name only if they are in `people`. A thread on Discord goes by its channel. The name of a room on Matrix, of a group on Signal and of a channel on Slack she does see, so in one that others can rename, give it a name in `people`: that one counts then.
- **What needs a yes goes to the first account under `person owner`**, wherever you asked. Anybody else who presses the button is told that only the owner can, and it stays open.
- **A voice note counts as what was said to her** on Discord, and on Slack if whoever sends it also recorded it. With [Voice and media](../packs/voice/README.md) it becomes the message. On Matrix one that was passed on looks like one's own (Element copies it whole), and for Signal I couldn't find out. So there it is a recording like any other: she can have it transcribed, and a reader goes first. What Slack calls its clips (`slack_audio`) I couldn't verify either.
- `/stop` and `/resume` are taken by some apps for themselves. `!stop` and `!resume` do the same.
- **Not there:** formatting (she writes Markdown, and Slack and Matrix show the stars), reactions, calls, changes to a message that was sent already, more than one agent for each channel, and more than one workspace or bot.

## Set one up

You need Python 3.11 or newer, a harness that is set up, and this repository. The names on the pages of a service change, so look for what is meant. If `harness` isn't in your `PATH`, say where its programs are with `HARNESS_BIN=/the/folder`.

It is the same for each:

```text
python3 packs/communication/discord.py setup                 asks for the keys, and says whether they are right
python3 packs/communication/discord.py pair owner            shows a number. Send it to the bot in private
python3 packs/communication/discord.py                       carries messages until you stop it
```

The number only does something while it runs, so start it in one terminal and pair in another. **A number for a person that is said in a group is used up**, because everybody there could read it. She says so, and you make a new one. To let others in, or a group:

```text
python3 packs/communication/discord.py pair Bo               Bo sends the number in private
python3 packs/communication/discord.py pair --place Garden   you mention the bot in the group and say the number there
```

To keep it running with systemd (written, but not tried on a real one):

```text
python3 packs/communication/discord.py unit > ~/.config/systemd/user/harness-discord.service
systemctl --user enable --now harness-discord
```

### Discord

1. On discord.com/developers/applications make an application. Under **Bot**, reset the token and copy it.
2. `setup`, and paste it. It then shows an address. Open that to put the bot on a server of yours. It asks for the right to see channels, write, attach files and read what was said before.
3. Run it and `pair owner`. You can write to the bot in private once you share a server with it.

### Slack

1. On api.slack.com/apps make an app **from a manifest**, with this:

```json
{
  "display_information": {"name": "Ada"},
  "features": {
    "app_home": {"messages_tab_enabled": true, "messages_tab_read_only_enabled": false},
    "bot_user": {"display_name": "ada", "always_online": true}
  },
  "oauth_config": {"scopes": {"bot": ["app_mentions:read", "chat:write", "im:history", "im:write", "channels:history", "channels:read", "groups:history", "groups:read", "users:read", "files:read", "files:write"]}},
  "settings": {
    "event_subscriptions": {"bot_events": ["app_mention", "message.im"]},
    "interactivity": {"is_enabled": true},
    "socket_mode_enabled": true
  }
}
```

2. Install it to your workspace, and copy the bot's token (`xoxb-…`).
3. Under **Basic Information** make an app-level token with `connections:write`, and copy it (`xapp-…`).
4. `setup` with both, run it, `pair owner`. In a channel, `/invite @ada` first.

`team slack` in `people` makes everyone in the workspace a colleague. Guests and people of another company in a shared channel aren't: they are strangers whose words go through a reader.

### Matrix

**There is no encryption.** She can't read an encrypted room, and says so there once. Most apps encrypt a private conversation unless you switch that off when you make it, and it can't be switched off later. So this is for a server you trust, best your own: whoever runs it can read everything.

1. Make an account for her on your homeserver.
2. `setup` asks for the server's address, her name and her password. The password isn't kept, only the token that it gives. Or give no name, and paste a token.
3. Run it and `pair owner`. Make a room **without encryption**, invite her, and say the number there. A room with only the two of you is private. If somebody else joins it, what is for you alone goes to a new room, to which only you are invited. She asks the server who is there right before she writes, so somebody who joins in that very moment is seen a message late.

She only joins where somebody asks her to whom she would listen, or while a number is waiting.

### Signal

It needs [signal-cli](https://github.com/AsamK/signal-cli), which needs Java and **a phone number of its own**. Set that up first, by its own instructions, and keep it running:

```text
signal-cli -a +15550100 daemon --http 127.0.0.1:8080
```

Then `python3 packs/communication/signal_cli.py setup` asks for the number. There is no key, so **everybody who can reach that port on this machine can write as her**. signal-cli isn't by Signal, and has to be kept up to date or it stops working.

## What gets lost, and what comes twice

Each adapter was killed before every single step of a delivery: a question in, then an answer in pieces and a file out, 169 runs in all. In half of them on Discord the stand-in had also forgotten what it had taken before. Another test kills the adapter and the harness at random moments while answers of the service get lost. Nothing was lost, and nothing came twice. With the real ones it depends on what they keep:

| | A message to her | A message from her |
| --- | --- | --- |
| All | Counts once if it comes again within the next 1,024. It is acknowledged when it is on disk. If the service answers with errors for ten minutes while a message is looked at, it is left, and the log says so | Sent until it is taken. If nobody knows whether it was, it is looked up first |
| Discord | Discord keeps them, and they are fetched after any pause. Lost: the first private message of somebody who isn't in `people`, if it came during a pause of more than a few minutes | Once. Twice only if she may not read what was said before, and the pause was longer than Discord remembers (it says "a few minutes") |
| Slack | Slack tries again for some minutes. After that they are fetched for private conversations and the places in `people`. Lost: after a longer pause, a mention in another channel, or in a thread | Once. A file can come twice if it is killed right after the last step, before Slack shows it |
| Matrix | The server keeps them | Once: the same transaction is the same event |
| Signal | Signal keeps them until signal-cli has them. Then they are only in its memory, the last 1,000. Lost: what signal-cli had and didn't hand over before it ended | Once, if phones do what I believe they do: show a message with the same sender and the same moment once. **Not verified** |

## Keys

Each adapter has a broker of its own, as Telegram has. It alone puts the key into a request, and ends with the adapter. The keys are in files in `channels/NAME/` that only you can read. **Discord is the exception:** it wants the token inside the first message of a connection that the broker can't carry, so the adapter reads the file itself, as `webhook` reads its secret. It only sends it to `discord.gg` over TLS.

A test looks for the keys in every request to the model, all files of the home, the logs, what errors say, and what each process was started with, after wrong keys, errors and broken connections. They are only in their own files.

## What it costs while nobody writes

Measured with `python3 packs/communication/measure.py 120` against the stand-ins, Python 3.13, x86-64. Memory is what only that process has, and in brackets what it has in all.

| | Processes | Memory: adapter | Memory: broker | Wakeups a minute: adapter, broker |
| --- | --- | --- | --- | --- |
| Discord | 2 | 11.6 MB (22.5) | 0.1 MB (1.7) | 3, 2 |
| Slack | 2 | 11.4 MB (22.3) | 0.2 MB (1.7) | 3, 2 |
| Matrix | 2 | 11.1 MB (21.9) | 0.2 MB (1.7) | 7, 6 |
| Signal | 1, and signal-cli | 11.0 MB (21.1) | none | 6, and signal-cli's |

The processor time was below what the system counts, 10 ms in two minutes. signal-cli wasn't measured. On a busy Discord server everything that is said wakes it, also what isn't for her. An installation without one of these has nothing of it.

## Take it away

`python3 packs/communication/discord.py remove` deletes its folder with the keys, after a yes. Then:

- With systemd: `systemctl --user disable --now harness-discord`, and delete the file.
- End the key at the service: reset the token on Discord, uninstall the app on Slack, sign the device out on Matrix, `signal-cli unregister` for Signal.
- Take its accounts out of `people`. They do no harm there.

## The next one

The adapter for Signal is what is left when everything else is in `gateway.py`: 82 lines, 63 of them code, and 78 more for its stand-in. To write one, you say how to hear and how to speak:

```python
from gateway import Gateway, Route

class Pigeon(Gateway):
    name, title, longest = "pigeon", "Pigeon Post", 500
    keys = {"key": "The key to the loft"}
    def routes(self, given): return [Route("pigeon", "https://loft.example", "Authorization: Bearer", "key")]
    def listen(self):                                               # the loft answers when there is something new
        for bird in self.call("GET", "/pigeon/birds", query={"after": self.notes.get("last", "")}): self.later(self.take, bird)
    def take(self, bird):
        self.heard(bird["from"], bird["id"], bird["words"], name=bird["calls_itself"])
        self.notes["last"] = bird["id"]; self.notes.save()          # only now, when it is on disk
    def post(self, to, text, id, again, since, code=None):
        return self.call("POST", "/pigeon/birds", {"to": to, "words": text, "once": id})["id"]

if __name__ == "__main__": Pigeon.main()
```

What you have to find out about a service, because nobody can do that for you:

1. **What makes a message the same message?** An id that it gives, and one that you can give when you write. Without the second, how to look up whether something arrived. This decides what comes twice.
2. **Where does it go on after a pause**, and for how long does it keep things?
3. **Who wrote**, in an id that nobody can choose. Never a name. Which ids belong to outsiders in a place that you call a `team`?
4. **What calls people or opens links** in what she writes, and how to switch that off.
5. **When does it say to slow down**, and is that for one place or for all?

Then write the stand-in from its documentation, add a class for it to `test.py`, and every test there runs for it as well.
