# Memory

The assistant's memory is plain files in its home folder. You can read and edit every one of them, and so can it. Nothing is hidden in a database: the database only holds an index over the files, and the index can be thrown away.

This page says what the model sees and when, how notes are found, how the files are kept tidy, and how every change can be looked at and undone.

## In short

| What | When the model sees it | Where it comes from |
|---|---|---|
| `state/USER.md`, `state/MEMORY.md` | Every session, whole | The system prompt |
| `SOUL.md`, the area pages in `areas/` | Every session, whole | The system prompt |
| `state/handoff.md` | At the start of each new conversation | The state block |
| Notes that share words with the incoming message | Before the turn, a few at most | Recall (`src/parts/memory.ts`) |
| Everything else under `state/` and `areas/`, and past conversation | When the model asks | The `recall` tool |
| Past conversation only | When the model asks | The `search_history` tool |

All of it is under version history, so a change can be seen and undone (`src/parts/versions.ts`).

## The files

```
<home>/state/USER.md         who you are and how you like things done
<home>/state/MEMORY.md       facts it needs again, kept short: an index, not an archive
<home>/state/notes/          anything longer, one file per subject
<home>/state/journal/        one file per day, written by the evening reflection
<home>/state/handoff.md      what tomorrow's session must know first
<home>/state/skills/<name>/SKILL.md   how to do a job it has done before
<home>/areas/                your direction pages (it can read them, not change them)
```

The model writes these with its ordinary file tools. You write them with any editor, or in the dashboard.

## What is shown every session

`USER.md` and `MEMORY.md` are in the system prompt of every session. Each has a size it is meant to stay under (`memory.limits`, 6,000 characters by default). A file is shown up to twice its limit and cut after that.

When one of them is over its limit, the model is told so in a prompt section called `memory-size`: which file, how long it is, how far over, and to tidy it at the next reflection by moving detail into a note under `state/notes/` and leaving one line that points to it. What is moved out stays findable, because notes are indexed.

`GET /api/memory/health` shows the same thing to you:

```json
{
  "files": [{ "path": "state/USER.md", "chars": 2140, "limit": 6000, "over": false },
            { "path": "state/MEMORY.md", "chars": 7412, "limit": 6000, "over": true }],
  "indexed": { "files": 38, "chunks": 211, "at": 1797322717000 },
  "recall": { "enabled": true, "max": 5 }
}
```

`indexed.at` is when the index last changed.

## Recall before a turn

With `memory.recall` on, the assistant looks up the incoming text in its notes before the model runs, with no model call. The best `memory.recallMax` pieces are put under the message in a block:

```
<recalled>
Notes that may bear on this. They are your own earlier notes, check them before relying on them.

/home/you/.assistant/state/notes/boat.md, line 3, under "Boat > Winter", last changed 2026-12-13
The boat goes into the shed at Hallberg yard in October.
</recalled>
```

The rules, so you can predict it:

- **Which turns.** Your chat messages, schedules it set, tasks handed to workers, and outside events (`settings.recall.kinds`). A routine gets none: its prompt is instructions, not a question.
- **Which notes.** Only files, never conversation. Never a file the model already sees whole (`settings.recall.shownWhole`: USER.md, MEMORY.md, the handoff, the area pages).
- **How close.** A note must contain at least two different words of the message that count (`settings.recall.minTerms`). Words like "the" and "please" do not count, and neither do words that appear in more than a quarter of all your notes. A message with only one word that counts needs that one. If nothing is close enough, nothing is added.
- **How much.** Each piece is cut to `pieceChars`, and the whole block stays under `blockChars`.
- **Not twice.** A conversation is not handed the same piece again. A note that has changed since counts as new.

The block is part of the turn's prompt, so the inspector shows exactly what was recalled for any turn. `GET /api/recall?q=<words>&auto=1` shows what would be recalled for some words without sending a message.

## Recall on request

The model has a tool, `recall({ query, max? })`. It searches every indexed file and past conversation, and each result names the source (`note` or `conversation`), the file, the line and the heading, so the model can open the file and read the rest.

You have the same search:

- `/recall <words>` in chat prints the best matches, one or two lines each.
- `GET /api/recall?q=<words>&max=<n>` returns them:

```json
{ "hits": [
  { "source": "note", "path": "state/notes/house.md", "line": 3, "heading": "House > Keys",
    "text": "The spare key is with Ana next door.", "at": 1797236317000, "score": 1.4312 },
  { "source": "conversation", "path": "conversation", "line": 812, "heading": "Sam",
    "text": "I gave Ana the spare key last week", "at": 1796890000000, "score": 1.1034 }
] }
```

