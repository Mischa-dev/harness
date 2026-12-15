# The dashboard

The dashboard is the page the assistant serves at its own address (by default `http://127.0.0.1:7450`). Open the link `node main.ts start` prints: it carries the key once, the server swaps it for a cookie the page's scripts cannot read, and the key is gone from the address bar.

The page is plain HTML, CSS and JavaScript modules in `src/web/`. There is no build step and nothing is loaded from anywhere else: no framework, no fonts, no CDN. The server sends a content policy that allows scripts and styles from itself only, with nothing inline.

To look at it with made-up content and no model:

```
node test/demo.ts 0
```

It prints an address, and under it the home folder it made. Everything in the demo lives in that throwaway folder and the "model" is a script. The demo home runs at full power, as a new home does, and the day before has a little of everything it does by itself: commands, a release pushed, file changes with their history, a mail sent, a coding agent run on a red build, changes to its own setup. Only the invoice that arrived in a watched folder waits for a yes, because that turn read a file someone else wrote. The demo fills the optional parts (prepared drafts, handoffs, hooks, voice notes) through their own code, so the page shows what those parts really answer. Its home is already somebody's: two presets of its own in `presets/` (and one with a mistake in it, to show how that looks), three presets in use, a mode with a schedule and **focus** switched on for an hour and a half, a style, two reworded sentences, and proposals. Open the files in the home folder and change them while the page is open. Where a part this page draws is not loaded, the demo answers its routes with a stand-in built from the same files, and says so in its code.

## The views

On a wide screen the views are in the side bar. On a phone the first four are tabs at the bottom and the rest are under **More**.

Words that mean something particular here (lane, profile, open loop, sweep, a rule such as `Bash(complex)`) have a dotted underline. Hover, tap or focus one and a line says what it means. The same explanations are found from **Jump to** by typing the word. `src/web/words.js` holds them all.

### Now

What it did, what needs you, then what it is doing.

- **What it did** comes first, because it acts without asking and this is where that is seen and taken back. It is the account of what it did by itself since you last looked, grouped by piece of work (your message, a routine, a source that woke it), newest first:
  - one line at the top sums it up: "Ran 5 commands, changed 1 file, sent 1 mail, ran 1 coding agent, told you 3 things and changed its own setup twice. Asked you first once."
  - each piece of work is named by what you said, or by the routine or source, with the time. Under it, a line for each thing it did: a command as it ran it, a file it changed, its notes, its own setup (prompts, presets, settings, rules), mail and messages it sent, what it told you, coding agents and workers it started, reminders it set. A call that waited for your yes or that a rule refused says so. Then **How it ended**: its last answer, in one line, or why it failed.
  - the title and **Details** open the inspector for every step.
  - **Undo** where a change can be taken back. The newest file change it made is undone whole (**Undo the file change**, the same as `/undo`); an older one is put back file by file (**Put back**), but only a file that has not changed again since, so later work is never lost. A change to its own setup recorded by the tuning part has **Undo** too. Mail that was sent and commands that ran cannot be taken back, and have no button.
  - a dot and a coloured edge mark what is new since you last looked. "Last looked" moves when you leave Now, when the page goes to the background while Now is open, or when you press **Mark as seen**, and it is kept by the server, so the phone and the laptop agree. While you look, the marks stay. With nothing new, it says so and shows what came before.
  - four pieces of work show at first, and **Show all** shows the rest. When cards wait for you, a link at the top leads down to them.
  - where they are loaded, the records other parts keep join in: changes to its own setup (`/api/tuning`, `/api/self`), mail it sent (`/api/mail`), coding agents it ran (`/api/agents`). Each sits on the piece of work it names, or in a group of its own. A part that is not there adds nothing and shows nothing.
