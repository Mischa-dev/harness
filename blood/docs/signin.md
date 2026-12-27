# Signing in instead of making a key

Many services don't hand out a key that you could put into a file. They want you to say yes in your browser, and what they give then ends after an hour or a day. `harness sign in` does that, and gets the next one before the last one ends.

**None of this was ever tried with a real service.** We have no account anywhere to try it with. All of it was tried with a service that is only pretended ([full/signin.py](../full/signin.py)). It is strict, but it was written by the same hand. The first real sign-in may find something.

This is how it looks, with a server that doesn't exist:

```console
$ harness sign in https://mcp.example.com/mcp
Asking mcp.example.com who signs people in for it.
Say yes in your browser. If it didn't open, open this:

  https://login.example.com/authorize?response_type=code&client_id=…

If that browser is on another machine, it ends up at a page that doesn't open. Paste the address of that page here.
Waiting, and Ctrl-c gives up.

Signed in. example: signed in. Its key is good for 59 minutes more, and the next one comes by itself.
It is in `servers` now. Next:

  harness servers example     look at its tools, and say what each may do
  server example              goes into the settings of each agent that may use it
  harness restart           `servers` is read at the start
```

| You type | |
| --- | --- |
| `harness sign in` | what can be signed in to, and how those are that you have |
| `harness server add NAME ADDRESS` | an MCP server with all that comes after a sign-in too: [servers](servers.md) |
| `harness sign in NAME` | one of the list, or the address of an MCP server. The same again signs in anew |
| `--change` | ask for the right to change things too. Without it, only to read. An MCP server says itself what it wants, so there it does nothing, and your browser shows what you say yes to |
| `--scopes "ONE TWO"` | ask for exactly these rights, also of an MCP server |
| `--as NAME` | call it so, such as for a second account |
| `--device` | say yes on another machine, by typing a few letters there. Without a browser here this happens by itself, if the service has it |
| `--client ID`, `--secret` | a client that you registered yourself. The secret is asked for without showing it, or read from standard input, and never taken from the command line |
| `--port N` | where the browser comes back to, if the service wants to know that before |
| `harness sign out NAME` | asks the service to take the key back, and forgets it |

Signing in anew doesn't take the key of before back. `harness sign out NAME` does, so say that first if it matters.

A home without `broker.settings` has its broker somewhere else, and its keys too, so nobody can sign in there. Do it in the home of that broker, or give that broker a key by hand.

When a sign-in is over, `harness status`, `harness check`, `harness doctor` and `harness health` say so, with the words to type. No agent is told, and nobody writes to you by themselves.

## The services in the list

The list is data, in [signin/services.blood](../signin/services.blood), with the source and the date of each entry. `seen` there says how it was looked up: mostly by a search on 26 December 2026, because the pages themselves couldn't be opened from where this was written.

| Name | What you do first | What it gives |
| --- | --- | --- |
| `google` | Register a client of the type `Desktop app`, and switch on the APIs. While your app is in `Testing`, a sign-in ends after 7 days | the routes `google`, `google-mail`, `google-docs`, `google-sheets` |
| `github` | Register an OAuth app. It has no scope that only reads private repositories | the route `github` |
| `microsoft` | Register an application for `Mobile and desktop` | the route `microsoft`, which is Graph |
| `gitlab` | Register an application that isn't confidential, for port 8798 | the route `gitlab` |
| `linear`, `notion`, `sentry` | nothing | an MCP server |

A route is for [parts](parts.md): one that says it needs the key `google` can ask `https://www.googleapis.com/...`, and never sees the key. [The office](../packs/office/README.md) does so for the calendar with `google` and `microsoft`, and for the mail with `google-mail` and `microsoft`.

Your own go into the file `services` in the home, in the same way as in that file, and one with a name of the list goes before it.

## MCP servers

It goes by the authorization part of the Model Context Protocol, version 2026-07-28. We could read that only through search results and through the package `@modelcontextprotocol/sdk` 1.32.3, and not at its source, on 26 December 2026.