For a note, `path` is the file under the home, `line` is where the piece starts, `heading` is the headings above it and `at` is when the file last changed. For conversation, `line` is the message's number, `heading` is who said it and `at` is when. Other query parameters: `source=note` or `source=conversation` for one kind only, `prefix=0` to stop the last word from matching as the beginning of a word (the default suits a search box), `auto=1` as described above.

`search_history` and `/search` are older and search the conversation only. They still work.

## How notes are found

**The index.** Two tables in the assistant's database (`private/state.db`): `memory_files` and `memory_chunks`. They live there because the conversation index is in the same database, so one connection answers both searches, and nothing new has to be opened, closed or backed up. The index is disposable: delete the two tables and the next search builds them again.

**What is indexed.** Every file under `state/` and `areas/` whose name ends in one of `settings.recall.extensions` (`.md`, `.markdown`, `.txt` by default) and is no larger than `maxFileKb`. Hidden files and folders are skipped. Links are not followed.

**Chunking.** A file is cut into pieces by markdown heading. A piece keeps the headings above it ("Projects > Garden > Plan"), the file's path, the line it starts on and the file's modified time. A section longer than `chunkChars` is cut into several pieces at blank lines. A heading inside a code block or in the front matter is not a heading. A file's name is searchable too, so `notes/dentist.md` is found by "dentist".

**When.** A file is read again only when its size or modified time changed. That check runs when the assistant starts, every `everyMinutes` in the background, after every turn, when you save a file in the dashboard, and before every search. So a note is findable the moment it is written. A deleted file loses its pieces at the next check.

**The query.** Free text is turned into a search safely: only letters and digits survive, every word is quoted, and the words are joined with OR. Nothing you type can become search syntax. Empty or punctuation-only text finds nothing.

**Ranking.** Each match gets a score from three things:

1. how many of the query's words the piece contains,
2. FTS5's bm25, which prefers rare words and short pieces (a word in a heading or a file name counts `headingWeight` times),
3. a mild boost for recent text: up to `recencyBoost` (30%) more for a note changed just now, halving every `halfLifeDays`.

## How reflection curates

Every evening the reflection routine (`prompts/reflection.md`) adds what was learned to USER.md and MEMORY.md, rewrites what turned out wrong, writes the day's journal and the handoff, and fixes skills. If a memory file is over its limit, this is when it is tidied: detail moves into a topic file under `state/notes/`, and the memory file keeps a one-line pointer.

Two things make that safe. What is moved out of MEMORY.md is still found by recall. And every version of every file is in the history, so a bad tidy-up can be undone.

