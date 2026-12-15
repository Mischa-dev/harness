# Phone and voice

The dashboard can live on your phone like an app, tell you things with real notifications, and talk with you by voice. All three use what your browser already has: no app store, no account at a notification service, no speech service to pay for, and no key.

- **Install it**: the dashboard becomes an app with its own icon and window, and opens without a connection for what it already showed.
- **Notifications**: Web Push to every device where you turned them on, with buttons to answer a card (Approve, Do it) from the notification.
- **Voice chat**: hold to talk, or hands-free, in the Chat view. The answer is read aloud, short and written to be heard, and you can talk over it.

What you need: the dashboard on **https**, or opened on the machine the assistant runs on. Browsers allow service workers, installing and notifications only there. On a phone that means a tunnel or a reverse proxy with a certificate in front of the assistant (Caddy, nginx, or a private network that hands out https addresses, such as Tailscale Serve); plain `http://192.168.x.x` does not work for any of the three. The assistant listens on `127.0.0.1` by default and refuses a dashboard request that arrives under another name, so for this set `host` in `config.json` to the address the proxy or the private network reaches it on (for example the machine's Tailscale address, or `"0.0.0.0"` behind a proxy with TLS), the way [hooks.md](hooks.md) describes. The key is still needed for every page.

## Installing it as an app

Open the dashboard on the phone or computer, with the link that has the key in it. Then:

- **Chrome, Edge (Android, Windows, Mac, Linux)**: Now shows "Install it as an app". Press Install. The browser's own menu has the same thing ("Install app", "Add to Home screen").
- **iPhone and iPad (Safari)**: tap Share, then Add to Home Screen. Now says so too.
- **Firefox on a computer** cannot install sites as apps; the page works in a tab as before.

The app opens on Now. Holding its icon offers three shortcuts: **Talk** (voice chat at once), **Chat** and **Now**.

**Without a connection** the app opens the page as it was last loaded and says "Reconnecting" at the top until the assistant can be reached. Nothing is kept of the answers themselves: the API is never stored on the device, only the page and its files. Online, the page always comes fresh from the assistant, so it is never older than the server.

**An iPhone keeps an app's cookies apart from Safari's**, so the installed app opens signed out the first time. It shows a field for the link: copy the link with the key (the one printed when the assistant started; `assistant open` prints it again), paste it there, and press Open. That is needed once.

What is served for this, each behind the key like every other address:

| Address | What it is |
|---|---|
| `/manifest.webmanifest` | The app's name (the assistant's own), colours, icons and shortcuts. Fetched with the key's cookie (`crossorigin="use-credentials"` in `index.html`). |
| `/sw.js` | The service worker (`src/pocket/sw.js`): the offline copy and notifications. Served from the top of the site so it covers every view. |
| `/icons/icon-192.png`, `icon-512.png`, `maskable-512.png`, `apple-touch-icon.png`, `badge-96.png` | The icon, drawn from `src/web/icon.svg` when first asked for (`src/pocket/icons.ts`). Change the SVG and the PNGs follow at the next start. |

## Notifications

On the device that should get them: press **Turn on notifications** (on Now, or under Chat, Talk, the settings button, "Notifications on this device"). The browser asks for permission once. That is all: the first device that turns them on also adds a channel called `webpush` to `config.json`, and it starts within a few seconds.

On an iPhone, notifications work only from the installed app (iOS 16.4 or later): install it first, open it from the home screen, then turn them on there.

The same panel lists every device that gets notifications, with how the last one went. **Send a test** sends one to this device at once, whatever the hour. **Remove** stops a device. A device whose push service says it is gone (the browser dropped it, or its data was cleared) is removed by itself, and the activity list says so.

### What a notification is, and is not

