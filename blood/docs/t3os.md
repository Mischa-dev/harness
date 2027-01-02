# Blood on a server at home

How one agent lives on a small server (T3OS: Ubuntu 26.04, 4 cores, 8 GB), with a page that only its owner can open, from any of their machines. All of this was done on 2 January 2027, and the commands are the ones that were typed. Nothing in here is reachable from the internet, and nothing runs as root.

## What it needs

```sh
sudo apt install bubblewrap ffmpeg poppler-utils python3          # the harness itself needs none of them, the personal profile uses them
sudo adduser --disabled-password --gecos "Blood" blood            # a user without sudo, for nothing else
sudo loginctl enable-linger blood                                 # its services run without anybody signed in
```

To build it on the same machine, also `clang-18 lld-18 llvm-18`. `make archives PROFILES=personal` took 11 minutes at low priority and needed less than 2 GB. An archive from elsewhere does as well.

All that follows is typed as that user: `sudo -u blood -i`, with `export XDG_RUNTIME_DIR=/run/user/$(id -u)`, or `systemctl --user` finds nobody to talk to.

## The harness and its model

```sh
sh install.sh harness-personal-0.1.0-linux-x86_64.tar.gz
export PATH=~/harness/bin:$PATH
harness init anthropic claude-sonnet-5-6 2 10 < KEYFILE
harness init anthropic=https://proxy.example:7443/claude claude-sonnet-5-6 2 10 < KEYFILE      # or this, behind a proxy of your own
harness rename ada blood
harness set blood owner NAME; harness set blood zone America/Denver; harness set blood daily_limit 5
~/harness/profile add personal blood                                                           # shows each thing and asks
```

With `anthropic=ADDRESS` the key goes to that address only, and never to Anthropic. What the proxy wants as `x-api-key` is the key.

Three models are worth having, with the prices of 2 January 2027. `cache_read` and `cache_write` belong there: without them the limit counts far too much, since most of each request comes from the cache.

| in `settings` | `id` | input | output | cache_read | cache_write | |
| --- | --- | --- | --- | --- | --- | --- |
| `main` | `claude-sonnet-5-6` | 2 | 10 | 0.1 | 2.5 | every day |
| `small` | `claude-haiku-5-5` | 0.1 | 0.5 | 0.01 | 0.125 | reads what strangers wrote. Also `over 100000 5` |
| `deep` | `claude-opus-5-6` | 4 | 20 | 0.2 | 5 | only if you choose it |

And in `agents/blood/settings`: `model main small`, `also deep`, `helper small`.

## Looking things up in the web

`packs/research/parts/web.js` searches with Claude's own search, so no other account is needed. Put its `route web` into `broker.settings`, as the file says at its top, and then `harness part add ~/harness/packs/research/parts/web.js blood` and `harness restart`. A question costs about 1 to 5 cents and counts towards the daily limit. Behind a proxy, change the address in a copy of the file, in both places.

## The service, and its page

`~/.harness/web.settings` says where the page is and for whom:

```text
address https://SERVER.TAILNET.ts.net:8443
who the-owner@example.com
not 100.64.0.1
```

- `who` is the one login, as `tailscale status` shows it, that may come in. Everyone else gets "This page is for its owner", on whatever machine.
- `not` is a machine from which nobody may. Name both addresses of the server itself (`tailscale ip`): what runs there, such as another agent, would otherwise come in as its owner.

```sh
harness service install                                            # the harness, and the page since there is a web.settings
sudo tailscale serve --bg --https=8443 unix:/home/blood/.harness/web.sock     # once. It stays over a restart of the machine
```

Never `tailscale funnel`: that is the internet.

**What keeps others out.** Tailscale knows who asks and says so in a header, which it takes out if somebody sends it themselves. The harness believes that header only on a socket, and there only from root, which is `tailscaled`. Another user of the server can't open the socket at all. Another page in the owner's browser can't ask in their name, because the browser says where a request comes from.

A limit for memory, so that nothing else on the server suffers, in `~/.config/systemd/user/harness.service.d/limits.conf`:

```text
[Service]
MemoryHigh=1500M
MemoryMax=2G
CPUQuota=300%
Nice=5
```

At rest the harness and its page need about 5 MB together.

## A backup every night

`~/.local/bin/blood-backup`, called by a timer of systemd at 03:30:

```sh
#!/bin/sh
set -eu
umask 077
mkdir -p ~/backups
~/harness/bin/harness backup ~/backups/blood-$(date +%F).tar --with-files
ls -1 ~/backups/blood-*.tar | head -n -14 | xargs -r rm --
```

The key isn't in it. To come back: `harness restore FILE --replace`, then put the key back with `harness key`.

## Updates

```sh
harness update harness-personal-0.1.0-linux-x86_64.tar.gz
harness update back
```

## When something is wrong

| What you see | What it is |
| --- | --- |
| "it doesn't take the key" | `harness key < KEYFILE`. Writing into `keys/main` by hand isn't noticed until `harness restart` |
| "The model can't be reached, or is busy" | it asks again by itself, after 5 seconds, then 9, 17 and so on. Nothing that you wrote is lost |
| the page says 502 | the page's program doesn't run: `systemctl --user status harness-web` |
| "This page is for its owner" | another login, or you are on the server itself |
| anything else | `harness doctor`, and `journalctl --user -u harness` |

## Take it away

`sudo tailscale serve --https=8443 off`, `harness service remove`, then `sudo loginctl disable-linger blood` and `sudo deluser --remove-home blood`, which deletes all that it knows.