To change how it curates, edit `prompts/reflection.md` (your home's `prompts/` copy wins over the built-in one).

## History and undo

With `memory.history` on, these are kept in a private git history:

```
state/   areas/   prompts/   SOUL.md   config.json   policy.json
```

Skills are under `state/skills/`, so they are covered. Never kept: `private/`, `workspace/`, `extensions/`, `activity/`, `config.local.json` (it may hold secrets), databases, key files (`*.pem`, `*.key`, `id_rsa` and the like), hidden files such as `.env`, and any file over `settings.history.maxFileKb`.

**Where.** The history is in `<home>/private/history.git`. Your home does not become a git repository, and a repository you keep there is not touched. It is in `private/` because the model is not allowed to write there, so nothing can tamper with the history or its settings.

**When a snapshot is taken.**

- After each turn that changed a kept file. The message says what caused it: `chat #12 (chat lane): remember that the boat is in the shed`. Only files the model's tools can write are in that snapshot. The settings, the rules and the area pages (`config.json`, `policy.json`, `areas/`) are files only you change: if they changed while the turn ran (you edited them in the dashboard, or tuning applied a change), they get a snapshot of their own first, as yours, with the message `settings or rules changed while chat #12 ran (not by its tools)`.
- Every `settings.history.everySeconds`, before each turn, and when you save a file in the dashboard, for changes no turn made. The message is `edited by hand`.
- When the assistant starts, for whatever changed while it was not running.

There are no empty snapshots. Looking for changes is a directory listing, so git only runs when something changed.

**Looking.**

- `/history [n]` in chat lists the latest changes: id, time, why, and the files with lines added and removed. Without `n` it shows `settings.history.listed` (10). What `/history` and `/undo` say in their own words can be reworded under `history.<key>` in your home's `words.json` ([words.md](words.md)).
- `GET /api/history?path=&limit=` returns `{ available, entries: [{ id, at, message, by, files: [{ path, added, removed }] }] }`. `by` is `assistant`, `owner`, `start`, `restore` or `undo`. With `path`, only snapshots that changed that file or folder. When there is no history, `available` is false and `reason` says why.
- `GET /api/history/diff?id=&path=` returns `{ diff }`, a unified diff of what that snapshot changed (`path` is optional).
- `GET /api/history/file?id=&path=` returns `{ text }`, the file as it was in that snapshot.

**Changing things back.** Nothing is ever rewritten. Both of these add a new snapshot.

- `POST /api/history/restore` with `{ "id": "...", "path": "state/MEMORY.md" }` puts one file back as it was in that snapshot. What was there is recorded first. A file that did not exist in that snapshot is removed.
- `/undo` in chat, or `POST /api/history/undo`, undoes the most recent snapshot the assistant made: each file it changed goes back to how it was just before. A file that has changed again since is left alone and named in the answer, so later work is never lost. Asking again undoes the one before.
- `/undo` never touches `config.json`, `policy.json` or `areas/`, not even in a snapshot made before they were kept apart: they are named in the answer as left alone. So a deny rule you added while a turn was running cannot be taken away by undoing that turn. Changes the assistant made to its settings and rules are undone through tuning's change log instead (`/changes undo <number>`, [tuning.md](tuning.md)), and so are changes to its own prompts, skills, presets, extensions and code ([self.md](self.md)).

**By hand.** It is an ordinary git history, so you can read it with git:

```
git --git-dir ~/.assistant/private/history.git log --stat
git --git-dir ~/.assistant/private/history.git show <id>
```

**How git is run.** With argument arrays, never through a shell. Its environment is built from nothing and its settings are pinned on each call, so your global git settings, hooks, signing and aliases do not apply. The files that go in are listed by the assistant's own code, so a `.gitignore` cannot pull a private file in. Ids must be hex and paths must be inside the kept set before git sees them.

If git is not installed, the feature turns itself off, says so once in the activity log, and the routes answer `available: false`.

## Settings

In `config.json`. Only name what you change.

```json
{
  "memory": {
    "recall": true,
    "recallMax": 5,
    "history": true,
    "limits": { "USER.md": 6000, "MEMORY.md": 6000 }
  },
  "settings": {
    "recall": { "minTerms": 2, "blockChars": 2400 },
    "history": { "everySeconds": 60 }
  }
}
```

### `memory`

| Setting | Default | What it does |
|---|---|---|
| `recall` | `true` | Look up notes before each turn and put the best ones under the message. The `recall` tool works either way. |
| `recallMax` | `5` | Most pieces put under a message. `0` adds none. Also the default number of results of `GET /api/recall`. |
| `history` | `true` | Keep the version history. Off: no snapshots, and `/history` and `/undo` say so. |
| `limits` | `{ "USER.md": 6000, "MEMORY.md": 6000 }` | Most characters for a file under `state/` that is shown every session. Over it, the model is asked to tidy. Example: `{ "MEMORY.md": 4000 }`. |

### `settings.recall`

| Setting | Default | What it does |
|---|---|---|
| `chunkChars` | `1200` | A section longer than this is cut into several pieces. Changing it rebuilds the index. Example: `800` for smaller pieces. |
| `pieceChars` | `700` | Most characters of one piece shown before a turn. |
| `blockChars` | `2400` | Most characters of the whole block shown before a turn. |
| `minTerms` | `2` | How many different words of the message a note must contain to be shown before a turn. `1` recalls more and is noisier. |
| `recencyBoost` | `0.3` | How much a note changed just now is preferred. `0` switches the boost off. |
| `halfLifeDays` | `30` | The boost halves every this many days. |
| `headingWeight` | `2` | How much more a word in a heading or a file name counts than a word in the text. |
| `everyMinutes` | `5` | How often the files are checked in the background. A search always checks first. |
| `extensions` | `[".md", ".markdown", ".txt"]` | File endings that are indexed. Example: add `".org"`. Changing it rebuilds the index. |
| `maxFileKb` | `512` | A larger file is not indexed. |
| `stemming` | `true` | Match English word forms ("meeting" finds "meetings"). Set it to `false` for notes in another language. Changing it rebuilds the index. |
| `shownWhole` | `["state/USER.md", "state/MEMORY.md", "state/handoff.md", "areas/"]` | Files never repeated before a turn, because the model sees them whole. A path ending in `/` covers a folder. |
| `kinds` | `["chat", "job", "task", "hook"]` | The kinds of event that get recall before the turn. |
| `stopwords` | `[]` | Extra words to ignore, on top of the built-in English ones. Example: `["der", "die", "das", "und"]`. |
| `conversation` | `true` | Whether the tool, `/recall` and the route also search past conversation. |
| `results` | `6` | How many results the `recall` tool gives when the model does not say, and how many `/recall` shows. From 1 to 20. |
| `conversationChars` | `1200` | Most characters of one past message a search result shows. A longer one is cut with `…`. |

### `settings.history`

| Setting | Default | What it does |
|---|---|---|
| `everySeconds` | `60` | How often to look for changes no turn made. |
| `maxFileKb` | `2048` | A larger file is left out of the history. |
| `git` | `"git"` | The git program to run. Example: `"/opt/homebrew/bin/git"`. |
| `listed` | `10` | How many changes `/history` shows when it is not given a number. From 1 to 50. |

## Changing how it works

Everything is in two files, and each starts with a comment that says where things are.

- **Chunking:** `chunkMarkdown()` in `src/parts/memory.ts`. It takes the text and returns pieces with a heading, a line and the text. Raise `INDEX_VERSION` in the same file when you change it, so the index is rebuilt.
- **Which words count:** `queryTerms()` and the `STOP` list above it.
- **Ranking:** the `score` function inside `search()`. It is three lines.
- **What is shown before a turn, and its wording:** `recallBlock()`.
- **Which events get recall, and from which text:** the `turn:before` hook and `wakeText()`.
- **The over-limit notice:** its words are `prompts/memory-size.md` (put your own copy in your home's `prompts/` folder or a preset's). It can use `{{files}}` (one line per file that is too long), `{{them}}` ("it" or "them"), `{{notes}}` (the notes folder) and the values every prompt file has. The section that fills it in is `memory-size` in `src/parts/memory.ts`.
- **What `/recall` says when it has nothing to show:** `recall.no-words` and `recall.nothing`, in your home's `words.json` ([words.md](words.md)).
- **What the history keeps:** `tracked()` and `kept()` in `src/parts/versions.ts`.
- **When snapshots are taken and what their messages say:** the hooks at the bottom of that file, and `turnWhy()`.
- **What the model is told about memory:** `prompts/system.md` (the Memory section) and `prompts/reflection.md`.

To replace recall with something else (embeddings, say), write a part in `src/parts/` or an extension that registers its own `recall` tool and `turn:before` hook, and leave this one out.

## Turning pieces off

| To switch off | Do this |
|---|---|
| Recall before a turn | `"memory": { "recall": false }` |
| The `recall` tool | `"tools": { "disabled": ["recall"] }` |
| The over-limit notice | `"prompt": { "without": ["memory-size"] }` |
| The history | `"memory": { "history": false }` |
| All of recall: index, tool, routes, `/recall`, the notice | `"parts": { "without": ["memory"] }` |
| All of the history: snapshots, routes, `/history`, `/undo` | `"parts": { "without": ["versions"] }` |

`parts.without` applies at the next start. The two parts do not depend on each other. If you leave out `memory`, also take the lines about `recall` out of your copy of `prompts/system.md`.

## Limits

- **Keyword search, not meaning.** "Car" does not find a note that only says "vehicle". There are no embeddings and no network call. The model is told this and is asked to try a second wording. English word forms are matched; other languages match exact words only, and text without spaces between words (Chinese, Japanese) is searched poorly.
- **Recall before a turn is a guess.** It picks notes by shared words. It can show a note that does not help, or miss one that would. That is why the block tells the model to check, and why the tool exists.
- **Only the incoming text is looked up.** A message steered into a running turn gets no recall, and neither does a routine or an approval coming through.
- **Stop words are English.** For another language, add the common words to `settings.recall.stopwords`.
- **Who made a change is a best guess.** A snapshot after a turn holds everything that changed since the last look. If you edit a file while a turn is running, or two lanes write at once, the change can be filed under the wrong name. `/undo` goes by those names.
- **`/undo` works on whole files.** If a file changed again after the snapshot, it is left alone, not merged. Use restore, or the diff, for those.
- **The history grows.** Nothing is ever pruned. Text files stay small in git, and files over `maxFileKb` are left out.
- **Under a deployment that keeps `state/` outside the home** (Agent OS), the history cannot cover `state/`. It says so once in the activity log and keeps the rest.
- **Git must be installed** for the history. If it is installed later, restart the assistant.
- **The history is not a backup.** It lives in the same home folder as the files. Use `node main.ts backup` (or your own backups) for that.
