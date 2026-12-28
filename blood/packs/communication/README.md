# Messengers

Your agent on Discord, Slack, Matrix, Signal, WhatsApp, by text message or on Google Chat: in private, in groups where it is mentioned, with a yes or a no from your phone, and files both ways. Telegram isn't here. It comes with the harness: `harness phone`.

**None of these was ever tried with the real service.** Each was built from what the service publishes, and tried with a pretend one through the real harness. Expect something small to be wrong the first time. [docs/messengers.md](../../docs/messengers.md) has everything about each: how to get its key, what it can't do, what it costs, and where the facts come from. This page is the way in and out.

## Put one in

You need Python 3.11 or newer and a harness that is set up. Nothing else is installed.

```sh
packs/communication/setup.py list                    # which there are, and which of them you have
packs/communication/setup.py add discord ada         # asks for the key, tries it, and says what comes next
python3 packs/communication/discord.py                       # carries messages until you stop it
python3 packs/communication/discord.py pair owner            # in another terminal: a number. Send it to the bot in private
```

With `--service` after `ada`, systemd starts it with the machine and again when it broke. That was tried with a pretend `systemctl` only.

| | Before you begin |
| --- | --- |
| `discord` | a bot of your own, and its token |
| `slack` | an app from [the manifest](../../docs/messengers.md#slack), and its two tokens |
| `matrix` | an account for it. No encryption, so best on a server of your own |
| `signal` | a phone number of its own, and signal-cli with Java |
| `whatsapp` | a number of its own and an address that Meta can reach. **Meta forbids general assistants** |
| `sms` | a number at Twilio, which costs money each month and for each message |
| `googlechat` | a Google Workspace, and somebody who may switch on an app there |

To let somebody else in, or a group: `python3 packs/communication/discord.py pair Bo`, or `pair --place Garden`. In a group it hears only what is for it, and what needs your yes comes to you in private. [Who is who](../../docs/channels.md#who-is-who).

## Take it out

```sh
packs/communication/setup.py remove discord
```

After a yes, this takes out its keys and its folder, its accounts in the file `people`, what still waited to go out there, and what `--service` made. Your harness is then what it was before, to the byte, and what you wrote into `people` yourself stays. What was said there stays in what your agent remembers. **The key still works at the service until you end it there**: [how, for each](../../docs/messengers.md#take-it-away).

## What it costs

- **Nothing for whoever doesn't have one:** no process, no words in a request, nothing that wakes up.
- One Python process for each, with 11 to 16 MB of its own, and a small broker that alone knows the key. While nobody writes they wake up 5 to 90 times a minute together. [Measured for each](../../docs/messengers.md#what-it-costs-while-nobody-writes).
- A message is one turn of your agent, as in the terminal. What is said in a group and isn't for it costs no model.
- WhatsApp and Twilio take money for messages, and both have a limit for each day in `settings`.

## When something breaks

- **It is killed, or the machine is off:** it goes on where it was. What the agent wants to say waits for it. What people wrote meanwhile is fetched, as far as the service keeps it. [What gets lost, and what comes twice](../../docs/messengers.md#what-gets-lost-and-what-comes-twice).
- **The service is away or says to slow down:** it waits, at most five minutes, and tries again. A message that the service will never take is left, its log says so, and the next one goes out.
- **The key is wrong or was withdrawn:** its log says so, and it tries once a minute. Run `setup` again to put in another.
- **It broke:** your harness goes on without it. Start it again.
- `packs/communication/setup.py list` says which run. `harness log ada` has what was said.

## Try it without an account

Each has a stand-in on this machine, as strict as the service's documentation. A test starts the real harness with a pretend model, the channel and its stand-in, and costs nothing:

```sh
export HARNESS_BIN=$PWD/bin
ONLY=discord python3 packs/communication/test.py group            # two who are known and a stranger in a group
ONLY=matrix python3 packs/communication/test.py put in            # in, a conversation, and out again
python3 packs/communication/test.py                               # all of them. It takes long
```

`controls.py` breaks one place at a time and looks whether a test fails.

## Another one

Everything they have in common is in `gateway.py`, so the one for Signal is 82 lines. [How to write the next one](../../docs/messengers.md#the-next-one).
