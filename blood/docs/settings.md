# Every setting

A home is a folder, `~/.harness` unless `HARNESS_HOME` names another. Everything in it is text you can edit. One setting is one line: a name, a space, a value. A line that starts with `#` is a comment, and nothing after a value is.

`harness set quiet 22:00-08:00` changes one of an agent without opening the file, `harness set quiet -` takes it away, and `harness set` shows them. `harness check` finds mistakes and names the line. A change counts from the next step on: before each call of a tool the harness looks whether a settings file was written, and if so it reads all of it again. So a right that you take away in the middle of a turn isn't used by the call after it. What runs already goes on until it is done, or until you send `/stop`. All this holds but where it says otherwise here.

- [`settings`](#settings): the models, for everyone
- [`agents/NAME/settings`](#agentsnamesettings): what one agent may do
- [`broker.settings`](#brokersettings): providers and keys
- [`servers`](#servers): MCP servers
- `people` and `channels/`: [channels.md](channels.md)
- `agents/NAME/agent.md`: who the agent is, in plain words. It isn't a list of settings. The agent reads it whenever it begins with something. While it is at something it goes on with what it read before
- `agents/NAME/from`: what you gave an agent that has [a definition](agents.md). `harness agent` writes it, and whatever `settings` says wins. The definition itself is in `definitions/`
- `agents/NAME/life`: the name of its life in `store/`, which the harness writes. Without it that is NAME. In a copy of the folder that you made by hand, delete it
- `agents/NAME/skills/`: [building.md](building.md#3-teach-her)

## `settings`

| | If it isn't there | |
| --- | --- | --- |
| `broker PATH` or `broker PORT` | `broker.sock` in the home | where the broker is |
| `at_once 16` | 16 | how many agents may be awake at the same moment. Needs a restart |
| `bwrap PATH` | `/usr/bin/bwrap` | what runs programs in a sandbox. Without it nothing is run |
| `programs FOLDER` | | a folder with programs that parts and `run` may see, such as `/opt/node22`. May be repeated |
| `beside NAME MARK` | | a channel or a model from [a package](parts.md#channels-and-models), and which files you said yes to. `harness part add` writes it, and `harness part off` puts `off` in between. By hand it is no yes to anything |
| `model NAME` | | begins a model. All that follows is about it, up to the next `model` |

### A model

| | If it isn't there | |
| --- | --- | --- |
| `path /main/v1/responses` | has to be there | the name of a `route` in `broker.settings`, then the provider's path. `beside:quill/v1/chat/completions` is a model from [a package](parts.md#a-model-with-a-format-of-its-own), and goes to that program and not to the broker |
| `id NAME` | has to be there | what the provider calls it |
| `format` | `anthropic` | `anthropic`, `openai` or `responses`. [Which one](building.md#which-format-a-model-speaks) |
| `context 80000` | 80000 | tokens after which a conversation is put away, whatever else is set |
| `max_output 8192` | 8192 | the longest answer. For a model that reasons, what it thinks counts too |
| `input`, `output` | 0 | dollars for a million tokens. **Without them no limit in dollars holds** |
| `cache_read`, `cache_write` | 0. With `responses`, the price of `input` | the same for what a provider keeps ready |
| `over 100000 5` | | a request that reads more than this many tokens costs so many times as much, all of it. `over 200000 2 1.5` if the answer is only 1.5 times as dear. Some providers bill like that. Without this line the limits count too little for such a request. Look at the price list of your model. If a lot arrives at once and today's money might not pay for reading it all, the agent sees the start of each and can read on. If even that may cost more than a whole `daily_limit`, it stops and says so |
| `cache 1h` | | how long Anthropic keeps it ready |
| `pictures yes` | `no` | whether it can see |
| `send NAME JSON` | | a field of the provider's own, such as `send reasoning_effort "low"`. May be repeated |
| `limit_as max_completion_tokens` | `max_tokens` | for providers that call it that. Only with `openai` |

## `agents/NAME/settings`

An empty file is fine.

### Who and with what

| | If it isn't there | |
| --- | --- | --- |
| `owner Sam` | your owner | what the agent calls you |
| `zone Europe/Paris` | UTC | your time zone. What is planned for eight stays at eight when the clocks change, and when you change this |
| `model main spare` | the first one | the model it thinks with, then those to try when that one can't be reached |
| `also NAME` | | a model that only a part asks for |
| `format 2` | one from before there was more than one | which version of these settings the file is written for |
| `helper NAME` | its `model` | reads what strangers write, and sorts out what can wait. A cheap one will do |
| `server NAME` | | gives it the tools of a server from `servers` |
| `part NAME MARK` | | a part you agreed to. `harness part add` writes this line, and `any` as a mark takes whatever the file says by now. `update` and `rollback` leave such a line as it is |
| `set PART NAME VALUE` | | a setting of that part, below its line. `harness part set` writes it |

### What it may do

| | If it isn't there | |
| --- | --- | --- |
| `files /full/path` | `files` beside this file | the folder it works in. This home can't be in there, and nothing that a link in the home leads to. Then the agent doesn't begin, because it could give itself rights |
| `run git` | | a program it may start, in a sandbox without a network. `run *` is all but shells |
| `reach npm` | | where these programs may go over https, and nowhere else: [below](#where-its-programs-may-go) |
| `git yes` | `no` | whether it can look at the history of its folder, commit, change branches and merge them, and give workers copies of their own |
| `send_files yes` | `no` | whether it can hand over files. An agent that a channel reaches always can |
| `learns yes` | `no` | whether it may write skills of its own, each with your yes |
| `protect PATH` | `.github`, `tests` | what it can read and not change |
| `unprotect tests` | | takes one of these away |
| `secret PATH` | `.env`, `.git`, `.ssh`, `.aws`, `.config/gcloud`, `.npmrc`, `.pypirc`, `.netrc` | what it can't even read |
| `forbid git push --force` | forced pushes, and shells unless `run` names one | a program, or a program with these words anywhere in what it is given |
| `ask TOOL` | `merge`, `publish`, `spend`, `contact_outside` | a tool that needs your yes each time, one on each line. No `allow` changes that for the four that are always there |
| `never TOOL` | | a tool it isn't given at all, such as `delegate` or `code`. It isn't told of it, and no yes brings it back. `never run` also means that no `must` line it writes for a worker runs a program. One tool on each line, a server's as `never bank__pay`, and all but `say` |
| `allow TOOL` | | a yes for good. `allow TOOL {"to":"lee"}` is for exactly this, and `allow TOOL with {"to":"lee"}` whatever else is in it |

All but `forbid`, `protect`, `secret`, `ask` and `never` only give more. If two lines disagree, no wins.

#### Where its programs may go

Without a line `reach`, a program that an agent runs has no network. With one, it gets to exactly the hosts you name, over https. One host a line:

| Line | |
| --- | --- |
| `reach npm` | registry.npmjs.org |
| `reach pypi` | pypi.org, files.pythonhosted.org |
| `reach crates` | index.crates.io, static.crates.io |
| `reach go` | proxy.golang.org, sum.golang.org |
| `reach debian` | deb.debian.org, security.debian.org. The program has to ask for `https://` there, and most lists of sources say `http://` |
| `reach ubuntu` | archive.ubuntu.com, security.ubuntu.com, ports.ubuntu.com. The same |
| `reach downloads.example.com` | this host and no other. `downloads.example.com:8443` is another port of it |
| `reach npm.example.lan private` | one inside your own network, or on this machine. Without `private`, a name that leads there is refused. Programs take `localhost` for the sandbox itself, so give this machine another name |

`harness reach NAME` shows what an agent's programs may reach, what they did reach, how much went there and came back, and what they were refused. It is kept in `agents/NAME/reached`, the newest 256 KB of it. The agent reads why something was refused, and which line would let it through.

There is no `*.example.com`. Whoever may ask for any name below one can put what they know into the name itself, and below many of them anyone can have a page. So write a line for each host.

- **It is for what `run` starts,** also in workers. `git`, what checks the work, and parts have no network by it.
- **What came back while a host was reached goes to a reader first,** like a web page. So does all that a program says that was ended before its time, or that leaves something behind that writes on. What a program wrote into a file doesn't: the agent reads a file of its own as it is.
- **A host that takes uploads is a way out.** Anyone can publish at npm and PyPI, and npm takes that at the same host. Whoever has an account there can carry off what the agent knows. `reach` keeps an agent from the rest of the world, and not from that one host. [What it can't see](limits.md#weak-spots).
- **Through a proxy of yours** if `HTTPS_PROXY` is set where the harness starts. `NO_PROXY` counts too. It then finds the address, so whether a name leads into your network is up to it.
- Not every program goes by `HTTPS_PROXY`, which is how it is told of the way out. `npm`, `pip`, `cargo`, `go`, `curl` and Python do. One that doesn't finds no network.
- A program that runs already keeps its way out when you take the line away, for up to 10 minutes. `/stop` ends it at once.
- It needs the program `harness-reach` beside `harness`. The profile `minimal` leaves it out.

### What has to hold when it is done

[When work counts as done](proof.md) explains these.

| Setting | By itself | |
| --- | --- | --- |
| `must NAME run PROGRAM` | nothing | what has to hold before its work is called verified. Also `same PATHS`, `file PATHS`, `part PART TOOL` and `you QUESTION`, and `least 12`, `within 300`, `with before` or `with did` after the name. [When work counts as done](proof.md) |
| `should NAME run PROGRAM` | nothing | the same, only to be told |
| `aside NAMES` | `.git`, `target`, `__pycache__`, `.pytest_cache` | what isn't part of its work |

### What it costs

| | If it isn't there | |
| --- | --- | --- |
| `daily_limit 5` | 15 | dollars a day |
| `total_limit 200` | none | dollars ever |
| `worker_limit 1` | 1 | dollars for each piece of work it gives away |
| `turns_per_hour 30` | 30 | |
| `messages_per_hour 30` | 30 | |
| `steps 100` | 100 | requests in one turn |

### When it leaves you alone

`harness reminders ada` shows what is planned and how each went last. `harness reminders ada pause KEY` puts one away until `resume`, `drop` takes it away, and `add KEY WHEN WORDS` plans one without a model.

| | If it isn't there | |
| --- | --- | --- |
| `quiet 22:00-08:00` | never | when nothing comes that you didn't ask for |
| `unasked_per_day 5` | 5 | messages a day that you didn't ask for |
| `gather 1` | 1 | minutes that news waits for more to come with it |
| `wake_for all` | `worth` | whether it looks at everything that is said around it, or only at what is worth it |
| `look_every 1440` | never | minutes after which it looks around by itself |

### What it has in mind

You need none of these. They trade money for how much it sees at once.

| | If it isn't there | |
| --- | --- | --- |
| `bring 2500` | 2500 | bytes of its past that are looked up for a turn. With 0 the whole conversation is sent every time |
| `keep 12000` | 12000 | bytes of the talk just before that it sees word for word once that was put away. After a break, a talk of up to twice that stays as it is. With less, an agent forgets from one day to the next what was called off ([measured](interference.md)) |
| `notes 4000` | 4000 | bytes of its notes that a conversation starts with, the newest first |
| `fold 12000` | 12000 | tokens after which a conversation is put away. That happens before a turn and not within one, and the newest messages stay as far as `keep` allows |

## `broker.settings`

The one program that knows keys reads this file. A path without `/` at its start begins at the folder of this file.

| | If it isn't there | |
| --- | --- | --- |
| `socket PATH` | this or `tcp` | where programs of yours reach it. Needs a restart |
| `tcp 127.0.0.1:8787` | this or `socket` | the same with a port. It needs a `token_file`. Needs a restart |
| `token_file PATH` | | what callers over `tcp` have to know, at least 32 characters |
| `allow_uid 1001` | only you | another user who may call. May be repeated. Needs a restart |
| `ca_file PATH` | the system's | certificates to trust |
| `timeout 600` | 600 | seconds a call may go without a byte |
| `route NAME` | | begins a provider or a service. All that follows is about it |

A route:

| | | |
| --- | --- | --- |
| `upstream https://api.example.com` | has to be there | where it goes. `http://` only on this machine |
| `key_header x-api-key` | one of the two | the header that carries the key. `key_header Authorization: Bearer` puts a word in front |
| `key_path /bot` | one of the two | for a key that belongs in the path |
| `key_hides yes` | | stars where the key would be in an answer. It is there for the hosts of [packages](parts.md#channels-and-models), whose programs may not see it |
| `key_file keys/main` | has to be there | the file with the key. [`harness sign in`](signin.md) adds routes whose file it renews, below `keys/signin/`. Only you may be able to read it. It holds `none` for a server that wants no key |
| `header x-team: blue` | | goes with every request. May be repeated |

A part that says `needs: { secrets: ["weather"] }` uses the route `weather`, and only for the host that the route names.

## `servers`

JSON, since `harness servers NAME` writes what it learns into it. A change needs a restart. [`harness server add`](servers.md) writes a whole entry, for a program with the sandbox around it: then `program` is `bwrap`, and `args` has all that it may see. An entry that you write yourself runs with your rights.

```json
{"servers": [
  {"name": "files", "program": "/usr/bin/files-server", "args": ["--here"], "env": {"MODE": "quiet", "FILES_KEY": ""}},
  {"name": "browser", "program": "/usr/bin/browser-server", "idle": 0},
  {"name": "shop", "url": "/shop/mcp"}
]}
```

| | |
| --- | --- |
| `name` | what `server NAME` in an agent's settings means |
| `program`, `args`, `folder` | a program on this machine, by its full path |
| `env` | variables it gets. `"NAME": "value"` as written, and `"NAME": ""` from your own environment. A list such as `["HOME", "MODE=quiet"]` says the same. Agents never see the values |
| `seconds` | how long one use of a tool may take, at most 600. 60 if you say nothing. After that the program is ended, and the agent hears that it may or may not have happened |
| `trusted` | `true` for a server whose words are only its own, and never those of a web page, a mail or anyone else: they reach the agent as they are, and no reader is paid. `false` if you say nothing. One entry of `tools` can have it too, for a tool that says only the server's own words where the others don't |
| `idle` | minutes after which a program that nobody uses is ended. 5 if you say nothing, 0 for never |
| `url` | a server on the web: a route of the broker, or `http://` on this machine |
| `tools` | what `harness servers NAME` found. Change `"may"` to `read`, `act` or `ask` |
| `made` | where `harness server add` got it, and which of its tools you left out |
