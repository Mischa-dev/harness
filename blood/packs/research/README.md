# Research and a browser

Two things for one of your agents. Take one or both.

- **A library.** It finds sources, opens them and keeps what they said: web pages, papers and PDFs. A check then looks whether each quote and each number in a text really stands in the source that it names. No model has a say in that.
- **A browser.** It reads pages, fills in forms and uses sites where you signed in yourself. It opens only the sites that you name. Whatever it would send stops and waits for your yes, and you see where it goes and every value in it.

None of this has been tried with a real website, a real search or a real account yet. [What was tried](#what-was-tried) has the list.

## Set it up

You need Linux and Python 3.11 or newer. For PDFs, `pdftotext` (the package `poppler-utils`). For the browser, a Chromium, Chrome or Edge of your own and `bwrap` (the package `bubblewrap`). Nothing is downloaded.

```sh
harness new bea packs/research                            # or use an agent that you have
packs/research/setup.py research bea                      # the library
packs/research/setup.py browser bea                       # the browser. It starts it once, and says what is missing
packs/research/setup.py site bea https://shop.example     # a site it may open
packs/research/setup.py signin bea https://shop.example   # a window in which you sign in
harness restart
```

Each command says which files it changed. `setup.py --help` has all of them.

## The library

The agent gets four tools: `library__find`, `library__open`, `library__sources` and `library__check`. What a source says goes to the reader, and the agent only gets what the reader says about it.

| It looks in | For | |
| --- | --- | --- |
| `wikipedia` | an overview, and where to go on | `--language de` for another one |
| `crossref` | papers of all fields, by their DOI | |
| `arxiv` | papers before they are printed, with the PDF | |
| `europepmc` | medicine and biology | |
| a SearXNG of your own | the whole web | `--searxng http://127.0.0.1:8888`. Its settings have to allow `json` |

None of these needs an account. `--in crossref,arxiv` takes only those. For the web without a SearXNG, take the part [search.js](../assistant/parts/search.js), which needs a key for Brave. What it finds can be opened by its address.

**What is kept** of each source: its number, address, title, writers, date, DOI, when it was opened, a SHA-256 of it, the file itself, and its passages with their place, such as `p. 4, passage 31`. It is in `research/AGENT/library/shelves` in the harness's home. A shelf holds 300 sources and a library 1 GB. A page that says something else on another day becomes a new source. `library__sources` gives the list for the end of a text, or BibTeX.

### The check

It looks at a text with `[1]` in it and a list of sources at its end, and says what is wrong:

- a number that no source has, or a source in the list that was never opened
- a line of the list with another address or title than the source has
- a quote of three words or more that doesn't stand there word for word. Kinds of quotation marks and dashes, line ends and `[…]` don't count
- a number beside a citation that isn't in the source. `1.2 million` and `1,200,000` are the same
- a sum that comes out differently. What the text worked out itself stands in a line of its own: `Worked out: 210 - 34 = 176 [1]`
- a paper that was withdrawn, if the place where it was found says so and the text doesn't

**It can't tell** whether the claim follows from the quote, whether the source is right, or whether something was left out. A claim that names no source passes, also one with a number. So read what has no `[1]` behind it as the agent's own.

Before an answer with citations gets to you, the part `cited` runs this check. If it fails, the agent hears why and tries again, three times at most. After that you get the answer as it is. For a report in a file there is a check that the agent can't get around:

```sh
packs/research/setup.py research bea --report report.md
```

This puts `must cited with did run python3 -I .cite.py report.md` into its settings. [proof.md](../../docs/proof.md) says what `must` does. For another shelf than `main`, write its name at the end of that line.

## The browser

The agent sees a page as a list with numbers, not as a picture and not as HTML:

```
Title: Book a table at Lena's
We are closed on Mondays. For more than six, call us.
[1 field "Name": empty]
[3 choice "Guests": 1 person of 1 person / 2 people / 3 people / 4 people]
[5 button "Book the table"]
```

Even this goes to the reader first. The agent gets the numbers and what the reader says. It has `browser__look`, `browser__do` for steps such as `fill 1 = Sam Doe` and `click 9`, `browser__send`, `browser__attach` for a file of its work area, and `browser__bring` for a picture or a download.

### What you are asked

> **browser__send** The browser wants to send something, once, with the sign-ins that you gave it.
>
> It goes to https://lena.example
> POST /book
> The button says: “Book the table”
> name: Sam Doe
> guests: 4
> …

- **It goes by the request, not by the words on the button.** Each request of a page stops in front of a gate. If it is anything but a `GET`, or a form, or an address with something in it that was filled in, it waits. So a button that says “Next” and buys something is found out.
- **A yes is for exactly this,** and once. With one letter changed you are asked again. It waits for an hour, or until the page is gone.
- **You also see what the page added** and what it left out: hidden fields, and values that your agent filled in and that aren't sent as they were written.
- **A form that leads to another site** goes nowhere, and neither does a site that isn't on your list. A redirect counts too.
- **It goes once, also when the line breaks.** Every Chromium sends a form again by itself if the connection ends before an answer comes, and tells nobody. We saw one order become two that way. The gate lets nothing to that site after the first line that could have carried it, until there is an answer. That holds for lines that were open before too, on which Chromium tries again after a 408 or a 421. The price: when a line breaks at a bad moment you hear that nobody knows whether it went out, where another browser would have tried again and been right. Without an answer for a minute the browser is closed.
- **If the harness is stopped while it sends,** nobody knows whether it went. It says so, and doesn't do it again by itself. If the same thing comes up once more, the question begins with `EXACTLY THIS MAY HAVE GONE OUT ALREADY`, and the day.
- **What became of it is said also if the page after it hangs, crashes or takes too much memory.** That nothing was sent is only said if the site itself couldn't be reached and no line to it carried anything.

`setup.py site` takes a word after the site: `searches` lets its search forms go without a question, but never a `POST`. `lets /path` lets through what is sent to that path. `private` is for a site in your own network. `off` takes the site away. `https://*.example.com` is all below it.

`allow browser__send` in the agent's settings means that you are never asked. Don't write it for a browser with your sign-ins.

### Signing in

- **In a window:** `setup.py signin` opens the same browser with a window. You sign in and close it. Many sign-ins lead over other sites, so in this window every site opens. The agent can't use the browser meanwhile.
- **On a machine without a screen:** `setup.py session bea FILE` takes over cookies from another browser: a `cookies.txt`, a list as JSON, or what Playwright saves. Only those for sites on your list are taken. Erase the file afterwards.

The agent never sees a password or a cookie. It can't type into a field for a password, a code or a card. The sign-ins are in `research/AGENT/browser`, which only you can open. They aren't encrypted: whoever can read your files is signed in as you.

**A browser that is signed in can read all that you can read there.** What it reads goes to the model that is your reader. Name few sites, and use an account of its own where the site allows it.

### What it can't recognise

- **A `GET` that changes something.** A link that deletes, buys or unsubscribes when it is only opened goes through, on the sites of your list. Pages shouldn't do this, and some do.
- **What a site does with what it has been told already.** If you let a path through with `lets`, or the site saves a draft by itself after your yes, no question comes.
- **What a script of the page gives away.** A site's scripts can load pictures and the like from anywhere, and an address can carry something in disguise. What was filled in is looked for as it was written, and not in a code: in the address, in the name of the server and in what a script adds to the request. `others no` in the settings closes this, and then many sites look broken.
- **A lie of the site.** The question shows what is sent, and not what the site makes of it. “total: 34” is what the form says.

What a page wants to send **by itself**, without a click, is stopped, and the agent is told how many there were. WebSockets, WebRTC and WebTransport are closed. So a chat, a live map or a shared document may not work.

It also doesn't do: puzzles against robots, sound and video, pictures without a description (hand yourself one with `browser__bring`), things that are only painted on a canvas, dragging, and sites that turn away a browser without a window.

### Lines for `research/AGENT/browser/settings`

| | |
| --- | --- |
| `site https://shop.example` | as above, one line each |
| `others no` | no scripts, styles or pictures from other sites. `yes` if you say nothing |
| `program /usr/bin/chromium` | which browser |
| `rest 5` | after so many minutes without use, the browser and its server end |
| `hold 60` | minutes that something waits for your yes |
| `memory 1500` | MB. A page that wants more is ended |
| `language de` | what sites are told |
| `work PATH` | where a file for `attach` may come from. `setup.py` writes it |
| `see PATH` | one more folder that the browser can read, if it has parts elsewhere |
| `no_sandbox yes` | only if the harness runs as root, where Chromium can't make its own sandbox. Then only `bwrap` is around it |

## What it costs

Measured on 26 December 2026 with Chromium's headless shell, on a machine that was building other things. `tests/measure.py` measures it again.

| | |
| --- | --- |
| Memory at rest | **0**. Neither the browser nor its server runs. A test looks |
| Memory in use | 179 MB for the browser on a small page, and 15 MB for its server. A real site takes more, and I haven't measured one |
| The first page | 1.3 s with the start of the browser. The next 0.5 s |
| What the tools add to each request | 2,135 bytes for the browser, 2,248 for the library. About 550 tokens each |
| “Book a table for four on Friday” | 2 requests to the reader and 5 to the agent, 59,561 bytes together, or some 15,000 tokens. 6 and 71,244 bytes if your yes comes after it has told you that it waits |
| A look at a page | 300 to 1,700 bytes on the test sites, 12,000 letters at most. More comes with `from` |

Tokens are guessed at four bytes each. The model was pretended and made no mistakes, so a real one will need more.

## When something goes wrong

| It says | Do |
| --- | --- |
| there is no Chromium | install one, or `setup.py browser bea --program PATH` |
| the browser doesn't start, and you are root | run the harness as somebody else, or add `--line "no_sandbox yes"` |
| that site isn't on the list | `setup.py site bea https://…`, if you want it to go there |
| the page crashed, or the browser ended | nothing. The next step starts it again, with your sign-ins |
| nobody knows whether it went out | look on the site yourself |
| you aren't signed in any more | `setup.py signin` again |
| the site doesn't let programs in | open it yourself, save it as a PDF in the work area, and have the agent open that |

What was sent is in `research/AGENT/browser/sent`: when, where to, a mark, and how it ended. The values aren't.

## Take it away

```sh
packs/research/setup.py remove bea
harness restart
```

This takes out the servers, the parts, the lines in the settings and the check, and erases the library and the browser with its sign-ins. **Take what you want to keep first.** The harness's files are then what they were before, to the byte, unless you changed them since. In that case only our lines go. A test compares the whole home. What the agent has read is still in its conversation, and sites think that you are signed in until you sign out there.

## How it is built

```
agent ── harness ── browser.py ── Chromium in a box without a network
             │          │                    │
           reader     your yes          gate.py ── the sites on your list
```

`servers/browser.py` drives Chromium over a pipe, so no port is open. The box (`bwrap`) has no network, only a socket to `gate.py`. The gate looks up each name itself and refuses addresses of your own network, so a page can't reach your router. `servers/forms.py` decides what waits. It has no browser in it and can be read in five minutes. `servers/library.py` and `servers/cite.py` are the library and the check. All of it is Python's standard library, and `servers/page.js` runs in the page in a world that the page's own scripts can't see.

### What was tried

`python3 packs/research/tests/NAME.py`, for each of these:

| | With |
| --- | --- |
| `test` | the whole harness, a pretend model, a real Chromium and the servers of `sites.py` |
| `test_browser` | the browser alone, with the same sites: a shop, a booking form, a club with a sign-in, a table with pages, an app in one page, and two sites that mean harm |
| `test_forms` | what waits and what goes, and the gate |
| `test_library` | the library and the check, with answers written by hand in the form of Wikipedia, Crossref, arXiv, Europe PMC and SearXNG |

**Never tried:** any real website, any of the five searches for real, a sign-in at a real service, a real model, Chrome and Edge (only Chromium), a Mac, a machine behind a proxy (the library and the gate don't use one). The window for signing in was tried on a screen that nobody sees, and a script did the typing.

Threats that have a test: a page that gives orders, words that a person can't see, a form for another site, a button that lies, a page that changes between the look and the click, redirects, `file:`, this machine and private addresses, names of downloads that lead elsewhere, windows, dialogs, pages without an end, pages that break the browser, an answer that got lost, and a harness that is killed while it sends.
