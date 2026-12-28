# Agents defined in Git

A design, 26 December 2026. Nothing here is built. "Tried" means in a throwaway copy of this program or in a small prototype, and the numbers come from there. Outputs of commands are how they should look, except where it says they are real.

In one paragraph: **a definition is an `agent.md` whose head has the settings that come with it, and a folder around it with `skills/` and `parts/`.** In a definition a line such as `run git` *asks*. In a home the same line *gives*. `harness agent plan` shows what would change and writes nothing in the home. `harness agent apply` writes the content into a folder named by its digest, and then one small file, `agents/NAME/from`, in one rename. That rename is the whole transaction, and rollback is the same rename with the file of before. What an agent lived through hangs on a third thing, `agents/NAME/life`, that no install, update, rollback or rename touches.

## What we found first

Used, with the pretend model, at commit `42abb6d`:

| | |
| --- | --- |
| A folder renamed by hand is a new, empty agent | `mv agents/bob agents/zed`: zed answers and knows nothing. No warning. bob's life stays in the store and no command shows it |
| Two agents can't have two versions of a part | `harness part add news.js res` with a newer file: tim, who had the older one, stops: "the part `news` isn't what you agreed to any more" |
| What a pack suggests never arrives again | `harness new NAME PACK` writes its settings as comments, and nowhere where it came from |
| **An agent can give itself rights** | With `files` set to a folder around the home, `write home/agents/ada/settings` worked. `harness check` only warns. This has to be refused before anything here is worth something (slice 0) |
| A part has to run to say what it needs | `Part.of` starts a program in its sandbox, `Part.read` runs a script's top level (`parts/part.blood`). So a plan can't know it without help |

### What others do, and what we take

**Agent OS** (`/home/user/agentos` at `54d5baf`; DECLARATIONS.md, DEPLOYMENT.md, PORTABILITY.md, NIXOS.md):

| Worth having | A burden |
| --- | --- |
| Identity apart from the name, so a rename restarts nothing | Four kinds of identity in one file: context, agent, component, realization |
| A plan is checked by making it again from its sources and comparing | The plan before has to be handed in by the caller (`--previous`) |
| Nothing runs on import. Errors never repeat a value | Digests are kept by hand in the source. Two small agents are 125 lines of JSON |
| A copy loses keys and work areas. A move needs a stopped source | `--expected-revision` and `--idempotency-key` on every edit |
| Old definitions are kept | Operations that get stuck and need `reconcile` or `abandon`, because activation has many steps |
| A field that can't be realized is refused by name | Three schema versions in a few weeks |

The lesson for apply: Agent OS needs an intent log and recovery because its activation changes accounts, services and files. If there is only one thing to change, none of that is needed.

**Hermes** 1.0.6 (`hermes_cli/profile_distribution.py`, `profiles.py`, read as files, main of 26 December 2026; commit not verified):

- A distribution is `git clone --depth 1` of the default branch. The commit is not written down, there is no lock and no list of new rights, and the manifest has to be at the top of the repository.
- What it leaves out is a list of over 40 secret places that keeps growing. **We name what we take, and not what we leave.**
- An update keeps the user's `config.yaml` as a whole, so what the author changes there never arrives. **Layers instead of one file.**
- Its jobs arrive paused, and `clone` leaves them out because "a clone that inherits jobs.json runs every job twice". **Taken over.**
- A rename has over seven steps, since the name is the identity. **So here it isn't.**

**Lock files and trust**, read as the documents in their repositories on the same day:

| From | Taken | Left |
| --- | --- | --- |
| Nix flakes (`nix/src/nix/flake.md`, master) | What was asked for beside what was found, a digest of the content beside the revision, all dependencies in one file, and the locks of dependencies are used when a lock is made. The root isn't in its own lock | Its registry, overrides of inputs of inputs, `nixConfig` |
| Terraform 1.9.8 (`dependency-lock.mdx`, `plan.mdx`) | A plan in a file that is applied as it is. One digest for each platform. Its warning: a lock made on one platform is no use on another, so we always fetch all that are named | Version ranges. Plans that hold secrets in clear text |
| Deno (`fundamentals/security.md`) | Asking and granting are two things, and no code raises its own rights | Asking while it runs. Our plan says it before |
| mise (`docs/paranoid.md`, `cli/trust.md`) | Trust belongs to a content and not to a path: its own page describes how an agent edits a file that was trusted by path | Trust by path, trust by having typed a command |
| Helm (`helm_dependency.md`, main) | nothing | Ranges, repositories with an index |
| Cargo | `--locked` and `--offline` as words people know. From memory: its pages couldn't be fetched | A solver |

nix.dev, docs.deno.com, mise.jdx.dev and developer.hashicorp.com can't be reached from here. The same texts were read from GitHub.

## 1. What people do

### One file

```console
$ harness agent init news.md
news.md is a definition. Say below the second line of dashes who it is.
$ cat news.md
---
format 1
id 7f3kq2v9m4xt8c1hq
name news
every papers weekdays 08:00 Look through the papers and tell me what matters.
---
You read the papers for your owner. Five lines at most, the most important first.
$ harness agent install news.md
news, from ./news.md

It asks for
  every papers    weekdays 08:00: Look through the papers and tell me what matters.

It costs at most $15.00 a day, which is what every agent may spend. It wakes by itself 5 times a week.

Give it all of this, some, or nothing? all / some / no: all
news is here. Talk with it: harness chat news
```

### A folder

```
researcher/
  agent.md              the head and who it is
  skills/sources/SKILL.md
  parts/search.js       a part of its own
  parts/search.says     what search.js needs, made by `harness part check --write`
  parts/search.tests.json
```

`harness agent validate researcher`, `harness agent test researcher`, `harness agent install researcher`. After an edit, `harness agent run ./researcher` takes the change over and opens the chat. It asks only if the change asks for more. A word with a `/` is a folder there, and one without is an agent you have.

### Several in one repository