- The server says who signs people in (RFC 9728), and those say where (RFC 8414, or OpenID's place for the same). Older servers that say nothing are asked themselves.
- A client is asked for on the spot (RFC 7591), a new one with each sign-in. That way is on its way out in the protocol, and what comes instead needs a page of ours on the internet, which there isn't. Where nobody gives one, you register it and say `--client`.
- The key is asked for this server and no other (RFC 8707). If the server names only its host, it is for all of that host. **A service that doesn't know RFC 8707 gives a key that is good for all that it has, and the server that you typed gets it.** So a bad server can name a service that you trust. If the page where you say yes, or whoever makes the key of it, isn't at the server's own address, all three are said, and you decide whether they belong together.

**The rest of our client is older than that.** It speaks 2025-06-18 and accepts 2025-03-26. The version of July 2026 has no `initialize` and no sessions any more, and a server that speaks only that one can't be used, signed in or not. That is separate work.

## What is believed

- The browser's answer has to have the 32 random bytes that were sent along. Any other gets an error page, and the waiting goes on.
- If it says from whom it is (RFC 9207), that has to be exactly who was asked, and if they promised to say so it has to be there. If not, the code isn't sent to anybody.
- A code to type is shown only if its page is where the service says that it is, or where it signs people in. Otherwise a server could have you say yes to a sign-in that somebody else began at another service.
- What a service says about itself has to be about itself, and it has to know PKCE with S256.
- Keys go over https only, to public addresses, or to the very host that you typed. Nobody is followed to another address. Behind a proxy it is the proxy that looks names up, so there a name may lead into your network, if the proxy lets it.
- An answer that isn't a plain key is refused. Of what a service writes only addresses, the names of rights and the code to type are shown, and a short list of names of errors, because an error can have a key in it.

## Where the keys are

In `keys/signin/` in the home, which only you can read. `harness-sign` writes them and the broker reads them. `harness` itself only looks at the time of one empty file there. No agent, part, log or conversation gets a key, a client's secret or what the next key is got with. A backup leaves them out unless you say `--with-keys`: sign in again in a home that was restored without them, with the same words as the first time. With them, don't let both homes run. Many services take a second use of the same sign-in for a theft, and end it for both. `curl` gets them by its standard input, so they aren't in the list of programs.

The broker also takes the key out of whatever an MCP server answers, in case that says back what it was sent. That is new for all MCP servers, signed in or not. It finds the key as it was sent, also in pieces. A server that writes it in another way, such as as base64 or with `\u0061` for `a`, isn't seen through, and then it is in what the agent reads. It is that server's own key, so it can do that whenever it wants to.

A program of yours that runs as you, outside the sandbox, can read these files, as it can read `keys/main`.

## Getting the next one

The next key is due 10 minutes before the end, or after three quarters of its life if that is later. `harness` starts `harness-sign` then, which ends again when it is done. A home without a sign-in has none of this, but that `harness status` starts `harness-sign` for a moment to ask. If a service refuses a key before its time, nobody gets another by themselves. For an MCP server `harness servers NAME` does, and for anything else `harness sign in NAME` again. The agent is told that it isn't let in.

While it asks, `harness stop` waits for it. A service that doesn't answer takes some 30 seconds, each time.

After signing in, restart a harness that runs. Until then it doesn't know when the key ends, unless it has an MCP server anyway. After a renewal it looks a minute later when the next one is due, so a key that lives less than some four minutes can be over for up to a minute.

**Many services take back what a key was renewed with as they answer.** If that answer is lost, the sign-in is over. So `curl` writes it to the disk itself, and holds the lock while it does. `harness-sign` can be killed at any moment, and whoever comes next waits for `curl`, reads what is there and goes on. Tried by killing it before each of its calls to the system of eleven kinds, over a hundred times in all, and in the middle of an answer. If all of the answer is there it counts, however the connection ended.

What can't be saved: `curl` is killed too, the machine loses power, or somebody else takes the last 64 KB of the disk in that moment, after the service said yes and before its answer is on the disk. Then the old one is tried once more, the service says no, and you are asked to sign in again.

| What happens | What it does |
| --- | --- |
| Two want the next key at once | One asks, the other waits and takes that |
| The laptop slept past the end | The next one is got on waking |
| Somebody set the clock back by more than a minute | Nobody knows then when it ends, so the next look gets a new one. A harness that runs looks at least every hour |
| The disk is full | Nobody is asked, so nothing is lost. It is tried again every minute |
| The service is down | Tried again after 1, 2, 5, 15, 30 and 60 minutes. It is said after the third time |
| The service says that it is over | Nothing is tried any more, and you are told |

## What isn't there

- Any proof that a real service takes this.
- Signing in with a plan that you pay for, such as for a model. The providers' own programs do that, and we know of none that allows others to.
- More rights on the way. A server that wants more later says no, and you sign in again with `--scopes`.
- Clients with a certificate or a signed key instead of a secret, DPoP, and pushed requests.
- A key for each agent. All agents that may use a server or a route are the same person there. Sign in twice with `--as` to have two.
- Asking once more by itself after a refused key. It was there and worked, and took 0.9 KB in `harness` for MCP servers and as much again for parts, which is more than there was room for.
- A message to you when one ends. You see it in `harness status`.
- Behind a proxy it works only where `HTTPS_PROXY` is set for `harness` itself, and the broker knows no proxy.
- Another user of this machine can see the address that is opened, as it is a word on a command line. It has no key in it, but whoever sees it in time could answer first with a yes of their own, and you would be signed in as them.