- **Cards** come next. A card is one of four things:
  - *Needs your yes*: a call the rules hold back. It shows the command or the file, the change as added and removed lines, why it was held, and a warning when the turn had read outside content. **Approve** runs that one call. **Deny** tells it no. **Always allow** appears when the rules permit learning it.
  - *Question*: something only you can answer. Tap an option or type your own. The options are drawn alike: none is the suggested one.
  - *Idea*: work it proposes. **Do it**, **Later**, **No**, or **Less like this**.
  - *A card from a part*, such as a handoff to another person in the household. It has a title, a text and one button for each thing you can do. A handoff card shows the exact words that would be shared in a box of their own, and under them the line that only those words leave. **Edit** opens the words so you can change them; the card then shows the new words and still waits for your yes.

  One tap answers a card. The card keeps its place and its height for a moment, shows what you chose and what happens next, and then folds away. While the list closes up, the buttons of the other cards take no taps, so a second tap in the same spot cannot answer the next card. The line under the buttons says what each tap does. Nothing is undone by a second tap, so read that line.
- **Ready for you** comes directly under the cards when the prepared part is loaded: the first two drafts, with a link to the rest. See the Ready view below.
- **Banners** follow when something is off: the settings or rules file has a problem, the spending limit is reached, routines are paused after failures, quiet time is on. Each has a button that fixes it or takes you to where it is fixed. The same states show as small marks in the top bar on every view. A **mode that is on** gets a banner of its own: its name, until when, what it is for, **Switch off**, and **What it changes**.
- **Right now** lists each running piece of work with its lane, how long it has run, the tool it is on, and **Stop**.
- The side column has the dials (initiative, quiet for an hour or more, and **Power**: the level in force in a word and a line, with a button to change it), open loops, what is coming up, and today's numbers against the caps. Tokens and turns are drawn against a limit only when the state carries both the count and the limit.

### Ready

Shown when the prepared part is loaded. It lists what the assistant got ready before you asked: a reply, a document, a list of steps, a note.

Each draft shows, in this order: what it is about, why it is worth your time now, what the assistant suggests and why that (with the file, when it suggests one), and then the text.

- **The text is edited in place** and saved a moment after you stop typing. Once you have changed it, it is yours: the assistant no longer changes it.
- **Updated: ...** appears once on a draft the assistant refreshed and you had not touched. It says what changed. After you have seen it, it is gone, on every screen.
- **A newer version is available** appears when the assistant wrote a newer version of a draft you edited. Your text stays as it is. **See and take the update** shows the difference first, line by line, and only **Take the update** replaces your text. **Keep mine** drops the newer version.
- **Done**: you handled it yourself. **Copy**: the text as it stands. **Do it**: the assistant carries it out in a turn of its own, sending included, and what it did shows under **What it did** on Now. **Not useful** puts it aside, and with **and fewer like this** switched on it also tells the assistant to prepare fewer of that kind.
- A draft made from a mail, a page or a file someone else wrote is marked **from outside content**.
- **Earlier** lists the drafts that closed and why: done, put aside, or withdrawn by the assistant because the matter went away.

Nothing is sent until you press **Do it**, and nothing on this view says a draft was sent.

### Chat

- Replies stream in as they are written. Markdown is drawn by the page's own renderer: headings, lists, tables, quotes, code blocks with a **Copy** button, links that open in a new tab. Everything the model writes is treated as text and never as markup.
- **Enter** sends, **Shift+Enter** makes a new line. Type `/` for the list of commands.
- Attach files with the paperclip, by pasting, or by dropping them on the page.
- You can send while it is working. The line under the box says what will happen: the message steers the running turn, or waits its turn, depending on `chat.whileBusy`.
- A message it wrote without being asked is marked **On its own**, with what led to it (a routine, a background task, a source).
- **Voice notes** (when the voice part is loaded and the browser can record): the microphone button records, and a second tap finishes. The browser asks for the microphone only when you tap. The recording is attached to your next message like any other file, and the line under the box says whether it will be turned into text. There is no playback before sending.
- Under each reply a small line such as "used 4 tools, 12s" opens the **inspector** for that turn.
- Scroll up for older messages. What you were typing is kept if you reload.