```
team/
  shared/search.js  shared/search.says
  assistant/agent.md     part search ../shared/search.js
  researcher/agent.md    base ../assistant
```

`harness agent validate team` finds every definition below. `..` works up to the top of the repository. Both agents share a part, and each has a life, a yes and settings of its own.

### In the repository of an application

```
shop/
  src/…  package.json  .env
  agents/fixer/agent.md
```

Someone else: `harness agent install https://example.org/acme/shop//agents/fixer at v2.3 --as fixer`. Only `agents/fixer` is read, and of it only what section 2 names. The rest of the repository is never written to the disk as files.

## 2. The format

### Five candidates, two real agents

`packs/assistant` and `consumers/coder`, with the same content each time. "Mistakes" are every single character taken away, every line doubled, every line dropped, 469 to 514 in all, read by a strict reader with the same rules for every value (real numbers).

| | Files | Lines (assistant, coder) | Noticed with its line | Noticed without | Not noticed: another value | Head lost: all became prose | To read it in Blood |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A `settings` beside `agent.md`, as packs are today | 2 | 9, 9 | 174 | 0 | 169 | 0 | nothing new |
| **B the same lines in the head of `agent.md`** | **1** | **11, 11** | **184** | **0** | **169** | **12, now 0** | **20 lines** |
| C `agent.json` beside it | 2 | 9, 13, no comments | 104 | 127 | 163 | 0 | in the standard library, without lines for wrong values |
| D `agent.toml` beside it | 2 | 9, 6 | 70 | 114 | 164 | 0 | another package. Size not measured |
| E a head of YAML | 1 | 11, 12 | 55 | 138 | 167 | 12 | another package. Size not measured |

What isn't noticed is nearly all in free text and names, where any letter could be meant, so it says nothing about the format. What the experiment did change: a head is lost if its first line is damaged (B, E), so the first line and `format 1` are now required and a file without them is refused. And 32 of those that nobody notices were letters of an `id`, so an id got one more letter that checks the others. What is missing to the total made no difference, such as a letter of a comment.

- **Diffs.** A, B: one line for each right that is new. D puts `run = […]` on one line, so two branches that each add a program always collide. C needs a comma on the line before.
- **Editors.** C and D have schemas in every editor. B has none by itself. `harness agent validate` gives `file:line: what`, which editors can jump to. How GitHub shows a head that isn't YAML I could not verify.
- **People.** They know these lines from `agents/NAME/settings`, and can move one from there to here.

**B it is.** With A the smallest agent has two files and two shapes exist. C to E would be a second way to write what `settings` says already.

### Grammar

```
file    = "---" NL { line NL } "---" NL prose
line    = "" | "#" text | name " " value        blanks at both ends don't count
name    = 1*( a-z | "_" )
value   = 1*( any character but control characters )
prose   = up to 64 KB of UTF-8
```

The first line that isn't empty or a comment is `format 1`. A value isn't in quotes and has no comment after it, as in every other file here. The file is `agent.md` in a folder, or any `NAME.md` alone.

### All names

`×` may be there more than once. The numbers belong to format 1 and don't move when a default of the program does.

| | | Default |
| --- | --- | --- |
| **What it is** | | |
| `format 1` | has to be the first | |
| `id` | 17 letters, section 3 | none, with a note |
| `name`, `about`, `version` | `version` is for people. Nothing is chosen by it | the folder's name |
| **What it is made of** | | |
| `base SOURCE` | another definition, which this one changes | |
| `part NAME SOURCE` ×, `skill NAME SOURCE` × | from elsewhere. What lies in `parts/` and `skills/` belongs to it anyway | |
| `without NAME VALUE` × | leaves out one line, part or skill of the base | |
| `set PART NAME VALUE` × | a setting for a part | |
| **The model** | | |
| `model_needs pictures context 100000 output 8000` | any of these | |
| `model_likes big-*, small-2` | names as providers write them, the best first | the home's first |
| **Counts at once, since it only takes away or shapes** | | |
| `quiet`, `ask` ×, `forbid` ×, `protect` ×, `secret` ×, `total_limit` | | as in docs/settings.md |
| `bring`, `keep`, `notes`, `fold`, `gather` | how it remembers. Paid within its limits | same |
| `wake_for worth` | | same |
| `daily_limit` up to 15, `worker_limit` up to 1, `steps` up to 100, `turns_per_hour` and `messages_per_hour` up to 30, `unasked_per_day` up to 5 | | same |
| **Asks** | | |
| the same above these numbers | | |
| `run` ×, `git`, `send_files`, `learns`, `unprotect` ×, `server` × | | no |
| `look_every`, `wake_for all`, `every NAME WHEN WORDS` × | it does something by itself | no |
| every part | with all that its `.says` lists | no |
| **Only said** | | |
| `channel NAME` × | a way to people that it is made for | |
| **Refused, each with its reason** | | |
| `owner`, `zone`, `files`, `model`, `also`, `helper` | belong to whoever runs it | |
| `allow` | a yes for good is said by someone who saw the question | |

`every` needs nothing new in the harness. `apply` makes a part of it, `times`, whose routine calls `remind` with the words. Tried: it woke the agent on the minute, with "Look through the papers and tell me what matters." in front of it.

An unknown name is an error with its line: `agent.md:7: this harness knows no `runn`. It may be a mistake, or for a newer one`. There is no way to say "ignore this", because an old program that passes over a new kind of `forbid` would be the worst case. A new name in the same format is fine, since old programs stop there. A name that changes its meaning needs `format 2`. A program reads all formats up to its own.

As JSON: [agent.schema.json](../agent.schema.json), 43 names, checked against 3 good and 10 bad examples. `harness agent show --json` writes that form and `harness agent init --json` reads it. It is for programs. The head is what lies in Git, and comments in it don't go through JSON.

### Sources

```
./path  ../path                                     below the top of the same repository
https://HOST/REPOSITORY//FOLDER at REVISION         Git. ssh://USER@HOST/… too
https://HOST/NAME.tar   https://HOST/NAME-{platform}.tar      an archive
```

