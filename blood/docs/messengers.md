# Discord, Slack, Matrix, Signal, WhatsApp, text messages and Google Chat

Seven adapters in `packs/communication/`, in Python without anything to install. Each is one program that you start next to the harness. [Channels](channels.md) says who is who and what a channel may do. This page is about these seven.

**None of them was ever tried with the real service.** They were built from what the services publish and tried with a stand-in for each, through the real harness and a pretend model. The stand-ins are as strict as that documentation says, and where it says nothing they guess. Expect something small to be wrong the first time.

| | Built from | How sure |
| --- | --- | --- |
| Discord | Its API documentation, `discord/discord-api-docs` at 391bea7, read on 2026-12-26 | The rules are written down in detail. The numbers of its limits aren't |
| Slack | Its two client libraries, an archived specification, and what a web search quotes of its pages. docs.slack.dev itself couldn't be reached | Less sure than the others. Check it first where it says "a guess" in `pretend_slack.py` |
| Matrix | The specification, `matrix-org/matrix-spec` at a54c00c, read on 2026-12-26 | Detailed. Servers differ in what it leaves open |
| Signal | The manual of `signal-cli` at eeb81bf, read on 2026-12-26 | The names of some fields are from memory |
| WhatsApp | Meta's OpenAPI description, `facebook/openapi` at e96a1c9d, and what a web search quotes of its pages. developers.facebook.com itself couldn't be reached | The requests are sure. When things go wrong, less so |
| Text messages | Twilio's OpenAPI description, `twilio/twilio-oai` at a3e11433, its own counter of parts at e33012a1, and what a web search quotes of its pages. www.twilio.com couldn't be reached | The same |
| Google Chat | Google's discovery documents, chat v1 at 20261213 and pubsub v1 at 20261110, and what a web search quotes of its pages. developers.google.com couldn't be reached | The same |