### Work

- **Events**: every piece of work, with state, lane, time, length, tool calls and cost. Filter by state, lane and kind. A row opens the inspector.
- **Open loops**: mark one done or drop it.
- **Schedules**: what it set for itself, with a two-step **Delete**.
- **Routines**: for each one its schedule in words, when it runs next, when it last ran and how that ended (with a link to what it did), **Run now**, and on or off. Two links lead to its schedule in the settings and to its prompt file.
- **Lanes and queue**: what each lane runs right now, how many slots it has, and what waits.
- **Sources** (when the sources part is loaded): what it checks on a timer, when, and what the last check found. **Check now** checks as the timer would.
- **Hooks** (when the hooks part is loaded): each address another program can post to, whether it is on, how it is opened (its own token or a signature; the token itself is never shown), what it takes and leaves out, and four counts: taken, left out, repeats, turned away. Problems are listed in words, and **Its settings** opens that hook in the settings.
- **Handoffs** (when the handoff part is loaded): what you passed to another person and what they passed to you, each with where it stands. A request you accepted has **Mark done**. The line at the top says the rule: only the words you approve on a card are shared.

On a phone the row of tabs scrolls sideways, and a fade at the edge shows there is more.

### The inspector

One turn, step by step and in order: what it was told, each tool call with its arguments and the verdict of the rules (allowed, held back, asked you), what it answered, how long each step took, the model, tokens and cost. Steps fold open and shut, and long text is cut with a button to show the rest.

The core records what a tool was asked to do and what the rules said. It does not record what the tool returned, so the inspector shows a result only where a step carries one.

### Memory

- **Files**: the memory files, the character file, the area pages and the workspace. `USER.md` and `MEMORY.md` have a bar showing their size against the limit. Open, edit, save (**Ctrl/Cmd+S**), create, delete. If the file changed on disk while you were editing, saving shows both versions and asks which to keep.
- **Prompts**: the words it is given. Each one says which layer it comes from: **yours**, a **preset** by name, or **built in** (when the server names the layer in a `from` field; without it, an edited copy is yours and the rest is built in). A built-in or a preset's prompt opens to read. To change it, **Make my own copy** first: your copy then wins, and **Back to built-in** (or **Remove my copy**) brings the one below back. **Compare with built-in** shows the difference.
- **What it sees**: the prompt as it would be sent right now for a lane, section by section, with the size of each.
- **Search** (memory part): the same lookup that puts notes in front of it before a turn.
- **History** (versions part): every recorded change in plain words: which files changed, and who changed them (the assistant, during which piece of work, or you by hand). **Show the change** lists added and removed lines under the file's name, with nothing of git in it. **Restore** puts one file back, and **Undo the last change** undoes the assistant's last one.

### Make it yours

Where a person makes this assistant theirs: everything that decides how it behaves towards you, in seven tabs. Each tab draws from one route of an optional part. Where this version has no such route (it answers 404), the tab says calmly that it is not available in this version, and the rest of the page goes on.

