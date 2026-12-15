# Channels

A channel is a way to reach you other than the dashboard. Telegram is a full one: you can chat there, send files and answer cards. The others only carry things out to you: a push notification through ntfy, a webhook of your own, Discord, Slack, a notification on the desktop of the machine the assistant runs on.

Channels live under `channels` in `config.json`, by a name you choose. `kind` picks the kind, `"enabled": false` switches one off without deleting it, and the other keys belong to the kind. An edit applies without a restart.

```json
{
  "channels": {
    "phone": { "kind": "telegram", "tokenEnv": "TELEGRAM_BOT_TOKEN", "chatId": "123456789" },
    "push": { "kind": "ntfy", "topicEnv": "NTFY_TOPIC", "dashboardUrl": "https://assistant.example.net/" },
    "desk": { "kind": "desktop" }
  }
}
```

## What a channel is sent

Channels do not decide what is worth your attention. The assistant does, and a channel is only called once that is settled:

- **A message you did not just ask for** (the `notify` tool, a failed task). It has already passed the notify rules: during quiet hours only urgent ones get out, the rest wait for morning, and `limits.notifyPerDay` caps the day. What is held never reaches a channel until it is let out.
- **An answer in a chat.** Only Telegram sends these, and only when you last wrote from Telegram. The send-only kinds skip them: the answer is already on the screen you asked from.
- **A card** that needs you: an approval, a question, an idea. In quiet hours a card that did not come from a chat waits.

Secrets are never written in the settings. A token, a webhook address, a signing secret: each setting names an environment variable that holds it (`tokenEnv`, `urlEnv`, `secretEnv`). Set those variables where the assistant is started. If a named variable is missing, the channel does not start and the activity list says which one.

A send that fails is written to the activity list as one line with the channel's name and the status or error code. The line never contains an address or a token. The message itself is not lost: it is in the conversation in the dashboard.

## Telegram

```json
{
  "channels": {
    "phone": {
      "kind": "telegram",
      "tokenEnv": "TELEGRAM_BOT_TOKEN",
      "chatId": "123456789",
      "chatIds": [],
      "maxFileMB": 20,
      "typing": true
    }
  }
}
```

| Key | What it does |
|---|---|
| `tokenEnv` | The environment variable that holds the bot token from @BotFather. Needed. |
| `chatId` | The chat it talks to. Needed, unless `chatIds` is given. Unprompted messages and cards go here. |
| `chatIds` | More chats that may talk to it. An answer goes back to the chat the message came from. |
| `maxFileMB` | The largest file it fetches from a message. Default 20, which is also where Telegram's own bot service stops. |
| `typing` | `false` switches the "typing…" sign off. |

Setting it up: make a bot with @BotFather and put its token in the environment variable. Write the bot one message, then look up your chat id (for a private chat it is your own user id; @userinfobot tells you). Put it in `chatId`.

What it does:

- **Only your chats are heard.** A message or a button press from any other chat gets no answer and starts nothing. Each one is counted in the assistant's state (`telegram:ignored`), and the activity list gets one line at the 1st, 10th, 100th and so on, so a stranger cannot fill it. Use a private chat: in a group that is on the list, every member can talk to the assistant.
- **Chat.** What you write is a message to the assistant, exactly as in the dashboard. While the turn it started is running, Telegram shows "typing…".
- **Commands.** `/status`, `/help` and the rest work as in the dashboard, with no model call. The "/" menu is filled from the assistant's own command list when the channel starts. Telegram allows only lowercase letters, digits and `_` in a menu entry, so a command with another character in its name still works but is not in the menu.
- **Photos and files.** A photo, a document, an audio or video file is fetched (up to `maxFileMB`), saved in the workspace under `inbox/`, and handed to the assistant with your caption. Photos are shown to the model as pictures. A file over the limit is not fetched; the assistant is told a file came and why it was left.
- **Voice notes.** A voice note is saved as a file and the assistant is told it is a voice note, how long, and that it has not been transcribed. Nothing here turns speech into text.
- **Formatting.** The model writes Markdown. It is sent as Telegram's HTML: bold, italic, strike, code, links, quotes; tables and code blocks in fixed-width type. Everything else is escaped. If Telegram refuses the formatting, the same text is sent again as plain text.
- **Long messages** are cut at a blank line where there is one, else at a line break or the end of a sentence, into pieces under Telegram's limit of 4096 characters. A code block that is cut is closed and opened again in the next piece.
- **Cards.** An approval card shows the command or the change itself, then buttons: Approve, No, and Always allow once that is on offer. A question card has its options as buttons, or says to reply to it. An idea card has Do it, Later, No, Less like this. After a press the card says what was decided and loses its buttons. Cards are sent as plain text, so a command arrives exactly as it will run.
- **Staying connected.** It asks Telegram for news with long polling. After a failure it waits 1 second, then 2, 4, and so on up to a minute, and honours the wait Telegram asks for when it says "too many requests". The activity list gets one line when the connection breaks and one when it is back. Its place in Telegram's list of updates is saved before each update is handled, so a restart never handles one twice.

