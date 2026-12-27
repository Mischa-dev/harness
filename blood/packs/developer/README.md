# The developer

What one of your agents needs to work on code each day: a copy of your repository with a branch of its own, your project's tests, a language server, checkpoints, a review, and a push after your yes.

Tried on this machine with real git, pyright and typescript-language-server, and the coding programs codex, opencode and pi with a pretend model. No real GitHub, GitLab, Gitea or Forgejo was ever asked. [What was tried](#what-was-tried) has the list.

## Set it up

You need Linux with bubblewrap, git, and Python 3.11 or newer (tried with 3.11 and 3.13). The pack installs nothing else.

```sh
harness new dev packs/developer                       # or use an agent that you have
packs/developer/setup.py worktree dev ~/code/shop     # a copy, on the branch dev/work
packs/developer/setup.py code dev                     # the language servers that you have
packs/developer/setup.py check dev --tests "python3 -m unittest" --old-tests tests
packs/developer/setup.py plan dev                     # a plan before it changes anything, when you want one
packs/developer/setup.py rules dev                    # it sees the rules of your project before it changes a file they are about
harness restart
```

What a project needs from npm, PyPI, crates.io or Go, the agent can only fetch if you say so: `harness set dev run npm`, then `harness set dev reach npm`. Is `npm` in a folder such as `/opt/node22`, `programs /opt/node22` in `settings` lets it be seen. It then reaches [this registry and nothing else](../../docs/settings.md#where-its-programs-may-go). To look at a server that it starts, give it [a box with a port](../execution/README.md#a-network-for-a-box).

Only the first two lines are needed. `harness new` also names the parts `developer`, `forge`, `plan-first` and `project-rules`. Leave them to `setup.py`, which gives them to the agent with what they need.

When it is done:

```sh
packs/developer/setup.py bring dev       # its branch into your repository, as dev/work
git diff main...dev/work
```

Your checkout isn't in its reach, and `bring` only writes that branch. Your files, your index and the branch you are on stay as they are.

### Why a copy and not `git worktree`

`git worktree` writes into your repository and shares its settings and hooks, and the harness's own `git` only works in a folder with a `.git` of its own. So this is a clone, with no hard links, no hooks and no submodules. It costs the disk space of a second copy. Submodules are empty folders in it, and files of git-lfs are only pointers. Nothing that you haven't committed is in it.

## What it gives the agent

| | |
| --- | --- |
| `/skills/developer/test` | finds the project's tests and runs them, in the sandbox and without a network. It answers with one line and JSON: what ran, what failed with file and line, what was skipped. `NOBODY CAN TELL` when no test ran or the run broke off |
| `code` | problems, definition, references, types, outline |
| `rename_symbol` | another name in all files at once. If one file doesn't fit any more, none is changed. `/undo` takes it back |
| `checkpoint`, `back` | all files as they were before each turn, also those a program changed. The last 60 |
| `update` | your own branches, as `home/BRANCH` |
| `review_check` | refuses findings whose file, line or words aren't in the diff |
| `push`, `preview` | one branch, one commit, after your yes |
| `coder`, `work`, `bring` | a task for another coding program |

After an `edit` or `write` the agent is also told of errors that the language server didn't find before.

For you, in the chat: `/checkpoints`, `/checkpoints 3`, `/back 3`, `/review` and `/review main...dev/work`. `/review` asks a model that knows nothing but the diff. What it finds has to stand in the diff. That says that the line exists, and not that the finding is right.

The test runner knows unittest, pytest, `node --test`, jest, vitest, mocha, go, cargo, maven, gradle, phpunit, rspec, rake and make. For rake and make it can only count, and shows the end of what they said instead of a file and a line.

## A plan first

`plan: add a login` gets you a plan. Until you say `go`, the harness refuses every tool that could change something, for the agent and for its workers, scripts and parts. So it isn't up to the model to keep to it. `go, but keep the old name` is a yes as well, and `go through it again` isn't. `/plan` does it for all that follows, and `/plan off` ends it.

Meanwhile it reads, looks at the history, asks the language server, sends workers to read, and writes to you. It can't run programs, not even your tests. If you have a tool of your own that only looks, name it: `harness part set plan-first also "dev__code, dev__checkpoint, dev__preview, shop__prices" dev`.

It works for any agent: `harness part add packs/developer/parts/plan-first.js NAME`.

## The rules of your project

The harness tells an agent that there is an `AGENTS.md` in its work area. Whether it reads that is up to the model. With `setup.py rules` it isn't: the rules come with the first file that it looks at, and until then `write`, `edit` and `move` are refused there and say what to look at.

- They are taken from the top of the work area down to the folder of the file, one from each folder. The last counts where two differ.
- The first of these that a folder has: `AGENTS.override.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, `.github/copilot-instructions.md`. `harness part set project-rules names "AGENTS.md, RULES.md" dev` names others. A line `@AGENTS.md` in one brings in that file.
- Rules that changed, or that were put away to save room, are shown again.
- A worker sees them with the first file that it looks at. If it changes one without a look, it is only held back if the agent hasn't seen the rules either.

Not seen: `.cursor/rules/`, rules of your own for all projects, and files that a program changes. Whether the model keeps to what it has read is up to the model. This was tried with a pretended one only.

It works for any agent: `harness part add packs/developer/parts/project-rules.js NAME`.

## Its work only counts when your tests hold

`setup.py check` puts [checks/coding](../../checks/coding) in front of the agent. `--old-tests` is the part that matters: the tests are run as they were before, too. An agent that breaks something and changes the test to fit doesn't pass. This is tried from start to end in `tests/test.py`, with a broken repair whose own changed tests pass.

## Push, and merge requests

```sh
packs/developer/setup.py remote dev https://gitlab.example.com/team/shop.git --key ~/keys/shop
packs/developer/setup.py forge dev gitlab https://gitlab.example.com team/shop --key ~/keys/shop
packs/developer/setup.py forge dev gitea https://git.example.com team/shop --key ~/keys/shop       # also Forgejo
```

- The question shows the branch, the commit, and what goes out: every commit that the other side doesn't have, also one of yours that you never pushed, and each file in them, also one that is gone again by the last. For that it asks the other side first. The yes is for that commit. If the branch has moved since, nothing is pushed.
- Never `main`, `master` or the branch named with `into`, and never by force.
- The key goes to the host you named and to no other, also if that one sends git elsewhere. The agent never sees it.
- If the line breaks while it pushes, it looks what is there now. If it can't, it says that nobody knows. A merge request whose answer was lost isn't opened a second time.
- What others say in a merge request goes to a reader first, and not to the agent as it is. A merge request from somebody's copy of the project isn't taken for yours, whatever its branch is called.
- If a push fails, the agent hears in our words which kind of failure it was. What the server said is in `developer/NAME/said`, for you.

For GitHub, `remote` works the same, and [github.js](../../sdk/examples/js/github.js) opens the pull request.

Make a key that can do this for one project and no more. `remote` reads it from your file, which only you may read. `forge` puts a copy into the harness's `keys/`.

## Another coding program as a worker

```sh
packs/developer/setup.py coder dev cody codex --model MODEL --route ROUTE       # or claude, opencode, pi
```

It runs in a box, on a copy of the agent's files, with no network, none of your settings and no key. It can ask one model over one route of your `broker.settings`, and only so often. Its own sign-in with a subscription can't be used here. The agent reads the diff and brings what is good.

**What a coder costs isn't in the agent's daily limit.** The limit is the number of requests, 60 for each task unless you change it. Without `--ask`, the agent gives it tasks without asking you.

## Lines you can add

They stand in `developer/NAME/dev` in the harness's home. `--line "memory 2000"` adds one while you set it up.

| Under | Line | |
| --- | --- | --- |
| the top | `checkpoints no` | none at all |
| the top | `tell no` | the agent isn't told when a coder is over |
| `language` | `memory 4096` | MB for each of its processes |
| `language` | `patience 60`, `settle 0.6` | seconds to wait for an answer, and for more problems after the first |
| `language` | `see FOLDER`, `env NAME=VALUE` | what else it can read, and its variables |
| `remote` | `into main`, `never BRANCH` | branches it never pushes to |
| `remote` | `ssh -i PATH` | more for your own ssh |
| `coder` | `requests 60`, `seconds 1800`, `memory 4096`, `output 50`, `at_once 1` | the limits for one task. `memory` and `output` are in MB |

And in the agent's settings: `set developer problems no` and `set developer checkpoints no` stop what happens by itself and leave the tools.

## What it costs

From `tests/measure.py`. Bytes are the same anywhere. The times are of a busy machine.

| | |
| --- | --- |
| each request of the agent, with a copy, tests and checkpoints | 4,276 bytes more, on 7,669 |
| the same with a language server | 4,949 bytes more |
| the same with a place to push to | 5,569 bytes more |
| see a test fail, repair it, see it hold, commit | 8 requests to a pretend model |
| the server | 112 ms to start, 13 MB, and it ends after 10 minutes without a question |
| a checkpoint of 2,000 files | 277 ms the first time, 58 ms with one file changed, 36 ms with none |
| pyright on 3 small files | 1.5 s for the first answer, 123 MB while it runs |

## What is in the way of a hostile repository

A repository can hold hooks, filters, settings, links and names that make git or an editor run something. Git runs here with none of the repository's hooks, filters, pagers or helpers. File names are arguments and never a line for a shell. Nothing is read or written through a link that leads out. The language server sees the work read-only, without a network, and without what you marked `secret`. The tests of a project are its own code: they run in the harness's sandbox.

## Take it away

```sh
packs/developer/setup.py off dev code          # or check, remote, forge, checkpoints, or a coder's name
packs/developer/setup.py remove dev
```

`remove` refuses if the agent has commits or changes that you don't have yet, and says which. `--erase` takes them away too. Afterwards the files of the harness are what they were before, byte for byte.

## What was tried

| | |
| --- | --- |
| **For real** | git. The runners unittest, pytest, node, go, cargo, jest 30.5.2, vitest 5.1.2, mocha 12.0.3, rake (once by hand) and make. The language servers pyright 1.1.414 and typescript-language-server 6.1.0. The programs codex 0.180.0, opencode 1.19.6 (its line before the present one) and pi 1.12.0, each with a pretend model and one small change |
| **With a stand-in** | GitLab and Gitea, made after their documents. A push over http with a key, to a small server over real git. phpunit, maven and rspec. Claude Code's output format |
| **Never** | A real GitHub, GitLab, Gitea or Forgejo, also not for a push. A push over ssh. gradle. All other language servers that `setup.py code` knows: rust-analyzer, gopls, clangd, ruby-lsp, solargraph, intelephense, phpactor, jdtls, lua-language-server, zls, basedpyright, pylsp, jedi, vtsls. A coder with a real model. macOS and Windows |

```sh
for t in test test_server test_forge test_runners test_coders; do python3 packs/developer/tests/$t.py; done
DEVELOPER_LSP=FOLDER python3 packs/developer/tests/test_server.py      # with real language servers in FOLDER
DEVELOPER_CLI=FOLDER python3 packs/developer/tests/test_coders.py      # with real codex, opencode and pi
DEVELOPER_JS=FOLDER python3 packs/developer/tests/test_runners.py      # a node_modules with jest, vitest and mocha
python3 packs/execution/tests/broken.py                                # takes guards out, and shows that a test fails
```
