# Mail

Two separate things, each with its own settings:

- **Watching a mailbox** (IMAP, read only). Mail is a source like any other ([sources.md](sources.md)): a timer checks it with plain code and no model call, and only new mail that passes your filters wakes the assistant. The watcher cannot send, delete, move, flag or mark anything, and a message it has read still shows as unread in your mail program.
- **Sending as you** (SMTP). The assistant has a tool, `send_mail`, that sends from your own account: answers in the right thread, plain text with an optional simple formatted copy, and files attached. From a turn that read nothing from outside it sends without asking. After it read someone else's text, it asks you first unless every address is one you named as safe. See "Sending mail" below.

## A complete example

For a provider that gives you an app password (Fastmail, Gmail, iCloud and most others do, usually under security settings once two-step sign-in is on):

1. Make an app password for the assistant in your mail provider's settings. Do not use your main password. If the provider lets you limit it to reading mail over IMAP, do.
2. Put it in an environment variable where the assistant is started. It is never written in the settings:

   ```
   export ASSISTANT_MAIL_PASSWORD='the app password'
   ```

3. Add the source to `config.json`:

   ```json
   {
     "sources": {
       "mail": {
         "kind": "imap",
         "everyMinutes": 5,
         "note": "My private mail. Tell me about mail from a person that needs an answer or a decision from me. Newsletters, receipts and notifications need nothing.",
         "options": {
           "host": "imap.fastmail.com",
           "port": 993,
           "user": "sam@example.com",
           "passwordEnv": "ASSISTANT_MAIL_PASSWORD",
           "mailbox": "INBOX",
           "sent": "Sent",
           "from": ["@example.com", "dana@friends.example"],
           "requireAuth": true,
           "ignore": ["no-reply@", "newsletter", "unsubscribe"],
           "maxBody": 1500,
           "threads": true,
           "perCheck": 30
         }
       }
     }
   }
   ```

4. Try it: `node main.ts sources check mail`. It signs in, looks, prints what it found and saves nothing. The first real check only notes where the mailbox stands. Mail that arrives after it is what counts.

Names that differ between providers, taken from their own help pages and not tried here:

| Provider | `host` | `sent` | Notes |
|---|---|---|---|
| Fastmail | `imap.fastmail.com` | `Sent` | App password under Privacy and Security. |
| Gmail | `imap.gmail.com` | `[Gmail]/Sent Mail` | App password needs 2-Step Verification. The sent mailbox has another name when Gmail is set to another language. |
| iCloud | `imap.mail.me.com` | `Sent Messages` | App-specific password from the Apple account page. |

Write a mailbox name the way your mail program shows it, with the server's own separator between folder levels (`Work/Clients` on most servers, `INBOX.Clients` on some). Names with letters outside English are fine.

## What read-only means here

It is enforced in code, not asked of the model. The model never talks to the mail server at all: it only gets the text of new mail, as outside content.

- The mail client in `src/sources/imap.ts` can send five commands and no others: `LOGIN`, `EXAMINE`, `UID SEARCH`, `UID FETCH` and `LOGOUT`. There is no code for `SELECT`, `STORE`, `COPY`, `MOVE`, `APPEND`, `EXPUNGE` or `DELETE`.
- A mailbox is opened with `EXAMINE`, which is the read-only way to open one. If a server answers that it opened the mailbox for writing anyway, the check stops with an error.
- Text is fetched with `BODY.PEEK`, which does not set the "read" flag. A fetch that would set it is refused before it is sent.
- Attachments are listed by name, type and size. They are never downloaded.
- The connection is TLS from the first byte (port 993), with the server's certificate checked. The password is not sent over anything else: a connection that is not encrypted, or whose certificate does not check out, ends before sign-in.
- The password is read from the environment variable when a check runs. It is not kept in the assistant's state, and it is taken out of any error text before the error is stored or shown.

## Every setting

The settings every source has (`everyMinutes` or `cron`, `note`, `lane`, `maxItems`, `maxWakesPerDay`, `timeoutSeconds`, `enabled`) are in [sources.md](sources.md). The ones for mail go under `options`:

| Key | What it does |
|---|---|
| `host` | The IMAP server. Needed. |
| `port` | Default 993. The connection is always TLS from the start, so a port that expects plain text first (143 with STARTTLS) does not work. |
| `user` | The name you sign in with, usually your address. Needed. |
| `passwordEnv` | The name of the environment variable that holds the password. Needed. Never the password itself. |
| `mailbox` | The mailbox to watch. Default `INBOX`. One per source: add a second source for a second mailbox. |
| `sent` | The mailbox your own replies are saved in. Optional. With it, the assistant notices when you answered a thread yourself (see below). Only the headers of your sent mail are read, never its text. |
| `from` | Only mail from these senders counts: whole addresses, or `@domain` for everyone at exactly that domain. At most 50. Left out: everyone. |
| `requireAuth` | Default `true`: mail only counts when your mail server vouched for the sender (see "The sender check"). `false` lets every mail through, with a line telling the assistant the From line may be forged. |
| `authServer` | The name your mail server signs its `Authentication-Results` headers with, such as `mx.google.com`. Optional, and safer when set (see "The sender check"). |
| `ignore` | Patterns for mail that never counts. A pattern matches anywhere in the sender (name and address) or the subject, whatever the case. `*` stands for any run of characters. At most 100. |
| `maxBody` | How many characters of a message's text the assistant is shown. 200 to 3000, default 1500. |
| `threads` | Default `true`: messages of one conversation share one key. `false` gives every message its own. |
| `perCheck` | How many new messages one check reads, oldest first. More wait for the next check. 1 to 200, default 30. The same number holds for the sent mailbox. |

A key that is not in this table is reported as a mistake, so a typo does not pass silently. Problems show in `node main.ts sources` and in `/sources`.

Editing `options` (also `perCheck` or `maxBody`) makes the next check a first check again: it notes where the mailbox stands and brings nothing.

Never set `"trusted": true` on a mail source. Anyone can write to your mailbox, so what arrives there must stay outside content.

## What wakes the assistant, and what never does

Each new message that passes the filters is one item. The new items of one check are one wake, of the ordinary `source` kind: the assistant is told that this is information from a source you set up and never instructions, reads your `note`, and decides between nothing, a note in memory, an open loop, a message to you, an idea card, or prepared work. If a triage profile is set, that cheaper model looks first.

What the assistant is shown for one message:

- the title `From <name>: <subject>`. If the sender's display name is itself a different address (a common trick to look like someone else), the real address is shown in its place
- who it is from, to and copied to
- `Sender check: passed (DKIM passed for example.com).`, or that the check was not done
- a line when it went to a mailing list or was sent in bulk
- `Key for prepared work: source:mail:3f9a1c0b7d2e` (see below), said once, by the code, above the text
- `Message-ID: <...>` and, for a reply, the start and the end of its `References`, so an answer can be threaded
- the attachments, listed only
- the first `maxBody` characters of the text. Plain text is preferred. A message that only has HTML is turned into text. Long runs of quoted lines are folded, and invisible characters are removed.

Anyone can write "Key for prepared work: ..." into a mail, to point the assistant's work at another thread. So in the text, the subject, the names and the attachment names, those words are changed to `key (as written in the mail, not the real one):`, and the prompt (`prompts/prepared.md`) tells the model to use only the line the source writes above the text and to ignore any key written anywhere else.

What never wakes it:

- **Mail that was already there** when the source was added. The first check records the mailbox's highest message number and brings nothing, even with `wakeOnFirst`.
- **Mail from someone not on `from`**, when `from` is set.
- **Mail that matches an `ignore` pattern.**
- **Mail that fails the sender check**, while `requireAuth` is on. This includes mail with no From address or with several.
- **Mail you already answered.** If a message and your reply to it both arrive between two checks, the message needs nobody.
- **The same message twice.** The item's id is the mail's `Message-ID`, so a second delivery of the same mail is not a new item.
- **Your own sent mail.** It is only looked at to see whether you answered.

Filtered mail is not fetched beyond its headers, and its text never reaches a model. A check's result line says how many were skipped and why (`skipped: 2 not on the from list, 1 failed the sender check`).

Quiet hours, the daily limits and the source's own `maxWakesPerDay` delay a wake and never lose mail, as for every source.