The bot token is part of every address the Bot API uses. No log line, error or activity entry from this channel repeats an address, and the token is taken out of any text Telegram sends back.

## ntfy

Push notifications to your phone through [ntfy](https://ntfy.sh), the public server or one you host.

```json
{
  "channels": {
    "push": {
      "kind": "ntfy",
      "server": "https://ntfy.sh",
      "topicEnv": "NTFY_TOPIC",
      "tokenEnv": "NTFY_TOKEN",
      "priority": { "message": 3, "urgent": 5, "error": 3, "approval": 4, "question": 4, "idea": 2 },
      "dashboardUrl": "https://assistant.example.net/",
      "cards": true,
      "messages": true
    }
  }
}
```

| Key | What it does |
|---|---|
| `server` | The ntfy server. Default `https://ntfy.sh`. |
| `topic` | The topic to publish to: letters, digits, `-` and `_`. |
| `topicEnv` | Or the environment variable that holds the topic. On the public server anyone who knows the topic can read it, so treat it as a password: make it long and random and prefer this key. |
| `tokenEnv` | The environment variable that holds an ntfy access token, for a protected topic. Optional. |
| `priority` | ntfy priorities, 1 (lowest) to 5 (highest), for each kind of thing. Name only the ones you change. The values shown are the defaults. |
| `dashboardUrl` | The address you open the dashboard at from your phone. Tapping a notification opens it, and a card gets an "Open the dashboard" button. It must not contain the key. |
| `cards` | `false` sends no cards. |
| `messages` | `false` sends no messages, cards only. |

About `urgent`: the assistant does not tell a channel how urgent a message is. But a notification that arrives during quiet hours can only be an urgent one, since everything else is held, so that case gets the `urgent` priority. An urgent message sent in the daytime is a `message` like any other.

**Cards cannot be answered from the notification.** ntfy could show an "Approve" button that calls the assistant, but the button would have to carry a credential for the assistant through the ntfy server, and anyone able to read the topic could use it to approve things. So a card only links to the dashboard, where you are signed in. The notification text itself (the command that needs a yes, the question) does pass through the ntfy server; host your own if that matters.

Text over ntfy's size limit is cut at a sentence or paragraph and ends with "…". The whole text is in the dashboard.

## webhook

One HTTP POST with a JSON body to an address of yours: a home automation hub, a script, a workflow tool.

```json
{
  "channels": {
    "home": {
      "kind": "webhook",
      "url": "http://192.168.1.10:8123/api/webhook/assistant",
      "secretEnv": "ASSISTANT_HOOK_SECRET",
      "signatureHeader": "x-assistant-signature",
      "headers": { "authorization": "Bearer ${HOME_HUB_TOKEN}" }
    }
  }
}
```

| Key | What it does |
|---|---|
| `url` | Where to POST. |
| `urlEnv` | Or the environment variable that holds the address, for one that is itself a secret. |
| `secretEnv` | The environment variable that holds a signing secret. When set, every request is signed. Optional. |
| `signatureHeader` | The header the signature goes in. Default `x-assistant-signature`. |
| `headers` | Extra headers. A value may name an environment variable as `${NAME}`. |
| `cards`, `messages`, `dashboardUrl` | As for ntfy. |

The body:

```json
{
  "channel": "home",
  "kind": "message",
  "title": "Nyx",
  "text": "The backup finished.",
  "at": "2026-12-15T09:00:00.000Z",
  "link": "https://assistant.example.net/",
  "message": { "id": 412, "role": "assistant", "event": 97 }
}
```

`kind` is `message`, `urgent`, `error`, `approval`, `question` or `idea`. For the last three there is a `card` object in place of `message`, with everything the dashboard shows on the card. `link` is there when `dashboardUrl` is set.

The signature is `sha256=` followed by the HMAC-SHA256 of the exact body bytes, in hex, keyed with the secret. To check it on the receiving side:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'
const expected = 'sha256=' + createHmac('sha256', process.env.ASSISTANT_HOOK_SECRET).update(rawBody).digest('hex')
const ok = expected.length === header.length && timingSafeEqual(Buffer.from(expected), Buffer.from(header))
```

`at` is inside the signed body, so a receiver can also refuse a request that is too old.

The other direction already exists: `POST /hook/<name>` on the assistant, with the dashboard key as a bearer token, hands it an outside event. Its text is treated as outside content.

## discord

Posts to a Discord channel through a webhook address (Channel settings, Integrations, Webhooks, Copy Webhook URL).

```json
{ "channels": { "chat": { "kind": "discord", "urlEnv": "DISCORD_WEBHOOK_URL", "username": "Nyx" } } }
```

| Key | What it does |
|---|---|
| `urlEnv` | The environment variable that holds the webhook address. Needed. The address is the password, so it is never written in the settings. |
| `username` | The name the posts appear under. Default: the webhook's own name. |
| `cards`, `messages`, `dashboardUrl` | As for ntfy. |

Discord reads the model's Markdown as it is. A post holds at most 2000 characters, so a long text is sent as up to five posts, cut at paragraphs; past that the last post says the rest is in the dashboard. Nothing the text says can ping anyone: mentions such as `@everyone` are switched off for every post.

## slack

Posts to a Slack channel through an incoming-webhook address (make a Slack app, switch on Incoming Webhooks, add one to a channel).

```json
{ "channels": { "work": { "kind": "slack", "urlEnv": "SLACK_WEBHOOK_URL" } } }
```

| Key | What it does |
|---|---|
| `urlEnv` | The environment variable that holds the webhook address. Needed. |
| `cards`, `messages`, `dashboardUrl` | As for ntfy. |

The model's Markdown is rewritten the way Slack writes it (`*bold*`, `_italic_`, `~strike~`, `<address|text>`), and Slack's special characters are escaped, so text cannot produce `<!channel>`. A long text is sent as up to five posts.

## desktop

A notification on the desktop of the machine the assistant runs on.

```json
{ "channels": { "desk": { "kind": "desktop" } } }
```

It has no settings of its own beyond `cards` and `messages`. On Linux it runs `notify-send` (part of `libnotify`; a notification service must be running in your session). On macOS it runs `osascript`. On anything else, or when the program is not installed, the channel stays quiet and says so once in the activity list.

The title and text are handed to the program as arguments, never built into a command or a script, so nothing in a message can run. The text is cut to about 400 characters.

If the assistant runs as a background service, it may have no desktop session to notify. Then `notify-send` fails each time and the activity list says so; use ntfy instead.

## Writing a new kind

A channel kind is a function that takes the channel's settings and its name and returns an object with any of `start`, `stop`, `message` and `card`. Put it in a file in your home's `extensions/` folder. The file's default export is called with the registry when the assistant starts:

```ts
// ~/.assistant/extensions/pushover.ts
export default ({ registerChannelKind }) => {
  registerChannelKind('pushover', (settings, name) => {
    const token = process.env[String(settings.tokenEnv)]
    const user = process.env[String(settings.userEnv)]
    if (!token || !user) throw Error('a pushover channel needs "tokenEnv" and "userEnv", and both variables set')
    let assistant
    const send = async (title, message) => {
      let response
      try {
        response = await fetch('https://api.pushover.net/1/messages.json', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token, user, title, message: message.slice(0, 1000) }),
        })
      } catch {
        throw Error('Pushover could not be reached.') // never repeat what fetch says: it may hold the address or a token
      }
      if (!response.ok) throw Error(`Pushover answered HTTP ${response.status}.`)
    }
    return {
      name,
      start(a) {
        assistant = a
      },
      // push is true when you did not just ask for this message. A send-only channel wants only those.
      async message(row, push) {
        if (push && row.role !== 'user') await send(assistant.config.name, row.text)
      },
      async card(card) {
        const text = card.type === 'approval' ? card.summary : card.type === 'question' ? card.question : card.title
        await send(`${assistant.config.name} needs you`, text)
      },
    }
  })
}
```

Then `"channels": { "po": { "kind": "pushover", "tokenEnv": "PUSHOVER_TOKEN", "userEnv": "PUSHOVER_USER" } }`.

What to keep to:

- **Do nothing on your own.** `message` and `card` are called when the assistant has decided something goes out. A channel that sends at other moments goes around the notify rules.
- **Throw on failure, with a safe text.** What you throw is written to the activity list under the channel's name. Keep addresses, tokens and whatever `fetch` reported out of it.
- **Take secrets from the environment**, by a variable the settings name.
- **A channel that takes messages in** calls `assistant.receive(text, name, files)` for a message from you, and `assistant.decide`, `assistant.answer` and `assistant.judge` for cards. It must check who is writing before any of those. `src/telegram.ts` is the example.

Inside this repository there is a shortcut for send-only kinds. `outlet(name, settings, send)` in `src/parts/channels.ts` handles `cards`, `messages`, `dashboardUrl`, the wording of cards and the choice of what goes out; you write only `send(notice)`, which gets `{ kind, title, text, link, at, message?, card? }`. The five kinds above are each that and little more. A new one is a file in `src/parts/` that imports `outlet` and calls `registerChannelKind`.

## Limits, stated plainly

- **None of these were run against the live services here.** Telegram, ntfy, Discord and Slack are tested against stand-ins that record the calls; the request shapes follow each service's documentation. The desktop kind is tested with a stand-in for the program, on Linux and macOS argument lists; `osascript` was not run. Expect to fix a detail on first contact.
- **Urgency does not reach channels**, except by the quiet-hours rule described under ntfy.
- **Send-only kinds cannot answer cards.** They tell you something is waiting. You answer in the dashboard or in Telegram.
- **Telegram albums** (several photos sent at once) arrive as separate messages, one per photo.
- **No retry queue.** A send that fails is reported and not tried again, apart from one wait when Telegram says "too many requests".
- **Telegram's webhook mode is not used**, only long polling, so the assistant needs no public address.
