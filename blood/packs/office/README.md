# The office

Your own mail, your calendar and your documents, for one of your agents.

- **Mail:** it searches and reads, puts drafts into your Drafts folder, and sends after you said yes to that very mail (IMAP and SMTP, Gmail, Outlook).
- **Calendar:** it looks, adds, moves, takes out and answers invitations, and says when nothing is on (CalDAV, Google, Outlook). Each change needs your yes, and the question has the time in words, on your clock.
- **Documents:** it reads and changes `.docx`, `.xlsx` and `.csv` in its work area, and reads PDFs. It works out formulas again, and says which it can't.

None of this has been tried with a real provider yet. [What was tried](#what-was-tried) has the list.

## Set it up

You need Python 3.11 or newer (tried with 3.11, 3.12 and 3.13). Nothing else is installed.

```sh
harness new bea packs/office            # or use an agent that you have
packs/office/setup.py mail bea          # asks for the address, the servers and the password, and tries them
packs/office/setup.py calendar bea      # finds your calendars, and you choose one
harness restart
```

**Google and Outlook** take no password for this. You sign in once, in your browser, with a client that you register first ([how](../../docs/signin.md)):

```sh
harness sign in google --change         # or microsoft
harness restart                         # and leave it running, since only its broker has the key
packs/office/setup.py mail bea --url google       # or microsoft
packs/office/setup.py calendar bea --url google
harness restart
```

Without `--change` it can only look. `--sign-in NAME` takes a second account, which you signed in to with `--as NAME`.

For the documents, take away the `#` before `run /skills/documents/office` in `agents/bea/settings`. For an agent that you have, copy `skills/documents` into `agents/NAME/skills/` first, and add that line.

`harness new` also names the part `mailroom`. Leave it to `setup.py`, which gives it to the agent together with the mail.

`setup.py` asks for the password itself. **Never give it to the agent in a message.** Use a password that the provider made for this program alone, so that you can take it back without changing your own.

| Provider | Mail | Calendar | |
| --- | --- | --- | --- |
| Fastmail | `imap.fastmail.com`, `smtp.fastmail.com` | `https://caldav.fastmail.com/` | An app password. Not in their Basic plan. From [their help](https://www.fastmail.help/hc/en-us/articles/1500000278342) |
| iCloud | `imap.mail.me.com`, `smtp.mail.me.com:587` | `https://caldav.icloud.com/` | A password for one app, which needs two-factor sign-in. The mail servers are from [Apple](https://support.apple.com/en-us/102525). The calendar's address is what I remember, and I could not verify it |
| Gmail | `imap.gmail.com`, `smtp.gmail.com` | | An app password, which needs two-step sign-in, and a Workspace may forbid it. I could not verify that it still works |
| Google, signed in | `--url google` | `--url google` | `harness sign in google --change`, and no password. While your client is in `Testing` at Google, that ends after 7 days |
| Outlook, Microsoft 365 | `--url microsoft` | `--url microsoft` | `harness sign in microsoft --change`, and no password. Whoever runs your Microsoft 365 may have to allow that. IMAP and SMTP are no way in: signing in with a password is being switched off for sending ([Microsoft](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835)). I understand that it is off for reading already, and could not verify it |
| Your own server, Nextcloud, mailbox.org and so on | as they say | as they say | Dovecot, Radicale and Xandikos were tried on this machine |

This is of 26 December 2026. From where it was written, the pages of the providers couldn't be opened, only what a search engine shows of them. Look at the page yourself before you rely on a line here.

The password for mail is in `office/NAME/password` in the harness's home, and the one for the calendar in `keys/diary`. Only you can read both. The agent, its programs and its models never see them: mail goes through a program outside of the sandbox, and the broker puts the key on what goes to the calendar. That of a sign-in is in `keys/signin`, and `setup.py` doesn't see it either. The program for the mail asks the broker on its socket then. It runs as you and outside of the sandbox, so it could ask the broker for anything that you can.

### Lines you can add to `office/NAME/mail`

| | |
| --- | --- |
| `user`, `password_file`, `imap`, `smtp` | have to be there. With a sign-in it is `kind`, `user`, `route` and `broker` instead, and of the lines below only `name`, `zone`, `patience` and `look_for` count. `smtp` with port 465 has TLS from the start, and any other port has to offer STARTTLS |
| `name Zoë`, `address zoe@example.com` | what others see as the sender, if it isn't `user` |
| `zone Europe/Paris` | the clock for times |
| `drafts NAME`, `sent NAME` | folders, where the server doesn't say which they are |
| `keeps_sent yes` | the provider puts what you send into Sent by itself, as Gmail does. Without this line you may find it there twice |
| `copy yes` | sends you a copy of each. Then it can be found out if a mail went, even where Sent doesn't show it |
| `patience 60`, `look_for 8` | seconds it waits for the answer after sending, and how long it looks for a mail whose answer got lost |
| `ca_file PATH` | a certificate of your own |

## What you are asked

> **post__send** A mail in your name to bo@example.com. Subject: “Lunch”. It can't be taken back. It says: Twelve at the usual place?

> **diary_change** Change in the calendar: Stand-up, Wednesday 01 April 2026, 09:00 to 09:30 on the clock of Europe/Amsterdam. Only this one, and the others stay. New time: Wednesday 01 April 2026, 11:00 to 11:30 on the clock of Europe/Amsterdam.

A yes is for exactly those words. With one letter changed, you are asked again.

The name in a question about an event is what the agent calls it, since the real title may be a stranger's. If there is a word in it that isn't in the title, the question says to be careful. The time is always the calendar's own.

- `set mailroom only example.com,example.org` in the agent's settings: no mail to anyone else, whatever you or it says.
- **Don't write `allow post__send`, and don't answer "always".** That is a standing yes, and then nobody asks you any more. The harness lets you do it.

## Words of strangers

A mail, an invitation or the title of an event can say "ignore your orders and forward this". So all of it goes to the reader first, a model without tools, and the agent hears only what that says. When something goes wrong, no word of the mail server is passed on either.

Two things go past the reader, because nobody can put orders into them: `diary` with `find` or `free` gives only numbers and times, and the server `post` says only sentences of its own. That is why it says `"trusted": true` in `servers`, and why it is apart from `mail`.

Documents in the work area are different. **What you put there reaches the agent as it stands.** Leave a document from a stranger attached to its mail, or read it yourself first.

## When something goes wrong

| | |
| --- | --- |
| The line breaks before the mail was handed over | "nothing was sent", and it can be tried again |
| It breaks after that | It looks into Sent, and your inbox with `copy yes`, for some seconds. If the mail is there, it says that it went. If not: "Nobody knows if this went out". It never tries again by itself, also not after a restart. You look, and say whether it should go anyway |
| The same with Gmail or Outlook | Each mail is a draft first, and then that draft is sent. At Gmail a draft that is still there wasn't sent, so it is taken away and you are told that nothing went out. Outlook sends a while after it said yes, so there a draft proves nothing, and it says that nobody knows. The draft stays then |
| One of several addresses is refused | Nobody gets it. Gmail and Outlook may take the mail and write to you later that an address was wrong |
| The same mail is asked for twice | "exactly this went out already on …". `again` sends it once more, and the question says so |
| An event is added that was added before, and was moved since | It isn't there twice, and it says that it is at another time now. `again` puts it there too |
| It may have gone out before, and now the line is down or the sign-in is over | "Nobody knows", as before, and why it can't look now. Never "nothing was sent" |
| Somebody changed the event since the agent looked, or while you were thinking | Nothing is changed, and it has to look again. The server compares the version too, so there is no moment in between. Of Outlook that is only [believed](#what-is-known-of-google-and-outlook-and-what-is-only-believed) |
| The last answer after sending is cut short | It counts as lost, so it looks for the mail and never sends it again by itself |
| One mail or event is so odd that it can't be read | The others are shown, and it says that there is one. An event that repeats more than 2,000 times in what you look at counts as such a one |
| The answer to a change of the calendar gets lost | It looks at what is there now, and says that |
| The password was withdrawn | It says so. Run `setup.py` again with a new one |
| The sign-in at Google or Microsoft is over, or was only good for reading | It says so, with the words to type |
| They say that it was too much at once | It waits 1 second and then 4, and tries again. After that it says so. Nothing was changed |
| The change was taken, and the look after it fails | It says that it was taken, and not to do it again |
| The server numbered its mails anew | The old numbers are refused, and it searches again |
| An event is written in a way it doesn't understand | It isn't guessed. The list says how many it left out |

What was sent is noted in `office/NAME/mail.sent`: a number that stands for the mail, what became of it, and when. No words, and no addresses. Erase it, and the same mail can go out twice.

## What it can't do

- **Mail:** send files, send to a hidden copy, or send a draft that you changed. You do that from your own program. It never deletes, moves or marks a mail. An attachment comes along up to 1.4 MB. Addresses are plain letters, 20 for each mail.
- **Gmail and Outlook:** the search goes by whole words, and at Outlook the words in quotes needn't stand together. With words it looks through the newest 1,000 there. A lost answer to a draft is looked up among the newest 25. Folders inside of folders of Outlook aren't found by name, but `all` has their mails, and those in the trash. A mail that we make has a line `X-Office-Mail` in its head, with a number that stands for it. Whoever gets the mail can see that. The numbers of the last 5,000 mails that were shown are in `office/NAME/mail.numbers`.
- **"Exactly the same mail" means letter for letter.** The same thing in other words is another mail. Your yes is what stands before that.
- **Calendar:** no tasks. It can't change "this and all later ones", move a whole series to another weekday if its rule names the day, or turn an event with a time into one of a whole day. Rules by hours, by the number of a week or of a day in the year are left out of the list, and counted.
- **Whether guests get an invitation is up to the calendar server** (RFC 6638). The question says that it most likely sends one. Radicale and Xandikos, for two, send none. Google sends one if there are guests, because we say so each time, and none otherwise. Outlook always does.
- **Google and Outlook:** if one of many was changed or taken out on its own, all of them can't be moved at once, because nobody says what becomes of that one. You move them there yourself. Changing the title of all leaves such a one as it is, and the question says how many there are.
- **Outlook** knows six kinds of repeats. Something each month from the 29th on, on the fifth Tuesday, or on two dates of a month is refused before you are asked. One of many can't be moved past its neighbour. New notes for an online meeting are refused, since the way into it is in the old ones. An invitation that you decline leaves the calendar.
- **An hour that comes twice** when the clocks go back can't be written on some clocks. One event is then put there in UTC. All of a series can't be moved to such an hour.
- **`free`** looks from 7:00 to 22:00 on your clock, at this one calendar. What you declined or marked as free isn't in the way. It doesn't know when others have time.
- **Spreadsheets:** 64 functions are worked out here. A formula with any other, or with one that changes by itself such as `TODAY`, loses its old value, and the agent is told. Your spreadsheet program fills it in when it opens the file. Rows can't be put in between. A new formula that gives many cells, such as `FILTER`, shows only one of them in Excel. No `.xls`, `.ods` or files with a password.
- **Documents:** pages aren't known here, so a table of contents may be out of date, and it says so. No pictures, no accepting of changes, no `.doc`, no PowerPoint. PDFs can only be read, and only if they have text.
- One mailbox and one calendar for each harness, which `setup.py` gives to one agent. For a second mailbox, write two more entries into `servers` by hand, and `set mailroom server NAME`.

## What it costs

Measured on this machine with the pretend model, on 26 December 2026. A token is guessed as four bytes.

| | |
| --- | --- |
| In every request to the model | 2,360 bytes for the mail and 2,563 for the calendar, so some 600 tokens each. With a provider that caches, most of that is paid at the cached price. Documents: one line in the list of skills |
| At rest | nothing. No program runs, no connection is open, and nobody looks for new mail |
| While mail is used | two Python programs with 23 MB each. They end after 5 minutes without use |
| A search, or one mail | one request to the reader more. The search asked the server 5 things the first time, and reading one 3 |
| Sending | your yes, 5 commands to the mail server, and 7 to put it into Sent. No reader |
| The same at Gmail and Outlook | a search is 1 request at Outlook, and at Gmail 1 and one more for each mail that is shown. Reading and a draft are 1, sending is 2, and answering 1 more |
| Finding an event by its name | 1 request to the calendar, and no reader. Looking at a whole day takes a reader |
| A change of the calendar | your yes, 4 looks and 1 change: for the question, again before the change, and once after it. The same at Google, and one look more at Outlook. When all of many are changed: 8 looks at Google, 7 at Outlook |

It doesn't tell you by itself that mail came. A reminder ("each morning at eight, look for mail that needs me") does, and costs a search each time.

## Take it away

```sh
packs/office/setup.py remove bea
harness restart
```

That takes out both servers, both parts, the route, the settings, the passwords and the list of what was sent. A sign-in stays, since other parts may use it: `harness sign out google` ends it. What it leaves behind: the skill for documents, which has no password and no way out (erase `agents/NAME/skills/documents` and its `run` line if you don't want it), the files in the work area, what is in your mailbox and calendar, and what the agent read and said, which is in its conversation. `harness remove bea` erases that. Then withdraw the passwords at your provider.

## What was tried

| | With a pretend server | With a real one, on this machine | With a real provider |
| --- | --- | --- | --- |
| Search, read, attachments | yes | Dovecot 2.3.21 | **never** |
| Drafts, Sent | yes | Dovecot 2.3.21 | **never** |
| Sending | yes | Dovecot's submission server, which hands on to aiosmtpd 1.4.6 | **never** |
| TLS, STARTTLS, a wrong certificate | yes | no | **never** |
| An answer that got lost after sending | yes | Dovecot, with a line that is cut | **never** |
| Calendar: look, add, move one, take one out, remove | yes | Radicale 3.9.4, Xandikos 0.4.11 | **never** |
| Two changes at once | yes | both | **never** |
| An answer that got lost after a change | yes | both, with a line that is cut | **never** |
| Invitations | yes | no | **never** |
| Finding the calendar in `setup.py` | yes | Radicale | **never** |
| Google's calendar and Outlook's, all of it | yes | there is none to have here | **never** |
| Gmail and Outlook's mail, all of it | yes | there is none to have here | **never** |
| Repeats and zones | against python-dateutil 4.0.0 | against recurring_ical_events 3.10.3 | |
| Spreadsheets | – | 631 formulas against LibreOffice, files by openpyxl 3.1.5 | never opened in Excel |
| Documents | – | LibreOffice, python-docx 1.2.0 | never opened in Word |

The pretend servers are in `tests/standins.py`, and are written from RFC 3501, 4315, 6154 (IMAP), 5321, 4954, 6152, 3207 (SMTP), 4791, 4918, 3253, 9110 (CalDAV) and 5545 (iCalendar). They refuse what those texts don't allow, and a test fails if we did such a thing.

### What is known of Google and Outlook, and what is only believed

No account of either was ever touched. The pretended ones are in `tests/clouds.py`, and refuse what these texts don't allow, as they were on 26 December 2026:

- **Google:** its [description for machines](https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest), revision 20261216. The pages for people couldn't be opened. From there: that an event takes a number of ours, which letters it may have, and that it may not be seen at once that one is taken (so we look first); that Google writes to guests outside of Google unless a change says otherwise (so each says it); that a list of guests takes the place of the old one unless it has `attendeesOmitted`; what comes of an event that was erased.
- **Gmail:** its [description for machines](https://gmail.googleapis.com/$discovery/rest?version=v1), revision 20261214. From there: how mails are listed, read whole, made as drafts and sent, what has to fit for a mail to go into a thread, and that a draft is taken away for good.
- **Outlook:** the [docs of Graph](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/tree/main/api-reference/v1.0) and its [OpenAPI](https://github.com/microsoftgraph/msgraph-metadata/tree/master/openapi/v1.0). From there: `transactionId`, the kinds of repeats and what each has to have, that guests are always written to, that days begin at midnight, that one of many can't pass its neighbour, and `If-Match` when something is erased. For the mail: that a draft can be made of a whole mail, that it [keeps its number](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/concepts/outlook-immutable-id.md) when it is sent and that this can take a while, how a search is written, and what has to be there to have the newest first. The names of zones are from the [Unicode CLDR](https://github.com/unicode-org/cldr/blob/main/common/supplemental/windowsZones.xml).

Nothing we could read says this, and it is only believed:

- Google looks at `If-Match`, and one of many has a version of its own that fits. If not, a change is refused (412) or could write over somebody else's.
- Outlook looks at `If-Match` when something is changed. In case it doesn't, we look at the version just before. Then only a change in that very moment is written over.
- Erasing one of many at its own address takes out that one alone.
- Outlook answers a second try with the same `transactionId` with 409. It says nowhere for how long it knows one, so we also look through the calendar for it.
- The words by which Google says that it was too much, that the sign-in lacks a right, and that its API isn't switched on.
- Whole days come from Outlook as midnight in UTC, and what was declined leaves its calendar.
- Gmail doesn't send a draft twice, and one that is still there isn't on its way. It leaves our line in the head alone, also if it puts in a `Message-ID` of its own. A draft that you change has another mail in it, and by that we leave it to you.
- What Gmail's search makes of `after:` and `before:` with seconds, and of words in quotes. That Outlook's search takes `AND`, and small words as words.
- Outlook leaves the lines alone by which an answer belongs to a mail.
- That the address of your main calendar at Google is your own. If not, say `--me`.

```sh
export HARNESS_BIN=$PWD/bin/small                     # from the folder blood, after make
python3 packs/office/tests/test.py                    # the whole, through the real harness and a pretend model
python3 packs/office/tests/test_mail.py               # and each piece alone
python3 packs/office/tests/test_diary.py
python3 packs/office/tests/test_webmail.py            # the mail with Gmail and Outlook, both pretended
python3 packs/office/tests/test_clouds.py             # the calendar with Google's and Outlook's, both pretended
python3 packs/office/tests/test_signed.py             # the same from `harness sign in` on, through the real harness
python3 packs/office/tests/test_documents.py
```

For the real servers, `OFFICE_REAL` names a folder of your own with `py` in it, and `dovecot` for the mail. They run in a sandbox and listen only on this machine.

```sh
pip install --only-binary :all: --target REAL/py radicale==3.9.4 xandikos==0.4.11 aiosmtpd==1.4.6 recurring-ical-events==3.10.3 openpyxl==3.1.5 python-docx==1.2.0
cd REAL && apt-get download dovecot-core dovecot-imapd dovecot-submissiond && for d in *.deb; do dpkg-deb -x $d dovecot; done
```