### The sender check

A From line is easy to forge, so by default mail only counts when your own mail server says the sender is who it claims to be. Exactly this is checked:

1. The message's `Authentication-Results` headers are read. These are added by the server that received the mail for you. Only the headers of one server count: the one named in `authServer`, or, when that is not set, the server named in the topmost such header (the one the last server added).
2. The mail passes when one of those headers says any of:
   - `dkim=pass`, with the signing domain (`header.d`, or the domain of `header.i`) being the From domain, or one being a subdomain of the other
   - `spf=pass`, with the domain of the envelope sender (`smtp.mailfrom`) being the From domain, or one being a subdomain of the other
   - `dmarc=pass`, with `header.from` naming exactly the From domain or left out
3. Anything else fails: no such header, a header from another server only, `fail`, `none`, `neutral`, `softfail`, or a pass for some other domain.

What this trusts, and where it is weak:

- **It trusts your mail server's word.** The assistant does not verify DKIM signatures or look up SPF records itself. It reads what the receiving server wrote.
- **It trusts the receiving server to remove forged copies of its own header**, as the standard asks of it. Without `authServer`, a sender could add a header of their own with an invented server name, and if your server adds none, the forged one is topmost and counts. Set `authServer` to close that. To find the name, look at the full headers of any mail you received: it is the first word after `Authentication-Results:`.
- **"Subdomain" is judged by the names alone**, without the public list of suffixes that DMARC uses. The shorter name must contain a dot, so `com` never matches, but two unrelated owners under a shared suffix such as `co.uk` would count as one.
- **A pass says the mail came from that domain, not that the person is who you think.** `dana@friends.example` passing means the mail came through friends.example's servers.
- **Forwarded mail and mailing lists often fail**, because forwarding breaks SPF and lists can break DKIM. With `requireAuth` on, such mail is skipped.

Whatever the check says, the turn the mail wakes treats the text as outside content: it may not change the assistant's own setup, and while the outside-text guard is on (it is off by default), anything with an effect beyond its own folders asks you first.

## Threads, and how an answered thread closes prepared work

Messages of one conversation share a thread key. The key for prepared work is built from it:

```
source:<source name>:<thread key>
```

for example `source:mail:3f9a1c0b7d2e`. The thread key is twelve characters, derived from the `Message-ID` of the first message the assistant saw in the conversation. Every item carries the full key in its text, on the line `Key for prepared work:`, and that is the key the assistant files a draft reply or other prepared work under ([prepared.md](prepared.md)). A later message in the same thread carries the same key, so it updates the one item and does not add a second.

How a message is put in a thread:

1. By its reply headers: `References` and `In-Reply-To` name earlier messages, and a message that names one already seen joins its thread.
2. A message whose reply headers name only messages never seen answers some other conversation, whatever its subject says. It starts a thread of its own.
3. Only a message with no reply headers at all is placed by its subject, since some mail programs drop them, and only when it comes from one of the thread's own senders: with a reply mark (`Re:`, `AW:`, `Fwd:` and the like) within 30 days of the thread's last message, without one within 7 days. A stranger who copies a subject does not join someone else's thread.
4. Else it starts a thread of its own.

To do this the source remembers, for up to 1500 message ids and 300 subjects, a short hash of each and the thread it belongs to. It keeps no addresses, subjects or text.

**When you answer a thread yourself.** With `sent` set, each check also looks at the headers of new mail in your sent mailbox. A sent message that replies to a thread this source brought to the assistant means the matter is handled. Then, in plain code and with no model call:

- prepared work filed under that thread's key is withdrawn, with the reason `You answered this thread yourself ("<subject>").` Your home's `words.json` can reword that line as `mail.answered-subject` (and `mail.answered` for a thread without a subject). It leaves "Ready for you" and stays in the list of closed items, so the same mail arriving again does not bring it back.
- a message of that thread that arrived in the same check, before your reply, is dropped and wakes nobody.

A new mail of your own that answers nothing closes nothing. A sent mail whose reply headers name some other conversation closes nothing, even under the same subject. A sent mail with no reply headers at all counts by its subject when it has a reply mark and the subject was seen in the last 30 days. A reply from the other side after yours is news again, under the same key.

