# Self: the assistant changes itself

The assistant gets better on its own. When what you did shows that one of its prompts, skills, presets or extensions is wrong for you, it rewrites it. When only a change to its own code would fix something, it has a worker make that change on a branch, tests it, and offers it to you (or merges it). Every change is recorded with its before and after, you are told in one line, and one tap undoes it.

Its settings, rules, routines and which presets it uses change through tuning instead ([tuning.md](tuning.md)). Both land in the same change log, so `/changes` shows everything it changed about itself, and `/changes undo <number>` takes any of it back.

## What it can change by itself

| What | Where | How |
|---|---|---|
| Its prompts | `prompts/<name>.md` in the home (its own copy; the built-in one applies again when the copy goes) | `self_edit`, place `prompts` |
| The home's presets | `presets/<name>/` in the home: `preset.json`, `SOUL.md`, `words.json`, `prompts/<name>.md`, `skills/<skill>/<file>.md` | `self_edit`, place `presets` |
| Its skills | `state/skills/<skill>/SKILL.md` and other `.md`, `.txt`, `.json` files beside it | `self_edit`, place `skills` |
| Its extensions | `extensions/<file>.ts`, `.mjs`, `.js` (and `.json` or `.md` beside them). Loaded at start, so a change takes effect at the next start. | `self_edit`, place `extensions` |
| Its code | the checkout it runs from: a branch merged into the current branch | `self_change({ goal })` |

The model is told how in `prompts/self.md` (a section of the system prompt), and the weekly review (`prompts/improve.md`) and the evening reflection (`prompts/reflection.md`) use these tools, then end with a short list of what changed.

### A change to its code, step by step

1. `self_change({ goal })` makes a git worktree of the checkout on a new branch, `self/<number>-<a few words>`, in the home's `workspace/self/change-<number>/`. The checkout you run is not touched. The copy uses the checkout's installed packages (`node_modules` is linked, and never committed).
2. A worker makes the change there. When the hands part's coding agent is loaded, it does the work (`use('code_agent')`); otherwise a turn of the assistant's own `worker` lane does, with the words of `prompts/self-change.md`.
3. What the worker left is committed on the branch, and the checks run in the copy: by default `npm test` and `npx tsc --noEmit`. They run with a small environment (the path, the home folder, a temporary folder, the language, `CI=1`) and none of your keys, so a test cannot reach a model or a service with them.
4. Only when every check passes is the change offered:
   - `"code": "auto"` (the default): it is merged at once, and you get the one-line notice with Undo.
   - `"code": "propose"`: a card with the goal, the check results and the diff, and two buttons, **Merge** and **Discard**.
5. Merge is `git merge --no-ff` into the checkout's current branch, so the change is one merge commit. Then the assistant restarts to load the new code: under the service manager (`node main.ts service install`) it waits until nothing is running, stops cleanly and exits with code 75, which the service files answer by starting it again. In a terminal, or under Agent OS, it does not stop itself; the notice says to restart it.
6. A change whose checks fail is never offered or merged. It shows on the dashboard only (not pushed to your phone), with the output of the check that failed and a **Discard** button, which removes the copy and the branch.

One change to the code at a time. A worker turn that read outside content (a web page while looking something up) is never merged by itself, even with `"auto"`: its card says so and waits for Merge.

## Where every change is recorded