Each claim about the last three has [its page and date below](#where-the-last-three-come-from).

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

And the three where somebody pays, or a company decides:

| | WhatsApp | Text messages | Google Chat |
| --- | --- | --- | --- |
| Through | Meta's own Cloud API, with a number of its own | Twilio, with a number that you rent | A Chat app of your own, through Pub/Sub |
| Needs an address that others can reach | **yes** | no, only to send pictures | no |
| Groups | no: Meta gives them to Official Business Accounts only | no | yes, in spaces, when she is mentioned, and threads |
| A yes or a no | buttons, or `yes 123456` | `yes 123456` | buttons |
| An answer that grows | no | no | for you, in private |
| Files | both ways. Pictures up to 5 MB, sound and film 16 MB, others 20 MB | pictures and the like, in the US and Canada only | both ways, up to 20 MB |
| Longest message before it is split | 4,096 letters | 1,600 letters, which are up to 24 parts on the bill | 4,000 bytes |
| Costs | each message after the first 1,000 a month | each part, both ways, and the number each month | nothing for each message. A Workspace account for each person |
| Limit for a day | 200 messages | 100 parts | none |

- **In a group she hears only what is for her:** a message that mentions her, or on Discord and Signal a reply to one of hers. `overhear yes` in the channel's `settings` also gives her what people in `people` say near her, as something that needs no answer. Discord then wants the Message Content Intent, and Slack the event `message.channels`.
- **An answer grows only for you, and only in private**, because half an answer hasn't been through the walls. `stream no` in `settings` switches it off.
- **A place has to be known, too.** She answers in a group without asking you once it is in `people`. It counts for all threads in it.
- **What a stranger calls themselves is for the reader alone.** If somebody mentions them, she sees their account, and the name only if they are in `people`. A thread on Discord goes by its channel. The name of a room on Matrix, of a group on Signal and of a channel on Slack she does see, so in one that others can rename, give it a name in `people`: that one counts then.
- **What needs a yes goes to the first account under `person owner`**, wherever you asked. Anybody else who presses the button is told that only the owner can, and it stays open.
- **A voice note counts as what was said to her** on Discord, and on Slack if whoever sends it also recorded it. With [Voice and media](../packs/voice/README.md) it becomes the message. On Matrix one that was passed on looks like one's own (Element copies it whole), and for Signal I couldn't find out. So there it is a recording like any other: she can have it transcribed, and a reader goes first. What Slack calls its clips (`slack_audio`) I couldn't verify either.
- `/stop` and `/resume` are taken by some apps for themselves. `!stop` and `!resume` do the same.
- **WhatsApp and text messages have a limit for each day**, `most 200` in the channel's `settings`. When it is reached nothing more goes out until the next day. You are told once (on WhatsApp only while [the 24 hours](#whatsapp) last), what waits isn't lost, and she still hears. `/stop` works all the time. It counts what she sends. What others send to her costs money on Twilio too, and nothing here can stop that. It counts parts and not money, and other countries cost more than the prices below.
- **A stranger can make you pay only if you let strangers in.** Without `strangers` in `people` nobody answers them, whatever they send. With it, each answer to one needs your yes, and if your number is the first account under `person owner`, that question is a text, which costs parts as well. So `strangers 20` lets somebody use up the limit of a day in some hours, and then you hear nothing there either until tomorrow.
- **Whole phone numbers are in no log** of those two, only such as `+49…11`. A stranger's number is in the account that you are asked about, since you have to know who it is. One stranger never sees the number of another, because there are no groups.
- **Not there:** formatting (she writes Markdown, and Slack and Matrix show the stars), reactions, calls, changes to a message that was sent already, more than one agent for each channel, and more than one workspace or bot.

## Set one up

You need Python 3.11 or newer, a harness that is set up, and this repository. The names on the pages of a service change, and nobody has followed the steps below with a real account, so look for what is meant. If `harness` isn't in your `PATH`, say where its programs are with `HARNESS_BIN=/the/folder`.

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

`packs/communication/setup.py add discord ada` does the first step and says what comes next. With `--service` systemd keeps it running (tried with a pretend `systemctl` only). [The page of the pack](../packs/communication/README.md) is the short way in and out. A group can't be `owner`, because what is for you alone would go there.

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

### WhatsApp

**First read whether you may.** Since 2026-01-15 Meta's terms forbid general assistants whose main purpose is AI (section 4.7, "AI Providers"), and Meta decides what is one. Where the law makes it, as in Italy and Brazil, it allows them for a price. An assistant of your own, for you and your family, may well be what they mean. **Meta can then close the number and the business account.** So take a number that you use for nothing else, and never the one of your own phone. There is another way, programs that pretend to be a phone. This doesn't use it, because people lose their own account over it.

Meta calls your machine, so this is the only one here that needs **an address of your own**, with TLS. A home router doesn't have that by itself. You need a name (a domain, or one that a tunnel gives you), and one of these:

- a tunnel from your machine to somebody who has an address, such as Cloudflare Tunnel or Tailscale Funnel. They then see what comes in, but can't forge it.
- a small rented server, with a web server that passes `/whatsapp` on to your machine through SSH or WireGuard.
- a port that is open in your router, and a web server with a certificate behind it.

None of these was tried here. Pass on only the path `/whatsapp`, to `127.0.0.1:8794`, and leave the body as it is: the signature is over its bytes. `harness phone` doesn't help, since that is Telegram's.

Whoever finds the address can knock there. What isn't signed with the app's secret is turned away before anyone reads it, and the log says once that this happened, because a wrong secret looks the same. It takes 16 at a time and 4 MB each. When all 16 are busy, the one that has been sending for longest is cut off, so that a few slow ones can't keep Meta out. A real flood can, and has to be stopped in front of it. Meta tries again for days.

1. On developers.facebook.com make an app of the kind for businesses, and add WhatsApp. Meta gives a number to test with, which can write to five numbers that you name. For your own number you need one that isn't on WhatsApp.
2. In the settings of the business make a **system user**, give it the app and the account, and make a token with `whatsapp_business_messaging` and `whatsapp_business_management` that doesn't expire. The token on the first page is good for a day.
3. `python3 packs/communication/whatsapp.py setup` asks for the ID of the number, the ID of the account, the token and the app's secret. It then shows a callback address and a verify token.
4. Start it, and only then put both into the app under Webhooks, and choose the field `messages`.
5. `pair owner`. Add a way to pay, or nothing is delivered after the free ones.

**After 24 hours without a word from somebody, she can't answer them freely.** Meta refuses it. What she wants to say then waits for up to 30 days, the newest 50 for each person, and goes out as soon as they write again. To be told that something waits, make a template at Meta, wait until it is approved, and write `template NAME LANGUAGE` into `channels/whatsapp/settings`. It has to be without variables, such as "I have an answer for you. Write anything to get it." It is sent once for each wait, and costs what templates cost. **So this isn't a way to be reminded of something**, unless you wrote that day. What needs your yes waits as well.

### Text messages

**Who sent a text can be forged**, and nothing here can see it. Whoever knows your number can write in your name, and what you say is an order. So think before you `pair owner`. What protects you is that a question for your yes has a number of six digits, which only goes to your phone. It is drawn by chance, so somebody who can't read your texts can only guess, with one chance in a million each time. How often they guess isn't limited. A wrong guess goes to her as a text of yours, so you would notice from her answers. Without a yes they can still have her do what needs none, have her answer you until the limit of the day is used up, and send `STOP`, after which Twilio sends you nothing until you say `START`. If you don't need to give orders by text, `pair` your number as somebody else, such as `Me by text`.

1. Make an account at Twilio and rent a number that can do SMS. In the US it has to be registered first (A2P 10DLC, as a sole proprietor if you have no tax number for a business), or nothing is delivered. A toll-free one has to be verified. Other countries have rules of their own.
2. Best make an API key for this alone. `python3 packs/communication/sms.py setup` asks for the Account SID, the number and the key.
3. Start it, and `pair owner`. It asks Twilio every 5 seconds what came, which costs nothing. `every 30` in `settings` makes that slower.

- **An odd letter costs more than twice as much.** A part has 153 letters of the old alphabet, or 67 if there is one letter that isn't in it, such as an emoji or ł. She writes quotes and dashes in the plain way for that reason. A long answer is ten parts. Twilio's counter never cuts an emoji that is made of several, and this one does. In 600 random texts full of those, or of letters that are put together such as in Hindi, it was at most 2 parts of some 33 too low. In 1,500 others it was the same (`sms-segments-calculator` 1.3.1).
- **`STOP` is Twilio's word.** It then sends that number nothing more, until it says `START`. `CANCEL`, `END`, `QUIT`, `STOPALL`, `UNSUBSCRIBE`, `REVOKE` and `OPTOUT` do the same when they are all of a text, so don't answer her with one of them. From you it stops her as well. To stop only her: `/stop`.
- To send pictures, Twilio has to fetch them from you. `address https://YOUR.ADDRESS` in `settings` switches that on, with the port 8795 behind it. Each has an address that can't be guessed, and is gone after a day. Without it no file goes out, and only the channel's own log says so.
- There are no calls. With one of its own that would be another program.

### Google Chat

It is here, and Teams isn't, because it can be used by one person behind a home router: Google itself describes Pub/Sub for that. **Teams** wants a public HTTPS address for its bots. A way without one is a preview, for new bots only, and Microsoft recommends it for development only.

You need an account of a Workspace, Business or Enterprise. With an ordinary Google account you can't make a Chat app. And somebody who may switch it on in that company.

1. In the Google Cloud console make a project with billing, and switch on the Google Chat API and the Cloud Pub/Sub API.
2. In Pub/Sub make a topic. Let `chat-api-push@system.gserviceaccount.com` publish to it (**this name is from memory**: the page of the Chat API says it). Make a subscription of the kind **pull** to it, and set it to never expire, or it is gone after 31 days without use.
3. Make a service account, let it be a **Pub/Sub Subscriber** of that subscription and nothing else, and make a JSON key for it.
4. In the Chat API under Configuration give the app a name, switch on that it can be written to and be in spaces, choose Cloud Pub/Sub with your topic, and make it visible to yourself or to a few people.
5. `python3 packs/communication/googlechat.py setup` asks for the subscription and that file. Delete the file afterwards. Start it, and `pair owner`.

`team googlechat` in `people` makes everybody of your company a colleague. Who is from another one isn't, and neither is anybody where Google doesn't say. Other apps aren't heard.

## What gets lost, and what comes twice

Each adapter was killed before every single step of a delivery: a question in, then an answer in pieces and a file out, some 330 runs in all. In half of them on Discord the stand-in had also forgotten what it had taken before. Another test kills the adapter and the harness at random moments while answers of the service get lost. Nothing was lost, and nothing came twice. With the real ones it depends on what they keep:

| | A message to her | A message from her |
| --- | --- | --- |
| All | Counts once if it comes again within the next 1,024. It is acknowledged when it is on disk. If the service answers with errors for ten minutes while a message is looked at, it is left, and the log says so. Of a text only its pictures are left | Sent until it is taken. If nobody knows whether it was, it is looked up first |
| Discord | Discord keeps them, and they are fetched after any pause. Lost: the first private message of somebody who isn't in `people`, if it came during a pause of more than a few minutes | Once. Twice only if she may not read what was said before, and the pause was longer than Discord remembers (it says "a few minutes") |
| Slack | Slack tries again for some minutes. After that they are fetched for private conversations and the places in `people`. Lost: after a longer pause, a mention in another channel, or in a thread | Once. A file can come twice if it is killed right after the last step, before Slack shows it |
| Matrix | The server keeps them | Once: the same transaction is the same event |
| WhatsApp | Meta tries again for up to 7 days, and gives the same one more than once and in any order. It is told that it arrived when it is on disk. Lost: what came while your address was away for longer | Once, as far as Meta says what became of it. If an answer of Meta is lost, it is looked for in what Meta reports, for two minutes. If there is nothing, it is sent **once** more, and says that it may have come before. After that never again, and the channel's log says so |
| Text messages | Twilio keeps them, and three days are fetched after a pause | The same, but Twilio can be asked what it has sent. So it comes twice only if Twilio shows it later than 20 seconds after |
| Google Chat | Google keeps them for 7 days | Once: the same request is the same message |
| Signal | Signal keeps them until signal-cli has them. Then they are only in its memory, the last 1,000. Lost: what signal-cli had and didn't hand over before it ended | Once, if phones do what I believe they do: show a message with the same sender and the same moment once. **Not verified** |

## Keys

Each adapter has a broker of its own, as Telegram has. It alone puts the key into a request, and ends with the adapter. The keys are in files in `channels/NAME/` that only you can read. **Discord is the exception:** it wants the token inside the first message of a connection that the broker can't carry, so the adapter reads the file itself, as `webhook` reads its secret. It only sends it to `discord.gg` over TLS. **Google Chat is another:** its key signs, and the broker can only put in. So the adapter reads it, signs a request to `oauth2.googleapis.com`, and gives the broker the token that comes back, which is good for an hour. The app's secret of WhatsApp is read by the adapter too. It only proves who wrote, and nobody can write with it.

A test looks for the keys in every request to the model, all files of the home, the logs, what errors say, and what each process was started with, after wrong keys, errors and broken connections. They are only in their own files.

## What it costs while nobody writes

Measured with `python3 packs/communication/measure.py 120` against the stand-ins, Python 3.13, x86-64. Memory is what only that process has, and in brackets what it has in all.

| | Processes | Memory: adapter | Memory: broker | Wakeups a minute: adapter, broker |
| --- | --- | --- | --- | --- |
| Discord | 2 | 11.6 MB (22.5) | 0.1 MB (1.7) | 3, 2 |
| Slack | 2 | 11.4 MB (22.3) | 0.2 MB (1.7) | 3, 2 |
| Matrix | 2 | 11.1 MB (21.9) | 0.2 MB (1.7) | 7, 6 |
| Signal | 1, and signal-cli | 11.0 MB (21.1) | none | 6, and signal-cli's |
| WhatsApp | 2, and what your address needs | 14.2 MB (25.4) | 0.2 MB (1.8) | 1, 2 |
| Text messages, every 5 seconds | 2 | 12.8 MB (23.4) | 0.2 MB (1.8) | 27, 33 |
| Google Chat | 2 | 16.2 MB (27.4) | 0.2 MB (1.8) | 25, 63 |

The processor time was at most some 10 ms a minute. The last three were measured while other things ran on the machine. signal-cli wasn't measured. On a busy Discord server everything that is said wakes it, also what isn't for her. An installation without one of these has nothing of it.

## Take it away

`packs/communication/setup.py remove discord` takes out its folder with the keys, its accounts in `people`, what still waits to go out there, and the unit that `--service` made, after a yes. What you wrote into `people` yourself stays, but for those accounts. `discord.py remove` does the same without the unit. Then:

- End the key at the service: reset the token on Discord, uninstall the app on Slack, sign the device out on Matrix, `signal-cli unregister` for Signal, take back the token of the system user and delete the webhook at Meta, delete the API key **and give back the number** at Twilio, which costs money until then, delete the service account's key and the subscription at Google.

## Why none of the last three is a package

[A package](channels.md#one-in-a-package) can only ask, over HTTP, with a key that its broker puts in.

- **WhatsApp can't be one.** It has to be called from outside, and a package has no port.
- **Google Chat can't.** Something has to sign with the key, and a package never sees one.
- **Text messages could**, without pictures: it only asks, and the key is the same in each request. It isn't one yet, because it is built on `gateway.py` like the others here.

## What the last three cost

What the pages said on 2026-12-26, for the United States where it isn't said otherwise. Look again before you decide.

| | Once | Each month | Each message |
| --- | --- | --- | --- |
| WhatsApp | A number, and an address of your own | The address, if you rent one | The first 1,000 that are delivered each month are free. After that each costs what a "utility" message does in that country, and nothing goes out without a way to pay. Templates cost always |
| Text messages | $4.50 (another page says $4) and $15 for the registration, as a sole proprietor | $1.15 for the number, or $2.15 toll-free, and $2 for the registration | $0.0083 for each part, in and out, and $0.0035 to $0.005 for the network. A picture out $0.022 |
| Google Chat | nothing | $7 to $8.40 for each person, for the smallest Workspace | nothing. Pub/Sub has a free part that this stays far below (a guess) |

An answer of ten parts by text is some 12 cents. The limit of 100 parts is some $1.30 a day.

## Where the last three come from

None of these pages could be opened from where this was written. This is what a web search quoted from them on 2026-12-26, so read them before you rely on it. What is about requests and answers is from the descriptions at the top, which were read.

| Claim | Page |
| --- | --- |
| No general assistants, since 2026-01-15 | whatsapp.com/legal/business-solution-terms, section 4.7. Where they are allowed: developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers, and TechCrunch of 2026-03-05 |
| Each message costs since 2026-10-01, and 1,000 are free | …/whatsapp/pricing (changed 2026-09-30) and …/whatsapp/pricing/non-template-messages |
| 24 hours, error 131047, and the other errors | …/whatsapp/support/error-codes |
| The signature, and that Meta tries for 7 days and says things twice | …/whatsapp/webhooks/create-webhook-endpoint and …/whatsapp/webhooks/overview |
| What Meta reports about a message | …/whatsapp/webhooks/reference/messages/status |
| People without a number | …/whatsapp/business-scoped-user-ids |
| Prices of texts, and of the registration | twilio.com/en-us/sms/pricing/us, and help.twilio.com article 1260803965530 |
| Pub/Sub for an app behind a firewall | developers.google.com/workspace/chat/quickstart/pub-sub |
| How a service account signs in | developers.google.com/identity/protocols/oauth2/service-account |
| Teams without an address is a preview | learn.microsoft.com, "Configure delivery methods for agents" in agents-in-teams, and teams-developer-cli/app |

From memory, and to be checked first: the hosts that files come from at Meta (`lookaside.fbsbx.com`) and at Twilio (`mms.twiliocdn.com` and others), and the account at Google that publishes to your topic. If a host is wrong, she is told that a file came that couldn't be fetched, and the key goes nowhere.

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