On the command line any path works too. REVISION is a tag, a branch or a commit, and always has to be there. It is words of the command, so nothing needs quotes. `{platform}` becomes `linux-x86_64`, `linux-arm64` or `macos-arm64`.

### Which one wins

From the weakest to the strongest: the program's defaults, the `base` (and its base), the definition, what you gave in `from`, your own `settings`.

| | |
| --- | --- |
| A name with one value | the nearest wins |
| Lists | are added up |
| `forbid`, `protect`, `secret`, `ask`, `never` | are added up, and neither `without` nor a nearer layer takes one away. No wins, as everywhere here |
| A part or a skill with the same name | the nearer one as a whole, never a mix of files |
| Prose | the base's first, then this one's, then your own `agents/NAME/agent.md` |
| `set` | for each name of a setting |

There is one `base` and not several, so there is always an order and never a diamond.

These are errors, in `validate` already: a name with one value twice in a file · the same line twice · `without` that finds nothing · `without` for a restriction · a source outside the repository · two parts with a tool of the same name, unless one says `replaces` · a part called `times` · a chain of more than 8 · a chain that comes back:

```
team/researcher/agent.md:4: this goes round: researcher → assistant → researcher
```

A chain comes back if a place, a revision and a folder are there a second time, or an id is.

## 3. Identity

| | What it is | Where | Changes when |
| --- | --- | --- | --- |
| Definition | `id`, 80 random bits as 16 letters and one that checks them | in the head, made by `init` | someone forks it |
| Content | SHA-256 of all it consists of | the name of its folder in `definitions/` | a byte changes |
| Life | 80 random bits, `life-…` | `agents/NAME/life` | never |
| Name | what people type | the folder's name | whenever you like |

The check letter is Luhn's method with 32 letters: none of 210,800 single mistakes got through, and 41 of 19,357 swapped neighbours.

**The id is a claim and no proof.** Anyone can copy it. It answers "is this still the same one?" when a source has moved, and no right ever depends on it.

| | |
| --- | --- |
| Rename the agent | `harness rename ada eva`, or `mv` while the harness is stopped. The life goes along, because its file is in the folder |
| Move or rename the folder in Git, or the repository | `harness agent update researcher --from NEW`. Same id: goes on, and the plan says that it comes from elsewhere now. Another id: refused, unless `--other` |
| Without an id | an update works from the same source only |
| Fork | `harness agent fork SOURCE DIR` copies it with a new id. Without a fork, two people who change it have the same id. The content tells them apart |
| Two installs of one definition | `--as rex`, `--as sue`: one folder in `definitions/`, two lives, two `from`, two sets of rights. Tried |
| A folder copied by hand | two folders with one life. Both are refused until one is gone or is made with `harness copy`. One that is awake goes on |

**How a life is found.** The store files lives by a keyed hash of the name. We give it the life where it gets the name now (`Store.key_of`), and turn it back in the one place where names come out (`name_of`). A folder without `life` has the life that is called like it, so nothing has to be migrated. `harness rename` writes the old name into `life` first, and `harness new` always writes a fresh one, so a new ada never finds the old one's life.

Tried: a rename without loss, a new agent with the freed name that knows nothing, the first agent still knowing all, and the 499 tests of `blood test`, which pass with it. **Not tried: while the harness runs.** The list of lives is read when the store is opened, so it has to be read again when a folder is new, and `harness rename` needs a stopped harness until slice 1 has a test for the other case. On the way a mistake of mine showed what to test: the record of a birth had the folder's name in it, and a ghost by the old name woke up.

A record in the store that renames a life was the other way. It has to move the head, the letters, the state and the time of the agent and of each worker in one frame, it is a new kind of record that older programs can't read, and it is work in the most delicate file we have. It would not help with `mv`.

`harness rename` also changes lines `to ada` in `channels/*/settings`, and says so. Other agents know each other by name. They aren't told, and it says that too.

## 4. Three things kept apart

```
HOME/
  settings  broker.settings  keys/  servers  people  channels/      private, as today
  definitions/3fa9…/                                               definition: only read, never changed
    agent.md   its prose, put together      head   its lines, put together
    skills/    parts/
  cache/git/HASH/                                                  can be deleted
  agents/researcher/
    life       which life is in here                               state
    from       what is installed, and what you gave it             private, written by `harness agent`
    settings   yours. Wins over `from`                             private, never written by `harness agent`
    agent.md   your own words about it, if you want                private
    earlier/   `from` as it was before: 1, 2, 3 …                  private
    skills/    what it learned, or you wrote                       state
    files/  kept/                                                  state
  store/                                                           state: history, notes, reminders, open questions
```

`from`, as `apply` writes it:

```
# `harness agent` writes this. What you set yourself is in `settings`, and wins.
definition 3fa9c1…64 letters
came source https://example.org/team//researcher at v1.2
came commit 9f0c…40 letters
came id 7f3kq2v9m4xt8c1hq
came part search https://example.org/parts//search 41d2…40 letters
quiet 22:00-07:30
run python3
part search 1ec5b1de7df3faaa25274c2b
```

- **Every line of `from` counts exactly as in `settings`.** The harness knows no "asks". It doesn't read `head`. What was asked and not given simply isn't in `from`. So no mistake in a definition or in its reader can give a right: only `apply` writes this file, after a yes.
- `came …` is for people and for `harness agent`. The harness passes over it.
- A `part` line in `from` means the part in the definition's folder. One in `settings` means the part in `HOME/parts`, and wins. So `harness part add mine.js researcher` replaces the author's for this agent alone. Tried.
- What the harness writes itself goes on going to `settings`: `allow` after a yes for good, `model` from the chat, `harness set`. **We never write that file, so nothing of yours is ever lost or merged.**
- `settings` of a new agent begins with `format 2`. A program from before doesn't know that name and stops the agent with an error. Without it, it would wake up without its definition, its `forbid` lines and its life.