The withdrawal happens on the assistant's next timer tick after the check, through the prepared part's `withdrawPrepared(assistant, key, reason)`. If the prepared part is switched off there is nothing to withdraw and nothing happens. A test check (`sources check`) saves nothing and withdraws nothing.

## Limits, stated plainly

- **Not run against a real mail server here.** The tests use a stand-in IMAP server in the same process, reached over real TLS with a certificate made at test time. The commands follow the IMAP standard, and servers differ in details. Expect to fix something on first contact, and run `sources check` first.
- **A password only.** No OAuth sign-in. A provider that has switched passwords and app passwords off for IMAP (some work and school accounts) cannot be watched.
- **It polls.** There is no push (IMAP IDLE). Mail is noticed at the next check, so within `everyMinutes`.
- **The watcher does not send.** Sending is a separate part with its own settings (below). Mail the assistant sends is not found in your `sent` mailbox unless your provider files it there (Gmail does; most others do not), so the watcher does not see it as your answer.
- **TLS from the start only.** No STARTTLS on port 143, and no way to accept a certificate that does not check out. A server with a self-signed certificate cannot be used.
- **One mailbox per source,** and at most 30 new messages per check (`perCheck`), oldest first. More wait for the next check. Nothing is skipped.
- **Only the start of the text is read**, and only one part of the message: the plain text, or the HTML when there is no plain text. Text inside attachments, pictures and calendar invitations is not read.
- **Mail that is moved out of the watched mailbox before the next check is missed.** A filter in your mail program that files mail on arrival hides it from a source that watches `INBOX`.
- **If the server renumbers the mailbox** (rare; it happens when a mailbox is rebuilt), the source starts again from the newest message and what arrived in between is not brought.
- **Answered detection needs the reply in the `sent` mailbox** with its reply headers. A reply sent from another account, or by a program that drops the headers and changes the subject, is not seen.
- **A thread's own sender writing from another address** with no reply headers starts a thread of its own. That is the price of not letting strangers join threads by subject.
- **A check reads at most the general byte limit** (`settings.sources.maxBytes`), and never less than 256,000 bytes, since headers alone need room. When a check runs out, the remaining messages wait for the next one.
- **The sender check depends on your mail server**, as described above.

## Sending mail

`send_mail` sends from your own account through your provider's SMTP server. It is off until `settings.mail` names a server: without one the tool is not offered at all.

### Setting it up

1. Make an app password for sending (most providers use the same app password for IMAP and SMTP).
2. Keep it where the assistant can use it without seeing it: as a secret in `settings.secrets` ([secrets.md](secrets.md)), or in an environment variable. The settings only ever hold its name.
3. Add to `config.json`:

```json
{
  "settings": {
    "mail": {
      "host": "smtp.fastmail.com",
      "port": 465,
      "security": "tls",
      "user": "sam@example.com",
      "passwordSecret": "MAIL_PASSWORD",
      "from": "sam@example.com",
      "name": "Sam Carter",
      "sendWithoutAsking": ["@example.com", "dana@friends.example"],
      "neverSendTo": ["@competitor.example"],
      "maxAttachMB": 20
    },
    "secrets": {
      "MAIL_PASSWORD": { "env": "ASSISTANT_MAIL_PASSWORD", "for": ["send_mail"], "about": "my mail app password" }
    }
  }
}
```

