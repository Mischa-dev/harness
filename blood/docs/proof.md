# When work counts as done

A model says "Done. All tests pass." because it believes so, and sometimes because nobody looks. So an agent here can't call its own work verified. You write down what has to hold, the harness checks it when the agent means to end, and the answer carries a line that only the harness can write.

```text
must tests run python3 -m unittest
```

With this line in `agents/ada/settings`, an answer that comes after a change to her files ends like one of these:

```text
[Checked by the harness: verified. `tests` holds (12 tests). This is about work 27fc8717a25d.]
[Checked by the harness: not verified. `tests` fails (12 tests). This is about work c1ff3d392cc9.]
[Checked by the harness: not verified. `tests` couldn't be checked. This is about work 27fc8717a25d.]
```

Without such a line nothing is checked, nothing is claimed, and it costs nothing.

## What you can ask for

| | |
| --- | --- |
| `must NAME run PROGRAM ARGUMENTS` | this has to end well. Arguments with spaces are a list: `run ["python3","-c","print(1)"]` |
| `must NAME least 12 run …` | and so many tests have to have run |
| `must NAME within 300 run …` | in so many seconds, 600 by itself and 3600 at most |
| `must NAME same PATHS` | these are as they were when the turn began, also after a restart or a worker in between |
| `must NAME file PATHS` | these are there and not empty |
| `must NAME part PART TOOL` | [a tool of a part](parts.md) looks. A part can ask a server, which a program in the sandbox can't |
| `must NAME with before run …` | the check finds the work as it was when the turn began in `.before` |
| `must NAME with did run …` | the check finds what was done in this turn in `.did.json`: each call, what came back, and whether it worked. It comes from the harness's log, whatever the agent says |
| `must NAME you QUESTION` | you look, and say so with `harness proof ada yes NAME` or `no NAME WHY`. A no goes back to her with its reason |
| `should …` | the same, but it is only told, and decides nothing |
| `aside NAMES` | folders and files of these names aren't part of the work, such as `aside build`. `.git`, `target`, `__pycache__` and `.pytest_cache` never are |

Files in `agents/ada/checks/tests/` are laid over the copy that the check `tests` runs on. An agent can't open them itself, and a line that it writes for a worker never gets them, whatever its name is. [Its own code runs beside them](limits.md), though. So it can change its own tests as it likes, and yours still count. If you put a link there, the check gets the file that it leads to, as it is then. Files and parts that [came with the agent's definition](agents.md) are only for rules that came with it too, and never for one of yours.

A check says what it found with its end: 0 for yes, 77 for "I can't tell", anything else for no. What it writes to `.evidence`, such as pictures, is kept for you, and `harness proof ada` says where.

With `with did` or `part`, a turn that only sends something is looked at too, although no file changed.

A part is asked through one of its tools, which gets `work` with `args`, the words after the tool, and `did`, the calls of the tools that those words name and nothing else. It answers `{ holds: true | false | null, why: "…", tests: 3 }`. What it says of a failure is for you: the agent only hears that something isn't so, because these words come from outside.

## Checks that are there already

They are in [checks/](../checks), one folder each. Copy one, add your own files to it, and write its line:

```sh
cp -r checks/coding agents/ada/checks/code
```

