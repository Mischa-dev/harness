# Shelves: how parts get from one person to another

Status: built, on Linux. How to use it is in [parts.md](../parts.md#a-shelf). What stands under "What has to hold" was written before the code, and each line says how it is shown.

A shelf is a folder of plain files. It can lie on a disk, in a Git repository or behind any https address, and needs no server. You put things on it with `harness part publish`, and somebody else takes them with `harness part add`. You push it yourself: nothing here ever writes to anything but a folder on this machine.

## 1. What is on a shelf

```
shelf/
  index                      what there is, one block for each version
  calendar-1.0.0.tar         one plain archive for each
  calendar-1.0.1.tar
```

The index has the grammar of all our settings files:

```
# `harness part publish` writes this.
shelf 1
package calendar
  version 1.0.1
  kind part
  about Your calendar: what is on, and new appointments
  api 1
  asks key calendar, write www.googleapis.com
  size 11264
  sum 3fa9…64 letters
package rounds
  version 1.0.0
  kind part
  about Looks at your day each morning
  api 1
  needs calendar 1.0.0
  size 5120
  sum 77aa…64 letters
```

| Word | |
| --- | --- |
| `kind` | `part`, `skill`, `check`, `channel` or `model`. `agent` is kept for `harness agent` |
| `api` | the version of parts it is written for |
| `needs` | another package of this shelf, and the least version of it. As many lines as it takes |
| `asks` | what it asks for, in short, for `search`. See 4 |
| `sum` | SHA-256 over the content, section 2. The archive's name follows from name and version, so nobody has to believe an address |

A word that we don't know makes that one version unusable and says "needs a newer harness". The others stay usable. `shelf 2` would be unusable as a whole.

An archive has these files and no others: `package`, which is the block of the index without `size` and `sum`; the thing itself, as `NAME.js` or a folder `NAME/`; for a part `NAME.says`; and for a script its tests. A channel or a model is a folder with a `beside.json`, and has no `NAME.says`: that file says all that it may do, and holds whether the program likes it or not, because the sandbox and the broker are made from it.

## 2. One content, one digest, one archive

The digest is the one of [agents in Git](agents-in-git.md#5-the-lock): SHA-256 over all files in the order of the bytes of their paths, each as `file` or `program`, the length of its path, its own length, a line feed, the path, a line feed, its bytes. The code is in [`pack/`](../../pack), a package that touches nothing, and is meant for `harness agent` too.

The archive is a plain `.tar` with date 0 and owner 0. **The reader makes each header again from what it understood, and compares all 512 bytes.** So links, devices, long names of GNU, headers of pax and set-user-id have no code that could be wrong. They are only another header than the one we would have written. All of an archive is judged before the first byte is written to a disk.

## 3. Versions

- Three numbers, `1.4.2`. Two versions go together if their first number is the same.
- **A version never changes.** `publish` refuses other content under the same version. Each home writes down which sum it has seen for which version, and if a shelf says something else later, nothing is taken from that shelf any more, with both sums on the screen. The way out is to take the shelf away and add it again.
- **No solver.** What you ask for names the least versions of what it needs, those name more, and the largest that anybody named is taken. That is Go's minimal version selection. So a newer version on the shelf changes nothing by itself. Only `update` looks for newer ones, and only for what you name.
- What only an older version wanted, which isn't taken, isn't installed.
- `update` stays within the first number. It says when there is one with another, and `add NAME@2.0.0` takes that.
- A circle, two first numbers for one name, a version that isn't there, and one that you pinned are refused, and the message says who wanted what.
- `needs` is looked up on the same shelf only. So nobody can put a package of the same name on another shelf and have it taken. A name that is on two of your shelves has to be typed as `SHELF/NAME`, and so has any name while one of your shelves doesn't answer. Which one you get never depends on who is there today.

## 4. Rights

There is one path: `harness-part add` and `update`. The program `harness-shelf` searches, fetches, checks and unpacks into a cache folder. Then it starts `harness-part` on that folder, and gives it a note where it came from. It has no way to write a line into an agent's settings that gives a right.

**Nothing of a package runs before the yes.** A part has to run to say what it needs, so `publish` lets it say so on its author's machine and writes that into `NAME.says`, with the mark of the files it is about. `show`, `diff` and the question of `add` are made from that file, by the same code and in the same words as for any other part. After the yes the part runs for the first time, in its sandbox with nothing. If it says something else than its author wrote down, nothing is installed, and you see what it really says.

`asks` in the index is a claim for `search`. Nothing is decided by it.

A channel and a model are there once for the home, and go the same way: `harness-shelf` hands the folder to `harness-part`, which gives it to `harness-beside`. That one shows what is in `beside.json`, asks, and writes the mark into the main settings. Its version is the one in that file, so `--version` has to say the same or nothing.

A skill and a check give no rights. A skill is words that the agent reads. A check lies in `agents/NAME/checks/` and does nothing until you write its line. `harness-shelf` asks for a yes to both, because words can do harm too.

## 5. What is kept in a home

```
HOME/shelf/
  list                    your shelves, and what is pinned
  seen/SHELF              name, version and sum of everything it ever offered
  has/AGENT.KIND.NAME     where a skill or a check came from, and the mark of each of its files
  earlier/NAME/1          the versions before this one, up to 3, with their marks
HOME/parts/NAME.agreed     for each version that an agent has a yes for: where it came from, such as
                           `shelf SHELF NAME VERSION MARK`, what it may do, and the mark of its files
HOME/.lock                 held by whoever changes settings, for as long as that takes
~/.cache/harness/shelf/    indexes and unpacked packages by their sum. Can be deleted
```

A home without the folder `shelf` never starts `harness-shelf`, but for the words that are only about shelves.

**An update is one rename.** Before it, each agent that has the part gets both marks into its settings, `part dice OLD NEW`, because its owner has said yes to both. Then the new files take the place of the old ones in one step, and after that the old mark goes. Whatever dies in between, each agent has the old part or the new one, whole. `rollback` is the same way back, from `earlier/`, without a network. It asks only if the earlier one may do something that the present one doesn't, or if somebody had changed it before it was put away. It goes to the newest one with a smaller number, so saying it twice goes back twice, and `rollback NAME@VERSION` goes to any that is kept.

**A yes belongs to an agent and a mark.** What is new in an update is held against what each agent that gets it has a yes for. An agent whose part is off, or whose line says `any`, isn't touched. A file `NAME.agreed` from before this had one block without a mark, and is read as the one of the files that are here.

**Whoever changes settings holds the lock,** reads them after getting it, and never waits for a person or for the harness meanwhile. After a yes everything is read again. If the part or anybody's line for it isn't what it was when the question was asked, nothing is done. The function is `harness.line.alone`, and `backup` leaves the file out. A person with an editor doesn't ask for the lock.

**Two marks that a kill left** become the one that fits the files, as soon as `add` or `update` is said again. The origin is written before the first mark, so it is never the origin that is missing.

**A part from somewhere else** gets what the one before it kept and what you set for it. The question names both, without the values, and says how to take them away. They aren't dropped by themselves, because the usual reason is a part that moved from a folder to a shelf.

A skill or a check takes the same way without the marks: a finished folder is exchanged with the one that is there. Files that its owner put into it come along. If a file of the package was changed by hand, nothing is updated, and it says which.

## 6. Commands

| | |
| --- | --- |
| `harness part shelf add ADDRESS [NAME]`, `shelf list`, `shelf remove NAME` | an address is a folder, `https://…`, or a repository as `https://….git//FOLDER at REVISION` |
| `harness part search WORDS` | all words have to be in there |
| `harness part show NAME[@VERSION]` | also for what isn't installed |
| `harness part add NAME[@VERSION] [AGENT]` | and what it needs, each with its own question. A folder with that name right here comes first, as it always did |
| `harness part update [NAME]`, `diff NAME[@VERSION]` | `diff` shows new rights first, and then the lines of the files |
| `harness part pin NAME`, `unpin NAME` | `update` leaves it alone |
| `harness part rollback NAME[@VERSION]` | |
| `harness part audit`, `doctor` | `audit` runs nothing. `doctor` also has each part say what it is |
| `harness part export FOLDER`, `import FOLDER` | a folder that is a shelf itself, with a list of what is installed |
| `harness part publish PATH --to SHELF [--version V] [--needs "NAME V"] [--kind check] [--about WORDS]` | without `--version` it is one more than the last. Its tests have to pass |

## 7. Threats

| A shelf or its author | What happens |
| --- | --- |
| puts a link, device, `..`, absolute path, second file of the same name, wrong size or a bomb into an archive | refused before anything is written |
| offers another content for a version that you have seen | refused, with both sums |
| has another content than the index says | refused by its sum |
| has another `package` inside than in the index | refused |
| writes terminal codes, text that runs backwards or a screen full of words into `about` | shown without them, on one short line |
| lies in `.says` | you see the lie and say yes, then the part says something else, and nothing is installed |
| lies in `asks` | `search` shows the lie. `show` and the question don't |
| has an endless index | 4 MB, 30 s |
| lets an address lead elsewhere, or into your own network | not followed, by `git` neither. Private addresses are refused, also behind a name. `git` gets the very address that was looked at |
| is a repository without end | 1 GB for each file that `git` writes, and a cache that has 1 GB is begun anew |
| puts signs that nobody sees into what you are asked | they are spelled out, as `\u{200b}` |
| offers old files under a new version | refused: the archive has to say the version itself, also when its content is in the cache already |
| is named in a folder that you import | asked for by itself. Without a yes, or if it says something else than the folder, what comes is noted as "an import". What you have seen from your own shelves is only compared, never written |
| takes a name that another shelf has | you have to say which shelf |
| names a version that asks for more | not taken before `update`, and then the new rights stand first and need a yes |
| hides that there is a newer version | not noticed. A shelf can always say nothing |
| has a part that behaves only while watched | the sandbox and `reach`, as for any part |
| packs a channel or a model that asks for more in a new version | the new lines stand first, and it needs a yes. Until then the old one runs |
| is a repository with hooks, filters, links or submodules | nothing is ever checked out. A file is read out of the commit by `git cat-file` |
| has an address or a revision that `git` would take for an option | refused before `git` starts |

What this can't close:

- **Behind a proxy** the proxy looks up the names, so it has to refuse private addresses itself.
- **`ssh://`** goes where your own ssh settings say. Only what you typed yourself or said yes to is asked for.
- **Your own settings of `git`**, such as `insteadOf` or a setting for one address, count.
- **The limit is for each file.** While it fetches, `git` can have two or three such files, and its memory has no limit.
- **Letters that look like others** are shown as they are. So are the joiners inside an emoji and between two letters of Arabic and Indian scripts, where they belong. One bit can hide in each such place.

An https address inside a private network can't be a shelf any more, nor one with a password in it. A clone in a folder can, and so can `ssh://`.

## 8. What has to hold

**M** every case up to a bound. **R** random cases. **C** a disk that dies at every single write. **T** an example. **B** broken on purpose, and a test has to notice.

| | | How |
| --- | --- | --- |
| D1 | The same files give the same digest and the same archive, in any order | R |
| D2 | No two contents have the same text to hash | M over 360 small ones |
| D3 | What is packed comes out the same, and an archive with any byte changed is refused or has another digest | R, each byte |
| D4 | No link, device, absolute path, `..`, large or endless archive reaches the disk | T over each kind and each field, B, and a hostile shelf |
| V1 | The version taken is the largest that was named by anything that can be reached from what was asked for, and nothing is installed that nobody needs | M over all small graphs, against a definition that is written differently |
| V2 | A newer version on the shelf that nobody names changes nothing | M |
| V3 | Circles and conflicts say who wanted what | T |
| V4 | A version whose sum changed is refused, by `publish` and by every home that saw it | T, B |
| U1 | After a crash at any write of an update or a rollback, every agent has the old part or the new one | C |
| U2 | An update that asks for more never lands without a yes | T, B |
| U3 | Nothing of a package runs before the yes | T: a package that leaves a mark wherever it could |
| U4 | What a part says when it runs is what its author wrote down, or it isn't installed | T, B |
| U5 | What `rollback` brings back is what was there | T |
| S1 | What a stranger wrote is shown without control characters | T |
| S2 | Reading an index that was written gives the same | R |
| U6 | What one agent said yes to gives nothing to another | T, B |
| U7 | Changes at the same time are all there afterwards, and an `off` stays | T, B |
| U8 | After a kill at any rename, the same command again leaves one mark, the right one, and the origin | T, each rename |
| N1 | A home without a shelf never starts `harness-shelf` for `add`, `update` and `show` | T |

The tests are `pack/pack_tests.blood` (D), `shelves/choose_tests.blood` and `index_tests.blood` (V, S2), `full/land_tests.blood` for parts and `shelves/place_tests.blood` for skills and checks (U1), and `full/shelves.py` with real programs (the rest, with a shelf that lies in 38 ways). What is broken on purpose is at the end of `tools/mutants.py`.

Not checked: a repository over `ssh://`, any shelf on a real server, and anything but Linux.

## 9. Left out

| | Why |
| --- | --- |
| Signatures | They say who, and nobody here could check the key. A sum says what |
| Ranges such as `^1.2` | See 3 |
| Compressed archives | One more reader for strangers' bytes. Git and https compress on the way |
| Programs for several machines in one package | `run` is one line. A compiled part is published under a name for each |
| Two people who publish into one folder at the same moment | The index of the second wins, and the first has to publish again. With a repository, Git says so |
| A word when something that others need is removed | `remove` takes it away, and the part that needed it goes on without it. A shelf that doesn't answer couldn't tell |
| Taking a version back | Remove its block. Who has it keeps it, and `audit` says so |