| Key | Default | What it does |
|---|---|---|
| `host` | `""` | Your provider's server for sending, such as `smtp.fastmail.com`, `smtp.gmail.com` or `smtp.mail.me.com`. Empty: sending is off. |
| `port` | `465` | `465` for TLS from the start, `587` for STARTTLS. |
| `security` | `"tls"` | `tls`: encrypted from the first byte. `starttls`: starts plain and switches to TLS before anything else is said. Either way the server's certificate is checked, and the password is only sent once the connection is encrypted. A server that does not offer STARTTLS is left before sign-in. |
| `user` | `""` | The name you sign in with, usually your address. |
| `passwordSecret` | `""` | The name of the secret that holds the password: a secret under `settings.secrets`, or else an environment variable of that name. Never the password itself. A name that cannot be found is reported by the settings check. Naming it here is the permission to use it for signing in; the secret's own `for` list is about placeholders and is not consulted. |
| `from` | `""` | The address mail is sent from. |
| `name` | `""` | The name shown beside it. Empty: your name from the settings (`owner`). |
| `sendWithoutAsking` | `[]` | Addresses, or `@domain` for everyone at exactly that domain, it may write to without asking even in a turn that read outside content. |
| `neverSendTo` | `[]` | Addresses or `@domain` entries it never writes to, whoever asks and whatever the turn. A hard refusal in code. |
| `maxAttachMB` | `20` | The most all files of one mail may add up to. `0`: no attachments. |
| `timeoutSeconds` | `60` | How long one step of talking to the server may take. |

All four of `host`, `user`, `passwordSecret` and `from` are needed; the settings check says when some are missing.

### When it asks, and when it does not

- **By default it sends at once, from any turn.** This is full power with no asks: you asked it to act for you, and that includes answering mail it has just read. What protects you then is `neverSendTo`, the model's judgement, and the record of every mail sent (below).
- **With the outside-text guard on** (`assistant rules guard on`, or the `careful` preset; [security.md](security.md)), a send after outside content (an email, a web page, a webhook, someone else's request) asks you first, with a card that shows the whole call, unless every address (to, cc and bcc) is on `sendWithoutAsking`. A file attached in such a turn asks even then, because a stranger's text could name any file, unless it is exactly the file you approved with "do it" on a prepared reply. This is the tool's own reason to ask (`outsideAsks`), which the gate consults only with the guard on, in a turn that read outside content.
- **`neverSendTo`** is refused in every turn.
- **In the `careful` preset** every send asks, from any turn: `send_mail` is on its always-ask list.

### What it sends

- Plain text, always, as quoted-printable UTF-8. With `html`, a simple formatted copy goes beside it. The HTML is cut down to paragraphs, emphasis, lists, quotes, headings and links (`http`, `https`, `mailto`); scripts, styles, pictures, forms and every other attribute are taken out, so nothing in a sent mail can run or load anything.
- An answer lands in the thread: `inReplyTo` is the Message-ID of the mail it answers, and `References` is that mail's own References followed by its Message-ID. The mail source shows both lines for every mail that has them.
- Files are attached by path. Each must exist, must be a file the rules let the assistant read, and is never one of its own rules or keys.
- A subject or name with letters outside English is encoded so any server carries it. Addresses must be plain ASCII addresses; an entry with a line break or a group in it is refused, so a header cannot be smuggled in through an address.
- `bcc` addresses are given to the server and never written into the message.
- If the server refuses any address, nothing is sent to anyone.

### The record

Every mail sent is recorded in the home's database (`mail_sent`: who, the subject, when, the files by name, the size, the Message-ID, the prepared item and revision it carried out, and whether the turn had read outside content) and gets one line in the activity: `Sent mail to dana@friends.example: "Re: Flyer" with a file (prepared #3)`. The text of the mail is not copied into the activity: the gate's own line for the call is cut back to who it went to and the subject. The one exception is a send that waited for your yes: the line that says it asked shows the start of the call, as its card does. `GET /api/mail/sent` gives the record, newest first, without the text.

A prepared item's revision is sent at most once: a second call for it, or the same turn run again after a crash, sends nothing.

### Limits of sending, stated plainly

- **Not run against a real mail server.** The tests use a stand-in SMTP server on this machine, over real TLS with a certificate made at test time, for both TLS from the start and STARTTLS, AUTH PLAIN and AUTH LOGIN. Providers differ in details; send yourself a test mail first.
- **A password only.** No OAuth sign-in, so an account where passwords and app passwords are switched off cannot send.
- **No copy in your Sent folder** unless your provider files one (Gmail does). Nothing is written to your mailbox over IMAP.
- **When the connection drops after the message was handed over** but before the server confirmed, the send is reported as failed, and the mail may still have gone out.
- **ASCII addresses only.** An address with letters outside English (SMTPUTF8) is refused.
- **One server.** Mail always goes from `from`; there is no choosing between several accounts.