- **Power** (`GET /api/policy`, `PUT /api/policy`, `GET /api/presets`, `PUT /api/presets`). How much it does by itself, in one tap, each with a sentence on what it means:
  - **Full power** (what a new home has): the rules in `trusted` mode with the outside-text guard off. It does what you would do yourself with no cards at all, also right after it reads text someone else wrote, so anyone who can put text in front of it could steer what it does. What it did, on Now, with Undo, is how you see and reverse it.
  - **Full power, with the outside-text guard**: the same with `afterOutside` (and `taintedMemory`) set to `ask`: after it reads text someone else wrote, anything with an effect beyond its own folders, and any write to its memory, asks for the rest of that turn.
  - **Careful**: the built-in `careful` preset in your list of presets.
  - **Locked down**: the built-in `locked-down` preset.

  Picking one writes only what it needs: the `careful` or `locked-down` preset goes in or out of your list (your other presets stay, in their order), and the rules file gets `mode`, `afterOutside` and `taintedMemory` (left out where they equal the defaults; left out for careful and locked down, because a preset's single values lie under the home's own rules file; a `taintedMemory` of `deny` you set yourself stays). The ids are the command line's (`full`, `guarded`, `careful`, `locked-down`, `src/cli/power.ts`). A preset you use that brings careful with it (`family` extends `careful`) is named, not removed. A mode that is on can bring rules of its own, and lies over the choice while it is on. Under the four, **In force right now** shows the rules mode, the guard and the presets.

  The top bar shows a small mark on every view when the assistant is not at full power: **Guard on**, **Careful** or **Locked down**. A tap opens this tab. The guard's setting is found in the rules schema by its name; a version without it always had the guard on, so it offers no plain "Full power".
- **Character** (`GET /api/presets`, `PUT /api/presets`, `GET /api/presets/:name`). At the top, the layers in use as a stack with the winner on top: the modes that are on, what you set yourself, the presets from the last named to the first, and what ships. Each preset has **up**, **down** and **Remove**. Below it, the gallery of every installed preset: its name, one line on what it is, whether it is in use, and what it changes in words, grouped as settings, rules, prompts, character, words and skills. **See everything** opens all of it with the preset's files. A preset with a problem says what is wrong and cannot be chosen.

  Nothing changes until you apply it. As soon as the stack is changed (add, remove, move), **What will change** appears: for this home, exactly which settings go from what to what and from which preset, which rules are added or removed, which prompts, the character, how many sentences are reworded, and which skills come or go. A setting or prompt you set yourself stays, and its line says so, because your own files win over every preset. **Apply** sends the whole list; the problems the server answers with are shown right there. **Discard** puts the stack back.
- **Modes** (`GET /api/modes`, `POST /api/modes/:name`). Each mode with what it is for, whether it is on and until when, its schedule in words ("On by itself on weekdays from 07:30 to 08:45"), and what it changes. One tap switches it on: **1 hour**, **Until tonight** (late in the evening this becomes **Until tomorrow morning**), or **Until I switch it off**. A mode that is on has **Switch off**, and the same three choices change when it ends. The modes that are on are also in the top bar on every view (the name opens this tab, the cross switches it off) and in a banner under **Now**, so nobody has to wonder why it behaves differently right now. **Jump to** can switch each one too.
- **How it talks** (`settings.style` in `config.json`). Language, length, tone, format, emoji, how much it explains, your own words, and the same per channel and per lane. It is the settings form over that one group, so the style part's settings appear by themselves. Under each choice a line says what the picked one does. **In force** beside a choice means a preset or a mode decides it right now. Under the form, **What it is told right now** shows the words the saved choices add to its prompt. Saving is checked by the server first, like the Settings view.
- **Words** (`GET /api/words`, `PUT` and `DELETE /api/words/:key`). Every sentence the assistant's own code says (card titles, buttons, notices, answers to commands), grouped by part and searchable by name, either wording, part or note. Tap a sentence to reword it in place; **Ctrl/Cmd+Enter** saves. A reworded sentence shows the default under it, where the wording comes from (you, or a preset by name), and **Back to the default**. The values a sentence fills in (`{{count}}`) are listed; a wording that names a value nothing fills in cannot be saved, and one that leaves a value out says so. Problems the words files have are listed at the top.
- **Proposals** (`GET /api/tuning`, `POST /api/cards/tuning/:id`, `POST /api/tuning/changes/:id/undo`). Changes the assistant proposes to itself, each with the reason, the file and the exact before and after (side by side when each is one line, as added and removed lines otherwise). One that grew out of a turn that read outside content is marked. **Apply**, **Not now** and **Never** press the proposal's card, the same card that is under **Now**. Below, every change made, newest first, with **Undo**.
- **What is different** (`GET /api/differences`). Everything in which this assistant differs from a fresh one, grouped as settings, prompts, rules, words and character. Each line says who decided it (you, a preset by name, a mode, the local file, the environment) and leads to where it is changed. A bar at the top shows how much comes from where; tap a colour to see only those lines. With nothing different it says: "This assistant is exactly as it ships."

