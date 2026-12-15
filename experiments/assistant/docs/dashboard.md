# The dashboard

The dashboard is the page the assistant serves at its own address (by default `http://127.0.0.1:7450`). Open the link `node main.ts start` prints: it carries the key once, the server swaps it for a cookie the page's scripts cannot read, and the key is gone from the address bar.

The page is plain HTML, CSS and JavaScript modules in `src/web/`. There is no build step and nothing is loaded from anywhere else: no framework, no fonts, no CDN. The server sends a content policy that allows scripts and styles from itself only, with nothing inline.

To look at it with made-up content and no model:

```
node test/demo.ts 0
```

It prints an address. Everything in the demo lives in a throwaway folder and the "model" is a script.

## The views

On a wide screen the views are in the side bar. On a phone the first four are tabs at the bottom and the rest are under **More**.

### Now

What needs you, then what it is doing.

- **Cards** come first. A card is one of three things:
  - *Needs your yes*: a call the rules hold back. It shows the command or the file, the change as added and removed lines, why it was held, and a warning when the turn had read outside content. **Approve** runs that one call. **Deny** tells it no. **Always allow** appears when the rules permit learning it.
  - *Question*: something only you can answer. Tap an option or type your own.
  - *Idea*: work it proposes. **Do it**, **Later**, **No**, or **Less like this**.

  One tap answers a card. The card then shows what you chose for a moment and goes. The line under the buttons says what each tap does. Nothing is undone by a second tap, so read that line.
- **Banners** follow when something is off: the settings or rules file has a problem, the spending limit is reached, routines are paused after failures, quiet time is on. Each has a button that fixes it or takes you to where it is fixed. The same states show as small marks in the top bar on every view.
- **Right now** lists each running piece of work with its lane, how long it has run, the tool it is on, and **Stop**.
- The side column has the dials (initiative, quiet for an hour or more, careful or trusted rules), open loops, what is coming up, and today's numbers against the caps.

### Chat

- Replies stream in as they are written. Markdown is drawn by the page's own renderer: headings, lists, tables, quotes, code blocks with a **Copy** button, links that open in a new tab. Everything the model writes is treated as text and never as markup.
- **Enter** sends, **Shift+Enter** makes a new line. Type `/` for the list of commands.
- Attach files with the paperclip, by pasting, or by dropping them on the page.
- You can send while it is working. The line under the box says what will happen: the message steers the running turn, or waits its turn, depending on `chat.whileBusy`.
- A message it sent without being asked is marked **Sent on its own**, with what led to it (a routine, a background task, a source).
- Under each reply a small line such as "used 4 tools, 12s" opens the **inspector** for that turn.
- Scroll up for older messages. What you were typing is kept if you reload.

### Work

- **Events**: every piece of work, with state, lane, time, length, tool calls and cost. Filter by state, lane and kind. A row opens the inspector.
- **Open loops**: mark one done or drop it.
- **Schedules**: what it set for itself, with a two-step **Delete**.
- **Routines**: when each runs next, how the last run ended, **Run now**, and on or off.
- **Lanes and queue**: what each lane runs right now, how many slots it has, and what waits.
- **Sources** (when the sources part is loaded): what it checks on a timer, when, and what the last check found. **Check now** checks as the timer would.

### The inspector

One turn, step by step and in order: what it was told, each tool call with its arguments and the verdict of the rules (allowed, held back, asked you), what it answered, how long each step took, the model, tokens and cost. Steps fold open and shut, and long text is cut with a button to show the rest.

The core records what a tool was asked to do and what the rules said. It does not record what the tool returned, so the inspector shows a result only where a step carries one.

### Memory

- **Files**: the memory files, the character file, the area pages and the workspace. `USER.md` and `MEMORY.md` have a bar showing their size against the limit. Open, edit, save (**Ctrl/Cmd+S**), create, delete. If the file changed on disk while you were editing, saving shows both versions and asks which to keep.
- **Prompts**: the words it is given. An edited copy wins over the built-in one; **Compare with built-in** shows the difference and **Back to built-in** removes your copy.
- **What it sees**: the prompt as it would be sent right now for a lane, section by section, with the size of each.
- **Search** (memory part): the same lookup that puts notes in front of it before a turn.
- **History** (versions part): every recorded change, the difference it made, **Restore** for one file and **Undo the last change**.

### Settings

Two documents, each as a form or as raw JSON: the settings (`config.json`) and the rules (`policy.json`).

- The form is drawn from the JSON schema the server sends, so a setting added in code, or by an add-on part under `settings.<name>`, shows up without touching the page.
- Each setting shows its description, its value, and whether it differs from the default, with **Reset**.
- Search narrows the form as you type.
- Every edit is checked by the server before it can be saved. Problems appear beside the field they are about.
- Only what differs from the defaults is written to the file.

### Usage

Spending and tokens: today and this month against the caps, a bar per day stacked by lane or by model, the month adding up towards the monthly cap, and the same numbers as tables. Sums carry a `$` because that is how providers bill; the page does no conversion.

### Exam

Shown when the exam part is loaded: each saved run with its score, the score by tag, and the score over runs.

## Keys

| Key | What it does |
|---|---|
| **Ctrl+K** or **Cmd+K** | Open the palette: jump to any view, tab or group of settings, or run a command |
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
| `ui.js` | Moving between views, confirmations, sliding panels, two-step delete buttons. |
| `format.js` | How times, lengths, money and counts are written. |
| `markdown.js` | The markdown renderer. |
| `diff.js` | Line differences and how they are drawn. |
| `schema.js`, `settings-form.js` | Reading a JSON schema, and the form drawn from it. |
| `charts.js` | The bar and line charts, as SVG. |
| `inspector.js` | The turn inspector. |
| `palette.js` | The command palette. |
| `view-now.js`, `view-chat.js`, `view-work.js`, `view-memory.js`, `view-settings.js`, `view-usage.js`, `view-exam.js` | One per view. |
| `icon.svg` | The tab icon. |

The server serves these flat, as `/web/<file>`, so there are no subfolders.

Three routes exist for the page alone, next to their relatives in `src/routes.ts`:

- `GET /api/turns?ids=1,2,3`: a one-line summary of several turns (tool calls, held back, model, tokens, cost, what was said).
- `GET /api/prompt-sections?lane=`: the prompt, one section at a time.
- `POST /api/policy/check`: what is wrong with a rules file, without saving it.

## Adding a panel for a new part

A part that wants to show something does two things.

1. **Register a read route** in the part's own file, for example `registerRoute('GET', '/api/weather', ...)`.
2. **Show it only when the route exists.** The page learns which routes the server has from `/api/config` and asks with `has('GET', '/api/weather')`. It never probes with a request that might fail, so a part that is switched off leaves no error and no empty box.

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

Rules that keep the page safe and calm:

- Build elements with `h()` and pass text as text. Never set markup from a string. For model text use `markdown(text)` from `markdown.js`.
- No inline styles or scripts: the content policy blocks them. Put styles in `style.css` and use the existing variables and classes (`block`, `items`, `item`, `tag`, `hint`, `empty()`).
- Redraw only when the data changed. A button that is replaced while someone taps it loses the tap.
- Say what will appear in an empty state, and what to do in an error.
- A part's settings need nothing: put them in the part's schema and they are in the settings form.

## Checking it

`test/dashboard.test.ts` checks what can be checked without a browser: every file the page loads is served with the content policy, nothing in the page's code can turn text into markup or run text as code, and the pure modules (markdown, settings paths, diffs, chart maths, wording) behave.

How it looks is checked by looking: start the demo, open the address at a desktop and a phone size, in light and dark, and walk every view.