The definition has names of keys and never a value, a path or an account. A part needs the key `calendar`: that is a `route calendar` in `broker.settings`, and the plan says if it is missing.

### Homes of today

| | |
| --- | --- |
| An agent without `from` and `life` | is as it was. Tried, all the time |
| Make a definition out of one | `harness agent export ada --to ada-agent`. Takes `agent.md`, skills that it didn't learn itself, its parts, and those lines of `settings` that may be in a definition. Names each one it leaves out |
| Put it under that definition | `harness agent install ada-agent --as ada`. Same life. An `agent.md` or a skill that is the same byte for byte goes to `earlier/`. Otherwise it stays, counts, and the plan says so |
| A pack without a head | `harness new NAME PACK` as today. Ours get heads in slice 2 |

## 5. The lock

`agent.lock` lies beside `agent.md` and has **only what comes from elsewhere**. An agent that is all in its own repository has none: the commit pins it. So an edit of the prose never makes the lock old.

```
# `harness agent lock` writes this. It belongs in Git.
lock 1
source https://example.org/parts//search at v1.2
  commit 41d2…40 letters
  digest c07e…64 letters
  files 3 4120
  api 1
source https://example.org/tools/ocr-{platform}.tar
  on linux-arm64 77aa…64 letters
  on linux-x86_64 b31f…64 letters
  files 9 2210433
  api 1
```

The same grammar as every other file, with blocks. **One content has one text**: blocks in the order of the bytes of `source`, names in this order, two blanks in front, one line feed at each end. Otherwise it is refused as damaged, so whatever a merge leaves behind is noticed.

**The digest** is SHA-256 over all files in the order of the bytes of their paths. Each is `file` or `program`, the length of its path, its own length, a line feed, the path, a line feed, its bytes. That is how the mark of a part is made today (`Found.mark`), but whole. Dates, owners and other modes don't count. Tried: the same definition has the same digest from a folder and from a commit, and in 20 orders of its lines.

The mark of a part is cut to 96 bits. Whoever makes both files can find two with the same mark in about 2^48 tries. That is why the digests here are whole, and `definitions/` is looked up by them. The marks in `settings` should become longer some day too.

| | |
| --- | --- |
| `harness agent lock .` | fetches what isn't in it yet, keeps what is, drops what nobody names |
| `… --update [SOURCE]` | looks where the revision points now |
| `… --check` | changes nothing, and fails if it would. For CI |
| `… --offline` | from the cache only |

- **What a dependency needs itself** is in the same file. Where the dependency has a lock, its commits are taken, so you get what its author tried.
- **A tag that moved** is an error: "v1.2 was 41d2… and is 77aa… now. A tag isn't supposed to move. Take it with --update --moved". For a branch it is a normal change.
- **Platforms**: all that the source names are fetched, always. One that is missing here says so in the plan: "ocr has nothing for macos-arm64".
- **Cache**: `cache/git/` has bare repositories, `definitions/` finished content. Both are checked by digest each time they are read, so a damaged one is as good as a missing one.

**Archives** are plain `.tar`, in the same order, with date 0 and owner 0, so the same content is the same file. `harness agent export X --archive X.tar` puts what it depends on into `needs/DIGEST/`, so it installs on a machine without a network. Not compressed: definitions are small texts, and unpacking is one more reader for strangers' bytes.

## 6. Plan and apply

### A plan

`harness agent plan SOURCE --as researcher --give all --out p.json`. It reads the source or the cache, and the home. It writes only the cache and `p.json`, which only you may read, since your settings can be in it.

```json
{"plan": 1, "do": "update", "agent": "researcher", "life": "life-…",
 "definition": "3fa9…", "was": "88b0…",
 "source": {"text": "https://example.org/team//researcher at v1.3", "commit": "9f0c…"},
 "seen": {"from": "…", "settings": "…", "home": "…", "parts": "…", "program": 1},
 "given": ["run python3", "part search 1ec5…"],
 "not_given": ["look_every 1440"],
 "gone": ["run node"],
 "from": "definition 3fa9…\n…"}
```

`seen` has a digest of everything that went in: `from`, `settings`, the `model` blocks and `servers`, the parts of the home that the agent has, and the version of the rules. `from` is the exact file that will be written. `do` is `install`, `update`, `give`, `rollback`, `rename` or `remove`: every change is a plan.

**Stale** means: made again from the same words, it comes out differently. `apply` makes it again and compares all bytes, without a network. Not in there, so it never makes a plan stale: the clock, what the agent does meanwhile, and what it has spent. A stale plan says what moved:

```
This plan is old: researcher's settings have changed since. Make a new one:
  harness agent plan https://example.org/team//researcher at v1.3 --as researcher --give all --out p.json
```

**What an agreement is about.** A plan file is only a file, and someone could hand you one that gives more. So the last line of a plan is a number made from all of it: `To agree: 9k2f-7qxd-m3vh-8t1c` (80 bits). `apply` shows what is new and asks. Where nobody can answer, it needs `--agree` with that number. If nothing new is given, neither is needed.

### Apply

| | Step | A crash after it leaves | What happens then |
| --- | --- | --- | --- |
| 1 | Take the lock `HOME/agents.lock`. If `from` is already what the plan writes: "Nothing to do", exit 0 | nothing | |
| 2 | Make the plan again and compare. Ask | nothing | |
| 3 | Copy the content to `definitions/.new-N`, flush, take the digest **of the copy**, rename to `definitions/DIGEST`. If that is there and good, keep it | a folder nobody points to | the next apply uses it, `clean` removes it |
| 4 | **Now code runs for the first time**: each part says what it is, in its sandbox with nothing. It has to be what `.says` said. Then the harness's own reader reads the agent as it would be, with clashes of tools | the same | the same |
| 5 | Copy `from` to `earlier/N` | a copy of what holds now | left out of the list, since it is the same |
| 6 | Write `from.new`, flush, **rename to `from`** | the new version, complete | it counts from the agent's next turn |
| 7 | Ring the agent, and ask if it can wake. If not: rename `earlier/N` back and say why | the new version, unasked | `harness agent doctor` says if it can't wake, `rollback` brings back the old one |