**Jump to** finds every tab, preset, mode, style setting, sentence and open proposal by name.

### Settings

Two documents, each as a form or as raw JSON: the settings (`config.json`) and the rules (`policy.json`).

- The form is drawn from the JSON schema the server sends, so a setting added in code, or by an add-on part under `settings.<name>`, shows up without touching the page.
- Each setting shows its description, its value, and whether it differs from the default, with **Reset**.
- Search narrows the form as you type.
- Every edit is checked by the server before it can be saved. Problems appear beside the field they are about.
- A save says one thing at a time: "Saved" replaces an earlier "Not saved" about the same file.
- A link from elsewhere (a routine, a hook, a result in **Jump to**) lands on the exact setting and marks it for a moment.
- Only what differs from the defaults is written to the file.

### Usage

Spending and tokens: today and this month against the caps, a bar per day stacked by lane or by model, the month adding up towards the monthly cap, and the same numbers as tables. Sums carry a `$` because that is how providers bill; the page does no conversion.

When unasked work is paused because a limit is reached, a banner at the top says which one, with a button to the limits. Tokens today and turns today are shown against `limits.dailyTokens` and `limits.dailyTurns` when those are set.

### Exam

Shown when the exam part is loaded: each saved run with its score, the score by tag, and the score over runs. A run that carries the two scores shows them side by side, **Usefulness** (did what it did and said earn your time) and **Silence** (did it stay quiet when nothing was worth saying), with the two **Combined**. A run from before the scores shows without them.

## Keys