- It is a channel like ntfy or Telegram, so it follows the same rules: during **quiet hours** only urgent messages come through, the rest wait for the end of quiet time; **`limits.notifyPerDay`** caps the day; a channel's `gets` and `only` pick what it is sent. Answers to what you asked in the chat are not sent: you are already looking.
- What travels through the push service (Google's for Chrome and Android, Mozilla's for Firefox, Apple's for Safari) is **encrypted for your device alone** (RFC 8291), and holds only a short title ("Nyx has a question") and an id. When the notification arrives, the phone asks the dashboard for the text with your key. So the push service never sees what it is about. When the dashboard cannot be reached right then (no connection to it from where the phone is), the notification shows the title and "Open to read it."
- **Tapping it** opens the dashboard at the right place: a message opens Chat, a card opens Now.
- **Buttons**: an approval gets Approve and No, an idea gets Do it and Later, a question with one or two options gets those, a card from a part gets its first two buttons. Where the browser shows buttons on notifications (Chrome on Android and computers; not iPhones), pressing one answers the card from there and a second notification says what happened. An approval that came after reading someone else's text gets no buttons: open it and read it first.

### Settings

The channel lives in `config.json` like any other. Everything but `kind` is optional:

```json
{
  "channels": {
    "webpush": {
      "kind": "webpush",
      "subject": "mailto:sam@example.net",
      "ttlHours": 24,
      "urgency": { "idea": "very-low", "message": "low" },
      "actions": true,
      "devices": ["k3J9xQp2LmZa"],
      "only": ["urgent", "approval", "question", "card"],
      "gets": ["unprompted", "urgent", "card"]
    }
  }
}
```

| Key | What it does |
|---|---|
| `subject` | How a push service can reach whoever runs this assistant: `mailto:you@example.net` or an https address. Apple's service refuses pushes without a real one, so set it if you use an iPhone. Default: `dashboardUrl` when that is https, otherwise a placeholder (`mailto:assistant@localhost`) that Google's and Mozilla's services accept. |
| `ttlHours` | How long a push service keeps a notification for a device that is off. 0 to 672. Default 24. |
| `urgency` | Per kind of thing (`message`, `urgent`, `error`, `approval`, `question`, `idea`, `card`), how hard a phone should try to deliver it at once: `very-low`, `low`, `normal`, `high`. Defaults: `high` for urgent, approvals and questions, `low` for ideas, `normal` for the rest. A phone saving battery may hold `low` ones back. |
| `actions` | `false`: no buttons on notifications; every answer is given on the dashboard. Default `true`. |
| `devices` | Only these devices (their ids are in `GET /api/webpush`). Default: every device. Two webpush channels each with their own devices and `only` can send different things to the phone and the laptop. |
| `only`, `messages`, `cards`, `dashboardUrl`, `gets` | The same as on every channel: see [channels.md](channels.md). |

Wording: the sentences a notification and its buttons use are registered as `webpush.*` (`webpush.open`, `webpush.approve`, `webpush.decline`, `webpush.do`, `webpush.later`, `webpush.test-title`, `webpush.test-text`, `webpush.gone`, `webpush.used`), and those of the app as `pocket.*`. A `words.json` changes any of them ([words.md](words.md)).

### Keys

The first time it is needed, the assistant makes a key pair (VAPID, RFC 8292) and keeps it in `private/webpush-vapid.json` in its home, readable by your account only. Its own tools cannot read that folder. The key never goes into `config.json`, a log or the conversation. If the file is lost, a new pair is made, and every device has to turn notifications on again (the old subscriptions belong to the old key). Moving a home to another machine with its `private/` folder keeps them working.

Subscriptions (a push address and two keys per device) are kept in the assistant's database. A push address works like a password for notifications to that browser, so it is never written to a log or an error: failures name the device and the HTTP status only.

### Routes

`GET /api/webpush` (the public key, the channels, the devices), `POST /api/webpush/devices` (a browser's subscription and a label), `DELETE /api/webpush/devices/:id`, `POST /api/webpush/test` (optionally `{ "device": id }`), `GET /api/webpush/notices/:id` (what a notification is about, for the worker), `POST /api/webpush/notices/:id/act` (`{ "action": "approve" }`: a button on a notification; only the buttons that notification had).

## Voice chat

In **Chat**, the sound-wave button next to the microphone opens voice chat above the message box (or the app's **Talk** shortcut, or `#/chat/talk`).

- **Hold to talk**: hold the big button while you speak, let go to send. On a keyboard, hold Space. A screen reader's tap starts listening, and the next one sends.
- **Hands-free**: one tap starts a conversation. It listens, sends when you pause, reads the answer, and listens again, until you tap again, close it, or say nothing for a while (half a minute to a minute).
- **Cutting in (barge-in)**: while it reads an answer, press the button (hold to talk) or just start talking (hands-free) and it stops at once and listens. In hands-free it keeps listening while it speaks; what it hears of its own answer coming back through the speaker is recognised and ignored. "Stop", "wait", "enough" and "never mind" always cut in.
- What you said appears in the chat as your message, marked "from voice", and the answer appears as text too. Leaving the page or switching to another app ends voice chat, so the microphone is never left on unseen.

**Answers meant to be heard.** What you say arrives on the channel `voice`, and the assistant is told that it is talking with you by voice: short sentences, the answer first, no lists, tables, links, code or file paths (it says that those are in the chat instead). This is the style of the `voice` channel: `length` `brief`, `format` `spoken`, `emoji` `never`. Change it like any channel's style, for example longer answers by voice:

```json
{ "settings": { "style": { "channels": { "voice": { "length": "normal" } } } } }
```

What you set lies over the built-in one, one setting at a time. The words are the blocks `## channel: voice` and `## format: spoken` in `prompts/style.md`; your own copy of that file changes them ([style.md](style.md)). Even so, what is read aloud leaves out code blocks and tables (it says they are in the chat), reads links by their names, and takes Markdown out.

**Settings** (the settings button in the voice chat bar): the language you speak and it reads in, the voice (those this device has for that language), the speed, and whether answers are read aloud at all. Off, answers are shown and not spoken. These belong to the browser on that device, not to the assistant, because voices differ per device; they are kept in the browser's storage.

### Which browsers

| Browser | Speech to text | Reading aloud |
|---|---|---|
| Chrome, Edge (computer and Android) | yes | yes |
| Safari (Mac, iPhone, iPad) | yes | yes |
| Firefox | **no** | yes |

Where the browser cannot turn speech into text (Firefox), the voice chat bar says so and offers a **voice note** instead: recorded in the page and sent with your next message, and turned into text by the assistant when voice notes are set up ([voice.md](voice.md)).

**Privacy**: speech to text is done by your browser, and browsers may send the sound to their maker's servers to do it (Chrome does; Safari may, depending on the device and language). The assistant receives only the words. If that is not acceptable, use voice notes with a transcriber on your own machine ([voice.md](voice.md)): then the sound never leaves it.

## Changing or replacing it

- **The app**: `src/parts/pocket.ts` (manifest, icons, the worker's address, the voice route), `src/pocket/sw.js` (what is kept offline: `SHELL`; bump `VERSION` when the way things are kept changes), `src/pocket/icons.ts` (draws rectangles and circles of `icon.svg`; an icon with paths falls back to the SVG alone, which most browsers take).
- **Notifications**: `src/parts/webpush.ts` (the channel kind and routes), `src/webpush/crypto.ts` (the encryption and the token, checked against the RFC's own example in `test/webpush.test.ts`), `src/webpush/store.ts` (devices and notices). To push somewhere else, write a channel kind (see [extending.md](extending.md)); this one is an `outlet()` like ntfy.
- **Voice chat**: `src/web/voice-controller.js` is the logic (states, barge-in, what is read aloud) with no browser in it; `src/web/voice-chat.js` connects it to the browser and draws it; `src/web/pocket.js` is installing and notifications on the page. To use another speech service, replace `makeEar()` or `makeVoice()` in `voice-chat.js`: the controller only needs `start`, `stop` and `abort`, and `speak` and `cancel`.
- **The voice style**: another part can give a channel of its own a style the same way: `registerChannelStyle('car', { length: 'brief' })` from `src/parts/style.ts`.

## Limits, said plainly

- Nothing here has run on a real phone or against a real push service in this repository's tests: the encryption is checked against RFC 8291's example, the token against the public key, and sending against a stand-in push service. Browsers and push services differ in small ways (Apple's is the strictest about `subject`).
- https is required for all of it, except on the machine the assistant runs on.
- A notification's text is fetched from the dashboard when it arrives, so a phone that cannot reach the dashboard at that moment shows only the title. That is the price of the push service never seeing the text.
- Hands-free echo detection compares words, so a speaker loud enough to drown you out can still confuse it; headphones avoid that, and hold to talk never has the problem.
- Chrome's speech recognition stops after a few seconds of silence; hands-free starts it again, and gives up after about half a minute with nothing said.
- The offline copy is of the page only. Without a connection it shows "Reconnecting" and what it last drew; it cannot send or fetch anything until it is back.