For a first install, 5 and 6 are: build the folder with `life`, `settings` and `from` in `HOME/.agent-NAME`, and rename it to `agents/NAME`. The same waiting room as `harness copy` has.

- **There is no moment with a mix.** A turn reads `from` once, and everything it points to never changes. A running turn ends with what it began with.
- **Two at once**: the lock lets one through, and the other's plan is stale then. `harness set` needs no lock, because apply doesn't write `settings`.
- **Again**: step 1 makes it harmless.
- **A full disk** fails in 3, 5 or 6 before the rename.

### After that

**Rollback** is a plan with the `from` of before. It never touches the life. If the old one gives something that the present one doesn't, such as `run node` that you took away since, it asks again. If a part of the newer version kept things in a form that the older doesn't know, no rollback helps. It says so where parts differ.

**Give and take**: `harness agent give researcher look_every` and `harness agent take researcher "run python3"` are plans with the same definition.

**Drift**, from `harness agent doctor`:

| | |
| --- | --- |
| `definitions/DIGEST` isn't its digest any more | fetches it again, or says that it can't. A part that was touched stops its agent by itself, as today. Skills and prose only show here |
| The source has something new | `harness agent update researcher --preview`. Nobody looks for that by itself |
| Your `settings` differ from what the definition says | listed. Not a fault |
| A key, model, server, channel or program is missing | listed, with the line to write |

**Cleaning**: `harness agent clean` shows, and `--yes` removes, what no `from` and none of the last 3 in any `earlier/` points to and is over a day old, and then the cache. Under the lock.

**Removing**: `harness agent remove researcher` moves its folder to `HOME/away/researcher`. Its life rests in the store, and nothing of it fires. `harness agent bring researcher` puts it back. `harness remove` goes on erasing for good, after the name is typed.

### Nothing twice

- Routines are kept in the life under `PART: NAME (WHEN)` and are only planned if they aren't there yet (`parts/moments.blood`). So an update that leaves one as it is neither loses nor doubles it. If its time changes, the old one is taken back, and it can come a second time on that day.
- **`asleep yes`** is a new setting: the agent answers when spoken to and does nothing by itself. No reminder, routine or look around. `harness copy`, a restored backup and a moved agent begin with it. Today a copy's routines go on in both, and `harness copy` says so.
- **A definition has no state in it**, so installing it fires nothing that was planned elsewhere.
- **Backup**: `harness agent backup NAME FILE` takes the life, `files/`, `kept/`, skills, `from`, `settings` and `agent.md`. Never keys. It shows the list first and the file is only for you. **Restore** makes a new life with it, asleep. Open questions and approvals that wait stay out, as in `harness copy`. When it is woken, what repeats goes to its next time, and what should have happened once in between is asked about: "This may have been done by the one you came from."
- **Move**: `harness agent move NAME FILE` needs a harness that has stopped, writes the backup, and puts the agent `away`. It is the only way in which reminders come along awake.
- Two copies of a home on two machines that can't see each other will both act. No file can prevent that. It is said when a backup is made and when it is restored.

## 7. Trust

**Nothing of a definition runs in `init`, `validate`, `show`, `lock`, `plan`, `diff`, `export` and `install --preview`.** No git hook, no filter, no part, no install script, and no key is looked up beyond whether its route exists. It runs for the first time in step 4 of apply, after the yes, in the sandbox, with nothing.

A part has to be run to say what it needs. So its author writes it down once:

```console
$ harness part check parts/search.js --write
parts/search.says is written. It belongs in Git, beside the part.
```

`search.says` has the mark of the part and the answer to `describe` as JSON with sorted keys. The plan shows it with the same words as today (`Part.consent`), and step 4 compares. If the part says something else then, nothing was changed, and that is worth a loud word: "search.js says something else about itself than its author wrote down: also `reach *`".

A `.says` for another version of the file is an error in `validate`. A part from elsewhere without one: "What search needs can't be known without running it. Look at it with `harness part check`, and `--write` puts what you find into your own `parts/search.says`". That file wins over the author's.

**What can be asked for, and what gives it today:**

| Right | Given by | In a definition |
| --- | --- | --- |
| Read and change files in the work area | `files` (always some folder) | refused |
| Start a program in the sandbox | `run` | asks |
| History and branches | `git` | asks |
| Hand over files | `send_files` | asks |
| Write its own skills | `learns` | asks |
| Change protected paths | `unprotect` | asks |
| Tools of an MCP server | `server`, and `may` for each tool in `servers` | asks for the name. Never for `may` |
| A yes for good | `allow` | refused |
| Which model, and what a call may cost | `model`, `also`, `helper` | only wishes |
| More money, turns, messages | the limits | asks above the usual |
| Do something by itself | `look_every`, `wake_for all`, routines of parts, `every` | asks |
| Use an agent's tools, or stand in for one | a part's `tools`, `replaces` | asks, in `.says` |
| Reach a host: read, write, talk | a part's `reach` | the same |
| Use a key without seeing it | a part's `secrets`, and a `route` in `broker.settings` | the same. Never the route |
| Ask a model, see the conversation, files, recordings | a part's `model`, `look`, `files`, `voice` | the same |
| Stand at a moment, recall, run the turn | `on`, `recall`, `loop` | the same |
| Show folders with programs | `programs` in the home | refused. The plan says what `run` doesn't find |
| Allow things from another account | `approve yes` in `people` | can't be said |

**New rights are refused by default.** `plan` without `--give` gives none, and the agent is installed without them. It works as far as it can, as an agent of today does that has no `run`. An update keeps what is still asked for in the same words, drops what isn't asked for any more, and gives nothing new.

