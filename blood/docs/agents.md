# Agents from a file, a folder or a repository

An agent can be written down, looked at, tested, shared and brought up to date like code. What you write is a **definition**: a file `agent.md` with a few lines at its top and plain words below, and beside it the parts, skills and checks that belong to it.

```markdown news/agent.md
---
format 1
name news
about Reads papers and says which are worth it
daily_limit 2
run python3
every papers weekdays 08:00 Look through the new papers in `inbox/`
---
You read papers for your owner. The three best are enough, and none is fine too.
```

Three things are kept apart, and never mixed:

| | Where | Whose |
| --- | --- | --- |
| The definition: who it is and what it asks for | a folder, a repository or an archive. A copy is in `definitions/` in your home, and nobody changes that | the author's |
| What you gave it, and what you set | `agents/NAME/from` and `agents/NAME/settings` | yours |
| What it lived through | the store, by an id that has nothing to do with the name | the agent's |

So the same definition can be ten agents, an agent can be called something else tomorrow, and an update changes neither what it knows nor what you decided.

## Begin

```console
$ harness agent init news
$ harness agent validate news
$ harness agent run ./news
```

`init` writes a first definition, or one file with `harness agent init notes.md`. `validate` says what is wrong, with the file and the line. `run` installs it or brings it up to date, and talks with it. After a change, run it again.

There are samples of all of this in [examples/agents](../examples/agents).

## What it may ask for

A line in a definition does one of three things. A line that isn't known is a mistake, because it could be something that a newer version forbids.

**It counts at once**, since it only takes away or says how something is done:

| | |
| --- | --- |
| `forbid`, `protect`, `ask`, `never` | as in [the settings](settings.md#agentsnamesettings) |
| `secret PATH` | the agent can't look at it from the start, whatever you say. It also hides from the checks of its work, and that asks: while such a file is there, no check says yes before you do |
| `must`, `should` | [what has to hold](proof.md) before its work is done. Files for a check are in `checks/NAME/` beside `agent.md`. They count for this line only, and never for a rule that you wrote yourself |
| `quiet`, `total_limit`, `gather`, `bring`, `keep`, `notes`, `fold` | as in the settings |
| `daily_limit`, `worker_limit`, `steps`, `turns_per_hour`, `messages_per_hour`, `unasked_per_day` | up to what every agent has anyway. Above that they ask |
| `set PART NAME VALUE` | how a part of its own is set |

**It asks**, and nothing of it counts before you say yes:

| | |
| --- | --- |
| `run PROGRAM`, `reach HOST` (never with `private`), `git yes`, `send_files yes`, `learns yes`, `unprotect PATH`, `wake_for all`, `look_every MINUTES` | as in the settings |
| `aside NAMES` | asks, because it takes files out of the sight of your own checks |
| `server NAME` | one of the MCP servers in your home. The definition can't bring one |
| `every NAME WHEN WORDS` | wakes it by the clock. WHEN is `08:00`, `weekdays 08:00`, `monday 08:00`, or a number of minutes |
| each part in `parts/` | with everything that the part needs: tools, addresses, keys |

**It is about the definition:** `format 1` comes first. `id` says that it is the same one when its name or its place changes, and `init` writes it. `name`, `about`, `version`. `model_needs pictures context 100000 output 8000` and `model_likes NAME, NAME*` pick one of the models that you have. `channel telegram` says what it was made for.

What belongs to you can't come with an agent: `owner`, `zone`, `files`, `model`, `also`, `helper`, and `allow`, which is a yes for good.

`harness agent list` says for each agent here where it came from, which version it is, what it asked for and didn't get, and what it can go back to. With `--json` it is for programs, and [the page](desk.md#agents-and-parts) is made of it.

`harness agent schema` prints the same as a [JSON Schema](agent.schema.json), for editors and programs. `harness agent show SOURCE --json` gives a definition in that form, and `harness agent init FOLDER --json` writes one from it.

### Parts

A part lies in `parts/NAME.js` or `parts/NAME/`, and beside it `parts/NAME.says`, in which its author has written down what it needs:

```console
$ harness part check news/parts/shelf.js --write
```

That is how a plan can say what a part wants without running it. When you install the agent, the part is asked in its sandbox. If it says something else than what is written, nothing is installed.

## Share between agents

```text
base ../../shared/careful
without part clock
part shelf ../../shared/parts/shelf.js
skill papers https://github.com/someone/skills//papers at v3
```

`part NAME SOURCE` and `skill NAME SOURCE` take one from somewhere else, as if it lay in `parts/` or `skills/`. `base` puts another definition below this one: its words come first, and its lines, parts, skills and checks are there too. This one wins where both say something. `without` leaves something out. Nobody can leave out or replace what a base takes away: `forbid`, `protect`, `secret`, `ask`, `must`, `should` and the files of its checks. There is one `base` at most, which can have one itself, up to eight. Two parts with the same name or the same tool are a mistake, and so is something that goes round. `harness agent show` says from which file each line came.

A **source** is one of these:

| | |
| --- | --- |
| `./x`, `../x` | in the same repository or folder, and never out of it |
| `https://HOST/REPOSITORY//FOLDER at TAG` | Git, at a tag, a branch or a whole commit. `ssh://` as well |
| `https://HOST/FILE.tar//FOLDER` | an archive. `{platform}` in it becomes `linux-x86_64` or `linux-arm64`, for a part that is a compiled program |

What comes from elsewhere needs a **lock**, or a definition would be something else tomorrow. `harness agent lock FOLDER` writes `agent.lock` with the commit and the digest of each. It belongs in Git. `--check` says whether it fits, and `--update` takes what is there now. A tag that points to something else all of a sudden is refused, until you say `--moved`.

## Install one of somebody else's

```console
$ harness agent show examples/agents/news
$ harness agent plan examples/agents/news --as gazette
```

A plan says where it comes from, what it would get, what it asks for and why, what it takes away, what is missing here, and what it can cost. To look runs nothing of it, opens none of your keys and starts nothing by the clock. Only its words are left to you: no program can say what they lead to, so read them, which `show` is for.

In a terminal, `install` asks what to give it. Without one it gives nothing, and you say yes on the command line:

```console
$ harness agent install examples/agents/news --as gazette
$ harness agent give gazette part shelf
$ harness agent take gazette part shelf
```

To look today and install tomorrow, or on another machine that somebody else looks after, write the plan down. The number is about this very plan, so nobody can say yes to something else with it:

```console
$ harness agent plan examples/agents/coder --give "run python3" --out coder.plan
$ harness agent apply --plan coder.plan --agree NUMBER
```

`apply` makes the plan again from what is there by then, without a network. If anything it was made from has changed, it does nothing and says what. A definition from Git comes from `cache/`, so all of this works with `--offline` once it was there.

If this program is stopped at any moment, the agent is what it was or what the plan says, and nothing in between. Doing it again is safe.

## Later

```console
$ harness agent update news --preview
$ harness agent update news
$ harness agent diff news
$ harness agent rollback news
$ harness agent doctor
```

An update keeps what you gave. What is new is asked for, and what the new version doesn't ask for any more is gone. A part whose code has changed keeps its yes only if it asks for the same as before and has no key, no address where it can change something, and isn't a program. The same goes when such a part is set differently. What the version you have forbids, or says has to hold, goes on if the new one leaves it out, until you say yes to `no longer forbid …`. `update NAME at TAG` goes to another version, and `--from SOURCE` says that it has moved. It has to have the same `id`, unless you say `--other`.

`rollback` goes to the version before, and once more forward again. What it had then and doesn't have now needs your yes again, and so do other files for a check, and a part with a key or for a check that was set differently. It says which limits were others then. It never touches what the agent knows: it remembers what it did as the newer one.

**What judges its work changes only with your yes.** If a new version keeps the line `must tests …` and has other files for it, the plan says which, and asks. The same goes for the code and the settings of a part that a check asks. Until you say yes, the old files go on with the old rule. Nobody who builds on a base can bring files or a part for one of its checks.

`doctor` finds a definition that somebody changed, keys, servers and programs that are missing, what is left of something that was stopped halfway, channels that lead to nobody, and folders copied by hand. It changes nothing.

What you set yourself in `agents/NAME/settings`, what you write into `agents/NAME/agent.md`, and parts, skills and checks that you add stay yours through all of this, and win.

## Give away, copy, put away

```console
$ harness agent export news --to news-for-you
$ harness agent export news --archive news.tar
$ harness agent fork examples/agents/news mine
$ harness agent remove gazette
$ harness agent bring gazette
$ harness agent clean
```

`export` writes the definition as you have it, your own changes included, in one piece that needs no other repository. It says what it leaves out: what is about you, and skills that the agent wrote itself, which could have anything in them (`--learned` takes them along). Nothing it lived through is in it. For that there are `harness copy` and [`harness backup`](moving.md#a-backup).

`fork` makes a definition with an id of its own. An update of the first never reaches it.

`remove` puts the folder into `away/`. What the agent knows stays, and its reminders and times don't happen until `bring`. To erase it for good, `bring` it and use `harness remove`. `clean` lists definitions that no agent has or had in its last three versions, and the cache. `--yes` deletes them.

## In CI

[check.yml](../examples/agents/check.yml) looks at a whole repository without a key or an account. All but the tests of the parts only read:

```console
$ harness agent validate examples
$ harness agent lock examples/agents/coder --check
$ harness agent test examples/agents/coder
```

[The check `agents`](../checks/agents/README.md) goes further, and is for a repository whose agents others rely on. It says no if one of them may do more than before and nobody said yes to exactly that, if a lock doesn't fit, or if there is no way back from an update. It tries that in homes that it makes and takes away again. It has a recipe for GitHub too, and an agent that edits definitions can be held to it.

## What it doesn't do

- An `id` isn't a signature. It says that an author means the same agent, and anybody can copy it. Who wrote something is known by where you get it from, and that it hasn't changed by its commit and digest.
- `harness agent` trusts Git with the bytes it is sent, and runs `git` as you. It reads your settings for Git to get into private repositories, turns hooks off, and never checks anything out. It follows no redirect. An `https` address that a definition names has to be a public one, and only one that you typed yourself may be in your own network. Behind a proxy, the proxy decides that.
- Two agents with a part that needs the key `mail` use the same key of that name. To give each its own, their parts have to ask for different names.
- A plan can't know what a program will do with what you give it, or a model with its words. It says what they can reach.

## How a definition is known

The digest is SHA-256 over all files, in the order in which someone lists them who goes through one folder after the other by name. Each is `file` or `program`, the length of its path and of its bytes in decimal with a space in between, a newline, the path, a newline, and the bytes. `definitions/` has a folder of that name for each, with the words in `agent.md`, the lines in `head`, and everything that came from elsewhere already in it.