| | Says yes only if |
| --- | --- |
| [coding](../checks/coding/.coding.py) | your tests for the problem failed on the work as it was and hold now, the tests that were there before hold as they were, and no file changed that has nothing to do with it |
| [page](../checks/page/.page.py) | somebody with a mouse and a keyboard gets through the page in a real browser, and it still knows everything after it was loaded again and its server started again. Pictures are kept for you |
| [actions](../checks/actions/witness.js) | what was sent is really there at the service, once, with the right words and at the right moment. It is a part |
| [research](../checks/research/.research.py) | each source was really opened, each quote is in it, and each number follows from its data |
| [delegation](../checks/delegation/README.md) | everything that any worker was hired for still holds at the end, over days and restarts, whoever changed it since, no two of them say different things, and the whole holds too. `setup.py add AGENT` puts it in |
| [agents](../checks/agents/README.md) | [agents that are defined in Git](agents.md) may do no more than before, unless somebody said yes to exactly that. Their lock fits, an install without a network gives the same, and there is a way back from every update. Also for your CI |
| [cited](../packs/research/README.md#the-check) | the same for an agent with the library of the pack `research`, which kept what each source said. `setup.py research AGENT --report FILE` writes its line |

Each says at its top how it is used and what it can't tell. `python3 checks/test.py` shows each of them refusing work that only looks right: code whose own tests pass while it is broken, a booking whose answer got lost and that was made twice, a button that is there and can't be seen, a report whose average is wrong.

For one request only, it comes with the words. That works without any line in the settings, and adds to those that are there:

```sh
harness ask ada --must "tests run python3 -m unittest" "make add work"
```

It ends with 0 if the work is verified and with 4 if not, so a script needs to read nothing. A client sends `"must":["tests run …"]` beside `"say"`.

## Afterwards

`harness proof ada` shows what was found last, with what each check said, and whether the work is still the same. It ends with 0 only if the work that is there now is verified.

The log and the pages show each past answer with the line that it went out with. An answer that was held back says so there, because you never got it.

`harness proof ada accept only a draft` says that you take it as it is. That is kept beside the finding and changes nothing about it: it goes on saying `failed`.

### If an earlier attempt was better

An agent that is sent back sometimes makes it worse. So of an answer that isn't verified, `harness proof` also says this:

```console
$ harness proof ada
…
Attempt 1 of 3 was better: `one` held then and doesn't now.
  what was different:     harness proof ada diff
  put it back as it was:  harness proof ada restore
```

`diff` changes nothing. `restore` makes her files what they were at that attempt, and looks at them again while you watch. What was there before that is kept in its place, so the same words once more bring it back. **Nothing is ever put back unless you say so, and it never becomes `verified` by that.** `harness proof` goes on saying what was found, and that the work has changed since. For a yes, it has to be checked at the end of one of her turns, like all work. She hears from the harness that you did it, and while she or a worker is busy it is refused.

- The best attempt is the one with the most `must` lines that held, and of those the first. With one `must` there is no better and worse, so nothing is kept. `should` lines don't count.
- If something fails that held at an earlier attempt of the turn, she is told that too, beside what the check says.
- The copy is in `~/.harness/proof/before/`. There is one for an agent at most, up to 256 MB or 50,000 files, and while `restore` or `diff` is at it one more. Of more than that you only hear that it was better. It goes as soon as the work is verified, with the next work that is checked, and with the agent.
- What `aside` and `secret` name isn't in the copy. So it isn't shown, and `restore` leaves it as it is, also if you named it only since that attempt. A link comes back as a link, and nothing is written through one.
- If somebody changes a file while `restore` is at it, that file stays as they made it, and `restore` stops and says so. What was there before is then in `NAME.left` beside the copy.

## What happens

1. When a turn begins, the harness takes a digest of the work, and of each path that a rule names, even if it lies in `target` or is `secret`.
2. The agent works. When it means to end, its answer is held back.
3. The work is copied, and each check runs on the copy, in the sandbox, without a network. What it finds is about that copy, and not about what the folder is by then. What it leaves behind is thrown away.
4. The work is looked at once more. If it isn't what was checked, all is checked again.
5. If something fails, the agent gets back what the check said. That happens up to three times, and not for work that hasn't changed since.
6. The answer goes out with what was found. If it still fails, you hear the answer and the failure, because half of the work may be of use to you.

If nothing was changed in a turn, nothing is checked, and an answer to "what time is it?" has no such line.

## Workers

An agent with a `must` is told that it can hold its workers to something too. A line of its own in the task, such as `must tests run python3 -m unittest`, is checked by the harness before the report comes, and the report ends with what was found. The programs are only those that the agent may run itself.

A worker with a copy of the work area (`git yes`) is held to your `must` lines as well, because its copy becomes a branch. In the work area that all share it is held only to what it was hired for: half of the work can't pass all tests yet. While workers are at it, her own answers say `not yet` and nothing is checked. When the last of them is through, the whole is checked against all that you asked for at the start, however well each half held by itself. What counts in the end is the work as a whole, which is checked when the agent answers you, whatever its workers said.

A worker's own lines are checked once, when it is done. Nobody looks at them again after a later worker or the next request has changed the same files. [The check `delegation`](../checks/delegation/README.md) does.

## What each word means

| | |
| --- | --- |
| `verified` | the harness saw every `must` hold, for exactly the work that is there now and by the rules that count now |
| `failed` | at least one doesn't hold. A failure isn't taken back by trying the same work again until it passes, by asking for more in between, or by handing it to a worker |
| `unclear` | at least one couldn't be checked: the program is missing, it took too long, it was killed, no test ran, all of them were left out, or a definition hides something from the check and you haven't said yes to that |
| `waiting` | all else holds, and something is for you to say |
| `stale` | the work or the rules changed while it was checked, more than three times |

A client gets it as a line of its own, `{"proof":"verified","work":"27fc…","found":"[Checked by …"}`, before `said`. A part with a loop of its own can ask beforehand with `host.call("checks")`, which decides nothing.

## Why you can rely on it

- **The model has no way to say it.** Its own words are searched for that line, and it is taken out, whatever signs, spaces or line ends are between its letters. That goes for its answer, its messages, its words while they come, the names of its files, and the log. The verdict comes from one function, `Goal.verdict` in [core/proof.blood](../core/proof.blood), and everything that ends a turn goes through it: our loop, one of your own, a restart, a stop.
- **Every order of events was tried** in a model with two edits by the agent, one by somebody else, changed rules, a crash, a stop, a check that can't answer, more asked for in passing, and a yes or no of the owner. That is closed: [core/proof_model_tests.blood](../core/proof_model_tests.blood) goes through all states there are, with the program's own functions, and fails if it had to leave any out.
- **It is proven for turns and work of any length**, of a model in Lean that is compared with the program: [what exactly](guarantees.md#completion-and-evidence). The two functions that turn findings into a verdict, and the verdict into what happens next, are compared as compiled code.
- **It fails when it is broken.** `python3 tools/mutants.py` breaks the decision and the checks in 93 ways, one at a time, and a test has to notice each.
- **You can watch it.** `python3 demo/assurance.py` has a piece of work verified, then changes the work, the rules, the owner's test and the checker, one at a time, and lets a later worker change what an earlier one did. The verdict is gone each time. It also plays the cases that got through before this existed, with the programs from then if you have them.
- **All that a rule looks at is part of what the verdict is about.** That is the work, the paths that the rule names, the files for the check, the program and every path outside that its line names. If one of them changes, `harness proof` no longer says yes.
- **Somebody tried to get past it.** `python3 reviews/claims.py` has their attacks and ours, on real programs. Each of them worked before it was closed.
- **It was tried on real programs.** `python3 proof/test.py` has the cases that got through before: a missing checker, a test that fails, no tests at all, and a pass from before the last change. `python3 proof/false_success.py` shows them on a harness without this, and with `--must` that today's calls none of them done.

What isn't proved: that a check is a good one, that the work does what you meant, and that the programs which run it are right. Code that is tested runs in the same process as its test, so work that is made to deceive its own test can. Take checks that look from outside if that matters to you, and keep them in `checks/`.

## What it costs

`harness-prove` does the looking. It is a program of its own that is started for agents with a `must` and for nobody else. At rest nothing runs. A turn that changes files costs one pass over the files to take the digest, two more and a copy at its end, and your checks. If something fails while something else holds, one more copy is kept. For 5,000 files of 8 KB that was half a second a turn, and for 40,000 files of 4 KB it was 2 to 5 seconds, on a machine that was busy with other things. Each file is really read each time. A date or a size that looks the same would be quicker, and a program can set both.

## What it is worth

The word is as good as the check. We took a function out of 42 real libraries, with the tests that would show it, and let a cheap model repair them. Held to half of those tests, 82% of the other half passed too, against 74% without any check. That costs 1.4 times as much.
Held only to the tests that were still there, nothing changed. "Verified" stood on work that was right in 58 of 76 turns with the first kind of check and in 20 of 40 with the second. "Failed" was right each time. The [journal](journal.md#what-a-check-is-worth-with-a-real-model-26-december-2026) has it all.

So write a check that would fail today. One that passes already tells you only that nothing else broke.