**A part that changed and asks for the same** keeps its rights, with its new mark, and stands under "Different". You typed `update`, and that is the yes to its content. The other way is to ask for each changed part, and then every update asks and people type `all`. It is the weakest place in this section: a part that has the key of your calendar may do something else with it from now on. So a part with `secrets`, or one that may write to a host, is asked about again when it changes, as it is today.

An MCP server is a program outside the sandbox, with your rights. So a definition can only name one. Its author describes it in the README, and you write it into `servers`.

**What a yes can't cover:** the prose. A definition can tell an agent to be sly, and no reader of ours will find that. The plan says how long it is and shows every changed line. The walls hold whatever it says.

## 8. Threats

A hostile repository was built with raw objects and read in two ways with git 2.43 (real results).

| In the repository | A plain `git clone` | Reading the tree without a checkout |
| --- | --- | --- |
| A link for `skills` to `../../../../outside`, or `agent.md` to `/etc/passwd` | makes them, no word | refused: "skills is a link" |
| Folders called `..` or `.git`, a file called `a/../../b` | refuses | refused |
| `Agent.md` and `agent.md`; `agent.md` twice | makes both, or one of them | refused |
| `gоals.js` with a Cyrillic о beside `goals.js`; two spellings of `café.md` | makes both, they look the same | refused: only plain letters, digits, blank and `- _ . + , ( ) @ =` |
| A line feed or terminal codes in a name | makes them | refused, and shown with `\u{…}` |
| A submodule that runs a command on update | refuses that, and has written files | "sub is a submodule" |
| `.gitattributes` with a filter, `ident`, an encoding; an LFS pointer | can change contents | raw bytes, always. A pointer is a text of 130 bytes, and the plan shows it |
| 30 MB of zeros, 204 KB in the pack | writes 30 MB | refused by its size before it is read |

**So there is never a checkout.** The order is: `git init --bare --template=` in the cache, `git fetch --depth 1 --no-tags --no-write-fetch-head`, then `ls-tree -r -z -l` for names, modes and sizes, and only then `cat-file` for the files we want.

| Threat | At fetch | At validate, lock, plan | At apply | While it runs |
| --- | --- | --- | --- | --- |
| Hooks, `core.fsmonitor`, filters of the repository | a fresh bare repository with `core.hooksPath=/dev/null`. **In a folder that somebody gives us we never run git**: tried, `git status` there ran a command from its `.git/config` | | | |
| Addresses: `ext::sh -c …`, `--upload-pack=…`, `ssh://-oProxyCommand=…` | only `https` and `ssh`, `GIT_ALLOW_PROTOCOL`, words after `--`. All tried, none ran | no `@` in the host of an `https` address, no letters outside ASCII, no `http` | | |
| Names of a revision like `--output=x` | checked against `[A-Za-z0-9._/-]`, not beginning with `-` | | | |
| Too much | 120 s, and stopped when the cache of this repository passes 256 MB | 5,000 files, 64 MB, 2 MB for a file outside parts, 240 letters for a path | same | `seconds`, `megabytes` |
| Something else than what was locked | the commit, then the digest | digest | digest of the copy, not of the source | mark of each part, each time it wakes |
| A repository that took over a known name | id and source are shown, a moved tag is refused | every change is listed | the yes | |
| Asking for more in an update | | first in the list, and not given | refused without a yes | the gate |
| A part that lies in `.says` | | shown as "says its author" | step 4 | a program has to say the same at each start, as today |
| A part that behaves only while watched | | | | sandbox, `reach`, reader for outside words |
| Files that change between look and copy | | | everything after step 3 is about the copy | |
| Keys in a definition by mistake | | `validate` refuses what looks like one, without repeating it. Only `agent.md`, `agent.lock`, `skills/`, `parts/` and `tests/` are ever read or packed | | |
| The agent changes its own `from`, `life` or `definitions/` | | | | outside its work area. **Only true after slice 0** |

Left open: a hole in git's own reader of packs. It runs as you. Putting `git fetch` into bubblewrap is possible, but then it can't see your ssh agent and helpers.

Your own git settings do count for a fetch, because private repositories need your keys. `url.….insteadOf` there can lead elsewhere. The digest still has to fit.

## 9. The command line

| | |
| --- | --- |
| `harness agent init [NAME]` | a first definition: a file if it ends in `.md`, or a folder. `--json` from the other form |
| `… validate [SOURCE …]` | everything that can be known without running it. Works without a home |
| `… show SOURCE` | what it is, put together, and where each line came from. `--json` |
| `… lock [DIR]` | section 5 |
| `… plan SOURCE [--as NAME] [--give all\|LIST] [--out FILE] [--offline]` | |
| `… apply FILE [--agree NUMBER]` | |
| `… install SOURCE [--as NAME] [--preview]` | plan, ask and apply in one. With `--preview` it is `plan` |
| `… update NAME [at REVISION] [--from SOURCE] [--preview]` | |
| `… diff NAME [SOURCE]` | against the version before, or another |
| `… give`, `take`, `rollback [N]`, `doctor`, `remove`, `bring NAME` | |
| `… test DIR` | the tests of its parts, in the sandbox, without a model |
| `… run NAME`, `run DIR` | chat with it. With a folder: update first |
| `… export NAME --to DIR`, `--archive FILE` | the definition alone. `--learned` adds the skills it wrote |
| `… fork SOURCE DIR`, `clean`, `backup`, `restore`, `move` | |
| `harness rename OLD NEW` | |

Exit: 0 done or nothing to do, 1 refused or wrong, 2 the command isn't one. `--check` with `plan` and `lock`: 1 if something would change. Errors go to the error output, as `FILE:LINE: what`.

Good:

```console
$ harness agent validate team
team/assistant/agent.md   fine
team/researcher/agent.md  fine. Based on assistant
$ harness agent update researcher at v1.3 --preview
researcher, https://example.org/team//researcher
  v1.2 9f0c1a → v1.3 c4419e

New, and not given
  look_every 1440      looks around by itself once a day, for up to $15.00 a day
  part search          may also: read from any public address
No longer asked for, and taken away
  run node
Different
  agent.md             12 lines, 3 new. `harness agent diff researcher` shows them
  skills/sources       1 file
  parts/notes.js       asks for the same
Still yours, and wins
  quiet 23:00-07:00    it says 22:00-07:30

Without `part search` the tool `search` is gone, because what it asks for now is another thing.
$ harness agent update researcher at v1.3
…
Give it all of this, some, or nothing? all / some / no: some
  look_every 1440? yes / no: no
  part search? yes / no: yes
researcher is at v1.3 now. `harness agent rollback researcher` goes back.
$ harness agent apply p.json
Nothing to do: researcher is just that.
```

Bad, each with exit 1 and nothing changed:

```console
$ harness agent validate .
agent.md:3: without the colon: `quiet VALUE`
agent.md:5: `owner` belongs to whoever runs the agent, and can't come with it
parts/search.says: this is about another version of search.js. harness part check parts/search.js --write
$ harness agent install https://example.org/x/y//z
Say which one: https://example.org/x/y//z at TAG, or a branch, or a commit
$ harness agent install https://example.org/x/y//z at main
parts/data is a link, and a link could lead anywhere
$ harness agent plan ../researcher --as ada --offline
There is an ada already, and it is another agent. Take another name with --as
https://example.org/parts//search at v1.2 isn't in the cache. Once without --offline gets it
$ harness agent apply p.json < /dev/null
This gives researcher something new: look_every 1440. Say --agree 9k2f-7qxd-m3vh-8t1c if you have read it
```

The two lines about line 3 and line 5 are what the prototype says, word for word.

### One resolver for all

`harness-agent --json` reads one question from its input and writes one answer. The commands above are the same questions with words around them.

```
→ {"do":"plan","source":"https://… at v1.3","as":"researcher","give":[]}
← {"plan":{…},"shows":[{"sign":"new","what":"look_every 1440","why":"…"}],"agree":"9k2f-…"}
← {"wrong":[{"file":"agent.md","line":3,"what":"…"}]}
```

- **The SDK** has one function for each `do`, which starts that program. No second reader in Python or TypeScript.
- **The page** starts it for `show`, `plan` and `doctor`. It doesn't `apply`: today a page changes no settings and no rights (docs/limits.md, docs/clients.md), and whoever has the page open isn't always the owner. It shows the command to type, with its number.
- **CI**, without a key or a home:

```yaml
- run: harness agent validate . && harness agent lock . --check && harness agent test .
```

- **NixOS**: a one-shot unit that runs `harness agent install SOURCE at COMMIT --as NAME --give LIST --yes` before the harness starts. It is harmless to run again, and `--give` is in the owner's own configuration, which makes it theirs to say. `--yes` works only with a list and a full commit. The definition may come from the Nix store as a folder. Agent OS keeps its private bundle out of that store, and here there is nothing private in a definition.

## 10. Which program

**A new one, `harness-agent`**, that runs only while someone types such a command. `harness agent …` starts it, as `harness part …` starts `harness-part`.

| Package | Touches | Has | Lines, a guess |
| --- | --- | --- | --- |
| `defs` | nothing | grammar, the table of names, putting together, digest, judging a tree, lock, plan, archive, JSON | 900 |
| `defs/fetch` | Clock, Fs, Process | folders, git, cache | 250 |
| `defs/cli` | Clock, Env, Fs, Process, Random, Stdio | apply and all commands | 700 |

It starts `git` for the network and `harness-part` to have a part say what it is, so it needs neither the network nor a script interpreter itself. That `defs` touches nothing is what the compiler checks, and most of section 11 rests on it.

Sizes, built like `make small`:

| | Now | With this | Budget |
| --- | --- | --- | --- |
| `harness` | 2,456 KB | **2,469 KB**, measured: `from`, parts and skills from `definitions/` 8 KB, `life` 5 KB. `asleep` isn't in it, a guess is 1 KB | 2,458 KB |
| `harness-agent` | | 355 KB for a prototype of 293 lines that reads folders and commits, makes digests and plans. **600 to 700 KB is a guess** for all of it | none yet |
| Everything installed | 6,520 KB | about 7,200 KB | 6,550 KB |

**Three budgets would break, `harness`, `tiny` and everything installed, and that isn't mine to decide.** `harness` needs 1.27 instead of 1.26, and has 2 KB left today. My first try, with `life` as a layer around the store's service, cost 27 KB for both. Inside `Store.key_of` both are 13. `tiny` has the store in it too and grows by 7 KB, from 872,504 to 879,384 bytes, which is 1.186 where 1.185 is allowed. The list of lives could be left out there, which I didn't try. The library will be alike.

The way without any growth of `harness`: `apply` writes today's files, `settings`, `agent.md`, `skills/`, `parts/`. Then there are six things to change instead of one, no way back in one step, one version of a part for the whole home, and your settings mixed with theirs. I advise against it.

## 11. What has to hold

**S** the compiler shows it by what a package may touch. **M** every case up to a bound, as for `core`. **R** random cases that shrink. **C** a disk that dies at every single write (`MemFs` with a layer around it). **T** an example. **B** broken on purpose, and a test has to notice, as `tools/mutants.py` does.

