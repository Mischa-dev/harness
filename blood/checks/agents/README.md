# Agents that are defined in Git

For a repository with [definitions of agents](../../docs/agents.md). With each change it says whether they may go out as they are, and if not, why. Put it into the CI of the repository, or have an agent that edits definitions held to it.

```console
$ python3 checks/agents/.agents.py ~/our-agents --against origin/main
Doesn't hold: they may do no more than before, or somebody said yes to exactly that
news may do more than before, and nobody said yes to it:
    news: run python3
If that is right, these lines belong into agents.yes. A line that was there before doesn't count again.
Holds: an install without a network gives the same (news, coder)
…
```

It ends with 0 for yes, 1 for no, and 77 if it can't tell.

## What it looks at

| | A no if |
| --- | --- |
| The plan | it isn't the same the second time, or from another folder |
| The lock | `agent.lock` is missing or doesn't fit |
| The install | without a network, and with only the cache, something else comes out. Or what lies there isn't what its number says, which is worked out here a second time |
| An old plan | it is carried out although the definition has changed since. Or one that still fits is refused |
| The way back | after an update, `rollback` doesn't give what was there, to the byte. Or it touches what the agent worked on or what its owner set |
| A fork | it has the id of the first, or a file in common with it |
| What they may do | one of them may do more than at the revision that you name, and no new line says yes to it |
| Itself | anything but `harness-agent` and Git was started on the way, or a key was opened |

Each is tried in homes that it makes and takes away again. Yours is never touched, and the keys in those are only words. Each program that starts is seen, by the same way that a debugger uses.

`--live` tries them in a harness that runs, too, with a pretend model: each one answers, still knows what it was told after an update and after going back, and its fork knows nothing of it. That takes a few seconds and `bubblewrap`. Here the parts do run, each in its sandbox.

## To say yes

`agents.yes` lies at the top of the repository. The line that is missing is always in what the check said:

```text
# Who may do what, and since when
news: run python3   # for the charts, asked for by Ada
coder: part shelf 37ea6f40bb25ea2b4ac214374d7fbc8378a08997343184e46afbe3bcdc673b2d
```

- It has to be that line to the letter. A part has its digest in it, so a yes is for that code and no other.
- **Only lines that are new since the revision count.** A yes of last year isn't one for today. If the same is wanted again, write the line again with other words behind the `#`.
- A new line that nobody needs is a no as well. It would be a yes to something later.
- An agent is held against itself, wherever it was before: the same path, or the same `id` if it moved. One with a copy of another's `id`, and one that takes the place of another, are new and need a yes for all that they ask for.
- Less than before needs no line. Leaving out a `forbid` or a limit counts as more.

**Whoever may change `agents.yes` may say yes, and whoever may change the workflow may leave the check out.** On GitHub a pull request runs with the workflow that it brings along. So let somebody else review both. That is two lines in `.github/CODEOWNERS`, with "Require review from Code Owners" on, and the check required for the branch:

```text
/agents.yes  @your-reviewers
/.github/    @your-reviewers
```

## On GitHub

Copy [check.yml](check.yml) to `.github/workflows/agents.yml`. It needs no key and no account.

## For an agent that edits definitions

```sh
cp -r checks/agents ~/.harness/agents/ada/checks/defs
```

and into ada's settings:

```text
run python3
must defs with before run python3 .agents.py --before .before
```

The programs have to be somewhere that ada's sandbox can see. If they aren't below `/usr`, that is a line `programs /path/to/harness/bin` in `~/.harness/settings`.

Now the yes is in `checks/defs/.agents.yes`, which only you can write. It came with the folder. Leave it there even if it is empty, because it lies over anything of that name that ada makes. An `agents.yes` that ada writes means nothing. `before` is how it was when you asked, so a line of yours counts until you take it out.

`--live` doesn't work there, because a sandbox can't start another one.

## What it can't tell

- **Whether the words of an agent are good,** or what a model makes of them. No line shows that they have changed, so read them.
- **Whether its parts work.** `harness agent test` runs their tests, and the recipe does that too.
- **What a definition does with what it already may.** Only what grew is shown.
- **What is where nobody looks:** in a folder whose name begins with a dot, in `target`, `node_modules` and `__pycache__`, behind a link, or in a `.tar`. Don't install an agent from there.
- It compares the work as it lies there now, and not only what is in Git. What a definition takes from another repository is fetched once.
- It needs Linux and `git`, and a machine that lets a program watch its own children. Where that is forbidden it says that it can't tell.