- **The change log** (tuning's `tuning_changes` table): every change to a file, with the whole text before and after, and every merge of the code, with the branch, the merge commit and the files. `/changes` lists them; the dashboard shows them under tuning; `GET /api/tuning` returns them with `kind` `file` or `code`.
- **The activity log**: one line for each change, started change to the code, merge, discard and undo.
- **git**: changes to the code are commits on `self/...` branches and merge commits in your checkout. Branches of merged changes are kept, so you can read them with `git log self/...`.
- **The history** ([memory.md](memory.md)): prompt and skill files are also in the version history, like any change to those folders.
- `GET /api/self` returns `{ settings, pending, code }`: changes to files that wait for you, and the latest changes to the code with their status (`working`, `checking`, `ready`, `failed`, `merged`, `discarded`, `nothing`). `parts.self` in `GET /api/state` is `{ pending, code }`. `/self` in chat says the same in a few lines.

## How to undo

- The **Undo** button on the one-line notice.
- `/changes undo <number>` in chat, or `POST /api/tuning/changes/:id/undo`.
- A file goes back to its text before the change (or is removed again, if the change made it), but only while it is still what the change left: if you or a later change edited it since, nothing is changed and you are told.
- A merge is undone with `git revert -m 1 <merge commit>`: a new commit, so nothing is rewritten. If the revert would conflict with later work, nothing is changed and you are told. Then it restarts again. The undo is itself a change, so it can be undone in turn.

## Settings

In `config.json`, under `settings.self`. These are the defaults:

```json
{
  "settings": {
    "self": {
      "files": "auto",
      "code": "auto",
      "editsPerDay": 30,
      "checkout": "",
      "checks": [["npm", "test"], ["npx", "tsc", "--noEmit"]],
      "checkMinutes": 20,
      "restart": true
    }
  }
}
```

| Setting | Meaning |
|---|---|
| `files` | `"auto"`: its own files change at once from a clean turn, with a notice and Undo. `"ask"`: each change waits on a card for your Apply. `"off"`: no `self_edit` tool. |
| `code` | `"auto"` (the default): a tested change is merged and the assistant restarts, unless its worker read outside content. `"propose"`: a tested change to the code waits on a card for Merge. `"off"`: no `self_change` tool. |
| `editsPerDay` | Most changes to its own files a day, made or waiting (1 to 500). |
| `checkout` | The folder the assistant runs from, inside a git checkout. Empty: the folder its code is in. |
| `checks` | What must pass before a change to the code is offered, each a program and its arguments (never a shell line), run in the changed copy's assistant folder. |
| `checkMinutes` | How long one check may run before it counts as failed (1 to 240). |
| `restart` | After a merge or its undo, restart through the service manager when it runs under one. Off: you are told to restart it. |

To approve every change to its files yourself and keep it out of its code, as the `careful` preset does:

```json
{ "settings": { "self": { "files": "ask", "code": "off" } } }
```

A change to a preset's rules that loosens them is made at once with `"files": "auto"` while `settings.tuning.applyLoosening` is `"auto"` (the default), and waits for your tap when it is `"ask"` ([tuning.md](tuning.md), "When loosening should wait"). These settings, and tuning's, can never be changed by the assistant itself: not by a proposal, and not by a preset it writes.

## What it never does

These are walls in code, with tests:

- **Change itself from a turn that read outside content.** Both tools refuse. An email, a web page or a file someone else wrote can never lead to a changed prompt, skill, preset, extension or line of code.
- **Write outside its four places.** A path is plain and relative: no `..`, nothing hidden, no link followed, only the files each place holds. `SOUL.md`, `USER.md` and `MEMORY.md` are not prompts here (memory is written with the memory tools). `config.json`, `policy.json`, `private/`, the dashboard key and `words.json` are out of reach.
- **Let a preset it writes reach how it runs.** A `preset.json` it writes cannot set where it listens, models and keys, tool servers, the sandbox, modes, settings that look like secrets, or `settings.self` and `settings.tuning`. A preset in use that would stop the settings or the rules from loading is put back and refused.
- **Keep a secret.** A file, a title or a reason with something shaped like a key, a token or a password is refused, and so is a change to a file whose old text holds one (it would be kept in the change log). A diff that holds one is never offered, and check output that holds one is not kept.
- **Push, fetch, or reach another machine with git.** git runs with every network transport switched off (`protocol.allow=never`), no credential helper, no hooks and no signing, from argument arrays only. A test gives the throwaway checkout a remote and checks that nothing reaches it.
- **Merge a change whose checks failed**, or one that changed nothing.
- **Touch the checkout before a merge.** The work happens in a separate copy; the checkout changes only by the merge (or its revert).

## Changing it

- What the model is told: `prompts/self.md`, `prompts/self-change.md` (the worker), `prompts/improve.md`, `prompts/reflection.md`. A home's own copy of any of them wins.
- Another place it may write: `PLACES` and `placeDir` in `src/tuning/changes.ts`, and the names the place holds in `pathProblem` in `src/self/files.ts`.
- Other checks: `settings.self.checks`.
- Another worker for code: provide a function as `code_agent` (`provide('code_agent', (assistant, { cwd, task, title }) => Promise<{ ok, text, tainted? } | string>)`). It gets the copy's assistant folder and the filled-in `prompts/self-change.md`.
- Switch it off: `"settings": { "self": { "files": "off", "code": "off" } }`, or leave the part out: `"parts": { "without": ["self"] }`. The notices and `/changes` come from the tuning part; without it, changes are still recorded but not listed.

## Limits

Said plainly:

- **Nothing here has run against a real model.** The tests use a scripted model and a fake coding agent in a throwaway git checkout. Whether a real model makes changes that help, keeps to one well-argued change, or writes code that passes the checks is untested. Run the exam with your model, and watch the notices for a week.
- **Passing the checks is not the same as being right.** The tests and the typecheck catch what they catch. A change that passes can still be a bad idea. With `"code": "auto"` (the default) it is merged without you reading it first; every merge has Undo, and `"propose"` puts the diff in front of you before anything is merged.
- **An extension is code that runs with the assistant's full power**, inside its process: it can do anything the assistant can, beside every wall. With `"files": "auto"` the assistant can write one from a clean turn, and it runs at the next start. If that is more than you want, set `"files": "ask"`.
- **The restart under the service manager stops the assistant** once nothing is running. Work queued but not started waits for the new process, which recovers it.
- **A restart while a change is being checked** marks it failed; its copy stays until you discard it.
- **The checkout's current branch** must be a branch (not a detached HEAD), and the merge must not conflict with changes you have not committed. When it would, nothing is merged and the card stays.
- **The hands part's coding agent** is used through `use('code_agent')`. If that part offers it under another name or shape, the assistant's own worker lane does the work instead.
- **Undo of a notice is a hint, not "Never".** The model sees for seven days what you undid and is told not to make it again, but it could make a different change to the same file.