| Key | What it does |
|---|---|
| **Ctrl+K** or **Cmd+K** | Open **Jump to**: find a view, any setting at any depth (by its name or its description), a rule, a routine, a prompt, a memory file, a source, a hook, a draft or a word, and go to exactly that; or run a command |
| **/** | Put the cursor in the message box (when you are not typing somewhere else) |
| **Esc** | Close the palette, a panel or the command list |
| **Enter** / **Shift+Enter** | Send / new line, in the message box |
| **Tab** or **Enter** | Take the highlighted command in the `/` list |
| **Ctrl+S** or **Cmd+S** | Save the open memory file or prompt |
| **Left** / **Right** | Move between the tabs of a view |
| **Up** / **Down** | Move in the palette and in the `/` list |

Focus is always visible, and everything can be reached with Tab.

## Light, dark, phone

The page follows the system's light or dark setting. The switch in the side bar (on a phone: under **More**) overrides it and is remembered in the browser. Motion is reduced when the system asks for that.

## Which file does what

All in `src/web/`. Each file starts with a comment saying what it is and how to extend it.

| File | What it is |
|---|---|
| `index.html` | The frame: side bar, top bar, main area, tab bar. No script or style inside it. |
| `style.css` | Every style. Colours, sizes and spacing are variables at the top, once for light and once for dark. |
| `theme.js` | Sets light or dark before the first paint. |
| `app.js` | Which views exist, navigation, the top status line, the palette's entries, the keys. |
| `state.js` | The one call that draws everything (`/api/state`), the event stream, reconnecting, and `api()` for requests. |
| `dom.js` | `h()` builds elements from text and never from markup. Icons, buttons, tabs, meters. |
| `ui.js` | Moving between views, messages at the bottom (one per subject), confirmations, sliding panels, two-step delete buttons, the explanation that opens on a word, and holding an answered card in place. |
| `words.js` | The words the page explains, what each kind of work is called, and how a line of history is put in plain words. |
| `format.js` | How times, lengths, money and counts are written. |
| `markdown.js` | The markdown renderer. |
| `diff.js` | Line differences, how they are drawn, and reading a recorded change without its git lines. |
| `schema.js`, `settings-form.js` | Reading a JSON schema, and the form drawn from it. |
| `charts.js` | The bar and line charts, as SVG. |
| `inspector.js` | The turn inspector. |
| `did.js`, `now-did.js` | **What it did** on Now: the grouping, the undo that fits each change, how other parts' records join in and the sentence at the top (`did.js`, no browser code, tested), and the drawing (`now-did.js`). A part with a record of its own joins by one entry in `SOURCES`. |
| `power.js` | The four levels of **Power**, which one is in force, and exactly what picking one writes. No browser code, tested. |
| `palette.js` | **Jump to**: the box, and the ranking of what it finds. `app.js` gives it the places. |
| `prepared.js` | Loading the prepared drafts and drawing one. The Now view and the Ready view both use it. |
| `view-now.js`, `view-prepared.js`, `view-chat.js`, `view-work.js`, `view-memory.js`, `view-yours.js`, `view-settings.js`, `view-usage.js`, `view-exam.js` | One per view. |
| `yours.js` | The thinking behind **Make it yours**, with no browser code: the stack of presets and its order, the before and after list, what a preset changes in words, where a difference comes from and where it is edited, schedules in words, the quick choices for a mode, finding and checking sentences, reading a proposed change. Tested in `test/dashboard.test.ts`. |
| `yours-power.js`, `yours-character.js`, `yours-modes.js`, `yours-talk.js`, `yours-words.js`, `yours-tuning.js`, `yours-different.js` | One per tab of **Make it yours**. `yours-power.js` also keeps the level in force for the top bar and the dial on Now (`on('power', fn)`). A new tab is a file in the same shape, added to `TABS` in `view-yours.js`. |
| `modes.js` | The list of modes, kept for the three places that show them: the top bar, the Now view and the Modes tab. |
| `icon.svg` | The tab icon. |

The server serves these flat, as `/web/<file>`, so there are no subfolders.

Two routes are the page's own part, `src/parts/did.ts` (switch it off with `"did"` in `parts.without`; Now then leaves **What it did** out):

- `GET /api/did`: what it did by itself since you last looked (and never less than the last `settings.did.hours`, never more than `settings.did.days`): `{ now, seen, since, events, actions, history }`. `actions` are the calls the gate recorded, each put in words with its kind; `events` the pieces of work they belong to, with how each ended in one line; `history` the file changes its turns made (when the versions part is on), with what can be undone. Add `?since=<ms>` for another start.
- `POST /api/did/seen` with `{ at? }`: you have looked. A later look wins; an older one never moves it back.

| Setting | Default | What it does |
|---|---|---|
| `settings.did.hours` | `24` | How many hours back it shows when you looked recently. What came since you last looked is marked new. Example: `{ "settings": { "did": { "hours": 48 } } }` |
| `settings.did.days` | `7` | The most days back it shows, however long ago you last looked. |

To make a new kind of tool read well, give it a line in `readAction()` in `src/parts/did.ts`.

Three routes exist for the page alone, next to their relatives in `src/routes.ts`:

- `GET /api/turns?ids=1,2,3`: a one-line summary of several turns (tool calls, held back, model, tokens, cost, what was said).
- `GET /api/prompt-sections?lane=`: the prompt, one section at a time.
- `POST /api/policy/check`: what is wrong with a rules file, without saving it.

`GET /api/config` also carries each part's own defaults under `defaults.settings`, so a form can show what a setting left unset is.

## Adding a panel for a new part

A part that wants to show something does two things.

1. **Register a read route** in the part's own file, for example `registerRoute('GET', '/api/weather', ...)`.
2. **Show it only when the route exists.** The page learns which routes the server has from `/api/config` and asks with `has('GET', '/api/weather')`. It never probes with a request that might fail, so a part that is switched off leaves no error and no empty box. Where a panel belongs on the page whether or not its part is there (the tabs of **Make it yours**), load it with `optional(path)` from `state.js`: it never throws, and answers `{ data }`, `{ missing: true }` for a 404, or `{ error }`. Draw `missing` with `unavailable('Weather is')` from `dom.js`.

For a tab inside an existing view, add an entry to that view's `TABS` list:

```js
{ id: 'weather', label: 'Weather', draw: weatherTab, when: () => has('GET', '/api/weather') },
```

For a view of its own, write `src/web/view-weather.js` and add it to `VIEWS` in `app.js`:

```js
import { h, put } from './dom.js'
import { api, has } from './state.js'

let root

export default {
  id: 'weather',
  label: 'Weather',
  icon: 'usage',
  when: () => has('GET', '/api/weather'),
  init(el) {
    root = el
    put(el, h('h1', { class: 'view-title' }, 'Weather'), h('div', { class: 'block' }))
  },
  async show() {
    const data = await api('/api/weather')
    put(root.querySelector('.block'), h('p', {}, data.summary))
  },
}
```

A view may also have `hide()` (called when another view takes over), `badge()` (a count beside its name; add `quietBadge: true` when the count is an offer and not something that blocks work), and `places()` (entries for **Jump to**).

A part that needs a decision from the owner does not need a view at all: it registers cards (`registerCards` in `src/registry.ts`), and the Now view draws them with the others. Put the text the owner must see in `detail`, name the buttons in `actions`, and the page sends the tap to `POST /api/cards/<part>/<id>` with the button's id and the note.

Rules that keep the page safe and calm:

- Build elements with `h()` and pass text as text. Never set markup from a string. For model text use `markdown(text)` from `markdown.js`.
- No inline styles or scripts: the content policy blocks them. Put styles in `style.css` and use the existing variables and classes (`block`, `items`, `item`, `tag`, `hint`, `empty()`).
- Redraw only when the data changed. A button that is replaced while someone taps it loses the tap.
- Say what will appear in an empty state, and what to do in an error.
- One class name has one job. A state on `<body>` is never also the name of a part, and a class made from data carries a fixed word in front (`prep-kind-note`, not `prep-note`).
- A word a new owner would not know gets a line in `words.js`, and is drawn with `term('word')`.
- A part's settings need nothing: put them in the part's schema and they are in the settings form.

## Checking it

`test/dashboard.test.ts` checks what can be checked without a browser: every file the page loads is served with the content policy, nothing in the page's code can turn text into markup or run text as code, the pure modules (markdown, settings paths, diffs, chart maths, wording, the search behind **Jump to**, the thinking behind **Make it yours**: the stack of presets, the before and after list, grouping the differences, modes in words; **What it did**: how each call reads, the grouping, the undo that fits, other parts' records; and **Power**: finding the guard, the level in force, what picking one writes) behave, `GET /api/did` and `POST /api/did/seen` answer as described, and no class name is used for two things.

How it looks is checked by looking: start the demo, open the address at a desktop and a phone size, in light and dark, and walk every view.

Limits of **What it did**, said plainly: the core records what each call was asked to do and what the rules said, not what the call returned, so a line says what it did and **How it ended** is the piece of work's last answer. A file changed outside the home (a repository, `/srv/app`) is listed but has no Undo: only the home's files are in the history. Changes made by a command (`sed -i`, a script) show as file changes only where the history catches them. The records of the mail, self and agents parts are read loosely by the names their lists usually have; a part that names its list otherwise shows nothing until `SOURCES` in `did.js` learns the name.

Limits of **Make it yours**, said plainly: the before and after list is worked out in the page from what `GET /api/presets` says each preset changes, the home's `config.json` and its own prompts. It does not see `config.local.json` or the environment, which still win over a preset, and a mode that is on lies over all of it; **What is different** shows those. A rule list in a preset is always added to the rules in force, so removing a preset removes only the rules it brought.