| | | How |
| --- | --- | --- |
| D1 | The same files give the same digest, from a folder, a commit or an archive, on any day and in any order | R, T |
| D2 | Two different sets of files never give the same text to hash | M over small sets. The lengths are in front |
| D3 | `defs` answers the same for the same input | S: no clock, no chance, no disk |
| D4 | Reading what was written gives the same values: head ↔ JSON, lock, archive | R |
| D5 | One lock has one text, and any other text is refused | R |
| P1 | A plan is applied only if it comes out the same, byte for byte, when it is made again | R: change any one input in between |
| P2 | Applying twice changes nothing the second time | C |
| P3 | After a crash at any write, the agent reads as wholly the old or wholly the new, and the next apply succeeds | C |
| P4 | No command of `harness agent` changes a byte of an existing `settings` | R over all commands, C |
| P5 | What rollback writes is what an earlier apply wrote | R |
| P6 | Neither apply nor rollback writes to `store/`, `files/`, `kept/` or `life` | C, by watching paths |
| G1 | **Every right that came with a definition is a line in `from`**, and what it asked for in vain is not | S, B: the harness reads nothing else |
| G2 | A line that asks is in `from` only if it is in `given` | M over the table of names, B |
| G3 | An update without a yes has no right that wasn't there before, and no changed part with `secrets` or `write` | M: pairs of definitions over a small set of lines |
| G4 | A restriction of a base or a definition is never lost by putting together | M |
| G5 | A name that isn't in the table is an error, whatever its value | R |
| G6 | An `--agree` fits one plan only | R |
| X1 | Nothing runs before the yes | S: what plans can't start a process but `git`. T: a definition where everything that could run leaves a mark |
| X2 | No name, link or size from section 8 reaches the disk | T, all of them. R over trees |
| X3 | Whatever a stranger wrote is shown without control characters | R |
| X4 | No error repeats a value | R, as for `settings` |
| I1 | Two agents of one definition share no byte that either can write | T, M over paths |
| I2 | A new version for one changes nothing for the other | T. Tried |
| I3 | A rename loses nothing and wakes nobody by the old name | T. Tried. M over rename, new, copy, remove and crash |
| I4 | One life is awake in one folder | M |
| L1 | A chain that comes back is an error and not a hang | M over small graphs |
| L2 | Offline, with a full cache, the plan is the same as with a network | T |
| L3 | A damaged cache is never used | C, one bit |
| N1 | No order of update, rollback, copy, restore and crash makes a routine fire twice for one time in one life | M with the clock played |
| N2 | Who is asleep does nothing unasked | M |

G1 is the one to be proud of, because it leaves nothing to believe: a hole in the reader of definitions can show the wrong thing, but it can't give anything that isn't in a file of yours in plain words. What it can't cover is the usual: files in the work area and money up to the default limits, which every agent has.

## 12. Left out

| | Why |
| --- | --- |
| Version ranges and a solver | One revision for each source. Two agents may have two versions, so nothing has to be agreed upon |
| Several bases | A diamond needs rules that nobody remembers |
| Conditions, variables, templates in a head | Then it is a program, and the plan can't be read off it. `{platform}` is the only one |
| Signatures | A signature says who, and today nobody could check that key. A commit and a digest say what. There is room for `came signed` later |
| MCP servers in a definition | They run outside the sandbox. First they need one |
| Another key for each agent under one name | `secrets: ["calendar"]` is the route `calendar` for the whole home, so two agents can't have two calendars that way. A real gap, and older than this |
| Looking for updates by itself | It would be a network call that nobody asked for |
| A catalogue | A repository with folders is one. `validate` finds them all |
| Applying from the page | See section 9 |
| Tests with a model | They cost money, so they aren't part of `test`. Scenarios of `exam/` in `tests/` would fit later |
| Compressed archives, and those that GitHub makes | Another reader for strangers' bytes. Git does it |
| Taking a definition's `forbid` away in `settings` | Fork it. A wall with a door for one is a wall with a door |
| Installing for all users of a machine | A home belongs to one |

## 13. In which order

Each can be the last one and is worth something.

| | | Good for |
| --- | --- | --- |
| 0 | `files` around or inside the home is refused, not warned about | everything here, and today |
| 1 | `life`, `harness rename`, `harness new` with a life of its own | a rename no longer loses a life. +5 KB, and `tiny` +7 |
| 2 | `defs` without lock and plan: `init`, `validate`, `show`, `--json`. `harness part check --write`. Heads for the packs and consumers | definitions in Git with CI. The harness doesn't change |
| 3 | `from` and `definitions/`, `plan`, `apply`, `install`, `diff`, `give`, `take`, `rollback`, `doctor`, `remove`, `clean`, from folders. D, P, G and X1 with it | several agents from one repository, two versions of a part, a way back. +8 KB |
| 4 | Git, lock, cache, `--offline`. X2 with it | agents of other people |
| 5 | `base`, `without`, `every`, `export`, `fork`, archives, `{platform}` | sharing |
| 6 | `asleep`, `backup`, `restore`, `move`. `harness copy` with it. N1, N2 | another machine |
| 7 | SDK, the page shows it, NixOS, the seven demonstrations of the assignment as tests | |

The demonstrations: two agents that share a part (3), rename (1), fork (5), offline on a new machine (5), refused rights (3), an upgrade that fails (3), a stranger's agent in a subfolder (4).

## What the attack on this design changed

I went through it once as someone who wants to break it.

1. **A plan file can be forged.** It carries its own `given`, and making it again would confirm it. Hence the number to agree to.
2. **A program from before opens a new home** and wakes the agent without its walls and its past. Hence `format 2` in `settings`.
3. **Rollback brings back a right that was taken away.** It asks again now.
4. **Grants in one file with the user's own lines** was my first draft. A `harness set` between plan and apply would have been lost, and `apply` would have had to merge. Hence two files.
5. **The digest of the source isn't the digest of the copy.** Everything after step 3 is about the copy.
6. **Provenance in a file of its own** would be a second rename. It is in `from`.
7. **A lost first line** made a whole head prose, with every `forbid` in it. Found by the experiment in section 2.
8. **git in a folder that someone gives you** runs what its settings say. We don't.
9. **The advice in an error was wrong**: a part from a definition that was touched said "decide with `harness part add`", which would have put another one in its place. It has to say `harness agent doctor`.
10. **"The same words" isn't "the same code".** A changed part with a key is asked about again.
11. **`harness check` only warns** when an agent can write its own settings. Without slice 0 all of this is paper.

What I couldn't settle: whether people will read a plan. If everything asks for five things, they type `all`. That is why so much counts at once, why an update shows only what differs, and why nothing asks for a yes that takes rights away.
